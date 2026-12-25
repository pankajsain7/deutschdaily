const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const start = Date.UTC(2026, 11, 13, 12);
const practiceId = '1'.repeat(32);
const examId = '2'.repeat(32);

function loadApp() {
  const storage = new Map();
  const source = ['lid-catalog.js', 'lid-learning.js', 'lid-sync.js']
    .map(name => readFileSync(join(__dirname, '../src', name), 'utf8')).join('\n');
  return runInNewContext(source + '\n({ lid: LiDLearning, store: LiDStore, sync: lidSync })', {
    window: {}, navigator: {},
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  });
}

function testCatalogUpgrade({ lid }) {
  let state = lid.startPractice(lid.blank(), 'all', practiceId, start);
  for (let i = 0; i < 216; i++) {
    state = lid.checkPractice(state, practiceId, i, lid.questions[i].answer, start);
    state = lid.nextPractice(state, practiceId, i, start);
  }
  state = lid.startPractice(state, 'state', '3'.repeat(32), start);
  state = lid.startExam(state, examId, start, () => 0.5);
  state = lid.selectExam(state, examId, 0, 0, start);
  state = lid.moveExam(state, examId, 1, start);

  const editions = [
    '02f447beb5f999844b5bef1c3f5ee04c2e7e5079b5b1ef31ca5b9c8972fa6967',
    'a7051f6b8a42b03bfbcc82db3fe29aed84088e54b134b5e3fade30ede17a3c72',
  ];
  for (const edition of editions) {
    const old = structuredClone(state);
    old.exam.edition = old.practice.edition = old.parkedPractices[0].edition = edition;
    const attempts = old.rounds[0].attempts;
    if (edition === editions[0]) {
      attempts[183].revision = '67a76cd5e140463c';
      attempts[205].revision = 'e8305f586e3c710a';
    }
    attempts[215].revision = '07c512363e315afc';
    attempts[215].correct = false;
    assert.deepEqual(structuredClone(lid.readData(old)), structuredClone(state),
      'compatible updates preserve grades, active and parked rounds, selections and deadline');
  }

  const unknown = structuredClone(state);
  unknown.exam.edition = unknown.practice.edition = '0'.repeat(64);
  unknown.rounds[0].attempts[0].revision = '0'.repeat(16);
  unknown.rounds[0].attempts[0].correct = false;
  const restored = lid.readData(unknown);
  assert.equal(restored.exam, null);
  assert.equal(restored.practice.id, practiceId, 'only the compatible parked round resumes');
  assert.equal(restored.rounds[0].attempts[0].correct, false, 'unrecognized historical grades are preserved');

  const graded = lid.finishExam(state, examId, start + 1);
  const answer = graded.rounds.at(-1).attempts[0];
  answer.correct = !answer.correct;
  assert.equal(lid.readData(graded).rounds.at(-1).attempts[0].correct, !answer.correct,
    'the catalog determines the grade of current exam answers');
}

async function testConcurrentPractice({ lid, sync, store }) {
  const initial = lid.startPractice(lid.blank(), 'state', practiceId, start);
  const earlier = lid.checkPractice(initial, practiceId, 0, 3, start);
  const later = lid.checkPractice(initial, practiceId, 0, 0, start + 1);
  const advanced = lid.nextPractice(earlier, practiceId, 0, start);
  for (const [a, b] of [[advanced, later], [later, advanced]]) {
    const merged = sync.mergeProgress(sync.baselineOf(initial), a, b);
    assert.equal(merged.rounds[0].attempts[0].choice, 0, 'the latest answer wins in either direction');
    assert.equal(merged.practice.index, 1, 'sync retains the most advanced cursor');
    await store.update(() => a);
    await store.importBackup(b);
    assert.equal(store.read().practice.index, 1, 'backup import also retains the most advanced cursor');
    assert.equal(store.read().rounds[0].attempts[0].choice, 0);
  }
  const tie = lid.checkPractice(initial, practiceId, 0, 1, start);
  assert.deepEqual(lid.mergeRounds(tie.rounds, earlier.rounds), lid.mergeRounds(earlier.rounds, tie.rounds),
    'equal timestamps converge');
  const longer = lid.checkPractice(advanced, practiceId, 1, 2, start + 2);
  for (const [a, b] of [[longer, later], [later, longer]]) {
    const merged = sync.mergeProgress(sync.baselineOf(initial), a, b);
    assert.deepEqual([...merged.rounds[0].attempts].map(item => item.choice), [0, 2],
      'a longer round must preserve a newer answer on the other device');
  }
}

