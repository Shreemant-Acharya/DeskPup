'use strict';
const { unit } = require('mathjs');
const { roundTo } = require('./solver');
const data = require('./furniture.json');

const categories = Object.keys(data.categories);
const units = { mm: 'mm', cm: 'cm', m: 'm', in: 'inch', ft: 'ft', 'ft-in': 'inch' };
const seatWords = { 2: 'two', 3: 'three', 4: 'four', 6: 'six', 8: 'eight' };
const fillers = new Set('a an the what how are is show find me please give tell size sized dimension dimensions of for typical standard'.split(' '));

function normalize(text) {
  return String(text ?? '').toLowerCase()
    .replace(/\b([23468])\s*[- ]?\s*(?=seat)/g, (_, digit) => seatWords[digit] + ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/)
    .filter(word => !fillers.has(word))
    .map(word => word === 'shelves' ? 'shelf' : word.replace(/(couch|mattress)es$/, '$1').replace(/(?<![sui])s$/, ''))
    .join(' ');
}

const catalogue = categories.flatMap(category => data.categories[category].map(row => {
  const [name, subcategory, drawing, values, aliases, reference, note, seats] = row;
  const labels = {
    mattress: ['Mattress width', 'Mattress length'],
    round: ['Diameter', null, 'Height'],
    stool: ['Width', 'Depth', 'Seat height'],
    bunk: ['Width', 'Length', 'Height'],
    tub: ['Width', 'Length', 'Height'],
  }[drawing] || ['Width', 'Depth', 'Height'];
  const dimensions = values.flatMap((value, i) => value == null ? [] : [{
    label: labels[i], axis: ['width', 'depth', 'height'][i],
    min: Array.isArray(value) ? value[0] : value,
    max: Array.isArray(value) ? value[1] : value,
  }]);
  return {
    id: name.toLowerCase().replace(/[^a-z]+/g, '-'),
    name, category, subcategory, drawing, aliases, seats, dimensions,
    keywords: [subcategory, category, ...name.split(/[- ]/)].map(normalize),
    reference: data.references[reference],
    measurementType: drawing === 'mattress' ? note : note?.includes('example') ? 'Product example' : 'Planning estimate',
    note: drawing === 'mattress'
      ? 'Mattress only. Measure the complete bed frame separately. Nominal sizes vary by region and manufacturer.'
      : [note, 'Check the manufacturer’s actual dimensions and required clearances.'].filter(Boolean).join(' '),
  };
}));
for (const item of catalogue) {
  item.relatedIds = catalogue.filter(other => other !== item && other.subcategory === item.subcategory)
    .concat(catalogue.filter(other => other !== item && other.subcategory !== item.subcategory && other.category === item.category))
    .map(other => other.id);
}
const index = catalogue.map(item => ({ item, name: normalize(item.name), aliases: item.aliases.map(normalize) }));

function oneEdit(a, b) {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 3) return false;
  if (a.length > b.length) [a, b] = [b, a];
  for (let i = 0; i < b.length; i++) {
    if (a[i] === b[i]) continue;
    if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
    return a.slice(i + 1) === b.slice(i + 1) ||
      (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }
  return true;
}

function formatLength(mm, selected) {
  const key = Object.hasOwn(units, selected) ? selected : 'mm';
  const value = unit(mm, 'mm').toNumber(units[key]);
  if (key !== 'ft-in') return `${roundTo(value, key === 'm' || key === 'ft' ? 3 : 2)} ${key}`;
  const inches = roundTo(value, 2);
  return `${Math.floor(inches / 12)}′ ${roundTo(inches % 12, 2)}″`;
}

function displayItem(item, selected) {
  return {
    ...item,
    dimensions: item.dimensions.map(dim => ({
      ...dim,
      text: dim.min === dim.max ? formatLength(dim.min, selected) : `${formatLength(dim.min, selected)}–${formatLength(dim.max, selected)}`,
    })),
  };
}

function searchFurniture(query, { browse = false, category = '', selected = 'mm' } = {}) {
  const q = normalize(query);
  const eligible = index.filter(entry => !category || entry.item.category === category);
  const result = entries => ({ ok: true, kind: 'furniture', categories, items: entries.map(item => displayItem(item, selected)) });
  if (!q) return browse ? result(String(query ?? '').trim() ? [] : eligible.map(entry => entry.item)) : null;
  if (/\d|\b(?:convert|times|plus|minus|feet|inch|millimetre|centimetre|mm|cm|ft)\b/.test(q) ||
      /[+*/=×÷^]/.test(String(query))) return browse ? result([]) : null;
  const words = (q === 'couch' ? 'sofa' : q).split(' ');
  const contains = phrase => words.every(word => phrase.split(' ').includes(word));
  const fuzzy = phrase => {
    const candidates = phrase.split(' ');
    return words.every(word => candidates.some(candidate => word === candidate || oneEdit(word, candidate)));
  };
  const ranked = eligible.map(({item, name, aliases}) => {
    let rank = 0;
    if (q === name) rank = 5;
    else if (aliases.includes(q)) rank = 4;
    else if (contains(name)) rank = 3;
    else if (aliases.some(contains) || item.keywords.includes(q)) rank = 2;
    else if ([name, ...aliases].some(fuzzy)) rank = 1;
    return { item, rank };
  }).filter(entry => entry.rank).sort((a,b) => b.rank - a.rank);
  if (!ranked.length) return browse ? result([]) : null;
  const matches = ranked.map(entry => entry.item);
  const ids = new Set(matches.map(item => item.id));
  const related = ranked[0].rank >= 4 || (words.length >= 2 && ranked[0].rank >= 2)
    ? matches[0].relatedIds.map(id => catalogue.find(item => item.id === id))
      .filter(item => !ids.has(item.id) && (!category || item.category === category))
    : [];
  return result([...matches, ...related]);
}

const furnitureWords = [...new Set([
  ...index.flatMap(({item}) => [item.name, item.category, item.subcategory, ...item.aliases]),
  'what are the dimensions of a show find me please size standard',
].join(' ').toLowerCase().match(/[a-z]+/g))];

module.exports = { searchFurniture, furnitureWords, formatLength };
