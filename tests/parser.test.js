'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { solve } = require('../src/core/solver');

// Compact "main · others" view of a result.
const line = (r) => (r.ok ? [r.main.text, ...r.others.map((o) => o.text)].join(' · ') : 'ERR: ' + r.error);
const mainOf = (q) => { const r = solve(q); assert.ok(r.ok, `${q} -> ${r.error}`); return r.main.text; };
const has = (q, ...texts) => {
  const r = solve(q);
  assert.ok(r.ok, `${q} -> ${r.error}`);
  const all = [r.main.text, ...r.others.map((o) => o.text)];
  for (const t of texts) assert.ok(all.includes(t), `${q}: expected "${t}" in [${all.join(' · ')}]`);
  return r;
};

test('spec examples', () => {
  const a = has('1500 mm to ft', '4.92 ft', '59.06 in', '150 cm', '1500 mm');
  assert.equal(a.main.text, '4.92 ft');
  const b = has(`5'6" + 3'2"`, '8.67 ft', '104 in', '2641.6 mm', '264.16 cm');
  assert.equal(b.main.text, '8.67 ft');
  const c = has('12.5 ft x 10 ft', '125 sq ft', '11.61 sq m');
  assert.equal(c.main.text, '125 sq ft');
  assert.equal(line(solve('2400 / 3')), '800');
  assert.equal(line(solve('12+31')), '43');
  assert.equal(mainOf('1 ft in inch'), '12 in');
  assert.equal(mainOf('five feet three inches to millimetres'), '1600.2 mm');
  assert.equal(mainOf('fifteen hundred mm to feet'), '4.92 ft');
});

test('operators', () => {
  assert.equal(mainOf('12 X 10'), '120');
  assert.equal(mainOf('12 × 10'), '120');
  assert.equal(mainOf('12 times 10'), '120');
  assert.equal(mainOf('12 into 10'), '120');
  assert.equal(mainOf('12 by 10'), '120');
  assert.equal(mainOf('2400 ÷ 3'), '800');
  assert.equal(mainOf('2400 divided by 3'), '800');
  assert.equal(mainOf('5 plus 3'), '8');
  assert.equal(mainOf('5 minus 3'), '2');
  assert.equal(mainOf('(2 + 3) * 4'), '20');
  assert.equal(mainOf('1,500 + 500'), '2000');
  assert.equal(mainOf('10 / 3'), '3.33');
  assert.equal(mainOf('-5 + 2'), '-3');
});

test('feet and inches notations', () => {
  for (const q of [`5'6"`, `5' 6"`, '5ft 6in', '5 feet 6 inches', '5 ft 6 in', `5'6`, `5'-6"`, '5’6”', 'five feet six inches', '5 feet and 6 inches']) {
    assert.equal(mainOf(q), '5.5 ft', q);
  }
  assert.equal(mainOf(`5'`), '5 ft');
  assert.equal(mainOf(`6"`), '0.5 ft');
  assert.equal(mainOf(`6" to mm`), '152.4 mm');
  assert.equal(mainOf('6 in'), '0.5 ft');
});

test('unit names', () => {
  assert.equal(mainOf('1 foot to in'), '12 in');
  assert.equal(mainOf('2 inches to mm'), '50.8 mm');
  assert.equal(mainOf('100 millimetre to cm'), '10 cm');
  assert.equal(mainOf('100 millimeters to cm'), '10 cm');
  assert.equal(mainOf('100 mil to cm'), '10 cm');
  assert.equal(mainOf('1 centimetre to mm'), '10 mm');
  assert.equal(mainOf('1 metre to cm'), '100 cm');
  assert.equal(mainOf('1 meter to mm'), '1000 mm');
  assert.equal(mainOf('1 m to ft'), '3.28 ft');
  for (const q of ['10 square feet to sq m', '10 sq ft to sq m', '10 sqft to m2', '10 ft2 to m²', '10 ft² to sq m']) {
    assert.equal(mainOf(q), '0.93 sq m', q);
  }
  assert.equal(mainOf('1 sq m to sq ft'), '10.76 sq ft');
  assert.equal(mainOf('1 m2 to sqft'), '10.76 sq ft');
  assert.equal(mainOf('1 m² to sq ft'), '10.76 sq ft');
});

test('conversion phrasing', () => {
  assert.equal(mainOf('1500 mm to ft'), '4.92 ft');
  assert.equal(mainOf('1500 mm into ft'), '4.92 ft');
  assert.equal(mainOf('1500 mm in ft'), '4.92 ft');
  assert.equal(mainOf('convert 1500 mm to ft'), '4.92 ft');
  assert.equal(mainOf('what is 1500 mm in feet?'), '4.92 ft');
  assert.equal(mainOf('how many inches in 2 feet'), '24 in');
  assert.equal(mainOf('1500 mm feet'), '4.92 ft');
});

