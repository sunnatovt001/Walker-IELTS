// Text stays inert. Only a complete ascending set of explicit numbered
// answer markers is eligible for inline layout; other groups use normal rows.
const blank = /(?:\[(\d{1,2})\]|\((\d{1,2})\)|(?<![\d\w])(\d{1,2}))(?:[ \t]*[.):])?[ \t]*(?:_{2,}|\.{3,}|…+)/g;
const heading = /^Questions?\s+\d{1,2}(?:\s*[-–—]\s*\d{1,2})?\s*[:.]?$/i;

export function passageParagraphs(passage) {
  return passage.trim().split(/(?:\r\n?|\n)[ \t]*/u).map(line => line.trim()).filter(Boolean);
}

export function withoutAnswerMarkers(text, numbers) {
  return text.replace(blank, (match, square, round, bare) =>
    numbers.includes(Number(square || round || bare)) ? '' : match);
}

export function inlineReadingGroup(group) {
  if (group.unordered || (group.choices.length && !group.choices.every(choice => /^[A-Z]$/.test(choice)))) return null;
  const text = group.text.replace(/\r\n?/g, '\n').trim();
  const markerNumber = match => Number(match[1] || match[2] || match[3]);
  const all = [...text.matchAll(blank)].filter(match => group.numbers.includes(markerNumber(match)));
  if (!all.length || all.length !== group.numbers.length ||
      !all.every((match, i) => markerNumber(match) === group.numbers[i])) return null;

  const prefixEnd = text.lastIndexOf('\n', all[0].index - 1) + 1;
  const instructions = text.slice(0, prefixEnd).trim().split('\n').filter(Boolean);
  const label = heading.test(instructions[0] || '') ? instructions.shift() : '';
  const flow = /\bflow[ -]?chart\b/i.test(instructions.join(' ')) && !group.diagram;
  let title = '';
  const tip = instructions.at(-1) || '';
  if (flow && tip.length < 100 && /[\p{L}]/u.test(tip) &&
      !/[.!?:]$/.test(tip) && !/^(?:complete|choose|write|no more|use|answer)\b/i.test(tip)) {
    title = instructions.pop();
  }

  const lines = [];
  let runningIndex = prefixEnd;
  for (const line of text.slice(prefixEnd).split('\n')) {
    let cursor = 0;
    const fragments = [];
    for (const match of line.matchAll(blank)) {
      const index = all.findIndex(original => original.index === runningIndex + match.index);
      if (index < 0) continue;
      let copy = line.slice(cursor, match.index);
      if (cursor === 0) {
        const duplicate = new RegExp('^\\s*' + group.numbers[index] + '(?:[.)])?\\s+(?=\\p{L})', 'u');
        copy = copy.replace(duplicate, '');
      }
      fragments.push(copy, { number: group.numbers[index], index });
      cursor = match.index + match[0].length;
    }
    fragments.push(line.slice(cursor));
    if (line.trim()) lines.push(fragments);
    runningIndex += line.length + 1;
  }
  if (!flow) return { label, instructions, flow, title, rows: lines.map(line => [line]) };

  const rows = [];
  let step = [];
  for (const line of lines) {
    step.push(line);
    if (line.some(part => typeof part !== 'string')) {
      rows.push(step);
      step = [];
    }
  }
  if (step.length) rows.at(-1).push(...step);
  return { label, instructions, flow, title, rows };
}

// Inline letter completion and question-level multiple choice are distinct:
// only promote a row to radios when its full labelled option set is present.
export function readingRowOptions(text, choices) {
  if (choices.length < 2 || !choices.every(choice => /^[A-Z]$/.test(choice))) return null;
  const marks = [...text.matchAll(/^([A-Z])[.)][ \t]+(?=\S)/gm)];
  if (marks.length !== choices.length || !marks.every((mark, i) => mark[1] === choices[i])) return null;
  const prompt = text.slice(0, marks[0].index).trim();
  if (!prompt) return null;
  const options = marks.map((mark, i) => ({
    value: mark[1], text: text.slice(mark.index + mark[0].length, marks[i + 1]?.index).trim()
  }));
  return options.every(option => option.text) ? {prompt, options} : null;
}