async function testBackup({ lid, store, sync }) {
  const initial = lid.startExam(lid.blank(), examId, start, () => 0.5);
  const local = lid.selectExam(initial, examId, 0, 0, start);
  await store.update(() => local);
  const incoming = lid.selectExam(lid.moveExam(initial, examId, 1, start), examId, 1, 2, start);
  const messages = [];
  const restore = data => store.importBackup(data, message => messages.push(message));
  assert(await restore(incoming));
  assert.deepEqual([...store.read().exam.selections.slice(0, 2)], [0, 2]);
  assert.equal(messages.length, 0);

  const conflict = lid.selectExam(initial, examId, 0, 3, start);
  assert(await restore(conflict));
  assert.equal(store.read().exam.selections[0], 0);
  assert.match(messages.pop(), /beibehalten/);
  const before = structuredClone(store.read().exam);
  for (const diff of [{ deadline: before.deadline + 1 }, { questionIds: [...before.questionIds].reverse() }]) {
    const incompatible = { ...incoming, exam: { ...incoming.exam, ...diff } };
    assert.deepEqual(sync.mergeProgress(sync.baselineOf(initial), local, incompatible).exam, local.exam,
      'sync never transfers selections across incompatible exam orders or deadlines');
    assert(await restore(incompatible));
    assert.deepEqual(structuredClone(store.read().exam), before);
    assert.match(messages.pop(), /Probetest/);
  }
  const invalid = lid.startPractice(incoming, 'state', practiceId, start);
  invalid.practice.edition = invalid.exam.edition = 'unknown';
  assert(await restore(invalid));
  assert.match(messages.pop(), /Probetest.*Übungsrunden/);
}

function answerCurrent(lid, data, now, correct = true) {
  const { id, items, index } = data.practice;
  const { answer } = lid.byId.get(items[index].questionId);
  const checked = lid.checkPractice(data, id, index, correct ? answer : (answer + 1) % 4, now);
  return lid.nextPractice(checked, id, index, now);
}

async function testDailyProgress({ lid, store, sync }) {
  const now = Date.now();
  const dailyId = '4'.repeat(32);
  const daily = data => lid.startPractice(data, 'daily', dailyId, now);
  const ids = data => Array.from(data.practice.items, item => item.questionId);
  const catalog = Array.from(lid.questions, question => question.id);
  const initial = daily(lid.blank());
  let exam = lid.startExam(initial, examId, now, () => 0.999);
  exam = lid.selectExam(exam, examId, 0, lid.questions[0].answer, now);
  assert.deepEqual(ids(exam), catalog.slice(0, 10), 'unsubmitted choices do not affect practice');
  exam = lid.finishExam(exam, examId, now);
  assert.deepEqual(ids(exam), catalog.slice(1, 11), 'unanswered exam questions remain new');
  const topic = answerCurrent(lid, lid.startPractice(exam, 'society', practiceId, now), now, false);
  assert.deepEqual(ids(daily(topic)), catalog.slice(2, 12), 'even an incorrect topic answer counts as attempted');
  let all = lid.startPractice(lid.blank(), 'all', practiceId, now);
  for (let i = 0; i < 6; i++) all = answerCurrent(lid, all, now);
  const expected = catalog.slice(6, 16);
  assert.deepEqual(ids(daily(all)), expected);
  const parked = { ...all, rounds: [...initial.rounds, ...all.rounds], parkedPractices: [initial.practice] };
  assert.deepEqual(ids(daily(parked)), expected, 'a paused daily round skips answers from Alle Fragen');
  assert.deepEqual(ids(daily(lid.readData(structuredClone(parked)))), expected);

  const checked = lid.checkPractice(initial, dailyId, 0, lid.questions[0].answer, now);
  await store.update(() => checked);
  const backup = JSON.parse(JSON.stringify(all));
  assert(await store.importBackup(backup));
  const restored = store.read();
  assert.equal(restored.practice.index, 0, 'feedback is preserved');
  assert.deepEqual(ids(restored), [catalog[0], ...expected.slice(0, 9)], 'import refreshes only pending IDs');
  assert.equal(restored.parkedPractices[0].index, 6);
  assert(await store.importBackup(backup));
  assert.deepEqual(store.read(), restored, 'reimport does not change the queue or duplicate attempts');
  const merged = sync.mergeProgress(sync.baselineOf(lid.blank()), checked, all);
  assert.deepEqual(ids(merged), ids(restored), 'sync uses the same question IDs as backup import');

  const other = answerCurrent(lid, daily(parked), now + 1);
  for (const [a, b] of [[checked, other], [other, checked]]) {
    const synced = sync.mergeProgress(sync.baselineOf(initial), a, b);
    await store.update(() => a);
    assert(await store.importBackup(b));
    assert(await store.importBackup(b));
    for (const state of [synced, store.read()]) {
      const history = state.rounds.find(round => round.id === dailyId);
      assert.deepEqual(Array.from(history.attempts, item => item.questionId), ['de-001', 'de-007'],
        'different answers at the same position survive either merge order exactly once');
      assert.equal(lid.progress(state).perQuestion.size, 7);
      assert.equal(lid.startPractice(state, 'daily', '7'.repeat(32), now).practice.items[0].questionId, 'de-008');
    }
  }

  let partial = answerCurrent(lid, initial, now);
  partial = lid.startPractice(partial, 'all', practiceId, now);
  for (let i = 0; i < 6; i++) partial = answerCurrent(lid, partial, now);
  partial = daily(partial);
  assert.equal(partial.practice.index, 1);
  assert.deepEqual(ids(partial), [catalog[0], ...expected.slice(0, 9)]);
  while (partial.practice.id === dailyId) partial = answerCurrent(lid, partial, now);
  assert.equal(partial.practice.index, 6, 'daily practice leaves the catalog cursor alone');
  assert.deepEqual(ids(daily(partial)), catalog.slice(15, 25));
}

