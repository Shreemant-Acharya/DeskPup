'use strict';
// Shared pixel-art helpers for the pet generators (make-pet.js, make-duster.js):
// 64x64 grids of '#rrggbb[aa]' strings (null = transparent), shape masks, layering,
// exact rotation, and a tiny dependency-free PNG/ICO encoder plus frame/icon/preview writers.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const S = 64; // sprite size
const ROOT = path.join(__dirname, '..');

// ---------- raster helpers ----------
const canvas = () => Array.from({ length: S }, () => new Array(S).fill(null));
const inside = (x, y) => x >= 0 && y >= 0 && x < S && y < S;
function px(g, x, y, c) { if (inside(x, y)) g[y][x] = c; }
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// shape masks, tested at pixel centres
const ell = (cx, cy, rx, ry) => (x, y) => ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1;
const box = (x0, y0, x1, y1) => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const any = (...fs) => (x, y) => fs.some((f) => f(x, y));
function poly(pts) {
  return (x, y) => {
    const X = x + 0.5, Y = y + 0.5; let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > Y) !== (yj > Y) && X < ((xj - xi) * (Y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
}
function paint(g, mask, color) {
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (mask(x, y)) px(g, x, y, typeof color === 'function' ? color(x, y) : color);
}

// Put `src` over `dst`. With `ring`, a 1px line is drawn where src's edge lies over existing pixels,
// so overlapping parts (ear over head, leg over body) stay readable.
function compose(dst, src, ring) {
  if (ring) {
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      if (src[y][x] || !dst[y][x]) continue;
      if (N4.some(([dx, dy]) => inside(x + dx, y + dy) && src[y + dy][x + dx])) dst[y][x] = ring;
    }
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (src[y][x]) dst[y][x] = src[y][x];
  return dst;
}
function layer(mask, color) { const g = canvas(); paint(g, mask, color); return g; }
function outlined(g, color) {
  const n = g.map((r) => r.slice());
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (g[y][x]) continue;
    if (N4.some(([dx, dy]) => inside(x + dx, y + dy) && g[y + dy][x + dx])) n[y][x] = color;
  }
  return n;
}
function shift(g, dx, dy) {
  if (!dx && !dy) return g;
  const n = canvas();
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (g[y][x]) px(n, x + dx, y + dy, g[y][x]);
  return n;
}
// Exact pixel rotation by three shears: every pixel moves, none are duplicated or lost.
function rotate(g, deg, cx, cy) {
  if (!deg) return g;
  const a = (deg * Math.PI) / 180, t = -Math.tan(a / 2), s = Math.sin(a);
  const n = canvas();
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (!g[y][x]) continue;
    let X = x + Math.round(t * (y - cy));
    const Y = y + Math.round(s * (X - cx));
    X += Math.round(t * (Y - cy));
    px(n, X, Y, g[y][x]);
  }
  return n;
}
// pattern stamp: map of char -> colour, '.' = skip
function stamp(g, rows, x0, y0, map) {
  rows.forEach((row, y) => [...row].forEach((ch, x) => { if (map[ch]) px(g, x0 + x, y0 + y, map[ch]); }));
}

