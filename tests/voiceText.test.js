'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cleanVoice, voiceToDisplay, WORDS } = require('../src/core/voiceText');
const { convertNumberWords } = require('../src/core/numberWords');
const { solve } = require('../src/core/solver');

const show = (t) => voiceToDisplay(t, convertNumberWords);

test('spelled-out abbreviations', () => {
  assert.strictEqual(cleanVoice('fifteen hundred m. m. to feet'), 'fifteen hundred mm to feet');
  assert.strictEqual(cleanVoice('ten c. m. to inches'), 'ten cm to inches');
  assert.strictEqual(cleanVoice('three m. to feet'), 'three m to feet');
});

test('spoken millimetres and metres stay distinct through the calculator', () => {
  for (const unit of ['m m', 'm. m.', 'millimetres', 'millimeters']) {
    assert.strictEqual(solve(show(`thirty feet in ${unit}`)).main.text, '9144 mm');
  }
  assert.strictEqual(solve(show('thirty feet in m.')).main.text, '9.14 m');
});

test('[unk] and feed are cleaned', () => {
  assert.strictEqual(cleanVoice('[unk] ten feed to mm [unk]'), 'ten feet to mm');
  assert.strictEqual(cleanVoice('[unk]'), '');
  assert.strictEqual(cleanVoice(''), '');
});

test('"two" before an unrelated unit can mean "to"', () => {
  assert.strictEqual(cleanVoice('fifteen hundred m. m. two feet'), 'fifteen hundred mm to feet');
  assert.strictEqual(cleanVoice('ten feet two square meters'), 'ten feet to square meters');
});

test('"two" before a matching subunit stays part of the measurement', () => {
  assert.strictEqual(cleanVoice('five feet two inches to mm'), 'five feet two inches to mm');
  assert.strictEqual(cleanVoice('five metres to inches'), 'five metres to inches');
  assert.strictEqual(show('three m. two c. m.'), '3 m 2 cm');
  const result = solve(show('five feet two inches'));
  assert.ok(result.ok, result.error);
  assert.ok([result.main, ...result.others].some((value) => value.text === '62 in'));
  assert.strictEqual(solve(show('five feet to inches')).main.text, '60 in');
});

test('display uses digits', () => {
  assert.strictEqual(show('fifteen hundred m. m. to feet'), '1500 mm to feet');
  assert.strictEqual(show('twelve point five feet by ten feet'), '12.5 feet by 10 feet');
  assert.strictEqual(show('eight into six'), '8 into 6');
  assert.strictEqual(show('five feet two inches to m. m.'), '5 feet 2 inches to mm');
});

test('new units pass from voice transcripts to the calculator', () => {
  assert.strictEqual(solve(show('one acre in square yards')).main.text, '4840 sq yd');
  assert.strictEqual(solve(show('two pounds to grams')).main.text, '907.18 g');
  assert.strictEqual(solve(show('one american gallon two liters')).main.text, '3.79 L');
});

test('grammar is a plain list of lower-case words with [unk]', () => {
  assert.ok(WORDS.includes('[unk]'));
  for (const w of WORDS) assert.strictEqual(w, w.toLowerCase());
  assert.strictEqual(new Set(WORDS).size, WORDS.length);
});
