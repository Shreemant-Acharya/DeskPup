'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanText } = require('../src/core/ocrText');
const { solve } = require('../src/core/solver');

test('cleanText tidies OCR output', () => {
  assert.equal(cleanText('12.5ftx10ft'), '12.5 ft x 10 ft');
  assert.equal(cleanText(`2'6" t0 cm`), `2'6" to cm`);
  assert.equal(cleanText(`10'6"x12'`), `10'6" x 12'`);
  assert.equal(cleanText('5’6”\n+ 3′2″'), `5'6" + 3'2"`);
  assert.equal(cleanText(`1''`), `1"`);
  assert.equal(cleanText('  450   mm '), '450 mm');
  assert.equal(cleanText('2.4 m'), '2.4 m');
  assert.equal(cleanText(`1i6"`), `1'6"`);
  assert.equal(cleanText(`5i 6"`), `5' 6"`);
  assert.equal(cleanText(`1i-0"`), `1'-0"`);
  assert.equal(cleanText(`8i4iix9i11"`), `8'4" x 9'11"`);
  assert.equal(cleanText(`5' 6'`), `5' 6"`);
  assert.equal(cleanText(`8'4'x9'11'`), `8'4" x 9'11"`);
  assert.equal(cleanText(`5'6" + 3'2'`), `5'6" + 3'2"`);
  assert.equal(cleanText(`10'6" x 12'`), `10'6" x 12'`);
  assert.equal(cleanText('5 in to mm'), '5 in to mm');
  assert.equal(cleanText('3 ft 2 in'), '3 ft 2 in');
  assert.equal(cleanText('1500 mm to f86t'), '1500 mm to feet');
  assert.equal(cleanText('1500 mm to feet'), '1500 mm to feet');
});

test('cleaned OCR text solves', () => {
  for (const raw of ['12.5ftx10ft', `2'6" t0 cm`, `10'6"x12'`]) {
    const r = solve(cleanText(raw));
    assert.ok(r.ok, raw + ' -> ' + r.error);
  }
});
