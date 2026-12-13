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

async function testBackup({ lid, store }) {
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
    assert(await restore({ ...incoming, exam: { ...incoming.exam, ...diff } }));
    assert.deepEqual(structuredClone(store.read().exam), before);
    assert.match(messages.pop(), /Probetest/);
  }
  const invalid = lid.startPractice(incoming, 'state', practiceId, start);
  invalid.practice.edition = invalid.exam.edition = 'unknown';
  assert(await restore(invalid));
  assert.match(messages.pop(), /Probetest.*Übungsrunden/);
}

async function testLiDProgress() {
  const app = loadApp();
  testCatalogUpgrade(app);
  await testConcurrentPractice(app);
  await testBackup(app);
  console.log('LiD catalog upgrade, grade, sync and backup tests passed');
}

module.exports = testLiDProgress;
if (require.main === module) testLiDProgress().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