test('distance, land area, mass and liquid conversions', () => {
  for (const [input, expected] of [
    ['2 yards to cm', '182.88 cm'],
    ['1 mile in kilometres', '1.61 km'],
    ['9 sq ft to square yards', '1 sq yd'],
    ['1 acre to square feet', '43560 sq ft'],
    ['1 acre to yd²', '4840 sq yd'],
    ['1 hectare to acres', '2.47 acre'],
    ['2 pounds to kg', '0.91 kg'],
    ['16 ounces to pounds', '1 lb'],
    ['1 gallon in litres', '4.55 L'],
    ['1 US gallon to litres', '3.79 L'],
    ['1 imperial gallon to UK fluid ounces', '160 UK fl oz'],
    ['1 US fluid ounce to ml', '29.57 mL'],
    ['1 UK fl oz to mL', '28.41 mL'],
  ]) assert.equal(mainOf(input), expected, input);
  has('1 acre', '43560 sq ft', '4840 sq yd', '0.4 ha');
  assert.equal(mainOf('1 pound'), '0.45 kg');
  assert.equal(mainOf('1 gallon'), '4.55 L');
  assert.equal(solve('1 ounce to mL').ok, false);
});

test('"in" is only a conversion when a unit follows', () => {
  assert.equal(mainOf('6 in'), '0.5 ft');           // inch
  assert.equal(mainOf('6 in + 6 in'), '1 ft');      // inch
  assert.equal(mainOf('1 ft in mm'), '304.8 mm');   // conversion
  assert.equal(mainOf('12 in in cm'), '30.48 cm');  // inch then conversion
});

test('"into" is multiply unless a unit follows', () => {
  assert.equal(mainOf('12 ft into 10 ft'), '120 sq ft');
  assert.equal(mainOf('300 cm into m'), '3 m');
});

test('spoken numbers', () => {
  assert.equal(mainOf('five point five'), '5.5');
  assert.equal(mainOf('twelve hundred'), '1200');
  assert.equal(mainOf('one thousand five hundred'), '1500');
  assert.equal(mainOf('one hundred and fifty'), '150');
  assert.equal(mainOf('twenty five'), '25');
  assert.equal(mainOf('two point two five'), '2.25');
  assert.equal(mainOf('five and a half feet to inches'), '66 in');
  assert.equal(mainOf('twelve hundred millimetres to feet'), '3.94 ft');
  assert.equal(mainOf('ten feet by twelve feet'), '120 sq ft');
  assert.equal(mainOf('two thousand four hundred divided by three'), '800');
  assert.equal(mainOf('1 lakh / 4'), '25000');
});

test('mixed lengths add and subtract', () => {
  has(`5'6" + 300mm`, '6.48 ft');
  assert.equal(mainOf('2 m - 50 cm to cm'), '150 cm');
  assert.equal(mainOf(`10' - 6" to in`), '114 in');
  assert.equal(mainOf('1 ft + 1 in + 1 cm to mm'), '340.2 mm');
});

test('length x length gives area', () => {
  has('3 m x 4 m', '12 sq m', '129.17 sq ft');
  assert.equal(mainOf('3 m x 4 m'), '129.17 sq ft');
  assert.equal(mainOf(`10'6" x 12' to sq m`), '11.71 sq m');
  assert.equal(mainOf('2 ft x 3 ft x 4 ft'), '24 cu ft');
  assert.equal(mainOf('120 sq ft / 10 ft'), '12 ft');
});

test('formatting: decimals setting and trailing zeros', () => {
  assert.equal(solve('10 / 3', { decimals: 0 }).main.text, '3');
  assert.equal(solve('10 / 3', { decimals: 4 }).main.text, '3.3333');
  assert.equal(solve('1500 mm to ft', { decimals: 3 }).main.text, '4.921 ft');
  assert.equal(solve('1 + 1.50').main.text, '2.5');
  assert.equal(solve('2.675 + 0').main.text, '2.68');
  assert.ok(!line(solve('5 ft 3 in')).includes('/'), 'never fractions');
});

test('errors are friendly', () => {
  for (const q of ['', 'banana', 'ft to mm', '5 ft + 3 sq m', '5 ft to sq m', '5 / 0', '1500 to ft', 'to']) {
    const r = solve(q);
    assert.equal(r.ok, false, q);
    assert.ok(typeof r.error === 'string' && r.error.length > 0, q);
  }
  assert.match(solve('banana').error, /1500 mm to ft/);
});

test('target first, measurement after (typed "to mm" then pasted)', () => {
  assert.equal(mainOf(`to mm 1'6"`), '457.2 mm');
  assert.equal(mainOf(`convert to cm 1'6"`), '45.72 cm');
  assert.equal(mainOf(`to cm 5'6" + 3'2"`), '264.16 cm');
  assert.equal(mainOf(`1'6" to cm`), '45.72 cm');
  for (const q of ['to mm', 'to 5 ft', `to mm 1'6" to cm`]) assert.equal(solve(q).ok, false, q);
});

test('a bare measurement shows all units', () => {
  has(`1'6"`, '1.5 ft', '18 in', '457.2 mm', '45.72 cm');
  has(`1'-0"`, '1 ft', '12 in', '304.8 mm', '30.48 cm');
});
