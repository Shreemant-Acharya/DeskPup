'use strict';
// Prepare a pasted snip for OCR: find how tall the text lines are, scale so letters are ~40px tall
// (what the Tesseract engine reads best), then turn it into black text on white (dark-mode snips too).
// eslint-disable-next-line no-unused-vars
async function prepSnip(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const w0 = img.naturalWidth, h0 = img.naturalHeight;

  // 1) measure at 1x: Otsu threshold, then the tallest run of rows containing ink
  const m = binarize(img, w0, h0, 1, 0);
  let runs = [], start = -1;
  for (let yy = 0; yy <= h0; yy++) {
    let ink = false;
    if (yy < h0) for (let xx = 0; xx < w0; xx++) if (m.ink[yy * w0 + xx]) { ink = true; break; }
    if (ink && start < 0) start = yy;
    if (!ink && start >= 0) { runs.push(yy - start); start = -1; }
  }
  runs = runs.filter((r) => r >= 4).sort((a, b) => a - b);
  const lineH = runs.length ? runs[runs.length - 1] : h0;
  let K = Math.min(4, Math.max(1, 40 / lineH));
  K = Math.min(K, 2400 / w0, Math.sqrt(4e6 / (w0 * h0)));
  K = Math.max(K, 0.5);

  // 2) scale, binarize again, black ink on white
  const PAD = 24;
  const r = binarize(img, w0, h0, K, PAD);
  const a = r.im.data;
  for (let i = 0; i < r.ink.length; i++) {
    const v = r.ink[i] ? 0 : 255;
    a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = v; a[i * 4 + 3] = 255;
  }
  r.ctx.putImageData(r.im, 0, 0);
  return r.canvas.toDataURL('image/png');
}

function binarize(img, w0, h0, K, PAD) {
  const iw = Math.max(1, Math.round(w0 * K)), ih = Math.max(1, Math.round(h0 * K));
  const W = iw + 2 * PAD, H = ih + 2 * PAD;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, PAD, PAD, iw, ih);
  const im = ctx.getImageData(0, 0, W, H), d = im.data, n = W * H;
  const g = new Uint8Array(n), hist = new Uint32Array(256);
  let sum = 0, cnt = 0;
  for (let yy = PAD; yy < PAD + ih; yy++) for (let xx = PAD; xx < PAD + iw; xx++) {
    const i = yy * W + xx;
    const v = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
    g[i] = v; hist[v]++; sum += v; cnt++;
  }
  let sB = 0, wB = 0, best = -1, T = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = cnt - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; T = t; }
  }
  let above = 0;
  for (let t = T + 1; t < 256; t++) above += hist[t];
  const darkBg = above < cnt / 2; // most pixels dark -> light text on dark background
  const ink = new Uint8Array(n);
  for (let yy = PAD; yy < PAD + ih; yy++) for (let xx = PAD; xx < PAD + iw; xx++) {
    const i = yy * W + xx;
    ink[i] = darkBg ? g[i] > T : g[i] <= T;
  }
  return { canvas, ctx, im, ink };
}
