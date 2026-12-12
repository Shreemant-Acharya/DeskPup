'use strict';
// DeskPup parser + solver. Turns free text ("5'6\" + 300mm to cm", "fifteen hundred mm to feet",
// "12.5 ft x 10 ft") into a math.js expression, evaluates it and formats the answer.
// Pure CommonJS so it can be unit-tested with `node --test` and used from Electron's main process.

const { createUnit, evaluate, unit } = require('mathjs');
const { convertNumberWords } = require('./numberWords');

createUnit({ deskpupUkGallon: '4.54609 L', deskpupUkFluidOunce: '28.4130625 mL' });

const HINT = "Didn't catch that — try '1500 mm to ft'";

const UNITS = {
  ft:   { math: 'ft',     label: 'ft',    kind: 'length' },
  in:   { math: 'inch',   label: 'in',    kind: 'length' },
  mm:   { math: 'mm',     label: 'mm',    kind: 'length' },
  cm:   { math: 'cm',     label: 'cm',    kind: 'length' },
  m:    { math: 'm',      label: 'm',     kind: 'length' },
  yd:   { math: 'yd',     label: 'yd',    kind: 'length' },
  km:   { math: 'km',     label: 'km',    kind: 'length' },
  mi:   { math: 'mi',     label: 'mi',    kind: 'length' },
  sqft: { math: 'ft^2',   label: 'sq ft', kind: 'area' },
  sqm:  { math: 'm^2',    label: 'sq m',  kind: 'area' },
  sqin: { math: 'inch^2', label: 'sq in', kind: 'area' },
  sqcm: { math: 'cm^2',   label: 'sq cm', kind: 'area' },
  sqmm: { math: 'mm^2',   label: 'sq mm', kind: 'area' },
  sqyd: { math: 'yd^2',   label: 'sq yd', kind: 'area' },
  acre: { math: 'acre',   label: 'acre',  kind: 'area' },
  ha:   { math: 'hectare', label: 'ha',   kind: 'area' },
  cuft: { math: 'ft^3',   label: 'cu ft', kind: 'volume' },
  cum:  { math: 'm^3',    label: 'cu m',  kind: 'volume' },
  l:      { math: 'L',     label: 'L',        kind: 'volume' },
  ml:     { math: 'mL',    label: 'mL',       kind: 'volume' },
  ukgal:  { math: 'deskpupUkGallon', label: 'UK gal', kind: 'volume' },
  usgal:  { math: 'gal',   label: 'US gal',   kind: 'volume' },
  ukfloz: { math: 'deskpupUkFluidOunce', label: 'UK fl oz', kind: 'volume' },
  usfloz: { math: 'floz',  label: 'US fl oz', kind: 'volume' },
  kg:   { math: 'kg',     label: 'kg',    kind: 'mass' },
  g:    { math: 'g',      label: 'g',     kind: 'mass' },
  lb:   { math: 'lb',     label: 'lb',    kind: 'mass' },
  oz:   { math: 'oz',     label: 'oz',    kind: 'mass' },
};

// The units shown on the small line, per kind.
const OTHERS = {
  length: ['ft', 'in', 'mm', 'cm', 'm'],
  area: ['sqft', 'sqm'],
  volume: ['cuft', 'cum'],
  mass: ['kg', 'g', 'lb', 'oz'],
};
const DEFAULT_MAIN = { length: 'ft', area: 'sqft', volume: 'cuft', mass: 'kg' };
const BASE = { length: 'm', area: 'm^2', volume: 'm^3', mass: 'kg' };
const LIQUID_UNITS = ['l', 'ml', 'ukgal', 'usgal', 'ukfloz', 'usfloz'];