// ---------- PNG / ICO encoding ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const rgba = (c) => (c ? [1, 3, 5, 7].map((i) => (i === 7 && c.length < 9 ? 255 : parseInt(c.slice(i, i + 2), 16))) : [0, 0, 0, 0]);
function encode(W, H, get) { // get(x,y) -> [r,g,b,a]
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) raw.set(get(x, y), y * (W * 4 + 1) + 1 + x * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const pngGrid = (g, scale = 1) => encode(g[0].length * scale, g.length * scale, (x, y) => rgba(g[Math.floor(y / scale)][Math.floor(x / scale)]));
// Area-averaged resize of a square grid (for small icons), premultiplied alpha.
function resized(g, size) {
  const n = g.length, k = 4;
  return encode(size, size, (x, y) => {
    let r = 0, gg = 0, b = 0, a = 0;
    for (let sy = 0; sy < k; sy++) for (let sx = 0; sx < k; sx++) {
      const c = rgba(g[Math.floor(((y + (sy + 0.5) / k) * n) / size)][Math.floor(((x + (sx + 0.5) / k) * n) / size)]);
      r += c[0] * c[3]; gg += c[1] * c[3]; b += c[2] * c[3]; a += c[3];
    }
    return a ? [r / a, gg / a, b / a, a / (k * k)].map(Math.round) : [0, 0, 0, 0];
  });
}
function ico(pngs) { // [{size, data}]
  const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = 6 + 16 * pngs.length;
  const dirs = pngs.map(({ size, data }) => {
    const d = Buffer.alloc(16);
    d[0] = size >= 256 ? 0 : size; d[1] = size >= 256 ? 0 : size;
    d.writeUInt16LE(1, 4); d.writeUInt16LE(32, 6); d.writeUInt32LE(data.length, 8); d.writeUInt32LE(offset, 12);
    offset += data.length; return d;
  });
  return Buffer.concat([head, ...dirs, ...pngs.map((p) => p.data)]);
}
// crop the opaque area of a grid into a centred square
function squareCrop(g, pad = 1) {
  let x0 = S, y0 = S, x1 = -1, y1 = -1;
  g.forEach((row, y) => row.forEach((c, x) => { if (c && c.length < 9) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }));
  const side = Math.max(x1 - x0, y1 - y0) + 1 + pad * 2;
  const ox = x0 - Math.floor((side - (x1 - x0 + 1)) / 2), oy = y0 - Math.floor((side - (y1 - y0 + 1)) / 2);
  return Array.from({ length: side }, (_, y) => Array.from({ length: side }, (_, x) => (g[oy + y] && g[oy + y][ox + x]) || null));
}

// ---------- writers ----------
function writeFrames(outDir, MOODS, drawPet, petJson) {
  fs.mkdirSync(outDir, { recursive: true });
  const keep = new Set(Object.entries(MOODS).flatMap(([m, fr]) => fr.map((_, i) => `${m}_${i + 1}.png`)));
  for (const f of fs.readdirSync(outDir)) {
    if (!f.endsWith('.png') || keep.has(f)) continue; // frames we write are overwritten in place
    try { fs.unlinkSync(path.join(outDir, f)); } catch (e) { console.warn(`Could not remove stale ${f}: ${e.code}`); }
  }
  let count = 0;
  for (const [mood, frames] of Object.entries(MOODS)) {
    frames.forEach((f, i) => { fs.writeFileSync(path.join(outDir, `${mood}_${i + 1}.png`), pngGrid(drawPet(f))); count++; });
  }
  fs.writeFileSync(path.join(outDir, 'pet.json'), JSON.stringify(petJson, null, 2));
  return count;
}

// App/tray/installer icons from a cropped face grid. Small sizes are area-averaged;
// big ones are scaled by a whole number (crisp pixels) and centred.
function writeIcons(face) {
  const assets = path.join(ROOT, 'assets');
  const faceIcon = (size) => {
    const k = Math.floor(size / face.length);
    if (k < 1) return resized(face, size);
    const off = Math.floor((size - face.length * k) / 2);
    return encode(size, size, (x, y) => {
      const gx = Math.floor((x - off) / k), gy = Math.floor((y - off) / k);
      return rgba(x >= off && y >= off && face[gy] && face[gy][gx]);
    });
  };
  fs.writeFileSync(path.join(assets, 'icon.png'), faceIcon(256));
  fs.writeFileSync(path.join(assets, 'tray.png'), faceIcon(32));
  fs.writeFileSync(path.join(assets, 'icon.ico'), ico([16, 20, 24, 32, 40, 48, 64, 128, 256].map((size) => ({ size, data: faceIcon(size) }))));
}

// Preview sheets (one row per mood) on dark and light checkerboards, scaled x3.
function writePreviews(prefix, MOODS, drawPet) {
  const rows = Object.entries(MOODS), cols = Math.max(...rows.map(([, f]) => f.length));
  const dir = path.join(ROOT, 'tools', 'out');
  fs.mkdirSync(dir, { recursive: true });
  const files = [];
  for (const [name, bg] of [['dark', ['#1e1f24', '#25272e']], ['light', ['#f4f4f4', '#e8e8e8']]]) {
    const sheet = Array.from({ length: S * rows.length }, () => new Array(S * cols).fill(null));
    rows.forEach(([, frames], r) => frames.forEach((f, c) => {
      const g = drawPet(f);
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const base = bg[((x >> 3) + (y >> 3)) % 2], p = g[y][x];
        let col = base;
        if (p && p.length === 9) { // blend translucent pixels
          const [r1, g1, b1, a] = rgba(p), [r0, g0, b0] = rgba(base), t = a / 255;
          col = '#' + [r0 + (r1 - r0) * t, g0 + (g1 - g0) * t, b0 + (b1 - b0) * t].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
        } else if (p) col = p;
        sheet[r * S + y][c * S + x] = col;
      }
    }));
    const file = path.join(dir, `${prefix}-${name}.png`);
    fs.writeFileSync(file, pngGrid(sheet, 3));
    files.push(file);
  }
  return files;
}

module.exports = {
  S, ROOT, canvas, inside, px, N4, ell, box, any, poly, paint, compose, layer, outlined, shift, rotate, stamp,
  rgba, encode, pngGrid, resized, ico, squareCrop, writeFrames, writeIcons, writePreviews,
};
