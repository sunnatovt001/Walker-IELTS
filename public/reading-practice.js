// Private and repeatable. Do not create an official assignment attempt here.
const memoryDrafts = new Map();
const draftKey = (student, assignment, scope) => 'walker-reading-practice:v1:' +
  [student, assignment, scope].map(value => encodeURIComponent(String(value))).join(':');

function readDraft(key) {
  try {
    const saved = localStorage.getItem(key);
    if (saved) return JSON.parse(saved);
  } catch { /* Storage can be unavailable. */ }
  return memoryDrafts.get(key);
}

function writeDraft(key, draft) {
  memoryDrafts.set(key, draft);
  try { localStorage.setItem(key, JSON.stringify(draft)); } catch { /* Still available in this tab. */ }
}

export function bindReadingPractice({
  form, assignmentId, userId, scope = 'all', durationMs, answerCount, updateNumbers,
  score, onError, onCloseGuard
}) {
  const duration = Number.isFinite(durationMs) && durationMs > 0
    ? durationMs : (scope === 'all' ? 60 : 20) * 60 * 1000;
  const key = draftKey(userId, assignmentId, scope);
  const timerButton = form.querySelector('[data-reading-pause]');
  const clock = form.querySelector('[data-reading-time]');
  const status = form.querySelector('[data-reading-status]');
  const progress = form.querySelector('.cd-progress');
  const submit = form.querySelector('[type=submit]');
  const alert = form.querySelector('[role=alert]');
  const protectedAreas = form.querySelectorAll('.cd-jump,.cd-tools,.cd-navigation,.cd-part,.cd-highlight-palette');
  const dialog = form.closest('dialog');
  const active = () => form.isConnected && (!dialog || dialog.open);
  const readAnswers = () => {
    const data = new FormData(form);
    return Array.from({ length: answerCount }, (_, i) => String(data.get('cd-answer-' + i) || ''));
  };

  const previous = readDraft(key);
  let state = previous?.answers?.length === answerCount && previous.duration === duration ? previous : null;
  let busy = false;
  let interval;
  function remaining() {
    if (!state) return duration;
    return Math.max(0, Math.min(duration, state.paused ? state.remaining : state.deadline - Date.now()));
  }

  function updateProgress() {
    const answers = readAnswers();
    progress.textContent = answers.filter(answer => answer.trim()).length + ' / ' + answerCount + ' answered';
    updateNumbers(answers);
    return answers;
  }

  function restore(answers) {
    for (let i = 0; i < answerCount; i++) {
      const value = typeof answers[i] === 'string' ? answers[i] : '';
      for (const field of form.querySelectorAll('[name="cd-answer-' + i + '"]')) {
        if (field.type === 'radio') field.checked = field.value === value;
        else field.value = value;
      }
    }
    updateProgress();
  }

  function draw() {
    const left = remaining();
    const seconds = Math.ceil(left / 1000);
    clock.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    form.classList.toggle('cd-timer-idle', !state);
    form.classList.toggle('cd-timer-paused', Boolean(state?.paused && left && !state.result));
    const editable = Boolean(state && !state.paused && left && !state.result && !busy);
    for (const area of protectedAreas) area.inert = !editable;
    timerButton.textContent = !state ? 'Start practice' : state.result ? 'Practice again' : state.paused ? 'Resume' : 'Pause';
    timerButton.disabled = busy || Boolean(state && !left && !state.result);
    submit.disabled = !state || busy || Boolean(state.paused && left) || Boolean(state.result);
    submit.textContent = left ? 'Check practice answers' : 'Check saved answers';
    const message = !state ? 'Practice mode · Drafts are saved in this browser. Practice scores do not submit the assignment.'
      : state.result ? 'Practice score: ' + state.result.raw + ' / ' + state.result.total + ' · Not submitted to your class.'
      : !left ? 'Time is up. You can check your saved answers.'
      : state.paused ? 'Practice paused. Resume when you’re ready.'
      : busy ? 'Checking your practice answers…' : '';
    if (status.textContent !== message) status.textContent = message;
  }

  function start() {
    if (alert) alert.textContent = '';
    const answers = Array(answerCount).fill('');
    state = { duration, paused: false, deadline: Date.now() + duration, answers, result: null };
    restore(answers);
    writeDraft(key, state);
    draw();
  }

  if (state) restore(state.answers);
  timerButton.onclick = () => {
    if (busy) return;
    if (!state || state.result) return start();
    const left = remaining();
    if (!left) return;
    if (state.paused) {
      state.deadline = Date.now() + left;
      state.paused = false;
    } else {
      state.remaining = left;
      state.paused = true;
      const settings = form.querySelector('.cd-settings');
      if (settings) settings.open = false;
    }
    state.answers = readAnswers();
    writeDraft(key, state);
    draw();
  };

  form.addEventListener('input', event => {
    if (!String(event.target.name || '').startsWith('cd-answer-') || !state || state.paused ||
        !remaining() || state.result || busy) return;
    state.answers = updateProgress();
    writeDraft(key, state);
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !state || (state.paused && remaining()) || state.result) return;
    state.answers = updateProgress();
    if (alert) alert.textContent = '';
    busy = true;
    draw();
    try {
      const data = await score(state.answers);
      const total = data.total ?? data.questions ?? answerCount;
      if (!Number.isInteger(data.raw) || !Number.isInteger(total) || data.raw < 0 || data.raw > total || total !== answerCount) {
        throw new Error('Could not check these practice answers.');
      }
      state.result = { raw: data.raw, total };
      state.remaining = remaining();
      state.paused = true;
      writeDraft(key, state);
    } catch (error) {
      if (active()) onError?.(error);
    } finally {
      busy = false;
      if (active()) {
        draw();
        if (state.result) timerButton.focus({ preventScroll: true });
      }
    }
  });

  onCloseGuard?.(() => !busy);
  draw();
  interval = setInterval(() => {
    if (active()) draw();
    else clearInterval(interval);
  }, 250);
}