const UNIT_WORDS = {};
const addWords = (key, words) => words.forEach((w) => { UNIT_WORDS[w] = key; });
addWords('ft', ['ft', 'fts', 'feet', 'feets', 'foot', 'foots', "'"]);
addWords('in', ['inch', 'inches', 'ins', 'inchs', '"']); // bare "in" is decided by context
addWords('mm', ['mm', 'mms', 'mil', 'mils', 'mili', 'millimetre', 'millimetres', 'millimeter', 'millimeters', 'milimeter', 'milimeters', 'milimetre', 'milimetres']);
addWords('cm', ['cm', 'cms', 'centimetre', 'centimetres', 'centimeter', 'centimeters']);
addWords('m', ['m', 'mtr', 'mtrs', 'mt', 'mts', 'metre', 'metres', 'meter', 'meters']);
addWords('yd', ['yd', 'yds', 'yard', 'yards']);
addWords('km', ['km', 'kms', 'kilometre', 'kilometres', 'kilometer', 'kilometers']);
addWords('mi', ['mile', 'miles']);
addWords('acre', ['acres']);
addWords('ha', ['hectare', 'hectares']);
addWords('l', ['litre', 'litres', 'liter', 'liters']);
addWords('ml', ['millilitre', 'millilitres', 'milliliter', 'milliliters']);
addWords('ukgal', ['gal', 'gallon', 'gallons']);
addWords('ukfloz', ['floz']);
addWords('kg', ['kgs', 'kilogram', 'kilograms', 'kilo', 'kilos']);
addWords('g', ['gram', 'grams']);
addWords('lb', ['lbs', 'pound', 'pounds']);
addWords('oz', ['ounce', 'ounces']);
Object.keys(UNITS).forEach((k) => { if (k !== 'in') UNIT_WORDS[k] = UNIT_WORDS[k] || k; });

const OP_WORDS = {
  '+': '+', plus: '+', '-': '-', minus: '-', less: '-',
  '*': '*', x: '*', times: '*', by: '*', multiply: '*', multiplied: '*',
  '/': '/', divide: '/', divided: '/', over: '/',
  '(': '(', ')': ')',
};

const FILLER = new Set([
  'what', 'whats', 'is', 'the', 'equals', 'equal', 'equal to', 'of', 'please', 'pls', 'convert', 'calculate', 'calc',
  'how', 'much', 'many', 'are', 'there', 'hey', 'ok', 'okay', 'um', 'uh', 'umm', 'hmm', 'give', 'me', 'tell',
  'answer', 'total', 'a', 'an', 'it', 'that', 'this', 'then', 'so', 'add', 'sum', 'find', 'result', 'do', 'does',
  'make', 'makes', 'be', 'would', 'will', 'can', 'you', 'puppy', 'pup', 'dog', 'buddy', 'and', 'into',
  '=', '?', ',', ':', ';', '!',
]);

const isNum = (t) => /^(\d+(\.\d+)?|\.\d+)$/.test(t);

