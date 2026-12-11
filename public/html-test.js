// Read the document as inert template content. Never mount imported elements in the page.
const numberId = /^(?:q(?:uestion)?|answer)?[-_ ]?(\d{1,2})$/i;
const keyHeading = /^(?:answer\s*keys?|(?:correct\s+)?answers)\s*:?$/i;
const keyRow = /^(?:Q(?:uestion)?\s*)?(\d{1,2})\s*(?:[.):=-]\s*|\s+)(.+)$/i;
const blockTags = new Set('address article aside blockquote caption dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr label li main ol p pre section table tr ul'.split(' '));

function questionNumber(el) {
  for (let node = el; node; node = node.parentElement) {
    for (const attr of ['data-question-number', 'data-question', 'data-number', 'name', 'id']) {
      const match = numberId.exec(node.getAttribute(attr) || '');
      if (match) return Number(match[1]);
    }
  }
  return null;
}

// Accept only literal arrays/maps of answer strings. Do not evaluate JavaScript.
function scriptKey(script) {
  const raw = script.textContent.trim();
  if (script.type === 'application/json') {
    try {
      const data = JSON.parse(raw);
      const named = data?.answerKey ?? data?.correctAnswers ?? data?.answers;
      if (named !== undefined) return named;
      if (/^(?:answer[-_]?key|correct[-_]?answers|answers)$/i.test(script.id)) return data;
    } catch { /* Unreadable keys can be supplied by the admin. */ }
    return null;
  }
  const declaration = /(?:^|[;\n])\s*(?:(?:const|let|var)\s+|window\.)(?:correctAnswers|answerKey|answers)\s*=\s*/m.exec(raw);
  if (!declaration) return null;
  const start = declaration.index + declaration[0].length;
  const open = raw[start];
  if (open !== '[' && open !== '{') return null;
  const tokens = [];
  const token = /\s*(?:(["'])(?:\\.|(?!\1)[^\\])*?\1|\d+|q\d+|[\[\]{},:])/iy;
  let depth = 0;
  token.lastIndex = start;
  for (let n = 0; n < 2000; n++) {
    const match = token.exec(raw);
    if (!match) return null;
    const value = match[0].trim();
    if (value === '[' || value === '{') depth++;
    if (value === ']' || value === '}') depth--;
    if (value.startsWith("'")) {
      const inner = value.slice(1, -1);
      if (/\\[^'\\]/.test(inner)) return null;
      tokens.push(JSON.stringify(inner.replace(/\\(['\\])/g, '$1')));
    } else if (/^(?:\d+|q\d+)$/i.test(value) && /^\s*:/.test(raw.slice(token.lastIndex, token.lastIndex + 64))) {
      tokens.push(JSON.stringify(value));
    } else tokens.push(value);
    if (depth === 0) {
      if (!/^\s*(?:;|$|\n)/.test(raw.slice(token.lastIndex))) return null;
      try { return JSON.parse(tokens.join('').replace(/,(?=[}\]])/g, '')); } catch { return null; }
    }
  }
  return null;
}

function textLines(root, numberBlanks = false) {
  const pieces = [];
  function walk(node) {
    if (node.nodeType === 3) { pieces.push(node.textContent.replace(/\s+/g, ' ')); return; }
    const tag = node.localName;
    if (tag === 'br') { pieces.push('\n'); return; }
    const block = blockTags.has(tag);
    if (block) pieces.push('\n');
    if (tag === 'li' && node.parentElement?.localName === 'ol') {
      pieces.push((node.dataset.importNumber || node.value || 1) + '. ');
    }
    if (tag === 'input' && !['radio', 'checkbox'].includes(node.type) || tag === 'textarea') {
      const number = numberBlanks ? questionNumber(node) : null;
      pieces.push(number ? ' [' + number + '] ____ ' : ' ____ ');
    }
    else for (const child of node.childNodes) walk(child);
    if (block) pieces.push('\n');
    else if (tag === 'td' || tag === 'th' || tag === 'option') pieces.push(' ');
  }
  walk(root);
  return pieces.join('').split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

// Standard, non-CDI HTML can use printed "Reading Passage 1" and
// "Questions 1–13" headings. Do not guess missing or overlapping ranges.
function standardReadingSections(lines, count) {
  const passage = /^(?:reading\s+)?passage\s+([123])(?:\s*[:.\-–—]\s*(.*))?$/i;
  const questions = /^Questions?\s+(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?\s*[:.]?$/i;
  const marks = lines.flatMap((line, i) => {
    const match = passage.exec(line);
    return match ? [{ i, number: Number(match[1]), title: match[2] }] : [];
  });
  if (!marks.length || !marks.every((mark, i) => mark.number === i + 1)) return null;
  const sections = [];
  let expected = 1;
  for (const [index, mark] of marks.entries()) {
    const material = lines.slice(mark.i + 1, marks[index + 1]?.i);
    const ranges = material.flatMap((line, i) => {
      const match = questions.exec(line);
      return match ? [{ i, first: Number(match[1]), last: Number(match[2] || match[1]) }] : [];
    });
    if (!ranges.length || ranges.length > 15) return null;
    const paragraphs = material.slice(0, ranges[0].i);
    const possibleTitle = paragraphs[0] || '';
    const title = mark.title || (paragraphs.length > 1 && possibleTitle.length <= 115 && !/[.!?]$/.test(possibleTitle)
      ? paragraphs.shift() : 'Reading Passage ' + mark.number);
    if (!paragraphs.length || title.length > 180) return null;
    const groups = [];
    for (const [position, range] of ranges.entries()) {
      if (range.first !== expected || range.last < range.first || range.last > 40) return null;
      const text = material.slice(range.i, ranges[position + 1]?.i).join('\n');
      if (!text.trim() || text.length > 18000) return null;
      let choices = [];
      if (/^TRUE\b/im.test(text) && /^FALSE\b/im.test(text)) choices = ['TRUE', 'FALSE', 'NOT GIVEN'];
      else if (/^YES\b/im.test(text) && /^NO\b/im.test(text)) choices = ['YES', 'NO', 'NOT GIVEN'];
      else {
        const letters = /\bA\s*[-–—]\s*([B-K])\b/.exec(text);
        if (letters) choices = 'ABCDEFGHIJK'.slice(0, letters[1].charCodeAt(0) - 64).split('');
        else if (/\bA,\s*B,?\s*C(?:,?\s+or)?\s*,?\s*D\b/i.test(text)) choices = ['A', 'B', 'C', 'D'];
      }
      const numbers = Array.from({ length: range.last - range.first + 1 }, (_, n) => range.first + n);
      groups.push({ text, numbers, choices, unordered: /choose\s+(?:TWO|THREE|FOUR)\s+letters/i.test(text) && numbers.length > 1 });
      expected = range.last + 1;
    }
    sections.push({ title, passage: paragraphs.join('\n\n'), groups });
  }
  if (count > expected - 1) return null;
  return { sections, count: expected - 1 };
}

// Standalone CDI exports hold their passages, numbered groups, and answer key in
// data JSON. Project just that data into inert text, never mount the exported UI.
function declarativeCdi(data, title) {
  if (!Array.isArray(data?.parts) || data.parts.length !== 3 ||
      !data.key || typeof data.key !== 'object' || Array.isArray(data.key)) return null;

  const fragments = [];
  const sections = [];
  const seen = new Set();
  function plain(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    template.content.querySelectorAll('script,style,title,meta,link,base,iframe,object,embed,template,noscript,svg,canvas,button,nav,[hidden],[aria-hidden="true"]').forEach(node => node.remove());
    return textLines(template.content).join('\n').replace(/\{\{(\d{1,2})\}\}/g, '[$1] ____');
  }
  for (const [index, part] of data.parts.entries()) {
    if (typeof part?.title !== 'string' || typeof part.passageHtml !== 'string' || !Array.isArray(part.groups) || !part.groups.length || part.groups.length > 40) return null;
    const section = { title: part.title.trim().slice(0, 180), passage: plain(part.passageHtml), groups: [] };
    if (!section.title || !section.passage || part.groups.length > 15) return null;
    fragments.push('Passage ' + (index + 1) + ': ' + section.title, section.passage);
    sections.push(section);
    for (const group of part.groups) {
      if (!Number.isInteger(group?.start) || !Number.isInteger(group?.end) ||
          group.start < 1 || group.end > 40 || group.end < group.start || typeof group.html !== 'string') return null;
      for (let number = group.start; number <= group.end; number++) {
        if (seen.has(number)) return null;
        seen.add(number);
      }
      const label = group.start === group.end ? 'Question ' + group.start : 'Questions ' + group.start + '–' + group.end;
      const text = label + '\n' + plain(group.html);
      const choices = Array.isArray(group.options) && group.options.length <= 20 &&
        group.options.every(option => typeof option === 'string' && option.trim() && option.trim().length <= 60)
        ? group.options.map(option => option.trim()) : [];
      const numbers = Array.from({length: group.end - group.start + 1}, (_, n) => group.start + n);
      fragments.push(text);
      if (choices.length) fragments.push('Options: ' + choices.join(' / '));
      section.groups.push({text, numbers, choices, unordered: group.kind === 'multi'});
    }
  }
  if (!seen.size || Math.max(...seen) !== seen.size) return null;
  const prompt = fragments.filter(Boolean).join('\n\n').trim();
  if (!prompt || prompt.length > 40000) throw new Error('Upload HTML with readable test content of up to 40,000 characters.');
  const keys = Array.from({ length: seen.size }, (_, index) => {
    const value = data.key[index + 1];
    const entries = Array.isArray(value) ? value : [value];
    if (!entries.every(entry => typeof entry === 'string' || typeof entry === 'number')) return '';
    const answer = entries.map(entry => String(entry).trim()).filter(Boolean).join(' | ');
    return answer.length > 500 || /[\r\n]/.test(answer) ? '' : answer;
  });
  return { title, prompt, keys, sections };
}


// Some offline exam exports store structured questions in a JSON-compatible
// JS declaration, with gap prompts in literal HTML templates. Read only the
// data; never evaluate or mount the supplied scripts.
function offlineReadingCdi(root) {
  const scripts = [...root.querySelectorAll('script:not([src])')].map(node => node.textContent);
  const declarations = scripts.flatMap(source =>
    [...source.matchAll(/^[ \t]*(?:const|let|var)\s+testData\s*=\s*(?=\{)/gm)]
      .map(match => ({ source, start: match.index + match[0].length })));
  if (declarations.length !== 1) return null;
  const { source, start } = declarations[0];
  let depth = 0, quoted = false, escaped = false, end = start;
  for (; end < source.length; end++) {
    const char = source[end];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) break;
  }
  if (!/^\s*;/.test(source.slice(end + 1))) return null;
  let data;
  try { data = JSON.parse(source.slice(start, end + 1)); } catch { return null; }
  if (!Array.isArray(data?.parts) || data.parts.length !== 3 ||
      !data.parts.every(part => typeof part?.passage?.content === 'string' &&
        typeof part.passage.title === 'string' && Array.isArray(part.questions) && part.questions.length)) return null;
  const error = () => new Error('This offline HTML has questions the importer could not read safely. Upload a structured CDI HTML export.');
  const markup = scripts.flatMap(script => [...script.matchAll(/\.innerHTML\s*=\s*\x60([\s\S]{1,24000}?)\r?\n[ \t]*\x60;/g)]
    .map(match => {
      const html = match[1].trim();
      const range = /^<h[1-6]\b[^>]*>\s*Questions?\s+(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?\s*<\/h[1-6]>/i.exec(html);
      return range ? { first: Number(range[1]), last: Number(range[2] || range[1]), body: html.slice(range[0].length) } : null;
    }).filter(Boolean));
  const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const optionsOf = q => {
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 20 ||
        !q.options.every(o => typeof o?.value === 'string' && /^[A-Z]$/.test(o.value) &&
          typeof o.label === 'string' && o.label.trim()) ||
        new Set(q.options.map(o => o.value)).size !== q.options.length) throw error();
    return q.options;
  };
  const key = Object.create(null);
  const parts = [];
  let next = 1;
  for (const part of data.parts) {
    const groups = [];
    const runs = [];
    for (const q of part.questions) {
      if (q?.id !== next || ++next > 41 || !['GAP_FILL', 'TRUE_FALSE_NOT_GIVEN',
        'YES_NO_NOT_GIVEN', 'MATCHING', 'MULTIPLE_CHOICE'].includes(q.type)) throw error();
      if (q.type !== 'GAP_FILL' && (typeof q.text !== 'string' || !q.text.trim())) throw error();
      if (runs.at(-1)?.[0].type === q.type) runs.at(-1).push(q);
      else runs.push([q]);
      key[q.id] = q.correctAnswer;
    }
    for (const run of runs) {
      const first = run[0].id, last = run.at(-1).id, type = run[0].type;
      const templates = markup.filter(m => m.first === first && m.last === last);
      if (type === 'GAP_FILL') {
        const exact = templates.flatMap(({ body }) => {
          if (body.includes('${')) return [];
          const seen = [];
          const html = body.replace(/<span\b[^>]*\bdata-question=["'](\d{1,2})["'][^>]*>\s*<\/span>/gi, (_, number) => {
            seen.push(Number(number));
            return '{{' + number + '}}';
          });
          return seen.length === run.length && seen.every((n, i) => n === run[i].id) ? [html] : [];
        });
        if (exact.length !== 1) throw error();
        groups.push({ start: first, end: last, html: exact[0] });
        continue;
      }
      const intro = templates.length === 1 ? templates[0].body.split('${')[0] : '';
      const row = q => '<p>' + q.id + '. ' + esc(q.text) + '</p>';
      const choices = type === 'TRUE_FALSE_NOT_GIVEN' ? ['TRUE', 'FALSE', 'NOT GIVEN'] :
        type === 'YES_NO_NOT_GIVEN' ? ['YES', 'NO', 'NOT GIVEN'] : optionsOf(run[0]).map(o => o.value);
      const optionList = (options, punctuation = '. ') => options.map(o =>
        '<p>' + esc(o.value) + punctuation + esc(o.label) + '</p>').join('');
      if (type === 'MATCHING') {
        const signature = q => JSON.stringify(optionsOf(q).map(({ value, label }) => [value, label]));
        if (run.some(q => signature(q) !== signature(run[0]))) throw error();
      }
      if (type === 'MULTIPLE_CHOICE' && run.some(q =>
        optionsOf(q).map(o => o.value).join('') !== choices.join(''))) throw error();
      const html = intro + (type === 'MATCHING' ? optionList(optionsOf(run[0]), ' ') : '') +
        run.map(q => row(q) + (type === 'MULTIPLE_CHOICE' ? optionList(optionsOf(q)) : '')).join('');
      groups.push({ start: first, end: last, html, options: choices });
    }
    const passageHtml = [part.passage.intro, part.passage.content].filter(v => typeof v === 'string' && v.trim())
      .flatMap(text => text.split(/\r?\n\s*\r?\n/)).map(text => '<p>' + text + '</p>').join('');
    parts.push({ title: part.passage.title, passageHtml, groups });
  }
  return { parts, key };
}

export function parseHtmlTest(source) {
  if (typeof source !== 'string' || !source.trim() || source.length > 2 * 1024 * 1024) {
    throw new Error('Choose a non-empty HTML test up to 2 MB.');
  }
  const template = document.createElement('template');
  template.innerHTML = source;
  const root = template.content;
  if (root.querySelector('meta[http-equiv="refresh" i]')) {
    throw new Error('This HTML redirects to another page. Upload the file containing the passages and questions.');
  }
  const title = (root.querySelector('title')?.textContent || root.querySelector('h1')?.textContent || '').trim().slice(0, 180);
  const cdiScript = root.querySelector('script#testData[type="application/json"]');
  let declarative;
  if (cdiScript) {
    try { declarative = JSON.parse(cdiScript.textContent); } catch { /* Try the other supported HTML formats. */ }
  }
  const cdi = declarativeCdi(declarative, title) ?? declarativeCdi(offlineReadingCdi(root), title);
  if (cdi) return cdi;
  const candidates = new Map();
  let count = 0;
  function record(number, value) {
    if (!Number.isInteger(number) || number < 1 || number > 40) return;
    count = Math.max(count, number);
    const options = Array.isArray(value) ? value : [value];
    if (!options.every(option => typeof option === 'string' || typeof option === 'number')) return;
    const answer = options.map(option => String(option).trim()).filter(Boolean).join(' | ');
    if (!answer || answer.length > 500 || /[\r\n]/.test(answer)) return;
    const previous = candidates.get(number);
    candidates.set(number, previous === undefined || previous.toLowerCase() === answer.toLowerCase() ? answer : '');
  }
  for (const script of root.querySelectorAll('script')) {
    const data = scriptKey(script);
    if (Array.isArray(data)) data.forEach((value, index) => record(index + 1, value));
    else if (data && typeof data === 'object') for (const [name, value] of Object.entries(data)) {
      const id = numberId.exec(name);
      if (id) record(Number(id[1]), value);
    }
  }
  for (const el of root.querySelectorAll('[data-answer],[data-correct-answer],input,select,textarea')) {
    const number = questionNumber(el);
    if (number) record(number, el.getAttribute('data-answer') ?? el.getAttribute('data-correct-answer'));
  }
  root.querySelectorAll('script,style,title,meta,link,base,iframe,object,embed,template,noscript,svg,canvas,button,nav,[hidden],[aria-hidden="true"],input[type="hidden"],input[type="submit"]').forEach(el => el.remove());
  for (const el of root.querySelectorAll('[style]')) if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(el.getAttribute('style'))) el.remove();
  for (const list of root.querySelectorAll('ol')) {
    let n = list.start || 1;
    for (const li of list.children) if (li.localName === 'li') {
      if (li.hasAttribute('value')) n = li.value;
      li.dataset.importNumber = String(n++);
    }
  }
  function readKeyLines(lines) {
    for (const line of lines) {
      const match = keyRow.exec(line);
      if (match) record(Number(match[1]), match[2]);
    }
  }
  for (const key of root.querySelectorAll('#answer-key,.answer-key,#answerKey,.answerKey,[data-answer-key]')) {
    readKeyLines(textLines(key));
    key.remove();
  }
  const lines = textLines(root);
  const heading = lines.findIndex(line => keyHeading.test(line));
  if (heading !== -1) {
    readKeyLines(lines.slice(heading + 1));
    lines.length = heading;
  }
  for (const line of lines) {
    const number = /^(?:Question\s+|Q\s*)?(\d{1,2})[.)\s:]\s*\S/i.exec(line);
    if (number && Number(number[1]) <= 40) count = Math.max(count, Number(number[1]));
  }
  const prompt = lines.join('\n').trim();
  if (!prompt || prompt.length > 40000) throw new Error('Upload HTML with readable test content of up to 40,000 characters.');
  const structuredLines = textLines(root, true);
  const answerHeading = structuredLines.findIndex(line => keyHeading.test(line));
  const structured = standardReadingSections(answerHeading < 0 ? structuredLines : structuredLines.slice(0, answerHeading), count);
  return { title, prompt, keys: Array.from({ length: structured?.count ?? count }, (_, i) => candidates.get(i + 1) || ''),
    ...(structured ? { sections: structured.sections } : {}) };
}
