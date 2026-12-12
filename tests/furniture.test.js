'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { searchFurniture, formatLength } = require('../src/core/furniture');
const { voiceToDisplay } = require('../src/core/voiceText');
const { convertNumberWords } = require('../src/core/numberWords');

test('all 55 entries have dimensions, distinct IDs, local drawable types and valid related IDs', () => {
  const { categories, items } = searchFurniture('', { browse:true });
  assert.equal(items.length, 55);
  assert.equal(categories.length, 7);
  const ids = new Set(items.map(item => item.id));
  assert.equal(ids.size, items.length);
  for (const item of items) {
    assert.ok(item.drawing && item.reference[1].startsWith('https://') && item.subcategory && item.note);
    assert.ok(item.dimensions.length >= 2 && item.dimensions.every(dim => dim.min > 0 && dim.max >= dim.min));
    assert.ok(item.relatedIds.every(id => ids.has(id) && id !== item.id));
  }
});

test('family searches and natural language rank relevant results', () => {
  assert.equal(searchFurniture('Beds').items.filter(item => item.subcategory === 'Beds').length, 7);
  const result = searchFurniture('King bed').items;
  assert.equal(result[0].name, 'King bed');
  assert.equal(result[1].subcategory, 'Beds');
  assert.equal(searchFurniture('What are the dimensions of a queen bed?').items[0].name, 'Queen bed');
  const tables = searchFurniture('Table').items.map(item => item.name);
  assert.ok(tables.includes('Coffee table') && tables.includes('Round dining table'));
  assert.equal(searchFurniture('Dining table').items[0].subcategory, 'Dining tables');
});

test('search accepts aliases, plurals, spelling errors and shared voice transcripts', () => {
  for (const [query, expected] of [
    ['nightstands','Bedside table'],['work desk','Office desk'],['king size','King bed'],
    ['queen bde','Queen bed'],['show me coffee table','Coffee table'],
    ['6 seater dining table','Six-seater dining table'],
  ]) assert.equal(searchFurniture(query).items[0].name, expected, query);
  assert.equal(searchFurniture('couch').items[0].subcategory, 'Sofas');
  for (const transcript of ['dining table', 'six seater dining table']) {
    const query = voiceToDisplay(transcript,convertNumberWords);
    assert.equal(searchFurniture(query).items[0].subcategory, 'Dining tables');
  }
});

test('invalid conversions do not produce furniture and category filters remain in scope', () => {
  for (const input of ['5 feet to mm','1 acre to sq yd','table 2 + 2','queen bed +','convert beds','nonsense']) {
    assert.equal(searchFurniture(input), null, input);
  }
  const matches = searchFurniture('table',{browse:true,category:'Dining'}).items;
  assert.ok(matches.length && matches.every(item => item.category === 'Dining'));
  assert.deepEqual(searchFurniture('coffee table',{browse:true,category:'Kitchen'}).items,[]);
});

test('all library units use canonical dimensions and keep range endpoints', () => {
  assert.deepEqual(['mm','cm','m','in','ft','ft-in'].map(key => formatLength(1524,key)),
    ['1524 mm','152.4 cm','1.524 m','60 in','5 ft','5′ 0″']);
  const queen = searchFurniture('queen bed',{selected:'in'}).items[0];
  assert.equal(queen.dimensions[0].label,'Mattress width');
  assert.equal(queen.dimensions[0].text,'60 in');
  assert.equal(searchFurniture('two seater sofa',{selected:'cm'}).items[0].dimensions[0].text,'140 cm–190 cm');
});