// ---------- text normalisation ----------
function normalize(raw) {
  let s = ' ' + String(raw || '').toLowerCase() + ' ';
  s = s
    .replace(/[×✕✖]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/[−–—]/g, '-')
    .replace(/[‘’′`´]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/''/g, '"')
    .replace(/²/g, '2')
    .replace(/³/g, '3')
    .replace(/(\d),(?=\d)/g, '$1')           // 1,500 -> 1500 (also 1,50,000)
    .replace(/([a-z])'([a-z])/g, '$1$2')       // what's -> whats
    .replace(/(\d)\s*'-(\d+(?:\.\d+)?)(?=\s*")/g, "$1' $2") // architect style 5'-6" (no spaces; "10' - 6"" stays subtraction)
    .replace(/([a-z])\.(?=\s|[a-z]|$)/g, '$1 ') // sq.ft. -> sq ft
    .replace(/\s+/g, ' ');

  const PHRASES = [
    [/\bdivided\s+by\b/g, ' / '],
    [/\bdivide\s+by\b/g, ' / '],
    [/\bmultiplied\s+by\b/g, ' * '],
    [/\bmultiply\s+by\b/g, ' * '],
    [/\bequal\s+to\b/g, ' '],
    [/\b(?:us|american)\s+(?:gallons?|gal)\b/g, ' usgal '],
    [/\b(?:uk|imperial)\s+(?:gallons?|gal)\b/g, ' ukgal '],
    [/\b(?:us|american)\s+(?:fluid\s+ounces?|fl\s*oz)\b/g, ' usfloz '],
    [/\b(?:(?:uk|imperial)\s+)?(?:fluid\s+ounces?|fl\s*oz)\b/g, ' ukfloz '],
    // area — the order matters (mm before m)
    [/\b(?:square|sq)\s*(?:millimet(?:er|re)s?|mm)(?![a-z])|(?<![a-z])mm(?:\s*\^\s*2|2)(?![\d.])/g, ' sqmm '],
    [/\b(?:square|sq)\s*(?:centimet(?:er|re)s?|cm)(?![a-z])|(?<![a-z])cm(?:\s*\^\s*2|2)(?![\d.])/g, ' sqcm '],
    [/\b(?:square|sq)\s*(?:inch(?:es)?|in)(?![a-z])|(?<![a-z])(?:inch|in)(?:\s*\^\s*2|2)(?![\d.])/g, ' sqin '],
    [/\b(?:square|sq)\s*(?:yards?|yd)(?![a-z])|(?<![a-z])yd(?:\s*\^\s*2|2)(?![\d.])/g, ' sqyd '],
    [/\b(?:square|sq)\s*(?:feet|foot|ft)(?![a-z])|(?<![a-z])(?:sqft|sft)(?![a-z])|(?<![a-z])ft(?:\s*\^\s*2|2(?![\d.]|\s*(?:in|inch|")))/g, ' sqft '],
    [/\b(?:square|sq)\s*(?:met(?:er|re)s?|mtrs?|m)(?![a-z])|(?<![a-z])sqm(?![a-z])|(?<![a-z])m(?:\s*\^\s*2|2(?![\d.]|\s*(?:cm|mm|")))/g, ' sqm '],
    // volume
    [/\b(?:cubic|cu)\s*(?:feet|foot|ft)(?![a-z])|(?<![a-z])ft(?:\s*\^\s*3|3)(?![\d.])/g, ' cuft '],
    [/\b(?:cubic|cu)\s*(?:met(?:er|re)s?|mtrs?|m)(?![a-z])|(?<![a-z])m(?:\s*\^\s*3|3)(?![\d.])/g, ' cum '],
  ];
  for (const [re, rep] of PHRASES) s = s.replace(re, rep);
  s = s.replace(/\s+/g, ' ').trim();

  // "how many inches in 5 feet" -> "5 feet to inches"
  const hm = s.match(/^(?:.*?\b)?how many (\S+) (?:are )?(?:there )?in (.+?)\s*\??$/);
  if (hm) s = `${hm[2]} to ${hm[1]}`;
  return s;
}

function tokenize(s) {
  const raw = s.match(/\d+(?:\.\d+)?|\.\d+|[a-z]+|\S/g) || [];
  // spoken/ocr splits: "m m" -> mm, "c m" -> cm
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    if ((raw[i] === 'm' || raw[i] === 'c') && raw[i + 1] === 'm') { out.push(raw[i] + 'm'); i++; continue; }
    out.push(raw[i]);
  }
  return out;
}

// ---------- classification ----------
function classify(tokens) {
  const items = [];
  const unitAt = (j) => tokens[j] !== undefined && (tokens[j] in UNIT_WORDS || tokens[j] === 'in');
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const prev = tokens[i - 1];
    if (isNum(t)) { items.push({ t: 'num', v: parseFloat(t) }); continue; }
    if (t === 'in') {
      const nextIsUnit = tokens[i + 1] !== undefined && tokens[i + 1] in UNIT_WORDS;
      if (isNum(prev || '')) items.push({ t: 'unit', u: 'in' });
      else if (nextIsUnit) items.push({ t: 'conv' });
      else items.push({ t: 'unit', u: 'in' });
      continue;
    }
    if (t === 'into') {
      if (unitAt(i + 1)) items.push({ t: 'conv' });
      else items.push({ t: 'op', v: '*' });
      continue;
    }
    if (t === 'to' || t === 'as' || t === 'in to') { items.push({ t: 'conv' }); continue; }
    if (t in UNIT_WORDS) { items.push({ t: 'unit', u: UNIT_WORDS[t] }); continue; }
    if (t in OP_WORDS) {
      const v = OP_WORDS[t];
      items.push(v === '(' ? { t: 'lp' } : v === ')' ? { t: 'rp' } : { t: 'op', v });
      continue;
    }
    if (t === 'and') { items.push({ t: 'and' }); continue; }
    if (FILLER.has(t)) continue;
    return { error: HINT, bad: t };
  }
  return { items };
}

// ---------- expression building ----------
function buildExpr(items) {
  const parts = [];
  let run = [];          // consecutive values with no operator between them -> summed
  let andPending = false;
  const flush = () => {
    if (run.length) parts.push(run.length > 1 ? '(' + run.map((v) => v.expr).join(' + ') + ')' : run[0].expr);
    run = [];
    andPending = false;
  };
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.t === 'num') {
      const next = items[i + 1];
      let val;
      if (next && next.t === 'unit') {
        val = { expr: `(${it.v} ${UNITS[next.u].math})`, unit: next.u };
        i++;
      } else {
        const last = run[run.length - 1];
        if (last && last.unit === 'ft' && !andPending) val = { expr: `(${it.v} inch)`, unit: 'in' }; // 5'6 -> 5 ft 6 in
        else val = { expr: String(it.v), unit: null };
      }
      if (run.length && !andPending) {
        const last = run[run.length - 1];
        if (!last.unit || !val.unit) throw new Error(HINT); // "5 6", "2 5ft"
      }
      run.push(val);
      andPending = false;
      continue;
    }
    if (it.t === 'unit') {
      // unit after a bracket: (5+3) ft
      if (!run.length && parts[parts.length - 1] === ')') { parts.push(`* (1 ${UNITS[it.u].math})`); continue; }
      throw new Error(HINT);
    }
    if (it.t === 'and') { if (run.length) andPending = true; continue; }
    flush();
    if (it.t === 'op') parts.push(it.v);
    else if (it.t === 'lp') parts.push('(');
    else if (it.t === 'rp') parts.push(')');
  }
  flush();
  if (!parts.length) throw new Error(HINT);
  return parts.join(' ');
}

// ---------- number formatting ----------
function roundTo(x, d) {
  if (!Number.isFinite(x)) return x;
  const sign = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  if (a < 1e-9) return 0;
  if (a >= 1e15) return x;
  const clean = Number(a.toPrecision(12)); // drop float noise like 2641.6000000000004
  const r = Number(Math.round(Number(clean + 'e' + d)) + 'e-' + d);
  return r === 0 ? 0 : sign * r;
}
const fmt = (x, d) => {
  const r = roundTo(x, d);
  if (!Number.isFinite(r)) return String(r);
  return String(r).includes('e') ? r.toLocaleString('en-US', { maximumFractionDigits: d, useGrouping: false }) : String(r);
};

function kindOf(u) {
  for (const k of Object.keys(BASE)) {
    try { if (u.equalBase(evaluate('1 ' + BASE[k]))) return k; } catch { /* ignore */ }
  }
  return null;
}

// ---------- main entry ----------
function solve(input, opts = {}) {
  const decimals = Number.isInteger(opts.decimals) ? Math.max(0, Math.min(4, opts.decimals)) : 2;
  const text = String(input || '').trim();
  if (!text) return { ok: false, error: "Type something like '1500 mm to ft'" };

  try {
    const norm = normalize(text);
    const tokens = convertNumberWords(tokenize(norm));
    const c = classify(tokens);
    if (c.error) return { ok: false, error: c.error, bad: c.bad };
    let items = c.items;

    // split at the conversion word; the target is the first unit after it
    let target = null;
    const ci = items.findIndex((x) => x.t === 'conv');
    const lead = items.slice(0, Math.max(ci, 0)).every((x) => x.t === 'and');
    if (ci >= 0 && lead) {
      // "to mm 1'6"" — typed the target first, then pasted/typed the measurement
      const rest = items.slice(ci + 1);
      const ui = rest.findIndex((x) => x.t !== 'and');
      if (ui < 0 || rest[ui].t !== 'unit') return { ok: false, error: 'Convert to which unit? Try ft, in, mm, cm or m' };
      target = rest[ui].u;
      items = rest.slice(ui + 1);
      if (items.some((x) => x.t === 'conv')) return { ok: false, error: HINT };
    } else if (ci >= 0) {
      const right = items.slice(ci + 1).filter((x) => x.t !== 'and');
      const u = right.find((x) => x.t === 'unit');
      if (!u) return { ok: false, error: 'Convert to which unit? Try ft, in, mm, cm or m' };
      if (right.some((x) => x.t === 'num' || x.t === 'op')) return { ok: false, error: HINT };
      target = u.u;
      items = items.slice(0, ci);
    } else {
      // "1500 mm feet" — trailing unit not attached to a number is the target
      const last = items[items.length - 1];
      const before = items[items.length - 2];
      if (last && last.t === 'unit' && before && before.t === 'unit') {
        target = last.u;
        items = items.slice(0, -1);
      }
    }
    if (!items.length) return { ok: false, error: HINT };

    const expr = buildExpr(items);
    let res;
    try {
      res = evaluate(expr);
    } catch (e) {
      const msg = String(e && e.message || '');
      if (/units do not match|unit.*match|dimension/i.test(msg)) return { ok: false, error: "Can't mix those units — try '5 ft + 300 mm'" };
      return { ok: false, error: HINT };
    }

    // plain number
    if (typeof res === 'number' || (res && res.isUnit && res.dimensions && res.dimensions.every((d) => d === 0) && res.units.length === 0)) {
      const n = typeof res === 'number' ? res : res.toNumeric();
      if (!Number.isFinite(n)) return { ok: false, error: "Can't divide by zero" };
      if (target) return { ok: false, error: `Which unit is that number in? Try '${fmt(n, decimals)} mm to ${UNITS[target].label}'` };
      const t = fmt(n, decimals);
      return { ok: true, kind: 'number', main: { value: roundTo(n, decimals), text: t, unit: null }, others: [], expr };
    }
    if (!res || !res.isUnit) return { ok: false, error: HINT };

    const kind = kindOf(res);
    if (!kind) return { ok: false, error: "That gives an odd unit — try length or area" };
    if (target && UNITS[target].kind !== kind) {
      return { ok: false, error: `Can't turn ${kind} into ${UNITS[target].label}` };
    }
    const requested = new Set(items.filter((item) => item.t === 'unit').map((item) => item.u));
    requested.add(target);
    const liquid = kind === 'volume' && LIQUID_UNITS.some((key) => requested.has(key));
    const mainKey = target || (liquid ? 'l' : DEFAULT_MAIN[kind]);
    let otherKeys = OTHERS[kind];
    if (liquid) otherKeys = LIQUID_UNITS.filter((key) => !key.endsWith('floz') || requested.has(key));
    if (kind === 'length' && ['yd', 'mi', 'km'].some((key) => requested.has(key))) otherKeys = ['m', 'km', 'yd', 'mi', 'ft'];
    if (kind === 'area' && ['sqyd', 'acre', 'ha'].some((key) => requested.has(key))) otherKeys = ['sqm', 'sqft', 'sqyd', 'acre', 'ha'];
    const make = (key) => {
      const v = res.toNumber(UNITS[key].math);
      if (!Number.isFinite(v)) throw new Error('inf');
      return { value: roundTo(v, decimals), text: `${fmt(v, decimals)} ${UNITS[key].label}`, unit: UNITS[key].label };
    };
    const main = make(mainKey);
    const others = otherKeys.filter((k) => k !== mainKey).map(make);
    return { ok: true, kind, main, others, expr };
  } catch (e) {
    if (e && e.message === 'inf') return { ok: false, error: "Can't divide by zero" };
    return { ok: false, error: HINT };
  }
}

