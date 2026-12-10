import assert from 'node:assert/strict';
import test from 'node:test';
import { inlineReadingGroup, passageParagraphs, withoutAnswerMarkers, readingRowOptions } from '../public/reading-layout.js';
import { readCdPrompt, validatedReading } from '../reading.js';

test('legacy and HTML numbering produce one inline field per question across a flowchart', () => {
  const text = 'Questions 8–13\r\nComplete the flow chart below.\r\nUse two words.\r\nWorking with stone\r\n' +
    'The [8] ____ drill rows of (9) ....\r\n10 ____ are used.\r\nThe rock eventually [11] ____.\r\n' +
    'Once extracted, the stone\r\nis made into [12] ____ or heated in a [13] ____ process.';
  const result = inlineReadingGroup({ text, numbers: [8, 9, 10, 11, 12, 13], choices: [] });
  assert.equal(result.label, 'Questions 8–13');
  assert.equal(result.title, 'Working with stone');
  assert.equal(result.flow, true);
  assert.equal(result.rows.length, 4);
  assert.equal(result.rows[3][0][0], 'Once extracted, the stone');
  assert.deepEqual(result.rows.flat(2).filter(part => typeof part === 'object'),
    Array.from({ length: 6 }, (_, index) => ({ number: index + 8, index })));
  assert.doesNotMatch(result.rows.flat(2).filter(part => typeof part === 'string').join(' '), /[\[\]]/);
});

test('question types without a complete, uniquely ordered blank set remain normal rows', () => {
  const group = { text: 'Questions 1–2\nIn [1] ____ inside [2] ____.', numbers: [1, 2], choices: [] };
  assert.equal(inlineReadingGroup(group).rows.length, 1);
  assert.equal(inlineReadingGroup({ ...group, choices: ['A', 'B'] }).rows.length, 1);
  assert.equal(inlineReadingGroup({ ...group, choices: ['TRUE', 'FALSE', 'NOT GIVEN'] }), null);
  assert.equal(inlineReadingGroup({ ...group, unordered: true }), null);
  assert.equal(inlineReadingGroup({ ...group, text: '[2] ____ then [1] ____' }), null);
  assert.equal(inlineReadingGroup({ ...group, text: '[1] ____ [1] ____ [2] ____' }), null);
  assert.equal(inlineReadingGroup({ ...group, text: 'Ordinary [1] citation. [2] ____' }), null);
});

test('multiple-choice options keep labels and complete text beside each question', () => {
  const body = 'What was discovered?\nA. An old manuscript\nB. A reading room\nC. An empty shelf\nD. A new building';
  assert.deepEqual(readingRowOptions(body, ['A','B','C','D']), {
    prompt: 'What was discovered?',
    options: [{value:'A',text:'An old manuscript'}, {value:'B',text:'A reading room'},
      {value:'C',text:'An empty shelf'}, {value:'D',text:'A new building'}]
  });
  assert.equal(readingRowOptions(body, ['A','B','D','C']), null);
});

test('paragraph boundaries survive HTML and PDF imports; one-part practice is valid', () => {
  assert.deepEqual(passageParagraphs(' First.\r\n\r\n  Second.\nThird. \n'), ['First.', 'Second.', 'Third.']);
  const sections = [{ title: 'River habitats', passage: 'First paragraph.\n\nSecond paragraph.',
    groups: [{ text: 'Question 1\nRiver fish: [1] ____.', numbers: [1], choices: [], unordered: false }] }];
  assert.deepEqual(readCdPrompt(validatedReading(sections, ['salmon'])), sections);
});

test('separate answer controls do not repeat bracketed placeholders in instructions', () => {
  assert.equal(withoutAnswerMarkers('Choose from A–H.\n[5] ____ [6] ____ [7] ____', [5, 6, 7]).trim(), 'Choose from A–H.');
  assert.equal(withoutAnswerMarkers('Reference [5] applies to the result.', [5]), 'Reference [5] applies to the result.');
});