async function testLearningHistory({ lid, store, sync }) {
  const tomorrow = start + 86400000;
  const first = lid.questions[0];
  const daily = lid.startPractice(lid.blank(), 'daily', practiceId, start);
  let data = answerCurrent(lid, daily, start);
  assert(lid.progress(data).learnedIds.has(first.id), 'first correct answer earns credit immediately');
  data = lid.startExam(data, examId, start, () => 0.999);
  data = lid.selectExam(data, examId, 0, (first.answer + 1) % 4, start + 1);
  assert(lid.progress(data).learnedIds.has(first.id), 'draft exam answers do not change learning status');
  data = lid.finishExam(data, examId, start + 2);
  assert.equal(lid.progress(data).learnedIds.size, 0, 'a submitted mock exam miss removes credit');
  assert.equal(lid.progress(data).perQuestion.size, 1, 'blank exam answers stay unseen');

  const review = (state, id, at, correct) => answerCurrent(lid,
    lid.startPractice(state, 'errors', id.repeat(32), at), at, correct);
  data = review(data, '3', start + 3, true);
  data = review(data, '4', start + 4, false);
  assert.equal(lid.progress(data).openErrors[0].recovered, 0, 'a new miss resets the recovery');
  data = review(data, '5', start + 5, true);
  const pending = lid.startPractice(data, 'errors', '6'.repeat(32), start + 6);
  const recovered = answerCurrent(lid, lid.startPractice(data, 'politics', '7'.repeat(32), tomorrow), tomorrow);
  assert.equal(lid.progress(recovered).learnedIds.size, 1);
  assert.equal(lid.startMissedPractice(recovered, examId, '8'.repeat(32)), recovered,
    'a historical result cannot reopen a resolved mistake');
  const exported = JSON.parse(JSON.stringify(recovered));
  await store.update(() => pending);
  assert(await store.importBackup(exported));
  assert(await store.importBackup(exported));
  const synced = sync.mergeProgress(sync.baselineOf(data), pending, recovered);
  for (const merged of [store.backup(), synced]) {
    assert(!lid.findPractice(merged, 'errors'), 'resolved mistakes disappear from pending practice');
    assert.equal(lid.progress(merged).learnedIds.size, 1);
    assert.equal(lid.progress(merged).attempts, 6);
    const history = state => JSON.stringify(state.rounds.filter(round => round.attempts.length)
      .map(round => [round.id, round.mode, round.attempts]));
    assert.equal(history(merged), history(exported), 'every dated answer is preserved once');
  }
}

