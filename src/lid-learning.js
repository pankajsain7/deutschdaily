/** @typedef {'politics' | 'history' | 'society'} LiDGeneralTopic */
/** @typedef {LiDGeneralTopic | 'state'} LiDTopic */
/** @typedef {'all' | 'daily' | 'errors' | LiDTopic} LiDPracticeMode */
/** @typedef {LiDPracticeMode | 'exam'} LiDMode */
/** @typedef {{ questionId: string, revision: string, choice: number | null, correct: boolean, at: number, day: string, retry: boolean, learned?: true }} LiDAttempt */
/** @typedef {{ at: number, reason: 'finished' | 'submitted' | 'expired', unanswered: string[], questionIds?: string[], elapsedMs?: number }} LiDCompletion */
/** @typedef {{ id: string, mode: LiDMode, attempts: LiDAttempt[], completion: LiDCompletion | null }} LiDRound */
/** @typedef {{ id: string, edition: string, index: number, items: { questionId: string, retry: boolean }[] }} LiDPractice */
/** @typedef {{ id: string, edition: string, index: number, questionIds: string[], selections: (number | null)[], deadline: number }} LiDExam */
/** @typedef {{ version: number, rounds: LiDRound[], practice: LiDPractice | null, parkedPractices: LiDPractice[], exam: LiDExam | null, savedQuestionIds: string[] }} LiDData */

