'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cleanVoice, voiceToDisplay, WORDS } = require('../src/core/voiceText');
const { convertNumberWords } = require('../src/core/numberWords');

const show = (t) => voiceToDisplay(t, convertNumberWords);

test('spelled-out abbreviations', () => {
  assert.strictEqual(cleanVoice('fifteen hundred m. m. to feet'), 'fifteen hundred mm to feet');
  assert.strictEqual(cleanVoice('ten c. m. to inches'), 'ten cm to inches');
  assert.strictEqual(cleanVoice('three m. to feet'), 'three m to feet');
});

test('[unk] and feed are cleaned', () => {
  assert.strictEqual(cleanVoice('[unk] ten feed to mm [unk]'), 'ten feet to mm');
  assert.strictEqual(cleanVoice('[unk]'), '');
  assert.strictEqual(cleanVoice(''), '');
});

test('"two" after a unit means "to"', () => {
  assert.strictEqual(cleanVoice('fifteen hundred m. m. two feet'), 'fifteen hundred mm to feet');
  assert.strictEqual(cleanVoice('ten feet two square meters'), 'ten feet to square meters');
  assert.strictEqual(cleanVoice('five feet two inches'), 'five feet to inches');
});

test('feet two inches followed by more words is a measurement', () => {
  assert.strictEqual(cleanVoice('five feet two inches to mm'), 'five feet two inches to mm');
});

test('display uses digits', () => {
  assert.strictEqual(show('fifteen hundred m. m. to feet'), '1500 mm to feet');
  assert.strictEqual(show('twelve point five feet by ten feet'), '12.5 feet by 10 feet');
  assert.strictEqual(show('eight into six'), '8 into 6');
  assert.strictEqual(show('five feet two inches to m. m.'), '5 feet 2 inches to mm');
});

test('grammar is a plain list of lower-case words with [unk]', () => {
  assert.ok(WORDS.includes('[unk]'));
  for (const w of WORDS) assert.strictEqual(w, w.toLowerCase());
  assert.strictEqual(new Set(WORDS).size, WORDS.length);
});