async function testOlderBackup({ lid, store, sync }) {
  const first = lid.questions[0].id;
  const answer = (id, at, correct) => answerCurrent(lid,
    lid.startPractice(lid.blank(), 'all', id.repeat(32), at), at, correct);
  const old = answer('1', start, false);
  const learned = answer('2', start + 1, true);
  const checkLearned = data => {
    const stats = lid.progress(data);
    assert(stats.learnedIds.has(first), 'an older independent miss cannot undo later learned credit');
    assert.equal(stats.openErrors.length, 0);
    assert.equal(stats.attempts, 2);
    assert.equal(stats.perQuestion.get(first).wrong, 1, 'the original miss stays in history');
    assert.equal(lid.startPractice(data, 'errors', '9'.repeat(32), start + 2), data);
  };
  for (const [a, b] of [[learned, old], [old, learned]]) {
    await store.update(() => a);
    assert(await store.importBackup(b));
    checkLearned(store.read());
    const exported = JSON.parse(JSON.stringify(store.backup()));
    assert(await store.importBackup(b));
    checkLearned(store.read());
    checkLearned(lid.readData(exported));
    checkLearned(sync.mergeProgress(sync.baselineOf(lid.blank()), a, b));
  }

  // The same backup can contain an older mistake for one question and a newer one for another.
  const local = answerCurrent(lid, learned, start + 2);
  const mixed = answerCurrent(lid, old, start + 3, false);
  await store.update(() => local);
  assert(await store.importBackup(mixed));
  const stats = lid.progress(store.read());
  assert.deepEqual([...stats.learnedIds], [first]);
  assert.equal(stats.openErrors[0].question.id, lid.questions[1].id);
  assert.equal(stats.perQuestion.get(first).due, lid.progress(local).perQuestion.get(first).due);
  assert.equal(stats.attempts, 4);

  // Finishing a practice round on another device must not overwrite a later correction.
  let finished = lid.startPractice(lid.blank(), 'state', practiceId, start);
  const corrected = answerCurrent(lid, finished, start + 20);
  for (let i = 0; i < 10; i++) finished = answerCurrent(lid, finished, start + i, false);
  await store.update(() => corrected);
  assert(await store.importBackup(finished));
  assert.equal(lid.progress(store.read()).learnedIds.size, 1);
  assert.equal(lid.progress(store.read()).completed, 1);

  // A separate miss between the two successful recovery days must not undo the second day.
  const review = (data, id, at) => answerCurrent(lid,
    lid.startPractice(data, 'errors', id.repeat(32), at), at);
  const partial = review(old, '3', start + 1);
  await store.update(() => partial);
  assert(await store.importBackup(old));
  assert.equal(lid.progress(store.read()).openErrors[0].recovered, 1, 'one correction still needs a second day');
  const recovered = review(partial, '4', start + 86400000);
  assert(lid.progress(recovered).learnedIds.has(first));
  await store.update(() => recovered);
  assert(await store.importBackup(answer('5', start + 2, false)));
  assert(lid.progress(store.read()).learnedIds.has(first));
  assert(await store.importBackup(answer('6', start + 86400001, false)));
  const reopened = lid.progress(store.read());
  assert.equal(reopened.learnedIds.size, 0, 'a newer miss still resets credit');
  assert.equal(reopened.openErrors[0].recovered, 0);
  assert.equal(lid.progress(review(store.read(), '7', start + 86400002)).openErrors[0].recovered, 1);
}

function testMistakeOrder({ lid }) {
  const tomorrow = start + 86400000;
  let data = lid.startPractice(lid.blank(), 'all', practiceId, start);
  for (let i = 0; i < 3; i++) data = answerCurrent(lid, data, start + i, false);
  data = answerCurrent(lid, lid.startPractice(data, 'society', '3'.repeat(32), start + 3), start + 3, false);
  const errors = lid.startPractice(data, 'errors', '4'.repeat(32), tomorrow);
  assert.deepEqual(Array.from(errors.practice.items, item => item.questionId), ['de-002', 'de-001', 'de-003'],
    'frequent mistakes come first, then older ones');
}

