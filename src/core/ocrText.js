'use strict';
// Tidy raw OCR text into something the solver understands. Pure function (unit-tested); no solving here.
function cleanText(t) {
  return String(t || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[‘’′`´]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/''/g, '"')
    .replace(/(\d)ii(?!n)/g, '$1"')                            // inch mark read as "ii": 4ii -> 4"
    .replace(/(\d)[iI|](?=\s*[\d-])/g, "$1'")                      // foot mark read as "i": 1i6" -> 1'6"
    .replace(/(\d)'(\s*\d+(?:\.\d+)?)'(?![\d'"])/g, "$1'$2\"")     // feet then feet is meaningless: 5' 6' -> 5' 6"
    .replace(/\bf[e368c]{2}t\b/gi, 'feet')                     // "feet" with its e's misread: f86t -> feet
    .replace(/\bt0\b/gi, 'to')                               // "t0 cm" -> "to cm"
    .replace(/(\d|ft|in|mm|cm|m|['"])\s*[×xX*]\s*(?=\d)/g, '$1 x ') // "12.5ftx10ft", "10'6"x12'"
    .replace(/(\d)(ft|in|mm|cm|m)\b/gi, '$1 $2')                // "10ft" -> "10 ft"
    .replace(/\s+/g, ' ')
    .trim();
}
module.exports = { cleanText };
