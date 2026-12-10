const listeningMockDuration = 32 * 60 * 1000;
const readingMockDuration = 60 * 60 * 1000;
const questionHeading = /^questions?\s+(\d{1,2})(?:\s*(?:[-–—]|to)\s*(\d{1,2}))?\s*[:.]?$/i;
const partHeading = /^(?:listening\s+)?(?:part|section)\s+([1-4])(?:\s*[:.\-–—]\s*.*|\s+questions?\s+\d{1,2}.*)?$/i;
const passageHeading = /^(?:reading\s+)?passage\s+([1-3])(?:\s*[:.\-–—]\s*.*|\s+questions?\s+\d{1,2}.*)?$/i;
const numberedItem = /^(\d{1,2})[.)]\s+\S/;
const esc = text => String(text ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

export function listeningSections(assignment) {
  const count = Number(assignment.questions);
  if (!Number.isInteger(count) || count < 1 || count > 40) return [];
  const isReading = assignment.kind === 'Reading';
  const prompt = String(assignment.prompt ?? '');
  const lines = prompt.split(/\r?\n/);
  const parts = [];
  const ranges = [];
  for (const [line, value] of lines.entries()) {
    const part = (isReading ? passageHeading : partHeading).exec(value.trim());
    const range = questionHeading.exec(value.trim());
    if (part) parts.push({ line, number: Number(part[1]), first: Number(/\bquestions?\s+(\d{1,2})\b/i.exec(part[0])?.[1] || 0) });
    if (range) ranges.push({ line, first: Number(range[1]), last: Number(range[2] || range[1]) });
  }
  const intro = line => lines.slice(0, line).join('\n').trim();
  const withIntro = (line, stop) => [intro(line), lines.slice(line, stop).join('\n').trim()].filter(Boolean).join('\n\n');
  if (parts.length > 1 && parts.every(({ number }, i) => number === i + 1)) {
    const starts = parts.map(({ line, first }, i) => {
      if (first) return first;
      const stop = parts[i + 1]?.line ?? lines.length;
      const firstQuestion = lines.slice(line + 1, stop).reduce((value, text) => value || Number(
        questionHeading.exec(text.trim())?.[1] ?? numberedItem.exec(text.trim())?.[1] ?? 0), 0);
      return firstQuestion || (!isReading && parts.length === 4 && count === 40 ? i * 10 + 1 : i === 0 ? 1 : 0);
    });
    if (starts[0] === 1 && starts.every((start, i) => start <= count && (!i || start > starts[i - 1]))) {
      return parts.map(({ line, number }, i) => ({
        title: (isReading ? 'Passage ' : 'Part ') + number, start: starts[i] - 1, end: (starts[i + 1] ?? count + 1) - 1,
        prompt: i === 0 ? withIntro(line, parts[i + 1]?.line) : lines.slice(line, parts[i + 1]?.line).join('\n').trim()
      }));
    }
  }
  if (ranges.length > 1 && ranges.length <= 12 && ranges[0].first === 1 && ranges.at(-1).last === count &&
      ranges.every((range, i) => range.last >= range.first && (!i || range.first === ranges[i - 1].last + 1))) {
    const full = !isReading && ranges.length === 4 && count === 40 && ranges.every(range => range.last - range.first === 9);
    return ranges.map(({ line, first, last }, i) => ({
      title: full ? 'Part ' + (i + 1) : 'Questions ' + (first === last ? first : first + '–' + last),
      start: first - 1, end: last,
      prompt: i === 0 ? withIntro(line, ranges[i + 1]?.line) : lines.slice(line, ranges[i + 1]?.line).join('\n').trim()
    }));
  }
  // Some PDFs contain only an image, or the exported text has no reliable
  // section boundaries. Use the standard 40-question ranges, not guessed audio cues.
  if (!isReading && count === 40) return Array.from({ length: 4 }, (_, i) => ({
    title: 'Part ' + (i + 1), start: i * 10, end: (i + 1) * 10, prompt
  }));
  return [{ title: 'All questions', start: 0, end: count, prompt }];
}

// Verified placements for the scanned Listening Full question paper. Only geometry
// is stored here; the original PDF remains the sole source of question content.
const scannedListeningFull = {
  sha256: 'e2990c5fb0abd3b8c54a6a6496d62ab6472008f792b4121baffa5312bf573576',
  starts: [1, 2, 4, 6],
  partByPage: [1, 2, 2, 3, 3, 4],
  pages: [
    [[1,117,350,138],[2,243,401,137],[3,358,458,138],[4,225,510,140],[5,343,539,138],
     [6,421,568,140],[7,187,598,141],[8,197,655,139],[9,176,685,139],[10,219,715,139]],
    [[11,278,308,338],[12,402,431,460],[13,525,554,584],[14,648,678,707],[15,772,801,830]],
    [[16,410,663,112],[17,410,692,112],[18,410,721,112],[19,410,750,112],[20,410,779,112]],
    [[21,235,264,294],[22,358,388,417],[23,482,511,541],[24,605,635,664],[25,728,757,787],[26,851,881,910]],
    [[27,414,290,139],[28,535,382,140],[29,503,418,139],[30,298,501,140]],
    [[31,170,385,140],[32,413,478,141],[33,174,508,139],[34,466,572,139],[35,363,602,139],
     [36,536,666,140],[37,247,752,140],[38,331,846,140],[39,569,876,138],[40,560,925,139]]
  ]
};

async function listeningPaperLayout(doc, allowOverlay) {
  if (!allowOverlay || doc.numPages !== scannedListeningFull.pages.length || !globalThis.crypto?.subtle) return null;
  const bytes = await doc.getData();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  return hash === scannedListeningFull.sha256 ? scannedListeningFull : null;
}

function renderPaperFields(sheet, rows, page, answers) {
  const el = (tag, props = {}) => Object.assign(sheet.ownerDocument.createElement(tag), props);
  const place = (node, x, y, width, height) => {
    node.style.left = x / 814 * 100 + '%';
    node.style.top = y / 1150 * 100 + '%';
    node.style.width = width / 814 * 100 + '%';
    node.style.height = height / 1150 * 100 + '%';
  };
  for (const [number, a, b, c] of rows) {
    const field = answers.field(number);
    if (!field) continue;
    const update = value => {
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    if (page === 2 || page === 4) {
      for (const [index, center] of [a,b,c].entries()) {
        const letter = 'ABC'[index];
        const row = el('label', { className:'listening-paper-choice' });
        const radio = el('input', { type:'radio', name:'paper-q-' + number, value:letter, checked:field.value === letter });
        radio.setAttribute('aria-label', 'Answer ' + number + ' ' + letter);
        radio.dataset.paperQuestion = number;
        radio.onchange = () => { if (radio.checked) update(letter); };
        row.append(radio);
        place(row, 95, center - 12, 630, 25);
        sheet.append(row);
      }
    } else {
      let inline;
      if (page === 3) {
        inline = el('select');
        inline.append(el('option', { value:'', textContent:'—' }));
        for (const letter of 'ABCDEFGH') inline.append(el('option', { value:letter, textContent:letter }));
      } else {
        inline = el('input', { type:'text', autocomplete:'off', spellcheck:false, maxLength:500 });
        inline.onkeydown = event => { if (event.key === 'Enter') event.preventDefault(); };
      }
      inline.className = 'listening-paper-answer';
      inline.setAttribute('aria-label', 'Answer ' + number);
      inline.dataset.paperQuestion = number;
      inline.inputMode = 'text';
      inline.value = field.value;
      inline.oninput = () => update(inline.value);
      place(inline, a, b - 22, c, 25);
      sheet.append(inline);
    }
  }
}

function attachQuestionPdf(pane, pdfUrl, initiallySelected, ready, answers) {
  const find = selector => pane.querySelector(selector);
  const previous = find('[data-pdf-previous]');
  const next = find('[data-pdf-next]');
  const status = find('[data-pdf-status]');
  const pageText = find('[data-pdf-text]');
  const viewport = find('[data-pdf-viewport]');
  const anchors = new Map();
  const zoom = find('[data-pdf-zoom]');
  let task, doc, draw, layout, closed = false, request = 0, pageNumber = 1;
  const limits = () => layout && answers.singlePart
    ? [layout.starts[answers.singlePart - 1], (layout.starts[answers.singlePart] ?? doc.numPages + 1) - 1]
    : [1, doc.numPages];
  let chosen = initiallySelected, manual = false;

  function updateControls() {
    previous.disabled = !doc || pageNumber <= limits()[0];
    next.disabled = !doc || pageNumber >= limits()[1];
  }

  async function showPage(number) {
    if (closed || !doc) return;
    const revision = ++request;
    const [first, last] = limits();
    pageNumber = Math.max(first, Math.min(number, last));
    const target = pageNumber;
    draw?.cancel();
    viewport.setAttribute('aria-busy', 'true');
    status.textContent = 'Loading page ' + target + ' of ' + doc.numPages + '…';
    updateControls();
    try {
      const page = await doc.getPage(target);
      if (closed || revision !== request) return;
      const base = page.getViewport({ scale: 1 });
      const view = page.getViewport({ scale: Math.min(2.8, 1450 / base.width, 2300 / base.height) });
      const canvas = pane.ownerDocument.createElement('canvas');
      canvas.width = Math.ceil(view.width);
      canvas.height = Math.ceil(view.height);
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', 'Question PDF, page ' + target);
      draw = page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport: view });
      await draw.promise;
      if (closed || revision !== request) return;
      if (layout) {
        const sheet = pane.ownerDocument.createElement('div');
        sheet.className = 'listening-paper-sheet';
        sheet.append(canvas);
        renderPaperFields(sheet, layout.pages[target - 1], target, answers);
        viewport.replaceChildren(sheet);
        answers.onPagePart(layout.partByPage[target - 1]);
      } else viewport.replaceChildren(canvas);
      viewport.scrollTop = 0;
      status.textContent = 'Page ' + target + ' of ' + doc.numPages;
      pageText.textContent = '';
      void page.getTextContent().then(({ items }) => {
        if (!closed && revision === request) pageText.textContent = items.map(item => item.str ?? '').join(' ');
      }).catch(() => {});
    } catch {
      if (closed || revision !== request) return;
      viewport.replaceChildren();
      pageText.textContent = '';
      status.textContent = 'This page could not be displayed. Use Open PDF to read it.';
    } finally {
      if (!closed && revision === request) {
        viewport.removeAttribute('aria-busy');
        ready();
      }
    }
  }

  zoom.onclick = () => {
    const on = viewport.classList.toggle('listening-paper-zoomed');
    zoom.setAttribute('aria-pressed', String(on));
    zoom.textContent = on ? 'Fit page' : 'Zoom';
  };
  previous.onclick = () => { manual = true; void showPage(pageNumber - 1); };
  next.onclick = () => { manual = true; void showPage(pageNumber + 1); };
  void (async () => {
    try {
      const { getDocument } = await import('./vendor/pdfjs.mjs');
      if (closed) return;
      task = getDocument({ url: pdfUrl, isEvalSupported: false, useSystemFonts: true, verbosity: 0 });
      doc = await task.promise;
      if (closed) return;
      layout = await listeningPaperLayout(doc, answers.allowOverlay).catch(() => null);
      if (closed) return;
      if (layout) {
        layout.starts.forEach((number, i) => anchors.set(i + 1, number));
        await showPage(anchors.get(chosen) || 1);
        if (!closed && viewport.querySelector('.listening-paper-sheet')) {
          answers.onInlineReady();
          zoom.hidden = false;
        }
        return;
      }
      await showPage(1);
      // Only jump on explicit printed headings; scanned PDFs remain fully browsable.
      for (let n = 1; n <= Math.min(doc.numPages, 40) && !closed; n++) {
        const page = await doc.getPage(n);
        if (closed) break;
        const { items } = await page.getTextContent();
        const text = items.map(item => (item.str ?? '') + (item.hasEOL ? '\n' : ' ')).join('');
        for (const match of text.matchAll(/(?:^|\n)\s*(?:listening\s+)?(?:part|section|passage)\s*([1-4])\b/gi)) {
          const section = Number(match[1]);
          if (!anchors.has(section)) anchors.set(section, n);
        }
        if (!manual && anchors.has(chosen) && pageNumber !== anchors.get(chosen)) void showPage(anchors.get(chosen));
      }
    } catch {
      if (!closed && !doc) {
        viewport.removeAttribute('aria-busy');
        status.textContent = 'The question PDF did not load. Use Open PDF to read it.';
        ready();
      }
    }
  })();
  return {
    refresh() {
      for (const input of viewport.querySelectorAll('[data-paper-question]')) {
        const value = answers.field(Number(input.dataset.paperQuestion))?.value ?? '';
        if (input.type === 'radio') input.checked = input.value === value;
        else if (input.value !== value) input.value = value;
      }
    },
    part(number) {
      if (!number) return;
      chosen = number;
      manual = false;
      if (anchors.has(number) && pageNumber !== anchors.get(number)) void showPage(anchors.get(number));
    },
    close() {
      if (closed) return;
      closed = true;
      draw?.cancel();
      void task?.destroy().catch(() => {});
    }
  };
}