async function testFirstPass({ lid, store }) {
  const tomorrow = start + 86400000;
  const catalog = Array.from(lid.questions, item => item.id);
  const queue = data => Array.from(data.practice.items, item => item.questionId);
  const daily = data => lid.startPractice(data, 'daily', '5'.repeat(32), tomorrow);
  let all = lid.startPractice(lid.blank(), 'all', practiceId, start);
  for (let i = 0; i < 307; i++) all = answerCurrent(lid, all, start, i % 3 !== 0);
  assert.deepEqual(queue(daily(all)), ['bw-08', 'bw-09', 'bw-10'],
    'neither due errors nor correct reviews fill the final short round');
  let exhausted = lid.startPractice(daily(all), 'all', practiceId, start);
  for (let i = 0; i < 3; i++) exhausted = answerCurrent(lid, exhausted, start);
  assert.equal(exhausted.practice, null, 'the last pending daily question was completed in another mode');
  assert.equal(exhausted.parkedPractices.length, 0);
  await store.update(() => daily(all));
  const exported = JSON.parse(JSON.stringify(store.backup()));
  await store.update(() => lid.blank());
  assert(await store.importBackup(exported));
  assert.deepEqual(queue(store.read()), catalog.slice(307));
  const before = store.read();
  for (const diff of [{ questionId: 'bw-11' }, { questionId: 'de-310' }, { questionId: 'bw-10' },
    { questionId: 'de-01' }, { questionId: 1 }, { retry: true }]) {
    const invalid = structuredClone(exported);
    Object.assign(invalid.rounds[0].attempts[0], diff);
    assert.equal(await store.importBackup(invalid), false, 'mismatched backup IDs must be rejected');
    assert.equal(store.read(), before);
  }
  let state = store.read();
  for (let i = 0; i < 3; i++) state = answerCurrent(lid, state, tomorrow, false);
  assert.equal(lid.progress(state).perQuestion.size, 310);
  assert.deepEqual(state.practice, all.practice);
  const reviews = lid.startPractice(state, 'daily', '6'.repeat(32), tomorrow);
  assert.equal(queue(reviews).length, 10);
  assert(queue(reviews).every(id => catalog.indexOf(id) < 307));
  const stats = lid.progress(state);
  assert(queue(reviews).every(id => stats.learnedIds.has(id)), 'open mistakes never enter daily reviews');
  assert.deepEqual(Array.from(lid.readData(structuredClone(state)).rounds.flatMap(
    round => round.attempts.map(item => item.questionId))), catalog, 'all 310 IDs survive exactly once');

  // A full first pass spread over multiple dates must still visit each catalog ID once.
  const sequence = [];
  let data = lid.blank();
  for (let day = 0; day < 31; day++) {
    const now = start + day * 86400000;
    data = lid.startPractice(data, 'daily', String(day + 1).padStart(32, '0'), now);
    sequence.push(...queue(data));
    for (let i = 0; i < 10; i++) data = answerCurrent(lid, data, now, i !== 0);
    data = lid.readData(structuredClone(data), now);
  }
  assert.deepEqual(sequence, catalog);
}

function testExamCoverage({ lid }) {
  let state = lid.blank();
  const generalDraws = [];
  const stateDraws = [];
  for (let index = 0; index < 20; index++) {
    const now = start + index * 1000;
    const id = String(index + 1).padStart(32, '0');
    state = lid.startExam(state, id, now, () => 0.43);
    const ids = Array.from(state.exam.questionIds);
    assert.equal(new Set(ids).size, 33);
    assert(ids.slice(0, 30).every(question => question.startsWith('de-')));
    assert(ids.slice(30).every(question => question.startsWith('bw-')));
    generalDraws.push(ids.slice(0, 30));
    stateDraws.push(ids.slice(30));
    if (index > 0) {
      const previous = [...generalDraws[index - 1], ...stateDraws[index - 1]];
      assert(ids.every(question => !previous.includes(question)), 'consecutive mocks use different questions');
    }

    if (index === 0) state = lid.selectExam(state, id, 0, 0, now);
    state = lid.finishExam(state, id, now + 1);
    const backup = structuredClone(state);
    if (index === 0) delete backup.rounds[0].completion.questionIds;
    backup.rounds.reverse();
    state = lid.readData(backup, now + 1);
  }

  assert.equal(new Set(generalDraws.slice(0, 10).flat()).size, 300, 'the first ten mocks cover all general questions');
  assert.equal(new Set(generalDraws.slice(10).flat()).size, 300, 'the next ten mocks cover the general pool again');
  const firstNine = new Set(stateDraws.slice(0, 3).flat());
  assert.equal(firstNine.size, 9);
  assert.equal(stateDraws[3].filter(question => !firstNine.has(question)).length, 1,
    'the fourth mock uses the last unseen state question');
  const carried = stateDraws[3].filter(question => firstNine.has(question));
  assert.equal(new Set([...carried, ...stateDraws.slice(4, 6).flat()]).size, 8,
    'the two repeats in the fourth mock count toward the next pass');
}

async function testLiDProgress() {
  const app = loadApp();
  testCatalogUpgrade(app);
  testExamCoverage(app);
  await testConcurrentPractice(app);
  await testBackup(app);
  await testDailyProgress(loadApp());
  await testLearningHistory(loadApp());
  await testOlderBackup(loadApp());
  testMistakeOrder(loadApp());
  await testFirstPass(loadApp());
  console.log('LiD catalog upgrade, exam coverage, grade, first pass, sync and backup tests passed');
}

module.exports = testLiDProgress;
if (require.main === module) testLiDProgress().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
