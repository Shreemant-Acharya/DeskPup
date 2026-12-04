'use strict';
// Converts runs of spoken number words inside a token list into digit tokens.
//   ["five","point","five","feet"]            -> ["5.5","feet"]
//   ["twelve","hundred"]                      -> ["1200"]
//   ["one","thousand","five","hundred"]       -> ["1500"]
//   ["one","hundred","and","fifty"]           -> ["150"]
//   ["five","and","a","half"]                 -> ["5.5"]

const ONES = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS = {
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SCALES = {
  hundred: 100, thousand: 1000, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5,
  million: 1e6, crore: 1e7, crores: 1e7,
};
const DECIMAL_DIGITS = { ...Object.fromEntries(Object.entries(ONES).filter(([, v]) => v < 10)), oh: 0, o: 0 };
const FRACTIONS = { half: 0.5, quarter: 0.25 };

const isDigits = (t) => /^\d+(\.\d+)?$/.test(t);
const isWordNum = (t) => t in ONES || t in TENS;

function startsNumber(tokens, i) {
  const w = tokens[i], next = tokens[i + 1];
  if (w === undefined) return false;
  if (isWordNum(w) || w in SCALES) return true;
  if (w === 'a' && next in SCALES) return true;
  if (w === 'point' && (next in DECIMAL_DIGITS || isDigits(next || ''))) return true;
  if (isDigits(w) && (next === 'point' || next in SCALES || next === 'and')) return true;
  return false;
}

// Reads the digits after "point": "five" -> "5", "two five" -> "25", "twenty five" -> "25".
function readDecimals(tokens, i) {
  let digits = '';
  while (i < tokens.length) {
    const w = tokens[i];
    if (w in DECIMAL_DIGITS) { digits += DECIMAL_DIGITS[w]; i++; continue; }
    if (/^\d+$/.test(w)) { digits += w; i++; continue; }
    if (w in TENS || (w in ONES && ONES[w] >= 10)) {
      let v = TENS[w] ?? ONES[w];
      i++;
      if (w in TENS && tokens[i] in ONES && ONES[tokens[i]] < 10 && ONES[tokens[i]] > 0) { v += ONES[tokens[i]]; i++; }
      digits += String(v);
      continue;
    }
    break;
  }
  return { digits, next: i };
}

function parseRun(tokens, start) {
  let i = start, total = 0, current = 0, any = false, last = null, decimals = '';
  while (i < tokens.length) {
    const w = tokens[i], next = tokens[i + 1];
    if (isDigits(w) && !any) {
      current = parseFloat(w); any = true; last = 'digits'; i++; continue;
    }
    if (w in ONES) {
      const v = ONES[w];
      if (last === 'ones' || last === 'teen' || last === 'digits') break;
      if (last === 'tens' && v >= 10) break;
      current += v; any = true; last = v < 10 ? 'ones' : 'teen'; i++; continue;
    }
    if (w in TENS) {
      if (last && last !== 'scale' && last !== 'a') break;
      current += TENS[w]; any = true; last = 'tens'; i++; continue;
    }
    if (w === 'hundred') {
      current = (current || 1) * 100; any = true; last = 'scale'; i++; continue;
    }
    if (w in SCALES) {
      total += (current || 1) * SCALES[w]; current = 0; any = true; last = 'scale'; i++; continue;
    }
    if (w === 'a' && next in SCALES && !any) { current = 1; last = 'a'; i++; continue; }
    if (w === 'and' && any && last === 'scale' && isWordNum(next || '')) { i++; continue; }
    if (w === 'point') {
      const r = readDecimals(tokens, i + 1);
      if (r.digits) { decimals = r.digits; i = r.next; any = true; }
      break;
    }
    break;
  }
  if (!any) return null;
  let value = total + current;
  let str = decimals ? `${value}.${decimals}` : String(value);
  // "five and a half", "two and a quarter"
  if (tokens[i] === 'and' && tokens[i + 1] === 'a' && tokens[i + 2] in FRACTIONS) {
    str = String(parseFloat(str) + FRACTIONS[tokens[i + 2]]);
    i += 3;
  }
  return { value: str, next: i };
}

function convertNumberWords(tokens) {
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    if (startsNumber(tokens, i)) {
      const r = parseRun(tokens, i);
      if (r && r.next > i) { out.push(r.value); i = r.next; continue; }
    }
    out.push(tokens[i]);
    i++;
  }
  return out;
}

module.exports = { convertNumberWords, ONES, TENS, SCALES };