export function openListeningExam(assignment, {
  mode,
  section: selectedPart = null,
  userId,
  openModal,
  modal,
  api,
  onSubmitted,
  onPracticeComplete,
  setCloseGuard
}) {
  const count = Number(assignment.questions);
  const isReading = assignment.kind === 'Reading';
  const name = isReading ? 'Reading' : 'Listening';
  const sections = listeningSections(assignment);
  if (!sections.length || (mode !== 'practice' && mode !== 'mock')) {
    openModal(assignment.title, '<p class="notice">No ' + name + ' questions are available.</p>');
    return;
  }
  const selected = mode === 'practice' && Number.isInteger(selectedPart) ? sections[selectedPart] ?? null : null;
  const visibleSections = selected ? [selected] : sections;
  const endpoint = 'assignments/' + assignment.id;
  const audio = assignment.hasAudio ? '<audio data-listening-audio preload="metadata" src="/api/' + endpoint +
    '/audio"' + (mode === 'practice' ? ' controls' : '') + '></audio>' : '';
  const pdfUrl = '/api/' + endpoint + '/pdf';
  const pdf = assignment.hasPdf ? '<section class="listening-pdf" aria-label="Question paper" data-listening-pdf>' +
    '<div class="listening-pdf-toolbar"><strong>Question paper</strong><div class="listening-pdf-pages">' +
    '<button type="button" class="btn light" data-pdf-previous disabled aria-label="Previous PDF page">‹</button>' +
    '<span data-pdf-status role="status">Loading question PDF…</span>' +
    '<button type="button" class="btn light" data-pdf-next disabled aria-label="Next PDF page">›</button>' +
    '</div><button type="button" class="btn light" data-pdf-zoom aria-pressed="false" hidden>Zoom</button><a href="' + pdfUrl + '" target="_blank" rel="noopener">Open PDF ↗</a></div>' +
    '<div class="listening-pdf-viewport" data-pdf-viewport aria-busy="true"></div>' +
    '<p class="listening-pdf-text" data-pdf-text></p></section>' : '';
  const fields = part => Array.from({ length: part.end - part.start }, (_, index) => {
    const question = part.start + index + 1;
    return '<label class="listening-answer"><span aria-hidden="true">' + question +
      '</span><input data-listening-input="' + (question - 1) + '" aria-label="Answer ' + question +
      '" type="text" maxlength="500" autocomplete="off" spellcheck="false"></label>';
  }).join('');
  const content = '<form class="listening-test"><div class="listening-exam-bar"><div><strong>Walker IELTS</strong>' +
    '<span>' + name.toUpperCase() + ' · ' + (mode === 'mock' ? 'MOCK' : 'PRACTICE') + '</span></div>' +
    '<p class="listening-timer"><strong data-listening-clock>—</strong><span> remaining</span></p>' +
    '<button type="button" class="btn" data-listening-pause hidden>Pause timer</button></div>' +
    '<div class="listening-attention"><p data-listening-status role="status"></p>' +
    '<button type="button" class="btn accent" data-listening-start>Start ' + mode + '</button>' +
    '<button type="button" class="btn light" data-listening-play hidden>Play exam audio</button></div>' +
    '<div class="listening-running" data-listening-running hidden><div class="listening-materials">' +
    (mode === 'practice' ? audio : '<p data-listening-audio-status></p>' + audio) +
    (selected && assignment.hasAudio ? '<p class="help">This assignment has one recording. Use the player to find the audio for this part.</p>' : '') +
    '</div><nav class="listening-section-nav" aria-label="' + name + ' parts">' + visibleSections.map((part, i) =>
      '<button type="button" class="btn light" data-listening-part="' + i + '">' + esc(part.title) + '</button>').join('') +
    '</nav><div class="listening-workspace' + (pdf ? ' has-question-pdf' : '') + '">' + pdf +
    '<div class="listening-parts">' + visibleSections.map((part, i) => '<section data-listening-section="' + i +
      '" aria-label="' + esc(part.title) + '"' + (i ? ' hidden' : '') + '><h3>' + esc(part.title) +
      ' <small>Questions ' + (part.start + 1 === part.end ? part.end : (part.start + 1) + '–' + part.end) + '</small></h3>' +
      (pdf ? '' : part.prompt ? '<div class="listening-prompt">' + esc(part.prompt) + '</div>'
        : '<p class="help">Use the question material provided with this assignment.</p>') +
      '<div class="listening-answers">' + fields(part) + '</div></section>').join('') +
    '</div></div></div><div class="listening-exam-footer"><p data-listening-progress></p><p class="error" role="alert"></p>' +
    '<button class="btn accent" type="submit" data-listening-submit hidden>' +
      (mode === 'mock' ? 'Submit mock' : 'Finish practice') + '</button></div></form>';
  openModal(assignment.title, content, true);
  modal.classList.add('listening-exam');
  const form = modal.querySelector('.listening-test');
  const q = selector => form.querySelector(selector);
  const all = selector => [...form.querySelectorAll(selector)];
  const clock = q('[data-listening-clock]');
  const status = q('[data-listening-status]');
  const running = q('[data-listening-running]');
  const pause = q('[data-listening-pause]');
  const start = q('[data-listening-start]');
  const submit = q('[data-listening-submit]');
  const play = q('[data-listening-play]');
  const transport = q('[data-listening-audio]');
  const audioStatus = q('[data-listening-audio-status]');
  const alert = q('[role=alert]');
  const maxDuration = mode === 'practice' && selected && sections.length > 1
    ? (isReading ? 20 : 10) * 60 * 1000 : isReading ? readingMockDuration : listeningMockDuration;
  const total = selected ? selected.end - selected.start : count;
  const draftKey = mode === 'practice' && Number.isInteger(Number(userId)) && Number(userId) > 0
    ? 'walker-listening-practice:v1:' + [name, userId, assignment.id, selected?.start ?? 0, selected?.end ?? count].join(':') : null;
  let activePart = 0;
  let questionPdf, pdfReady = !pdf;
  let state = 'ready';
  let busy = mode === 'mock';
  let deadline;
  let remaining = maxDuration;
  let initialDuration = maxDuration;
  let pausedDuringAudio = false;
  let seekOffset = null;
  let furthestAudio = 0;
  let endedAudio = false;
  let lastSaved = Promise.resolve();
  let queuedAnswers;
  let saving = false;
  let expiredAutosubmit = false;
  let finishRetry = false;
  const active = () => modal.open && form.isConnected;
  const printedPart = () => Number(/^(?:Part|Passage) ([1-4])$/.exec(visibleSections[activePart].title)?.[1] || 0);
  const allFields = all('[data-listening-input]');
  const answerValues = () => {
    const value = Array(count).fill('');
    for (const input of allFields) value[Number(input.dataset.listeningInput)] = input.value;
    return value;
  };
  const filled = () => answerValues().filter(value => value.trim()).length;
  const remainingNow = () => state === 'running' ? Math.max(0, deadline - performance.now()) : remaining;
  const showError = error => { if (active()) alert.textContent = error.message; };
  function savePractice() {
    if (!draftKey || !['running', 'paused', 'expired'].includes(state)) return;
    const left = remainingNow();
    try {
      localStorage.setItem(draftKey, JSON.stringify({ count, duration: maxDuration, state,
        left, due: Date.now() + left, answers: answerValues() }));
    } catch { /* Practice remains available without browser storage. */ }
  }
  function restorePractice() {
    if (!draftKey) return;
    try {
      const cached = JSON.parse(localStorage.getItem(draftKey));
      if (cached?.count !== count || cached.duration !== maxDuration || cached.answers?.length !== count ||
          !['running', 'paused', 'expired'].includes(cached.state)) return;
      const left = cached.state === 'running' ? cached.due - Date.now() : cached.left;
      if (!Number.isFinite(left)) return;
      remaining = Math.max(0, Math.min(left, maxDuration));
      state = remaining > 0 ? cached.state : 'expired';
      deadline = performance.now() + remaining;
      for (const field of allFields) {
        const value = cached.answers[Number(field.dataset.listeningInput)];
        if (typeof value === 'string') field.value = value.slice(0, 500);
      }
    } catch { /* A missing or invalid draft starts fresh. */ }
  }
  function adoptAttempt(attempt) {
    initialDuration = attempt.duration ?? initialDuration;
    remaining = Math.max(0, attempt.remaining);
    deadline = performance.now() + remaining;
    state = remaining > 0 ? 'running' : 'expired';
    if (Array.isArray(attempt.answers)) {
      for (const field of allFields) field.value = attempt.answers[Number(field.dataset.listeningInput)] ?? '';
      questionPdf?.refresh();
    }
  }
  function selectPart(index, jump = true) {
    if (index < 0 || index >= visibleSections.length) return;
    activePart = index;
    for (const [i, tab] of all('[data-listening-part]').entries()) tab.setAttribute('aria-pressed', String(i === activePart));
    for (const [i, part] of all('[data-listening-section]').entries()) part.hidden = i !== activePart;
    if (jump) questionPdf?.part(printedPart());
    const partsPane = q('.listening-parts');
    if (partsPane) partsPane.scrollTop = 0;
  }
  all('[data-listening-part]').forEach((button, index) => { button.onclick = () => selectPart(index); });
  selectPart(0);
  function render() {
    if (!active()) return;
    if (state === 'running' && remainingNow() <= 0) {
      remaining = 0;
      state = 'expired';
      transport?.pause();
      savePractice();
    }
    const seconds = Math.ceil(remainingNow() / 1000);
    const display = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    if (clock.textContent !== display) clock.textContent = display;
    start.hidden = state !== 'ready';
    start.disabled = busy || !pdfReady;
    const startLabel = pdfReady ? 'Start ' + mode : 'Loading question PDF…';
    if (start.textContent !== startLabel) start.textContent = startLabel;
    pause.hidden = mode !== 'practice' || !['running', 'paused'].includes(state);
    pause.disabled = busy;
    pause.textContent = state === 'paused' ? 'Resume timer' : 'Pause timer';
    running.hidden = state === 'ready' || state === 'complete';
    running.inert = state !== 'running' || busy;
    if (state !== 'running') play.hidden = true;
    submit.hidden = !['running', 'expired'].includes(state);
    submit.disabled = busy;
    const progress = filled() + ' / ' + total + ' answered';
    if (q('[data-listening-progress]').textContent !== progress) q('[data-listening-progress]').textContent = progress;
    const message = state === 'ready' ? (mode === 'mock'
      ? 'The timer runs continuously.' + (transport ? ' The recording plays once, in order.' : '')
      : 'You can pause the timer at any time.' + (transport ? ' Audio playback can be replayed.' : '')) :
      state === 'paused' ? 'Practice paused. Resume to continue.' :
      state === 'expired' ? 'Time is up.' : '';
    if (status.textContent !== message) status.textContent = message;
    if (mode === 'mock' && state === 'expired' && !expiredAutosubmit && !busy && !finishRetry) {
      expiredAutosubmit = true;
      void finishTest();
    }
  }

  async function finishTest() {
    if (!active() || busy || !['running', 'expired'].includes(state)) return;
    busy = true;
    alert.textContent = '';
    render();
    try {
      await lastSaved;
      const answers = answerValues();
      if (mode === 'mock') {
        await api(endpoint + '/submit', { answers });
        state = 'complete';
        transport?.pause();
        if (active()) await onSubmitted?.();
      } else {
        const result = onPracticeComplete ? await onPracticeComplete(assignment, selected, answers) : null;
        if (draftKey) {
          try { localStorage.removeItem(draftKey); } catch { /* Storage is optional. */ }
        }
        transport?.pause();
        state = 'complete';
        setCloseGuard?.(null);
        if (active()) {
          openModal('Practice complete', '<div class="notice" role="status"><strong>' + (result
            ? esc(result.raw) + ' / ' + esc(result.total) + ' correct'
            : esc(filled()) + ' / ' + esc(total) + ' answered') +
            '</strong><p>This practice does not count as your scored Mock attempt.</p></div>');
        }
      }
    } catch (error) {
      finishRetry = true;
      showError(error);
    } finally {
      busy = false;
      render();
    }
  }

  function positionForExamAudio() {
    return Math.max(furthestAudio, (initialDuration - remainingNow()) / 1000);
  }
  async function startExamAudio() {
    if (!transport || mode !== 'mock' || state !== 'running' || endedAudio || !active()) return;
    play.hidden = true;
    if (transport.readyState < 1) {
      audioStatus.textContent = 'Loading exam audio…';
      await new Promise(resolve => {
        const done = () => { clearTimeout(timeout); transport.removeEventListener('loadedmetadata', done); transport.removeEventListener('error', done); resolve(); };
        const timeout = setTimeout(done, 5000);
        transport.addEventListener('loadedmetadata', done, { once: true });
        transport.addEventListener('error', done, { once: true });
      });
    }
    if (!active() || state !== 'running') return;
    const seekTo = positionForExamAudio();
    if (Number.isFinite(transport.duration) && seekTo >= transport.duration) {
      endedAudio = true;
      audioStatus.textContent = 'The recording has finished. You may continue reviewing your answers.';
      return;
    }
    if (transport.readyState >= 1 && Math.abs(transport.currentTime - seekTo) > 0.5) {
      seekOffset = seekTo;
      transport.currentTime = seekTo;
    }
    try {
      await transport.play();
      audioStatus.textContent = 'Exam recording playing. It will play once.';
    } catch {
      if (state !== 'running' || !active()) return;
      audioStatus.textContent = 'Your browser blocked playback. The timer is still running.';
      play.hidden = false;
    }
  }
  if (mode === 'mock' && transport) {
    transport.addEventListener('timeupdate', () => {
      if (!transport.seeking && !transport.paused) furthestAudio = Math.max(furthestAudio, transport.currentTime);
    });
    transport.addEventListener('seeking', () => {
      if (seekOffset !== null && Math.abs(transport.currentTime - seekOffset) < 0.1) return;
      const target = positionForExamAudio();
      if (Math.abs(transport.currentTime - target) <= 0.1) return;
      if (Number.isFinite(transport.duration) && target >= transport.duration) {
        endedAudio = true; transport.pause(); return;
      }
      seekOffset = target;
      transport.currentTime = target;
    });
    transport.addEventListener('seeked', () => { seekOffset = null; });
    transport.addEventListener('ratechange', () => {
      if (transport.playbackRate !== 1) transport.playbackRate = 1;
    });
    transport.addEventListener('ended', () => {
      endedAudio = true;
      play.hidden = true;
      audioStatus.textContent = 'The recording has finished. You may continue reviewing your answers.';
    });
    transport.addEventListener('pause', () => {
      if (active() && !transport.ended && !endedAudio && state === 'running') void startExamAudio();
    });
    play.onclick = () => { void startExamAudio(); };
  }

  start.onclick = async () => {
    if (busy || !pdfReady || state !== 'ready') return;
    busy = true;
    alert.textContent = '';
    render();
    try {
      if (mode === 'mock') {
        const attempt = await api(endpoint + '/timer', { action: 'start', mode: 'mock' });
        if (!active()) return;
        if (attempt.mode !== 'mock') throw new Error('This assignment already has a different active attempt.');
        adoptAttempt(attempt);
        void startExamAudio();
      } else {
        deadline = performance.now() + maxDuration;
        state = 'running';
        savePractice();
      }
    } catch (error) {
      showError(error);
    } finally {
      busy = false;
      render();
    }
  };
  pause.onclick = () => {
    if (mode !== 'practice' || busy) return;
    if (state === 'running') {
      remaining = remainingNow();
      pausedDuringAudio = Boolean(transport && !transport.paused);
      state = 'paused';
      transport?.pause();
    } else if (state === 'paused') {
      deadline = performance.now() + remaining;
      state = 'running';
      if (pausedDuringAudio) void transport?.play().catch(() => {});
    }
    savePractice();
    render();
  };
  form.addEventListener('input', event => {
    if (state !== 'running' || !event.target.matches('[data-listening-input]')) return;
    render();
    if (mode !== 'mock') { savePractice(); return; }
    queuedAnswers = answerValues();
    if (saving) return;
    saving = true;
    lastSaved = (async () => {
      while (queuedAnswers) {
        const answers = queuedAnswers;
        queuedAnswers = undefined;
        try {
          await api(endpoint + '/timer', { action: 'save', mode: 'mock', answers });
        } catch (error) {
          if (state === 'running') showError(error);
        }
      }
      saving = false;
    })();
  });
  form.onsubmit = event => {
    event.preventDefault();
    if (!active() || busy || !['running', 'expired'].includes(state)) return;
    if (mode === 'mock' && state === 'running' && !window.confirm('Submit this mock? Your score will be final.')) return;
    void finishTest();
  };
  setCloseGuard?.(() => state === 'ready' || state === 'complete' ||
    (!busy && window.confirm(mode === 'mock'
      ? 'The mock clock will continue.' + (transport ? ' Reopening will not restart the audio.' : '') + ' Leave the test?'
      : 'Leave this practice? Your answers are kept in this browser if local storage is available.')));
  let interval;
  function cleanup() {
    clearInterval(interval);
    transport?.pause();
    questionPdf?.close();
  }
  interval = setInterval(() => active() ? render() : cleanup(), 250);
  modal.addEventListener('close', cleanup, { once: true });
  restorePractice();
  if (pdf) questionPdf = attachQuestionPdf(q('[data-listening-pdf]'), pdfUrl,
    printedPart(), () => { pdfReady = true; render(); }, {
      allowOverlay: !isReading && count === 40,
      singlePart: selected ? printedPart() : null,
      field: number => allFields.find(field => Number(field.dataset.listeningInput) === number - 1),
      onPagePart: part => {
        const index = visibleSections.findIndex(section => section.title === 'Part ' + part);
        if (index >= 0 && index !== activePart) selectPart(index, false);
      },
      onInlineReady: () => q('.listening-workspace').classList.add('listening-inline-paper')
    });
  render();
  if (mode === 'mock') {
    void (async () => {
      try {
        const { attempt } = await api(endpoint + '/timer', { action: 'status', mode: 'mock' });
        if (attempt && active()) {
          if (attempt.mode !== 'mock') throw new Error('This assignment already has a different active attempt.');
          adoptAttempt(attempt);
          void startExamAudio();
        }
      } catch (error) {
        showError(error);
      } finally {
        busy = false;
        render();
      }
    })();
  }
}
