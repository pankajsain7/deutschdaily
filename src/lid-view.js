const LiDView = (() => {
  const { batchSize, examRules, examSize } = LiDLearning;
  const testDate = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  const estimateDate = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const chevron = '<path d="m9 6 6 6-6 6"/>';
  const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => escapes[char]);
  const svg = body => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true" focusable="false">${body}</svg>`;
  const checkIcon = svg('<polyline points="20 6 9 17 4 12"/>');
  const clockIcon = svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/>');
  const logo = `<svg class="lid-logo" viewBox="8 17 46 30" aria-hidden="true" focusable="false">
    <path d="M12 21v22h9M28.5 31v12M36 21h3a11 11 0 0 1 0 22h-3z" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="28.5" cy="21.5" r="3.4" fill="var(--lid-gold)"/>
  </svg>`;

  let root;
  let active = false;
  let screen = 'home';
  let resultId = null;
  let timer = null;
  let finishing = false;
  let pending = false;
  const englishKey = 'dd-lid-english';
  let showEnglish = false;
  try { showEnglish = localStorage.getItem(englishKey) === '1'; } catch {}
  const voiceKey = 'dd-lid-voice';
  let voiceEnabled = false;
  /** @type {string | null} */
  let spokenId = null;
  try { voiceEnabled = localStorage.getItem(voiceKey) === '1'; } catch {}

  const questionNumbers = new Map(LiDLearning.questions.map(({ id }, index) => [id, index + 1]));
  const promptCounts = new Map();
  for (const { prompt } of LiDLearning.questions) promptCounts.set(prompt, (promptCounts.get(prompt) ?? 0) + 1);
  const deferredSolution = '<p class="lid-sub">Lösung nach dem Probetest verfügbar.</p>';

  /** @param {LiDData} data @param {string} questionId */
  const inExam = (data, questionId) => data.exam?.questionIds.includes(questionId) ?? false;

  // A translation only counts while it was written for the current German wording.
  function english(question) {
    const text = typeof LID_ENGLISH === 'undefined' ? null : LID_ENGLISH[question.id];
    return text?.rev === question.revision ? text : null;
  }

  const englishLine = text => text ? `<small class="lid-en" lang="en">${escapeHtml(text)}</small>` : '';

  const englishButton = () => `<button type="button" class="lid-icon lid-en-toggle" data-lid-action="toggle-english" data-value=""
    aria-pressed="${showEnglish}" aria-label="Englische Übersetzung" title="Englische Übersetzung">EN</button>`;

  const voiceTitle = () => voiceEnabled ? 'Vorlesen ausschalten' : 'Fragen auf Deutsch vorlesen';
  const voiceButton = questionId => `<button type="button" class="lid-icon lid-voice-toggle" data-lid-action="toggle-voice" data-value="${questionId}"
    aria-pressed="${voiceEnabled}" aria-label="Fragen auf Deutsch vorlesen" title="${voiceTitle()}">
    ${svg('<path d="M11 4 5.5 9H2v6h3.5l5.5 5z"/><path class="lid-muted" d="m16 9 6 6m0-6-6 6"/><path class="lid-waves" d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>')}
  </button>`;

  /** @param {boolean} enabled */
  function setVoice(enabled) {
    voiceEnabled = enabled;
    try { localStorage.setItem(voiceKey, enabled ? '1' : '0'); } catch {}
    const toggle = root.querySelector('.lid-voice-toggle');
    if (toggle) {
      toggle.setAttribute('aria-pressed', String(enabled));
      toggle.title = voiceTitle();
    }
    const warning = root.querySelector('#lid-voice-warning');
    if (warning) warning.hidden = true;
    syncVoice();
  }

  /** @param {string} text */
  function readAloud(text) {
    if (!voiceEnabled || document.hidden) return;
    LiDVoice.play(text, message => {
      setVoice(false);
      const warning = root.querySelector('#lid-voice-warning');
      if (warning) {
        warning.textContent = message;
        warning.hidden = false;
      }
    });
  }

  function syncVoice() {
    const toggle = voiceEnabled && !document.hidden && root.querySelector('.lid-voice-toggle');
    const id = toggle ? toggle.dataset.value : null;
    // Grading, sync and other redraws can keep the same question on screen.
    if (id === spokenId) return;
    spokenId = id;
    const question = LiDLearning.byId.get(id);
    if (!question) return LiDVoice.stop();
    readAloud(question.prompt);
  }

  function newRoundId() {
    return crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function button(label, action, { primary = false, disabled = false, value = '' } = {}) {
    return `<button type="button" class="lid-button${primary ? ' lid-button-primary' : ''}" data-lid-action="${action}" data-value="${escapeHtml(value)}"${disabled ? ' disabled' : ''}>${escapeHtml(label)}</button>`;
  }

  const backButton = () => `<button type="button" class="lid-icon" data-lid-action="home" data-value="" aria-label="Zurück" title="Zurück">${svg('<path d="m15 6-6 6 6 6"/>')}</button>`;

  const bookmarkTitle = saved => saved ? 'Aus gespeicherten Fragen entfernen' : 'Frage speichern';

  /** @param {string} questionId @param {boolean} saved */
  function bookmarkButton(questionId, saved) {
    return `<button type="button" class="lid-bookmark" data-lid-action="toggle-bookmark" data-value="${questionId}"
      aria-label="Frage speichern" aria-pressed="${saved}" title="${bookmarkTitle(saved)}">
      ${svg('<path d="M6 4h12v16l-6-4-6 4z"/>')}
    </button>`;
  }

  const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  const bar = (value, max) => `<progress class="lid-coverage" value="${value}" max="${max}" aria-hidden="true"></progress>`;

  const icons = {
    exam: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/>',
    errors: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.5"/><path d="M3.5 3.5v5h5"/>',
    saved: '<path d="M6 4h12v16l-6-4-6 4z"/>',
    politics: '<path d="M4 9.5h16L12 4z"/><path d="M6.5 9.5V18M10 9.5V18M14 9.5V18M17.5 9.5V18M4 20.5h16"/>',
    history: '<path d="M3 5h5.5A3.5 3.5 0 0 1 12 8.5V20a2.5 2.5 0 0 0-2.5-2.5H3zM21 5h-5.5A3.5 3.5 0 0 0 12 8.5V20a2.5 2.5 0 0 1 2.5-2.5H21z"/>',
    society: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M17.5 14.5A6 6 0 0 1 21 20"/>',
    state: '<path d="M12 21s-7-6-7-11.5a7 7 0 0 1 14 0C19 15 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    all: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" stroke-width="2.5"/>',
  };

  /** @param {{ action: string, value?: string, label: string, note?: string, meta?: string | number, extra?: string, icon?: string }} row */
  function row({ action, value = '', label, note = '', meta = '', extra = '', icon = '' }) {
    return `<li><button type="button" class="lid-row" data-lid-action="${action}" data-value="${value}">
      ${icon && `<span class="lid-row-icon">${svg(icons[icon])}</span>`}
      <span class="lid-row-text"><strong>${escapeHtml(label)}</strong>${note && `<span class="lid-row-note">${escapeHtml(note)}</span>`}${extra}</span>
      ${meta === '' ? '' : `<span class="lid-row-meta">${escapeHtml(meta)}</span>`}
      ${svg(chevron)}
    </button></li>`;
  }

  /** @param {LiDData} data */
  function completedExams(data) {
    return data.rounds.filter(round => round.mode === 'exam' && round.completion)
      .sort((a, b) => b.completion.at - a.completion.at)
      .map(round => ({ round, report: LiDLearning.examResult(round) }));
  }

  const examStatus = report => report.citizenship ? 'Bestanden'
    : report.orientation ? 'Nur Orientierungskurs bestanden' : 'Nicht bestanden';

  function renderHome(data) {
    const stats = LiDLearning.progress(data);
    const total = LiDLearning.questions.length;
    const learned = stats.learnedIds.size;
    const unseen = total - stats.perQuestion.size;
    const completion = LiDLearning.completionEstimate(data);
    const errors = stats.openErrors.length;
    const saved = data.savedQuestionIds.length;
    const [last] = completedExams(data);
    const daily = LiDLearning.findPractice(data, 'daily');
    const batch = LiDLearning.dailyIds(stats).slice(0, batchSize);
    const reviews = batch.filter(id => stats.perQuestion.has(id)).length;
    const fresh = batch.length - reviews;
    const dailyNote = daily && !LiDLearning.isPastDaily(daily) ? `Fortsetzen · ${daily.attempts.length} beantwortet`
      : [reviews && plural(reviews, 'Wiederholung', 'Wiederholungen'), fresh && plural(fresh, 'neue Frage', 'neue Fragen')].filter(Boolean).join(' · ');

    return `
      <header class="lid-top">
        <h1 id="lid-heading" tabindex="-1">${logo}<span class="sr-only">LiD</span></h1>
        <button type="button" class="lid-icon lid-app-options" data-app-options aria-haspopup="dialog" aria-label="App und Sicherung" title="App und Sicherung">
          ${svg('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>')}
        </button>
      </header>
      <p class="lid-count"><strong>${learned}</strong> / ${total} gelernt</p>
      ${bar(learned, total)}
      <p class="lid-sub">${stats.perQuestion.size} bearbeitet · ${unseen} neu</p>
      ${completion ? `<p class="lid-sub">Alle ${total} Fragen voraussichtlich bis zum <time datetime="${completion.date}">${estimateDate.format(new Date(completion.date))}</time> bearbeitet${completion.usesDefaultPace ? ` (bei ${batchSize} Fragen pro Tag)` : ''}.</p>` : ''}
      <button type="button" class="lid-start" data-lid-action="start-practice" data-value="daily"${dailyNote ? '' : ' disabled'}>
        <strong>Tägliche Runde</strong>
        <span>${escapeHtml(dailyNote || 'Heute nichts fällig')}</span>
      </button>
      <ul class="lid-list">
        ${row({ label: 'Probetest', action: 'exam-intro', icon: 'exam', meta: data.exam ? 'läuft' : last ? `${last.report.correct}/${examSize}` : '' })}
        ${errors || LiDLearning.findPractice(data, 'errors') ? row({ label: 'Fehler üben', action: 'start-practice', value: 'errors', icon: 'errors', meta: errors || '' }) : ''}
        ${row({ label: 'Gespeichert', action: 'saved', icon: 'saved', meta: saved })}
      </ul>
      <h2>Themen</h2>
      <ul class="lid-list">
        ${row({ label: 'Alle Fragen', action: 'start-practice', value: 'all', icon: 'all', meta: `${learned}/${total}` })}
        ${LiDLearning.topicProgress(data, stats).map(({ mode, label, total: count, learned: topicLearned }) => row({
          label, action: 'start-practice', value: mode, icon: mode, meta: `${topicLearned}/${count}`, extra: bar(topicLearned, count),
        })).join('')}
      </ul>`;
  }

  /** @param {LiDData} data @param {typeof LiDLearning.questions[number]} question */
  function savedQuestion(data, question) {
    const number = promptCounts.get(question.prompt) > 1 ? `${questionNumbers.get(question.id)}. ` : '';
    const prompt = number + escapeHtml(question.prompt);
    const content = inExam(data, question.id)
      ? `<div><p class="lid-prompt">${prompt}</p>${deferredSolution}</div>`
      : `<details>
          <summary>${prompt}${englishLine(english(question)?.q)}</summary>
          ${figures(question)}
          ${options(question, null, 'checked')}
        </details>`;
    return `<li class="lid-bookmark-row">${content}${bookmarkButton(question.id, true)}</li>`;
  }

  /** @param {LiDData} data */
  function renderSaved(data) {
    const questions = data.savedQuestionIds.map(id => LiDLearning.byId.get(id)).filter(Boolean);
    const canTranslate = questions.some(question => !inExam(data, question.id) && english(question));
    return `
      <div class="lid-bar">${backButton()}${canTranslate ? englishButton() : ''}</div>
      <h1 id="lid-heading" tabindex="-1">Gespeichert</h1>
      ${questions.length ? `<ul class="lid-saved-list">${questions.map(question => savedQuestion(data, question)).join('')}</ul>`
        : '<p class="lid-sub">Keine gespeicherten Fragen. Tippe bei einer Frage oben rechts auf das Lesezeichen, um sie hier abzulegen.</p>'}`;
  }

  function figures(question) {
    if (!question.figures?.length) return '';
    const numbered = question.figures.length > 1;
    return `<div class="lid-figures${numbered ? ' lid-figures-numbered' : ''}">${question.figures.map((figure, index) => {
      const src = `src/assets/lid/${figure.file}`;
      return `<figure>
        <a href="${src}" target="_blank" rel="noopener" aria-label="${numbered ? `Bild ${index + 1} vergrößern: ` : 'Abbildung vergrößern: '}${escapeHtml(figure.alt)}">
          <img src="${src}" alt="${escapeHtml(figure.alt)}" decoding="async">
        </a>
        ${numbered ? `<figcaption>Bild ${index + 1}</figcaption>` : ''}
      </figure>`;
    }).join('')}</div>`;
  }

  /** @param {string} label @param {'' | 'correct' | 'wrong'} state */
  function checkedOption(label, state, en = '') {
    const mark = state === 'correct' ? `${checkIcon}<span class="sr-only">Richtige Antwort</span>`
      : state === 'wrong' ? `${svg('<path d="M6 6l12 12M18 6 6 18"/>')}<span class="sr-only">Deine Antwort</span>` : '';
    return `<div class="lid-option${state && ` lid-option-${state}`}"><span>${escapeHtml(label)}${englishLine(en)}</span>${mark}</div>`;
  }

  /** @param {'practice' | 'checked' | 'exam'} mode */
  function options(question, choice, mode) {
    const en = mode === 'exam' ? null : english(question)?.o;
    return `<div class="lid-options">${question.options.map((label, index) => {
      const translation = en?.[index] === label ? '' : en?.[index];
      if (mode === 'practice') return `<button type="submit" class="lid-option" name="lid-choice" value="${index}"><span>${escapeHtml(label)}${englishLine(translation)}</span></button>`;
      if (mode === 'exam') return `<label class="lid-option">
        <input type="radio" name="lid-choice" value="${index}"${index === choice ? ' checked' : ''}>
        <span>${escapeHtml(label)}</span>
      </label>`;
      return checkedOption(label, index === question.answer ? 'correct' : index === choice ? 'wrong' : '', translation);
    }).join('')}</div>`;
  }

  /** @param {'practice' | 'checked' | 'exam'} mode */
  function questionContent(question, choice = null, mode = 'exam') {
    return `<fieldset class="lid-question-fieldset">
      <legend id="lid-heading" tabindex="-1"><span class="lid-step lid-catalog-id">${questionNumbers.get(question.id)}</span>
        ${escapeHtml(question.prompt)}${mode === 'exam' ? '' : englishLine(english(question)?.q)}</legend>
      ${figures(question)}
      ${options(question, choice, mode)}
    </fieldset>`;
  }

  function practiceFeedback(answer, data) {
    if (!answer) return '';
    const label = answer.choice === null ? 'Lösung angezeigt' : answer.correct ? 'Richtig' : 'Falsch';
    const record = LiDLearning.progress(data).perQuestion.get(answer.questionId);
    const note = !record?.open ? '' : record.recovered
      ? 'An einem weiteren Tag richtig beantworten, dann zählt die Frage als gelernt.'
      : 'Unter „Fehler üben“ an zwei verschiedenen Tagen richtig beantworten.';
    return `<p id="lid-feedback" class="${note ? 'lid-sub' : 'sr-only'}"><strong>${label}</strong>${note ? ' · ' + note : ''}</p>
      <button type="button" class="lid-button lid-button-primary" data-lid-action="next-practice" data-value="" aria-describedby="lid-feedback">Weiter</button>`;
  }

  function renderPractice(data) {
    const { id, index, items } = data.practice;
    if (inExam(data, items[index].questionId)) {
      return `
        <div class="lid-bar">${backButton()}</div>
        <h1 id="lid-heading" tabindex="-1">Diese Frage gehört zum laufenden Probetest.</h1>
        <p class="lid-sub">Nach dem Test kannst du hier weiterüben.</p>
        <div class="lid-actions">${button('Probetest fortsetzen', 'resume-exam', { primary: true })}</div>`;
    }
    const round = data.rounds.find(item => item.id === id);
    const question = LiDLearning.byId.get(items[index].questionId);
    const answer = round.attempts[index];
    return `
      <div class="lid-bar">
        ${backButton()}
        ${bar(index + (answer ? 1 : 0), items.length)}
        <span class="lid-step">${index + 1}/${items.length}</span>
        ${voiceButton(question.id)}
        ${english(question) ? englishButton() : ''}
        ${bookmarkButton(question.id, data.savedQuestionIds.includes(question.id))}
      </div>
      <form class="lid-exercise-form" data-lid-round="${id}" data-index="${index}" data-question-id="${question.id}">
        ${questionContent(question, answer?.choice, answer ? 'checked' : 'practice')}
        ${practiceFeedback(answer, data)}
      </form>`;
  }

  function formatClock(seconds) {
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }

  const secondsLeft = deadline => Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  const countAnswers = exam => exam.selections.filter(choice => choice !== null).length;
  const answerCountText = exam => `${countAnswers(exam)}/${examSize} beantwortet`;

  /** @param {LiDData} data */
  function renderExamIntro(data) {
    const exams = completedExams(data);
    return `
      <div class="lid-bar">${backButton()}</div>
      <h1 id="lid-heading" tabindex="-1">Probetest</h1>
      <p class="lid-sub">${examSize} Fragen · ${examRules.minutes} Minuten · Orientierungskurs ab ${examRules.orientation} · Einbürgerung ab ${examRules.citizenship}</p>
      <div class="lid-actions">
        ${data.exam ? button(`Fortsetzen · ${answerCountText(data.exam)}`, 'resume-exam', { primary: true })
          : button('Starten', 'start-exam', { primary: true })}
      </div>
      ${exams.length ? `<ol class="lid-list">${exams.map(({ round, report }) => row({
        label: testDate.format(new Date(round.completion.at)), action: 'show-result', value: round.id,
        note: examStatus(report), meta: `${report.correct}/${examSize}`,
      })).join('')}</ol>` : ''}`;
  }

  function renderExam({ exam, savedQuestionIds }) {
    const question = LiDLearning.byId.get(exam.questionIds[exam.index]);
    const remaining = secondsLeft(exam.deadline);
    const last = exam.index === examSize - 1;
    return `
      <div class="lid-exam" data-lid-round="${exam.id}" data-index="${exam.index}">
        <header class="lid-bar lid-exam-toolbar">
          ${backButton()}
          <span class="lid-step">${exam.index + 1}/${examSize}</span>
          <span class="lid-time${remaining <= 300 ? ' lid-time-urgent' : ''}" role="timer" aria-live="off" aria-label="Verbleibende Zeit">
            <span aria-hidden="true">${clockIcon}</span><span id="lid-timer">${formatClock(remaining)}</span>
          </span>
          ${voiceButton(question.id)}
          ${bookmarkButton(question.id, savedQuestionIds.includes(question.id))}
        </header>
        ${questionContent(question, exam.selections[exam.index])}
        <div class="lid-exam-nav">
          ${button('Zurück', 'move-exam', { value: exam.index - 1, disabled: exam.index === 0 })}
          ${last ? '' : button('Weiter', 'move-exam', { primary: true, value: exam.index + 1 })}
        </div>
        <nav class="lid-exam-navigator" aria-label="Aufgabenübersicht">
          <p id="lid-exam-count" class="lid-sub" role="status">${answerCountText(exam)}</p>
          <div class="lid-exam-grid">${exam.selections.map((choice, index) => `
            <button type="button" class="lid-exam-number${choice !== null ? ' lid-number-answered' : ''}" data-lid-action="move-exam" data-value="${index}"
              aria-label="Aufgabe ${index + 1}, ${choice !== null ? 'beantwortet' : 'offen'}"${exam.index === index ? ' aria-current="step"' : ''}>${index + 1}</button>`).join('')}</div>
        </nav>
        <div class="lid-actions">
          ${button('Abgeben', 'ask-exam', { primary: last })}
          <div class="lid-confirm" id="lid-confirm" hidden>
            <p id="lid-confirm-text" tabindex="-1"></p>
            ${button('Jetzt abgeben', 'finish-exam', { primary: true })}
            ${button('Weiter bearbeiten', 'cancel-exam')}
          </div>
        </div>
      </div>`;
  }

  /** @param {LiDRound} round @param {LiDData} data */
  function corrections(round, data) {
    const items = [...round.attempts.filter(item => !item.correct),
      ...round.completion.unanswered.map(questionId => ({ questionId, choice: null }))];
    if (!items.length) return '';
    const positions = new Map(round.completion.questionIds?.map((id, index) => [id, index + 1]));
    items.sort((a, b) => (positions.get(a.questionId) ?? 0) - (positions.get(b.questionId) ?? 0));
    return `<ul class="lid-saved-list" aria-label="Fehler">${items.map(item => {
      const question = LiDLearning.byId.get(item.questionId);
      if (!question) return '';
      const position = positions.get(item.questionId);
      const old = item.revision && item.revision !== question.revision;
      const solution = inExam(data, item.questionId) ? deferredSolution : `
        ${old ? '<p class="lid-sub">Frage seitdem geändert.</p>' : figures(question)}
        <div class="lid-options">
          ${old || item.choice === null ? '' : checkedOption(question.options[item.choice], 'wrong')}
          ${checkedOption(question.options[question.answer], 'correct')}
        </div>`;
      return `<li class="lid-bookmark-row">
        <div>
          <p class="lid-prompt">${position ? `${position}. ` : ''}${escapeHtml(question.prompt)}</p>
          ${solution}
        </div>
        ${bookmarkButton(question.id, data.savedQuestionIds.includes(question.id))}
      </li>`;
    }).join('')}</ul>`;
  }

  function renderResult(round, data) {
    const report = round.mode === 'exam' ? LiDLearning.examResult(round) : null;
    const first = round.attempts.filter(item => !item.retry);
    const missed = LiDLearning.missedQuestionIds(round, data).length;
    const { elapsedMs } = round.completion;
    return `
      <h1 id="lid-heading" class="lid-score" tabindex="-1">${report ? report.correct : first.filter(item => item.correct).length}<span>/${report ? examSize : first.length}</span><span class="sr-only"> richtig</span></h1>
      ${report ? `<p class="lid-sub">${examStatus(report)}${elapsedMs === undefined ? '' : ` · ${formatClock(Math.ceil(elapsedMs / 1000))} Min.`}</p>` : ''}
      <div class="lid-actions">
        ${!missed ? '' : LiDLearning.findPractice(data, 'errors') ? button('Fehler üben', 'start-practice', { primary: true, value: 'errors' })
          : button(`Fehler üben (${missed})`, 'review-result', { primary: true, value: round.id })}
        ${button('Fertig', 'home', { primary: !missed })}
      </div>
      ${report ? corrections(round, data) : ''}`;
  }

  function paint(focus = '') {
    if (!active) return;
    const data = LiDStore.read();
    const warning = LiDStore.warning();
    let content;
    if (!LiDLearning.ready) content = '<h1 id="lid-heading" tabindex="-1">LiD</h1><p>Der Fragenkatalog konnte nicht geladen werden.</p>';
    else if (screen === 'practice' && data.practice) content = renderPractice(data);
    else if (screen === 'exam' && data.exam) content = renderExam(data);
    else if (screen === 'exam-intro') content = renderExamIntro(data);
    else if (screen === 'saved') content = renderSaved(data);
    else {
      const result = screen === 'result' && data.rounds.find(round => round.id === resultId && round.completion);
      content = result ? renderResult(result, data) : renderHome(data);
    }
    root.innerHTML = `<div class="lid${showEnglish ? ' lid-show-en' : ''}">
      ${warning ? `<p class="lid-warning" role="status">${escapeHtml(warning)}</p>` : ''}
      <p id="lid-action-error" class="lid-warning" role="alert" hidden></p>
      <p id="lid-voice-warning" class="lid-warning" role="status" hidden></p>
      ${content}
    </div>`;
    syncTimer(data.exam);
    syncVoice();
    if (focus) root.querySelector(focus)?.focus();
  }

  function showError(message) {
    const element = root?.querySelector('#lid-action-error');
    if (!active || !element) return;
    element.textContent = message;
    element.hidden = false;
    element.scrollIntoView({ block: 'nearest' });
  }

  function display(next, id = null, focus = '#lid-heading') {
    screen = next;
    resultId = id;
    if (focus === '#lid-heading') window.scrollTo(0, 0);
    paint(focus);
  }

  async function finishExam(id, timed = false) {
    if (finishing) return;
    finishing = true;
    try {
      const data = await LiDStore.update(current => LiDLearning.finishExam(current, id));
      if (data.rounds.some(round => round.id === id && round.completion)) {
        if (screen === 'exam' || (timed && screen === 'home')) display('result', id);
        else if (screen !== 'practice' || root.querySelector('[data-lid-action="resume-exam"]')) paint();
      }
    } finally {
      finishing = false;
    }
  }

  function tick() {
    if (!active) return;
    const { exam } = LiDStore.read();
    if (!exam) return syncTimer(null);
    const clock = root.querySelector('#lid-timer');
    if (clock) {
      const remaining = secondsLeft(exam.deadline);
      clock.textContent = formatClock(remaining);
      clock.parentElement.classList.toggle('lid-time-urgent', remaining <= 300);
    }
    if (Date.now() >= exam.deadline) {
      void finishExam(exam.id, true).catch(() => showError('Der Probetest konnte nicht ausgewertet werden. Versuche es erneut.'));
    }
  }

  function syncTimer(exam) {
    if (!exam || !active) {
      clearInterval(timer);
      timer = null;
      return;
    }
    if (!timer) timer = setInterval(tick, 1000);
    if (Date.now() >= exam.deadline) queueMicrotask(tick);
  }

  function toggleExamConfirmation(show) {
    root.querySelector('#lid-confirm').hidden = !show;
    root.querySelector('.lid-question-fieldset').disabled = show;
    root.querySelector('.lid-exam-navigator').inert = show;
  }

  async function storeExamAnswer(id, index, choice, selectedAt = Date.now()) {
    const { exam } = await LiDStore.update(current => LiDLearning.selectExam(current, id, index, choice, selectedAt));
    if (!active || screen !== 'exam') return;
    if (!exam) return display('result', id);
    if (exam.id !== id || exam.index !== index) return;
    const selected = exam.selections[index] !== null;
    const count = root.querySelector('#lid-exam-count');
    if (count) count.textContent = answerCountText(exam);
    const item = root.querySelector(`.lid-exam-number[data-value="${index}"]`);
    if (item) {
      item.classList.toggle('lid-number-answered', selected);
      item.setAttribute('aria-label', `Aufgabe ${index + 1}, ${selected ? 'beantwortet' : 'offen'}`);
    }
    if (LiDStore.warning()) showError(LiDStore.warning());
  }

  async function action(event) {
    const trigger = event.target.closest('[data-lid-action]');
    if (!active || !trigger || trigger.disabled || pending) return;
    const { lidAction, value } = trigger.dataset;
    const owner = trigger.closest('[data-lid-round]');
    const id = owner?.dataset.lidRound;
    const index = Number(owner?.dataset.index);

    pending = true;
    try {
      if (lidAction === 'home') display('home');
      else if (lidAction === 'saved') display('saved');
      else if (lidAction === 'toggle-voice') setVoice(!voiceEnabled);
      else if (lidAction === 'toggle-english') {
        showEnglish = !showEnglish;
        try { localStorage.setItem(englishKey, showEnglish ? '1' : '0'); } catch {}
        root.querySelector('.lid').classList.toggle('lid-show-en', showEnglish);
        trigger.setAttribute('aria-pressed', String(showEnglish));
      }
      else if (lidAction === 'toggle-bookmark') {
        const data = await LiDStore.update(current => LiDLearning.toggleSavedQuestion(current, value));
        const saved = data.savedQuestionIds.includes(value);
        const row = screen === 'saved' && !saved ? trigger.closest('.lid-bookmark-row') : null;
        if (row) {
          const neighbor = (row.nextElementSibling || row.previousElementSibling)?.querySelector('.lid-bookmark');
          row.remove();
          if (neighbor) {
            neighbor.focus();
            if (!root.querySelector('summary .lid-en')) root.querySelector('.lid-en-toggle')?.remove();
          } else paint('#lid-heading');
        } else {
          trigger.setAttribute('aria-pressed', String(saved));
          trigger.title = bookmarkTitle(saved);
        }
        if (LiDStore.warning()) showError(LiDStore.warning());
      } else if (lidAction === 'start-practice') {
        const data = await LiDStore.update(current => LiDLearning.startPractice(current, value, newRoundId()));
        display(LiDLearning.findPractice(data, value) ? 'practice' : 'home');
      } else if (lidAction === 'review-result') {
        const reviewId = newRoundId();
        const data = await LiDStore.update(current => LiDLearning.startMissedPractice(current, value, reviewId));
        if (data.practice?.id === reviewId) display('practice');
        else display('result', value);
      } else if (lidAction === 'next-practice') {
        const data = await LiDStore.update(current => LiDLearning.nextPractice(current, id, index));
        if (data.practice?.id === id) display('practice');
        else if (data.rounds.some(round => round.id === id && round.completion)) display('result', id);
        else display('home');
      } else if (lidAction === 'exam-intro') display('exam-intro');
      else if (lidAction === 'start-exam') {
        const data = await LiDStore.update(current => LiDLearning.startExam(current, newRoundId()));
        display(data.exam ? 'exam' : 'home');
      } else if (lidAction === 'resume-exam') display('exam');
      else if (lidAction === 'move-exam') {
        const data = await LiDStore.update(current => LiDLearning.moveExam(current, id, Number(value)));
        display(data.exam ? 'exam' : 'result', id);
      } else if (lidAction === 'ask-exam') {
        const exam = LiDStore.read().exam;
        if (!exam || Date.now() >= exam.deadline) await finishExam(id);
        else {
          const blanks = examSize - countAnswers(exam);
          const prompt = root.querySelector('#lid-confirm-text');
          prompt.textContent = blanks
            ? `${blanks} ${blanks === 1 ? 'Aufgabe ist' : 'Aufgaben sind'} noch offen. Probetest jetzt abgeben?`
            : 'Möchtest du den Probetest jetzt abgeben?';
          toggleExamConfirmation(true);
          prompt.focus();
        }
      } else if (lidAction === 'cancel-exam') {
        toggleExamConfirmation(false);
        root.querySelector('[data-lid-action="ask-exam"]')?.focus();
      } else if (lidAction === 'finish-exam') await finishExam(id);
      else if (lidAction === 'show-result') display('result', value);
    } catch (error) {
      showError('Die Aktion konnte nicht ausgeführt werden. Versuche es erneut.');
    } finally {
      pending = false;
    }
  }

  async function submit(event) {
    const form = event.target;
    if (!active || !form.matches('.lid-exercise-form')) return;
    event.preventDefault();
    const choice = event.submitter;
    if (choice?.name !== 'lid-choice' || pending) return;
    pending = true;
    try {
      const index = Number(form.dataset.index);
      const selected = Number(choice.value);
      let accepted = false;
      const data = await LiDStore.update(current => {
        const item = current.practice?.items[index];
        // A sync or another tab can replace a pending question at the same index.
        if (!item || item.questionId !== form.dataset.questionId || inExam(current, item.questionId)) return current;
        const updated = LiDLearning.checkPractice(current, form.dataset.lidRound, index, selected);
        accepted = updated !== current;
        return updated;
      });
      if (screen !== 'practice') return;
      if (!data.practice) return display('home');
      paint();
      const question = LiDLearning.byId.get(form.dataset.questionId);
      if (accepted && question?.id === spokenId) {
        readAloud(question.options[question.answer]);
      }
      const next = root.querySelector('[data-lid-action="next-practice"]');
      next?.focus({ preventScroll: true });
      // Show both when they fit. On shorter screens the correction takes priority.
      next?.scrollIntoView({ block: 'nearest' });
      root.querySelector('.lid-option-correct')?.scrollIntoView({ block: 'nearest' });
    } catch (error) {
      showError('Die Antwort konnte nicht verarbeitet werden. Versuche es erneut.');
    } finally {
      pending = false;
    }
  }

  async function change(event) {
    if (!active || screen !== 'exam') return;
    const target = event.target;
    if (target.name !== 'lid-choice' || !target.checked) return;
    const owner = target.closest('[data-lid-round]');
    if (!owner) return;
    try {
      await storeExamAnswer(owner.dataset.lidRound, Number(owner.dataset.index), Number(target.value));
    } catch (error) {
      showError('Die Antwort konnte nicht gespeichert werden. Versuche es erneut.');
    }
  }

  function mount(element) {
    root = element;
    root.addEventListener('click', action);
    root.addEventListener('submit', submit);
    root.addEventListener('change', change);
    active = true;
    screen = 'home';
    const { exam } = LiDStore.read();
    // Restore and grade an expired test even when the tab was closed at the deadline.
    if (exam && Date.now() >= exam.deadline) {
      void finishExam(exam.id, true).catch(() => showError('Der Probetest konnte nicht ausgewertet werden.'));
    }
    paint('#lid-heading');
  }

  function refreshProgress() {
    if (!active) return;
    const state = LiDStore.read();
    if (screen === 'exam' && !state.exam) {
      const last = state.rounds.filter(round => round.mode === 'exam' && round.completion)
        .sort((a, b) => b.completion.at - a.completion.at)[0];
      display(last ? 'result' : 'home', last?.id);
    } else paint();
  }
  window.addEventListener('storage', event => {
    if (event.key === LiDStore.key) refreshProgress();
  });
  window.addEventListener('dd-lid-synced', refreshProgress);
  document.addEventListener('visibilitychange', () => {
    if (!active) return;
    if (document.hidden) return LiDVoice.stop();
    tick();
    if (screen === 'home') paint();
  });

  return { mount, refresh: refreshProgress };
})();