const LiDLearning = (() => {
  const pad = number => String(number).padStart(2, '0');
  const dateKey = (date = new Date()) => {
    const d = new Date(date);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const today = () => dateKey();
  function parseDateKey(key) {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(key || ''));
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
    return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null;
  }
  const normalizeDateKey = key => {
    const d = parseDateKey(key);
    return d ? dateKey(d) : null;
  };
  const questions = typeof LID_QUESTIONS === 'undefined' ? [] : LID_QUESTIONS;
  const byId = new Map(questions.map(question => [question.id, question]));
  const stateIds = questions.filter(question => question.id.startsWith('bw-')).map(question => question.id);
  const generalIds = questions.filter(question => question.id.startsWith('de-')).map(question => question.id);
  const edition = typeof LID_SOURCE === 'undefined' ? '' : LID_SOURCE.revision;
  // These releases have identical answer choices, order and keys. Unknown releases must
  // still invalidate active rounds because a saved choice is an index, not answer text.
  const compatibleEditions = new Set([
    '02f447beb5f999844b5bef1c3f5ee04c2e7e5079b5b1ef31ca5b9c8972fa6967',
    'a7051f6b8a42b03bfbcc82db3fe29aed84088e54b134b5e3fade30ede17a3c72',
    '79eceef70ff7d3efb039561e9470e5dfc02cd33180ae98ad75c7834189851a29',
  ]);
  const canResume = saved => saved === edition || (compatibleEditions.has(edition) && compatibleEditions.has(saved));
  // Duplicate numbers removed from 184/206, higher resolution photo for 216.
  const previousRevisions = new Map([
    ['de-184', '67a76cd5e140463c'],
    ['de-206', 'e8305f586e3c710a'],
    ['de-216', '07c512363e315afc'],
  ]);
  const revisionOwners = new Map(questions.map(({ id, revision }) => [revision, id]));
  for (const [id, revision] of previousRevisions) revisionOwners.set(revision, id);
  const ready = !!edition && generalIds.length === 300 && stateIds.length === 10 && byId.size === 310;
  const topics = /** @type {const} */ ([
    { mode: 'politics', label: 'Politik in der Demokratie' },
    { mode: 'history', label: 'Geschichte und Verantwortung' },
    { mode: 'society', label: 'Mensch und Gesellschaft' },
    { mode: 'state', label: 'Baden-Württemberg' },
  ]);
  // The catalog groups most questions by subject. These questions fit a different course theme.
  /** @type {Partial<Record<number, LiDGeneralTopic>>} */
  const topicExceptions = {
    2: 'society', 59: 'history', 66: 'society', 95: 'society', 118: 'society', 149: 'society',
    171: 'politics', 182: 'society', 212: 'politics', 213: 'politics', 214: 'politics', 216: 'politics',
    243: 'politics', 274: 'politics', 282: 'politics', 288: 'history',
  };

  /** @param {string} questionId @returns {LiDTopic} */
  function topicForQuestion(questionId) {
    if (questionId.startsWith('bw-')) return 'state';
    const number = Number(questionId.slice(3));
    const exception = topicExceptions[number];
    if (exception) return exception;
    if (number <= 150) return 'politics';
    if (number <= 240) return 'history';
    return 'society';
  }

  const topicById = new Map(questions.map(({ id }) => [id, topicForQuestion(id)]));
  /** @type {ReadonlyMap<LiDMode, string[]>} */
  const idsByTopic = new Map(topics.map(({ mode }) => [
    mode, questions.filter(({ id }) => topicById.get(id) === mode).map(({ id }) => id),
  ]));
  const modes = ['all', 'daily', 'errors', 'exam', ...idsByTopic.keys()];
  const intervals = [1, 3, 7, 14, 30];
  const batchSize = 10;
  const examRules = Object.freeze({ general: 30, state: 3, minutes: 60, orientation: 15, citizenship: 17 });
  const examSize = examRules.general + examRules.state;
  const examTime = examRules.minutes * 60_000;
  const practiceLimits = {
    all: questions.length + batchSize, daily: batchSize * 2, errors: questions.length,
    state: stateIds.length * 2, politics: generalIds.length, history: generalIds.length, society: generalIds.length,
  };

  /** @returns {LiDData} */
  function blank() {
    return { version: 1, rounds: [], practice: null, parkedPractices: [], exam: null, savedQuestionIds: [] };
  }

  const validActiveIndex = (index, size) => Number.isInteger(index) && index >= 0 && index < size;
  const validChoice = choice => validActiveIndex(choice, 4);
  const validTimestamp = value => Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000;
  const validQuestionId = value => typeof value === 'string' && /^(?:de-(?:00[1-9]|0[1-9][0-9]|[12][0-9]{2}|300)|bw-(?:0[1-9]|10))$/.test(value);
  const validRoundId = value => typeof value === 'string' && /^[a-f0-9-]{16,40}$/.test(value);
  /** @param {{ questionId: string, retry: boolean }} item */
  const attemptKey = item => item.questionId + (item.retry ? '/retry' : '');

  function normalizeRound(raw) {
    if (!raw || !validRoundId(raw.id) || !modes.includes(raw.mode) || !Array.isArray(raw.attempts)) return null;
    const isExam = raw.mode === 'exam';
    // Offline copies can contribute different IDs to the same daily history.
    // Active queues still have their own smaller limit in readPractice.
    const limit = raw.mode === 'daily' ? questions.length * 2 : isExam ? examSize : practiceLimits[raw.mode];
    if (raw.attempts.length > limit) return null;
    const seen = new Set();
    const attempts = [];
    for (const item of raw.attempts) {
      if (!item || !validQuestionId(item.questionId) || typeof item.revision !== 'string' || !/^[a-f0-9]{16}$/.test(item.revision)
        || typeof item.correct !== 'boolean' || !validTimestamp(item.at)
        || typeof item.retry !== 'boolean' || (isExam && item.retry)) return null;
      // A revealed practice answer has no selected option. Blank exam answers stay in unanswered.
      if (item.choice === null ? isExam || item.correct : !validChoice(item.choice)) return null;
      const day = normalizeDateKey(item.day);
      const key = attemptKey(item);
      if (!day || seen.has(key) || (item.retry && !seen.has(item.questionId))) return null;
      const owner = revisionOwners.get(item.revision);
      if (owner && owner !== item.questionId) return null;
      seen.add(key);
      const question = byId.get(item.questionId);
      const revision = question && compatibleEditions.has(edition) && previousRevisions.get(item.questionId) === item.revision
        ? question.revision : item.revision;
      const correct = question?.revision === revision ? item.choice === question.answer : item.correct;
      /** @type {LiDAttempt} */
      const attempt = { questionId: item.questionId, revision, choice: item.choice, correct, at: item.at, day, retry: item.retry };
      if (item.learned === true && correct && !item.retry && question?.revision === revision) attempt.learned = true;
      attempts.push(attempt);
    }
    let completion = null;
    if (raw.completion != null) {
      const { at, reason, unanswered } = raw.completion;
      if (!validTimestamp(at) || !Array.isArray(unanswered)) return null;
      completion = { at, reason, unanswered: [...unanswered] };
      if (isExam) {
        const examIds = [...attempts.map(item => item.questionId), ...unanswered];
        if (!['submitted', 'expired'].includes(reason) || !validExamIds(examIds)) return null;
        const { questionIds, elapsedMs } = raw.completion;
        if (Array.isArray(questionIds) && validExamIds(questionIds) && questionIds.every(id => examIds.includes(id))) {
          completion.questionIds = [...questionIds];
        }
        if (Number.isSafeInteger(elapsedMs) && elapsedMs >= 0 && elapsedMs <= examTime) completion.elapsedMs = elapsedMs;
      } else if (reason !== 'finished' || !attempts.length || unanswered.length) return null;
    } else if (isExam && attempts.length) return null;
    return { id: raw.id, mode: raw.mode, attempts, completion };
  }

  function validExamIds(ids) {
    return ids.length === examSize && ids.every(validQuestionId) && new Set(ids).size === examSize
      && ids.filter(id => id.startsWith('bw-')).length === examRules.state;
  }

  /** @param {LiDRound} current @param {LiDRound} candidate @returns {LiDRound} */
  function mergeRound(current, candidate) {
    if (current.mode !== candidate.mode) return current;
    const dynamic = current.mode === 'daily' || current.mode === 'errors';
    if (current.mode === 'exam') return candidate.completion && !current.completion ? candidate : current;
    const [longer, shorter] = current.attempts.length >= candidate.attempts.length
      ? [current, candidate] : [candidate, current];
    const answers = new Map(longer.attempts.map(answer => [attemptKey(answer), answer]));
    // Two devices can answer the same question offline. Break timestamp ties by
    // option index so exchanging the two copies leads to the same selection.
    for (const other of shorter.attempts) {
      const key = attemptKey(other);
      const answer = answers.get(key);
      if (!answer) {
        if (dynamic) answers.set(key, other);
      } else if (answer.revision === other.revision &&
        (other.at > answer.at || (other.at === answer.at && (other.choice ?? -1) > (answer.choice ?? -1)))) {
        answers.set(key, other);
      }
    }
    const attempts = [...answers.values()];
    if (dynamic && shorter.attempts.some((item, i) => attemptKey(item) !== attemptKey(longer.attempts[i]))) {
      // Neither cursor describes both branches. Keep their history in a stable order.
      attempts.sort((a, b) => Number(a.retry) - Number(b.retry) || a.at - b.at || a.questionId.localeCompare(b.questionId));
    }
    const completion = (candidate.completion?.at ?? 0) > (current.completion?.at ?? 0) ? candidate.completion : current.completion;
    return { ...longer, attempts, completion };
  }

  /** @param {LiDRound[]} existing @param {LiDRound[]} incoming */
  function mergeRounds(existing, incoming) {
    const byRound = new Map(existing.map(round => [round.id, round]));
    for (const candidate of incoming) {
      const current = byRound.get(candidate.id);
      byRound.set(candidate.id, current ? mergeRound(current, candidate) : candidate);
    }
    const rounds = [...byRound.values()];
    return existing.length && incoming.length ? preserveLearnedAnswers(rounds, existing, incoming) : rounds;
  }

  /** @param {LiDRound[]} rounds @param {LiDRound[]} existing @param {LiDRound[]} incoming @returns {LiDRound[]} */
  function preserveLearnedAnswers(rounds, existing, incoming) {
    // Replaying an independent, older miss can turn earned credit into a first
    // correction. Persist that credit on the actual answer, never on a counter.
    const pending = progress({ rounds }).openErrors.filter(record => record.recovered);
    if (!pending.length) return rounds;
    const sources = [progress({ rounds: existing }), progress({ rounds: incoming })];
    /** @type {Map<string, number>} */
    const earned = new Map();
    for (const { question, lastMissAt } of pending) {
      for (const source of sources) {
        const record = source.perQuestion.get(question.id);
        if (source.learnedIds.has(question.id) && record.lastCorrectAt > lastMissAt) {
          earned.set(question.id, Math.max(earned.get(question.id) ?? 0, record.lastCorrectAt));
        }
      }
    }
    if (!earned.size) return rounds;
    return rounds.map(round => ({
      ...round,
      attempts: round.attempts.map(attempt =>
        attempt.correct && !attempt.retry && earned.get(attempt.questionId) === attempt.at
          && byId.get(attempt.questionId)?.revision === attempt.revision
          ? { ...attempt, learned: true } : attempt),
    }));
  }

  function readRounds(raw) {
    if (raw?.version !== 1 || !Array.isArray(raw.rounds)) return null;
    const records = raw.rounds.map(normalizeRound);
    return records.includes(null) ? null : mergeRounds([], records);
  }

  /** @param {unknown} raw @returns {string[]} */
  function readSavedQuestionIds(raw) {
    return Array.isArray(raw) ? [...new Set(raw.filter(validQuestionId))] : [];
  }

  /** @param {LiDData} data @param {string} questionId */
  function toggleSavedQuestion(data, questionId) {
    if (!byId.has(questionId)) return data;
    const saved = data.savedQuestionIds;
    return {
      ...data,
      savedQuestionIds: saved.includes(questionId) ? saved.filter(id => id !== questionId) : [questionId, ...saved],
    };
  }

  function readPractice(raw, rounds) {
    if (!raw || !canResume(raw.edition) || !Array.isArray(raw.items)
      || !validActiveIndex(raw.index, raw.items.length)) return null;
    const round = rounds.find(item => item.id === raw.id && !item.completion && item.mode !== 'exam');
    if (!round || raw.items.length > practiceLimits[round.mode]
      || round.attempts.length < raw.index || round.attempts.length > raw.index + 1) return null;
    const seen = new Set();
    const items = [];
    const isTopicRound = idsByTopic.has(round.mode);
    for (const [index, item] of raw.items.entries()) {
      if (!item || !byId.has(item.questionId) || typeof item.retry !== 'boolean') return null;
      if (isTopicRound && topicById.get(item.questionId) !== round.mode) return null;
      const key = attemptKey(item);
      if (seen.has(key) || (item.retry && !seen.has(item.questionId))) return null;
      const attempt = round.attempts[index];
      if (attempt && (attempt.questionId !== item.questionId || attempt.retry !== item.retry)) return null;
      seen.add(key);
      // Retain answered retries for history and remove pending retries from older rounds.
      if (attempt || !item.retry) items.push({ questionId: item.questionId, retry: item.retry });
    }
    return { id: raw.id, edition, index: Math.min(raw.index, items.length - 1), items };
  }

  function readExam(raw, rounds) {
    if (!raw || !canResume(raw.edition) || !validTimestamp(raw.deadline)
      || !Array.isArray(raw.questionIds) || !validExamIds(raw.questionIds)
      || !Array.isArray(raw.selections) || raw.selections.length !== examSize
      || !raw.selections.every(choice => choice === null || validChoice(choice))
      || !validActiveIndex(raw.index, examSize)) return null;
    if (!rounds.some(item => item.id === raw.id && !item.completion && item.mode === 'exam')) return null;
    return {
      id: raw.id, edition, index: raw.index, deadline: raw.deadline,
      questionIds: [...raw.questionIds], selections: [...raw.selections],
    };
  }

  function readData(raw, now = Date.now()) {
    const rounds = readRounds(raw);
    if (!rounds) return null;
    const rawParked = Array.isArray(raw.parkedPractices) ? raw.parkedPractices : [raw.pausedPractice];
    /** @type {Map<LiDMode, LiDPractice>} */
    const practices = new Map();
    for (const candidate of [raw.practice, ...rawParked]) {
      const practice = readPractice(candidate, rounds);
      if (!practice) continue;
      const { mode } = rounds.find(round => round.id === practice.id);
      const existing = practices.get(mode);
      // One copy may still show feedback while the other has already moved on.
      if (!existing || (existing.id === practice.id && practice.index > existing.index)) practices.set(mode, practice);
    }
    const [practice = null, ...parkedPractices] = practices.values();
    const exam = readExam(raw.exam, rounds);
    const activeIds = new Set([practice?.id, ...parkedPractices.map(item => item.id), exam?.id]);
    return refreshQueues({
      version: 1,
      rounds: rounds.filter(round => round.attempts.length || round.completion || activeIds.has(round.id)),
      practice,
      parkedPractices,
      exam,
      savedQuestionIds: readSavedQuestionIds(raw.savedQuestionIds),
    }, now);
  }

  function replaceRound(data, updated) {
    return data.rounds.map(round => round.id === updated.id ? updated : round);
  }

  function makeAttempt(questionId, choice, retry, now) {
    const question = byId.get(questionId);
    return {
      questionId, revision: question.revision, choice, correct: choice === question.answer,
      at: now, day: dateKey(now), retry,
    };
  }

  function addCalendarDays(day, offset) {
    const d = parseDateKey(day);
    d.setDate(d.getDate() + offset);
    return dateKey(d);
  }

  /** @param {LiDData} data @param {string} day @returns {{ date: string, usesDefaultPace: boolean } | null} */
  function completionEstimate(data, day = today()) {
    let firstDay = day;
    /** @type {Set<string>} */
    const answeredIds = new Set();

    for (const { attempts } of data.rounds) {
      for (const attempt of attempts) {
        const { day: answeredOn, questionId } = attempt;
        if (answeredOn > day || !byId.has(questionId)) continue;
        if (answeredOn < firstDay) firstDay = answeredOn;
        answeredIds.add(questionId);
      }
    }

    const remaining = questions.length - answeredIds.size;
    if (remaining === 0) return null;

    const usesDefaultPace = answeredIds.size === 0;
    // Date-only ISO values are parsed in UTC, so clock changes don't affect the day count.
    const calendarDays = (Date.parse(day) - Date.parse(firstDay)) / 86_400_000 + 1;
    const daysRemaining = usesDefaultPace
      ? Math.ceil(remaining / batchSize)
      : Math.ceil(remaining * calendarDays / answeredIds.size);
    return { date: addCalendarDays(day, daysRemaining), usesDefaultPace };
  }

  /** @param {Pick<LiDData, 'rounds'>} data */
  function progress(data, day = today()) {
    const perQuestion = new Map();
    const days = new Set();
    const entries = data.rounds.flatMap(round => round.attempts.map(attempt => ({ attempt, mode: round.mode })));
    entries.sort((a, b) => a.attempt.at - b.attempt.at);
    let firstPass = 0;
    let firstPassCorrect = 0;
    let todayCount = 0;

    for (const { attempt, mode } of entries) {
      days.add(attempt.day);
      if (attempt.day === day) todayCount++;
      if (mode !== 'exam' && !attempt.retry) {
        firstPass++;
        if (attempt.correct) firstPassCorrect++;
      }
      const question = byId.get(attempt.questionId);
      if (!question) continue;

      let record = perQuestion.get(question.id);
      if (!record) {
        record = {
          question, wrong: 0, open: false, due: day, step: -1,
          recovered: 0, lastMiss: null, lastMissAt: 0, lastCorrectAt: 0,
          lastAttempt: 0, current: false, revised: false, reviewedToday: false,
        };
        perQuestion.set(question.id, record);
      }
      if (!attempt.correct) {
        record.wrong++;
        record.lastMiss = attempt.day;
      }
      if (attempt.revision !== question.revision) {
        if (!record.current) record.revised = true;
        continue;
      }
      record.lastAttempt = attempt.at;
      if (attempt.correct && !attempt.retry) record.lastCorrectAt = attempt.at;
      record.current = true;
      record.revised = false;
      if (mode === 'errors' && attempt.day === day) record.reviewedToday = true;
      if (!attempt.correct) {
        record.lastMissAt = attempt.at;
        record.open = true;
        record.recovered = 0;
        record.step = 0;
        record.due = addCalendarDays(attempt.day, 1);
      } else if (!attempt.retry && record.open) {
        // New corrections require two study days. A merged answer may already have earned credit.
        const earned = attempt.learned && attempt.at > record.lastMissAt;
        if (!earned && record.recovered && attempt.day < record.due) continue;
        if (attempt.day === day) record.reviewedToday = true;
        record.recovered++;
        record.open = !earned && record.recovered < 2;
        record.step = record.recovered - 1;
        record.due = addCalendarDays(attempt.day, intervals[record.step]);
      } else if (!attempt.retry && (record.step < 0 || attempt.day >= record.due)) {
        record.step = Math.min(record.step + 1, intervals.length - 1);
        record.due = addCalendarDays(attempt.day, intervals[record.step]);
      }
    }

    const sortDue = (a, b) => a.due.localeCompare(b.due) || b.wrong - a.wrong || a.question.id.localeCompare(b.question.id);
    const records = [...perQuestion.values()];
    const learnedIds = new Set(records.filter(item => item.current && !item.open).map(item => item.question.id));
    const due = records.filter(item => !item.open && item.due <= day).sort(sortDue);
    const errors = records.filter(item => item.wrong).sort(
      (a, b) => Number(b.open) - Number(a.open) || b.wrong - a.wrong || sortDue(a, b),
    );
    // Cover untouched mistakes before repeating today's reviews. Rotate repeat batches by age.
    const openErrors = errors.filter(item => item.open).sort((a, b) =>
      Number(a.reviewedToday) - Number(b.reviewedToday)
      || (a.reviewedToday ? 0 : b.wrong - a.wrong)
      || a.lastAttempt - b.lastAttempt || a.question.id.localeCompare(b.question.id));
    return {
      perQuestion, learnedIds, due, errors, openErrors, todayCount, attempts: entries.length,
      days: days.size, completed: data.rounds.filter(round => round.completion).length,
      stateSeen: stateIds.filter(id => perQuestion.has(id)).length,
      firstPass, firstPassCorrect,
    };
  }

  /** @param {LiDData} data */
  function topicProgress(data, { perQuestion, learnedIds } = progress(data)) {
    return topics.map(topic => {
      const ids = idsByTopic.get(topic.mode);
      return {
        ...topic,
        total: ids.length,
        answered: ids.filter(id => perQuestion.has(id)).length,
        learned: ids.filter(id => learnedIds.has(id)).length,
        errors: ids.filter(id => perQuestion.get(id)?.open).length,
      };
    });
  }

  function shuffled(ids, random) {
    const result = [...ids];
    for (let index = result.length - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [result[index], result[other]] = [result[other], result[index]];
    }
    return result;
  }

  /** @param {ReturnType<typeof progress>} stats @returns {string[]} */
  function dailyIds(stats) {
    const unseen = questions.filter(question => !stats.perQuestion.has(question.id));
    if (unseen.length) return unseen.map(question => question.id);
    return stats.due.map(item => item.question.id);
  }

  /** Reconcile pending questions after other modes, imports or sync have added answers.
   * @param {LiDData} data @param {number} now @param {LiDMode} [changedMode] @returns {LiDData} */
  function refreshQueues(data, now, changedMode) {
    const daily = changedMode !== 'daily' && findPractice(data, 'daily');
    const errors = changedMode !== 'errors' && findPractice(data, 'errors');
    if (!daily && !errors) return data;
    const stats = progress(data, dateKey(now));
    if (daily) data = refreshQueue(data, daily, dailyIds(stats));
    if (errors) data = refreshQueue(data, errors, stats.openErrors.map(item => item.question.id));
    return data;
  }

  /** @param {LiDData} data @param {LiDRound} round @param {string[]} ids @returns {LiDData} */
  function refreshQueue(data, round, ids) {
    const active = data.practice?.id === round.id;
    const practice = active ? data.practice : data.parkedPractices.find(item => item.id === round.id);
    const count = round.attempts.length;
    const answered = practice.items.slice(0, count);
    const eligible = new Set(ids);
    for (const item of answered) eligible.delete(item.questionId);
    const pending = practice.items.slice(count).filter(item => eligible.has(item.questionId));
    // Keep result-specific mistake rounds limited to the questions from that result.
    const capacity = round.mode === 'errors' ? pending.length
      : Math.max(0, batchSize - answered.filter(item => !item.retry).length);
    if (pending.length + count === practice.items.length && pending.length <= capacity) return data;
    for (const item of pending) eligible.delete(item.questionId);
    const replacements = [...eligible].slice(0, Math.max(0, capacity - pending.length))
      .map(questionId => ({ questionId, retry: false }));
    const items = [...answered, ...pending.slice(0, capacity), ...replacements];
    if (practice.index >= items.length) {
      // There is no next question. Keep graded history without reopening the last answer.
      return stopPractice(data, round.id);
    }
    const updated = { ...practice, items };
    return active ? { ...data, practice: updated } : {
      ...data, parkedPractices: data.parkedPractices.map(item => item.id === round.id ? updated : item),
    };
  }

  function exerciseIds(mode, data, day) {
    if (mode === 'all') return questions.map(question => question.id);
    const topicIds = idsByTopic.get(mode);
    if (topicIds) return topicIds;
    const stats = progress(data, day);
    if (mode === 'errors') {
      return stats.openErrors.slice(0, batchSize).map(item => item.question.id);
    }
    return mode === 'daily' ? dailyIds(stats).slice(0, batchSize) : [];
  }

  /** @param {LiDData} data @param {LiDMode} mode @param {string} id @param {string[]} ids */
  function beginPractice(data, mode, id, ids) {
    if (!ids.length) return data;
    return {
      ...data, practice: { id, edition, index: 0, items: ids.map(questionId => ({ questionId, retry: false })) },
      parkedPractices: data.practice ? [...data.parkedPractices, data.practice] : data.parkedPractices,
      rounds: [...data.rounds, { id, mode, attempts: [], completion: null }],
    };
  }

  /** @param {LiDData} data @param {string} id */
  function resumePractice(data, id) {
    const practice = data.parkedPractices.find(item => item.id === id);
    if (!practice) return data;
    const parkedPractices = data.parkedPractices.filter(item => item.id !== id);
    if (data.practice) parkedPractices.push(data.practice);
    return { ...data, practice, parkedPractices };
  }

  /** @param {LiDData} data @param {LiDPracticeMode} mode */
  function findPractice(data, mode) {
    return data.rounds.find(round => round.mode === mode
      && (round.id === data.practice?.id || data.parkedPractices.some(item => item.id === round.id)));
  }

  /** @param {LiDRound | undefined} round */
  function isPastDaily(round, day = today()) {
    return round?.mode === 'daily' && round.attempts.length > 0 && round.attempts.every(item => item.day < day);
  }

  /** @param {LiDData} data @param {LiDPracticeMode} mode @param {string} id */
  function startPractice(data, mode, id, now = Date.now()) {
    if (!ready) return data;
    const round = findPractice(data, mode);
    const day = dateKey(now);
    if (!round || isPastDaily(round, day)) {
      // Keep prior answers, but don't reopen yesterday's feedback or shorten today's batch.
      const current = round ? stopPractice(data, round.id) : data;
      return beginPractice(current, mode, id, exerciseIds(mode, current, day));
    }
    const resumed = resumePractice(data, round.id);
    return mode === 'daily' ? refreshQueues(resumed, now) : resumed;
  }

  /** @param {LiDRound} round @param {LiDData} [data] @returns {string[]} */
  function missedQuestionIds(round, data) {
    const ids = new Set();
    for (const { questionId, correct, revision } of round.attempts) {
      if (!correct && byId.get(questionId)?.revision === revision) ids.add(questionId);
    }
    if (!data || !ids.size) return [...ids];
    const { perQuestion } = progress(data);
    return [...ids].filter(id => perQuestion.get(id)?.open);
  }

  /** @param {LiDData} data @param {string} roundId @param {string} id */
  function startMissedPractice(data, roundId, id) {
    if (!ready || findPractice(data, 'errors')) return data;
    const round = data.rounds.find(item => item.id === roundId && item.completion);
    return round ? beginPractice(data, 'errors', id, missedQuestionIds(round, data)) : data;
  }

  function checkPractice(data, id, index, choice, now = Date.now()) {
    const practice = data.practice;
    if (!practice || practice.id !== id || practice.index !== index || (choice !== null && !validChoice(choice))) return data;
    const round = data.rounds.find(item => item.id === id);
    if (round.attempts[index]) return data;
    const item = practice.items[index];
    const attempt = makeAttempt(item.questionId, choice, item.retry, now);
    const updated = {
      ...data,
      rounds: replaceRound(data, { ...round, attempts: [...round.attempts, attempt] }),
    };
    return refreshQueues(updated, now, round.mode);
  }

  function nextPractice(data, id, index, now = Date.now()) {
    const practice = data.practice;
    if (!practice || practice.id !== id || practice.index !== index) return data;
    const round = data.rounds.find(item => item.id === id);
    if (!round.attempts[index]) return data;
    if (index + 1 < practice.items.length) return { ...data, practice: { ...practice, index: index + 1 } };
    return {
      ...data, practice: data.parkedPractices.at(-1) ?? null, parkedPractices: data.parkedPractices.slice(0, -1),
      rounds: replaceRound(data, { ...round, completion: { at: now, reason: 'finished', unanswered: [] } }),
    };
  }

  function stopPractice(data, id) {
    const active = data.practice?.id === id;
    if (!active && !data.parkedPractices.some(item => item.id === id)) return data;
    return {
      ...data,
      practice: active ? data.parkedPractices.at(-1) ?? null : data.practice,
      parkedPractices: active ? data.parkedPractices.slice(0, -1) : data.parkedPractices.filter(item => item.id !== id),
      rounds: data.rounds.filter(round => round.id !== id || round.attempts.length),
    };
  }

  /** @param {string[]} pool @param {number} count @param {string[][]} previousExams @param {() => number} random */
  function drawExamQuestions(pool, count, previousExams, random) {
    const poolIds = new Set(pool);
    /** @type {Set<string>} */
    let used = new Set();
    for (const examIds of previousExams) {
      const selected = examIds.filter(id => poolIds.has(id));
      const repeated = selected.filter(id => used.has(id));
      for (const id of selected) used.add(id);
      // When one test finishes a pass, its repeat questions start the next pass.
      if (used.size === pool.length) used = new Set(repeated);
    }

    const lastExam = new Set(previousExams.at(-1));
    const priority = id => Number(used.has(id)) * 2 + Number(lastExam.has(id));
    const selected = shuffled(pool, random).sort((a, b) => priority(a) - priority(b)).slice(0, count);
    return shuffled(selected, random);
  }

  function startExam(data, id, now = Date.now(), random = Math.random) {
    if (!ready || data.exam) return data;
    const previousExams = data.rounds
      .filter(round => round.mode === 'exam' && round.completion)
      .sort((a, b) => a.completion.at - b.completion.at || a.id.localeCompare(b.id))
      .map(({ attempts, completion }) => completion.questionIds
        ?? [...attempts.map(item => item.questionId), ...completion.unanswered]);
    const questionIds = [
      ...drawExamQuestions(generalIds, examRules.general, previousExams, random),
      ...drawExamQuestions(stateIds, examRules.state, previousExams, random),
    ];
    return {
      ...data,
      exam: { id, edition, index: 0, deadline: now + examTime, questionIds, selections: questionIds.map(() => null) },
      rounds: [...data.rounds, { id, mode: 'exam', attempts: [], completion: null }],
    };
  }

  function finishExam(data, id, now = Date.now()) {
    const exam = data.exam;
    if (!exam || exam.id !== id) return data;
    const at = Math.min(exam.deadline, now);
    const attempts = [];
    const unanswered = [];
    exam.questionIds.forEach((questionId, index) => {
      const choice = exam.selections[index];
      if (choice === null) unanswered.push(questionId);
      else attempts.push(makeAttempt(questionId, choice, false, at));
    });
    const completion = {
      at, reason: now >= exam.deadline ? 'expired' : 'submitted', unanswered,
      questionIds: exam.questionIds, elapsedMs: Math.max(0, at - (exam.deadline - examTime)),
    };
    return refreshQueues({
      ...data, exam: null, rounds: replaceRound(data, { id, mode: 'exam', attempts, completion }),
    }, now);
  }

  function selectExam(data, id, index, choice, now = Date.now()) {
    const exam = data.exam;
    if (!exam || exam.id !== id) return data;
    if (now >= exam.deadline) return finishExam(data, id, now);
    if (exam.index !== index || (choice !== null && !validChoice(choice)) || exam.selections[index] === choice) return data;
    const selections = [...exam.selections];
    selections[index] = choice;
    return { ...data, exam: { ...exam, selections } };
  }

  function moveExam(data, id, index, now = Date.now()) {
    const exam = data.exam;
    if (!exam || exam.id !== id) return data;
    if (now >= exam.deadline) return finishExam(data, id, now);
    if (!validActiveIndex(index, examSize) || exam.index === index) return data;
    return { ...data, exam: { ...exam, index } };
  }

  function examResult(round) {
    const correct = round.attempts.filter(item => item.correct).length;
    return {
      correct, wrong: round.attempts.length - correct, unanswered: round.completion.unanswered.length,
      orientation: correct >= examRules.orientation, citizenship: correct >= examRules.citizenship,
    };
  }

  return {
    questions, byId, ready, blank, batchSize, examSize, examRules, progress, dailyIds, completionEstimate, topics, topicProgress,
    readData, readRounds, mergeRounds,
    readSavedQuestionIds, toggleSavedQuestion,
    startPractice, findPractice, isPastDaily, startMissedPractice, missedQuestionIds, checkPractice, nextPractice, stopPractice,
    startExam, selectExam, moveExam, finishExam, examResult,
  };
})();