// Parse a single measurement for geometry callers that need the unrounded value.
// Numeric input and unitless text use the supplied fallback unit.
function parseLengthMm(input, fallback = 'mm') {
  const supported = ['mm', 'cm', 'm', 'in', 'ft'];
  if (!supported.includes(fallback)) return NaN;
  if (typeof input === 'number') return Number.isFinite(input) ? unit(input, UNITS[fallback].math).toNumber('mm') : NaN;
  if (typeof input !== 'string') return NaN;
  const tokens = convertNumberWords(tokenize(normalize(input)));
  const negative = tokens[0] === '-';
  if (negative) tokens.shift();
  const sign = negative ? -1 : 1;
  const { items } = classify(tokens);
  if (!items?.length || items[0].t !== 'num') return NaN;
  const [first, firstUnit, second, third, fourth] = items;
  if (!firstUnit) return sign * parseLengthMm(first.v, fallback);
  if (firstUnit.t !== 'unit' || !supported.includes(firstUnit.u)) return NaN;
  const primary = parseLengthMm(first.v, firstUnit.u);
  if (!second) return sign * primary;
  if (firstUnit.u !== 'ft') return NaN;
  const inches = second.t === 'and' ? third : second;
  const inchUnit = second.t === 'and' ? fourth : third;
  const count = second.t === 'and' ? 4 : 3;
  if (inches?.t !== 'num' || (inchUnit && (inchUnit.t !== 'unit' || inchUnit.u !== 'in')) ||
      items.length !== (inchUnit ? count + 1 : count)) return NaN;
  return sign * (primary + parseLengthMm(inches.v, 'in'));
}

module.exports = { solve, normalize, tokenize, roundTo, parseLengthMm, HINT };
