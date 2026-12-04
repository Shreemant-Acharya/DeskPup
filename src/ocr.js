'use strict';
// Offline OCR for pasted snips. Runs tesseract.js in Electron's main process (Node build, worker_threads),
// with the WASM core and eng.traineddata read from node_modules. The renderer has already scaled and
// binarized the snip (renderer/prep.js) — nothing is downloaded.

const path = require('path');
const { createWorker, OEM, PSM } = require('tesseract.js');
const { cleanText } = require('./core/ocrText');

// Packaged builds unpack these from the asar archive (see build.asarUnpack in package.json).
const unpacked = (p) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const LANG_PATH = unpacked(path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0'));
const WORKER_PATH = unpacked(path.join(path.dirname(require.resolve('tesseract.js/package.json')), 'src', 'worker-script', 'node', 'index.js'));

// Lowercase only: with capitals allowed, foot/inch marks get read as "I".
const WHITELIST = `0123456789.,'"/-+x*()=: ftinmcsqeoh`; // + e o h for feet, to, inch(es)

let workerP = null;
function getWorker() {
  if (!workerP) {
    workerP = (async () => {
      const w = await createWorker('eng', OEM.TESSERACT_ONLY /* the legacy engine keeps ' and " marks; the LSTM one drops them */, {
        langPath: LANG_PATH,
        workerPath: WORKER_PATH,
        gzip: true,
        cacheMethod: 'none',
      });
      await w.setParameters({
        tessedit_char_whitelist: WHITELIST,
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
        preserve_interword_spaces: '1',
      });
      return w;
    })().catch((e) => { workerP = null; throw e; });
  }
  return workerP;
}

function withTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => { shutdown(); rej(new Error('timed out')); }, ms); })])
    .finally(() => clearTimeout(t));
}

async function recognize(dataUrl) {
  const m = /^data:image\/[a-z+.-]+;base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!m) return { ok: false, error: 'That paste was not an image' };
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 20 * 1024 * 1024) return { ok: false, error: 'That snip is too big' };
  try {
    // Never leave the "[reading snip…]" placeholder hanging: if the worker can't start or stalls, give up.
    const { data } = await withTimeout((async () => (await getWorker()).recognize(buf))(), 30000);
    const text = cleanText(data && data.text);
    if (!text) return { ok: false, error: "Couldn't read any text in that snip" };
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: 'OCR failed: ' + (e && e.message || e) };
  }
}

async function shutdown() {
  const p = workerP;
  workerP = null; // the next snip starts a fresh worker, even if this one never finished starting
  if (!p) return;
  try { (await p).terminate(); } catch { /* ignore */ }
}

module.exports = { recognize, cleanText, shutdown, WHITELIST };