const LiDStore = (() => {
  const key = 'dd_lid_v1';
  /** @type {LiDData} */
  let current = LiDLearning.blank();
  let storedValue;
  let invalidValue = null;
  let unsaved = false;
  let warning = '';
  let syncBase = null;

  function read() {
    if (unsaved) return current;
    try {
      const raw = localStorage.getItem(key);
      if (raw === storedValue) return current;
      invalidValue = raw;
      const parsed = raw === null ? LiDLearning.blank() : JSON.parse(raw);
      const state = LiDLearning.readData(parsed);
      if (!state) throw new TypeError('Unbekanntes Speicherformat');
      current = state;
      syncBase = parsed.syncBase ?? null;
      storedValue = raw;
      invalidValue = null;
      warning = '';
    } catch (error) {
      warning = 'Der Lernstand konnte nicht aus dem Browserspeicher geladen werden.';
    }
    return current;
  }

  function update(change, { synced } = {}) {
    const write = () => {
      const previous = read();
      const next = change(previous);
      const nextBase = synced ?? syncBase;
      if (next === previous && nextBase === syncBase && !unsaved) return next;
      current = next;
      unsaved = true;
      try {
        const json = JSON.stringify(nextBase ? { ...next, syncBase: nextBase } : next);
        if (invalidValue !== null) {
          localStorage.setItem(`${key}_recovery`, invalidValue);
          invalidValue = null;
        }
        localStorage.setItem(key, json);
        syncBase = nextBase;
        storedValue = json;
        unsaved = false;
        warning = '';
      } catch (error) {
        warning = 'Der Browser konnte den Lernstand nicht speichern. Lass diese Seite geöffnet, um in dieser Sitzung weiterzuüben.';
      }
      if (next !== previous) window.dispatchEvent?.(new Event(synced ? 'dd-lid-synced' : 'dd-lid-change'));
      return current;
    };
    if (!navigator.locks?.request) return Promise.resolve(write());
    let entered = false;
    return navigator.locks.request(key, () => {
      entered = true;
      return write();
    }).catch(error => {
      if (!entered && ['SecurityError', 'NotSupportedError'].includes(error.name)) return write();
      throw error;
    });
  }

  function backup() {
    return read();
  }

  /** @param {LiDExam | null} local @param {LiDExam | null} incoming */
  function sameExam(local, incoming) {
    return !!local && !!incoming && local.id === incoming.id && local.deadline === incoming.deadline
      && local.questionIds.every((id, i) => id === incoming.questionIds[i]);
  }

  /** @param {LiDExam | null} local @param {LiDExam | null} incoming @returns {LiDExam | null} */
  function restoreExam(local, incoming) {
    if (!local || !incoming) return local || incoming;
    if (!sameExam(local, incoming)) return local;
    return { ...local, selections: local.selections.map((choice, i) => choice ?? incoming.selections[i]) };
  }

  /** @param {Partial<LiDData> & {pausedPractice?: LiDPractice}} raw @param {(message: string) => void} [onPartial] */
  async function importBackup(raw, onPartial) {
    const imported = LiDLearning.readData(raw);
    if (!imported) return false;
    let restored = read();
    if (imported.rounds.length || imported.savedQuestionIds.length) {
      restored = await update(data => {
        const rounds = LiDLearning.mergeRounds(data.rounds, imported.rounds);
        const localExam = data.exam && rounds.some(round => round.id === data.exam.id && !round.completion)
          ? data.exam : null;
        return LiDLearning.readData({
          version: data.version,
          rounds,
          practice: data.practice,
          parkedPractices: [...data.parkedPractices, imported.practice, ...imported.parkedPractices],
          exam: restoreExam(localExam, imported.exam),
          savedQuestionIds: [...data.savedQuestionIds, ...imported.savedQuestionIds],
        });
      });
      if (unsaved) throw new Error(warning);
    }
    const notices = [];
    if (raw.exam && !sameExam(restored.exam, imported.exam)) {
      notices.push('Der laufende Probetest aus der Sicherung konnte nicht übernommen werden.');
    } else if (imported.exam?.selections.some((choice, i) => choice !== null && choice !== restored.exam?.selections[i])) {
      notices.push('Bei abweichenden Antworten im Probetest wurde deine Auswahl auf diesem Gerät beibehalten.');
    }
    const parked = Array.isArray(raw.parkedPractices) ? raw.parkedPractices : [raw.pausedPractice];
    const resumed = new Set([restored.practice?.id, ...restored.parkedPractices.map(item => item.id)]);
    if ([raw.practice, ...parked].some(item => item && (!item.id || !resumed.has(item.id)))) {
      notices.push('Nicht alle angefangenen Übungsrunden aus der Sicherung konnten übernommen werden.');
    }
    if (notices.length) onPartial?.(notices.join(' '));
    return true;
  }

  function baseline() {
    read();
    return syncBase;
  }

  return { key, read, update, backup, importBackup, sameExam, baseline, warning: () => warning };
})();
