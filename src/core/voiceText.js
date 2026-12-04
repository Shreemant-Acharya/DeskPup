'use strict';
// Voice input helpers. Pure functions (unit-tested); no solving here.
//
// WORDS is the recognizer's grammar: only words the bundled vosk-model-small-en-in-0.4 knows (it rejects the
// rest — no "lakh", "crore", "metre", "cm", "sq"), so recognition stays inside calculator talk. The model
// spells abbreviations out letter by letter ("m. m."), and spells units the American way.
const WORDS = [
  // numbers
  'zero', 'oh', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty', 'forty',
  'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'thousand', 'million', 'point', 'and', 'a', 'half', 'quarter',
  // operations
  'plus', 'minus', 'times', 'into', 'by', 'divided', 'multiplied', 'multiply', 'over', 'x', 'add', 'subtract', 'less', 'from',
  'percent', 'of',
  // units
  'feet', 'foot', 'inch', 'inches', 'millimeter', 'millimeters', 'mm', 'm.', 'c.', 'centimeter', 'centimeters',
  'meter', 'meters', 'mil', 'yard', 'yards', 'square', 'cubic', 'kilometer', 'kilometers',
  // glue
  'to', 'in', 'convert', 'how', 'many', 'what', 'is', 'equals', 'equal', 'the',
  '[unk]',
];

const UNIT = String.raw`(?:feet|foot|ft|inch|inches|in|mm|cm|m|millimeters?|centimeters?|meters?|mils?|yards?|kilometers?|km)`;
// "five feet two inches" is a measurement, not "five feet to inches": a unit followed by its own sub-unit keeps the number.
const SUBUNIT = { feet: 'inch', foot: 'inch', ft: 'inch', meter: 'centimeter', meters: 'centimeter', m: 'cm' };
const unitKey = (u) => u.replace(/^(inch)es$/, '$1').replace(/^(centimeter)s$/, '$1');

function cleanVoice(text) {
  let t = ' ' + String(text || '').toLowerCase().replace(/\[unk\]/g, ' ') + ' ';
  t = t
    .replace(/\bm\.\s*m\.?(?=\s)/g, 'mm')            // "m. m." -> mm
    .replace(/\bc\.\s*m\.?(?=\s)/g, 'cm')            // "c. m." -> cm
    .replace(/\bk\.\s*m\.?(?=\s)/g, 'km')
    .replace(/\bm\.(?=\s)/g, 'm')                    // "m." alone -> m
    .replace(/\bc\.(?=\s)/g, ' ')                    // a stray "c." means nothing
    .replace(/\bfeed\b/g, 'feet')
    .replace(/\s+/g, ' ');
  // "fifteen hundred mm two feet" -> "... mm to feet" (to / two sound the same)
  // But "five feet two inches to mm" is a measurement (5'2"): a unit, "two", then its own sub-unit with more
  // words after it keeps the number. With nothing after it, "five feet to inches" is the likelier request.
  t = t.replace(new RegExp(String.raw`\b(${UNIT}) two ((?:square |cubic )?)(${UNIT})\b`, 'g'), (all, u1, pre, u2, off, src) => {
    const rest = src.slice(off + all.length).trim();
    if (!pre && SUBUNIT[u1] && SUBUNIT[u1] === unitKey(u2) && rest) return all;
    return `${u1} to ${pre}${u2}`;
  });
  return t.replace(/\s+/g, ' ').trim();
}

// Spoken numbers shown as digits so the box is easy to check and edit: "fifteen hundred mm to feet" -> "1500 mm to feet".
function voiceToDisplay(text, convertNumberWords) {
  const cleaned = cleanVoice(text);
  if (!cleaned) return '';
  return convertNumberWords(cleaned.split(' ')).join(' ');
}

module.exports = { WORDS, cleanVoice, voiceToDisplay };
