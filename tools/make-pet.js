'use strict';
// Generates DeskPup's default pet ("Bolt", a little pixel robot dog) as PNG frames,
// plus the app/tray icons. No dependencies: a tiny PNG/ICO encoder lives below.
//   node tools/make-pet.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const S = 32; // sprite size
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'assets', 'pets', 'default');

const C = {
  outline: '#1a2440',
  body: '#dfe8f5', bodyShade: '#a9b8cf', bodyLight: '#ffffff',
  screen: '#22304f', screenEdge: '#33446b',
  eye: '#5ef0ff', eyeDim: '#2a9fb8',
  ear: '#7b8cab', earShade: '#5d6d8a',
  collar: '#ff8a3d', tag: '#ffd34d',
  leg: '#b9c7dc', paw: '#7b8cab',
  wave: '#5ef0ff',
  question: '#ffd34d',
  dots: '#ffd34d',
  blush: '#ff7fa8',
  bulb: { idle: '#6ee36e', listening: '#ff5a5a', thinking: '#ffd34d', answering: '#5ef0ff', confused: '#ff9f43' },
};

// ---------- tiny raster ----------
function canvas() { return Array.from({ length: S }, () => new Array(S).fill(null)); }
function px(g, x, y, c) { if (x >= 0 && y >= 0 && x < S && y < S) g[y][x] = c; }
function rect(g, x0, y0, x1, y1, c) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) px(g, x, y, c); }
function rrect(g, x0, y0, x1, y1, c) { // rect with 1px cut corners
  rect(g, x0, y0, x1, y1, c);
  for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) g[y] && (g[y][x] = null);
}
function shift(g, dx, dy) {
  const n = canvas();
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (g[y][x]) px(n, x + dx, y + dy, g[y][x]);
  return n;
}
function outline(g) { // 4-neighbour outline around every opaque pixel
  const n = g.map((r) => r.slice());
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (g[y][x]) continue;
    const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => g[y + dy] && g[y + dy][x + dx] && g[y + dy][x + dx] !== C.outline);
    if (near) n[y][x] = C.outline;
  }
  return n;
}
function text(g, pattern, x0, y0, c) { // pattern: array of strings, '#' = pixel
  pattern.forEach((row, y) => [...row].forEach((ch, x) => ch === '#' && px(g, x0 + x, y0 + y, c)));
}

// ---------- the pet ----------
// opts: mood, earsUp, tail (0|1|2), eyes, bounce, dots, waves, question, blink
function drawPet(o) {
  const g = canvas();
  const mood = o.mood;

  // tail (behind body) â€” wags between three poses
  const tails = [
    [[25, 19], [26, 18], [27, 17], [28, 16]],
    [[25, 20], [26, 20], [27, 19], [28, 19]],
    [[25, 21], [26, 22], [27, 22], [28, 23]],
  ];
  for (const [x, y] of tails[o.tail ?? 0]) { px(g, x, y, C.ear); px(g, x, y + 1, C.earShade); }
  const tip = tails[o.tail ?? 0][3];
  px(g, tip[0] + 1, tip[1], C.bulb[mood]);

  // legs
  for (const lx of [10, 14, 18, 22]) {
    rect(g, lx, 25, lx + 1, 28, C.leg);
    rect(g, lx, 29, lx + 1, 29, C.paw);
  }
  // body
  rrect(g, 9, 18, 24, 26, C.body);
  rect(g, 10, 25, 23, 26, C.bodyShade);
  rect(g, 11, 20, 13, 20, C.bodyLight);
  // panel on body
  rect(g, 16, 21, 21, 23, C.bodyShade);
  px(g, 17, 22, C.bulb[mood]); px(g, 19, 22, C.eyeDim);
  // collar
  rect(g, 9, 18, 24, 18, C.collar);
  px(g, 16, 19, C.tag); px(g, 17, 19, C.tag);

  // head
  rrect(g, 8, 6, 23, 17, C.body);
  rect(g, 9, 16, 22, 17, C.bodyShade);
  rect(g, 9, 7, 11, 7, C.bodyLight);
  // screen face
  rrect(g, 10, 8, 21, 15, C.screen);
  rect(g, 11, 8, 20, 8, C.screenEdge);

  // ears
  if (o.earsUp) {
    rect(g, 8, 2, 10, 5, C.ear); px(g, 9, 1, C.ear); px(g, 9, 3, C.earShade); px(g, 9, 4, C.earShade);
    rect(g, 21, 2, 23, 5, C.ear); px(g, 22, 1, C.ear); px(g, 22, 3, C.earShade); px(g, 22, 4, C.earShade);
  } else {
    rect(g, 5, 7, 7, 13, C.ear); rect(g, 6, 14, 7, 14, C.ear); rect(g, 6, 9, 6, 12, C.earShade);
    rect(g, 24, 7, 26, 13, C.ear); rect(g, 24, 14, 25, 14, C.ear); rect(g, 25, 9, 25, 12, C.earShade);
  }

  // antenna + bulb
  rect(g, 15, 3, 16, 5, C.earShade);
  rect(g, 15, 1, 16, 2, o.bulbOff ? C.earShade : C.bulb[mood]);

  // eyes / face on the screen
  const E = C.eye;
  switch (o.eyes) {
    case 'blink':
      rect(g, 12, 11, 14, 11, E); rect(g, 17, 11, 19, 11, E); break;
    case 'big':
      rect(g, 12, 10, 14, 12, E); rect(g, 17, 10, 19, 12, E);
      px(g, 12, 10, C.bodyLight); px(g, 17, 10, C.bodyLight); break;
    case 'up':
      rect(g, 13, 9, 14, 10, E); rect(g, 18, 9, 19, 10, E); break;
    case 'happy': // ^ ^
      px(g, 12, 11, E); px(g, 13, 10, E); px(g, 14, 11, E);
      px(g, 17, 11, E); px(g, 18, 10, E); px(g, 19, 11, E);
      rect(g, 14, 13, 17, 13, E); px(g, 13, 12, E); px(g, 18, 12, E);
      px(g, 11, 13, C.blush); px(g, 20, 13, C.blush); break;
    case 'confused': // one big, one squint, wobbly mouth
      rect(g, 12, 10, 14, 12, E); rect(g, 17, 11, 19, 11, E);
      px(g, 14, 14, E); px(g, 15, 13, E); px(g, 16, 14, E); px(g, 17, 13, E); break;
    default: // normal
      rect(g, 12, 10, 13, 12, E); rect(g, 18, 10, 19, 12, E);
      rect(g, 14, 14, 17, 14, C.eyeDim);
  }
  if (o.dots !== undefined) { // thinking dots on the screen
    for (let i = 0; i < 3; i++) px(g, 13 + i * 2, 13, i <= o.dots ? C.dots : C.screenEdge);
  }
  if (o.waves) { // listening sound waves
    const w = o.waves; // 1 or 2
    px(g, 3, 9, C.wave); px(g, 3, 10, C.wave); px(g, 28, 9, C.wave); px(g, 28, 10, C.wave);
    if (w > 1) { rect(g, 1, 8, 1, 11, C.wave); rect(g, 30, 8, 30, 11, C.wave); }
  }
  if (o.question !== undefined) {
    text(g, ['.###.', '#...#', '...#.', '..#..', '.....', '..#..'], 26, 0 + o.question, C.question);
  }

  let out = outline(g);
  if (o.bounce) out = shift(out, 0, -o.bounce);
  return out;
}

const MOODS = {
  idle: [
    { tail: 0 }, { tail: 1 }, { tail: 2 }, { tail: 1 }, { tail: 0, eyes: 'blink' }, { tail: 1 },
  ],
  listening: [
    { earsUp: true, eyes: 'big', waves: 1, tail: 1 },
    { earsUp: true, eyes: 'big', waves: 2, tail: 1 },
    { earsUp: true, eyes: 'big', waves: 1, tail: 1, bulbOff: true },
    { earsUp: true, eyes: 'big', waves: 2, tail: 1 },
  ],
  thinking: [
    { eyes: 'up', dots: 0, tail: 1 }, { eyes: 'up', dots: 1, tail: 1, bulbOff: true },
    { eyes: 'up', dots: 2, tail: 1 }, { eyes: 'up', dots: -1, tail: 1, bulbOff: true },
  ],
  answering: [
    { eyes: 'happy', tail: 0, earsUp: true }, { eyes: 'happy', tail: 2, bounce: 1, earsUp: true },
    { eyes: 'happy', tail: 0, bounce: 2, earsUp: true }, { eyes: 'happy', tail: 2, bounce: 1, earsUp: true },
  ],
  confused: [
    { eyes: 'confused', tail: 1, question: 1 }, { eyes: 'confused', tail: 1, question: 0 },
    { eyes: 'confused', tail: 1, question: 1, bulbOff: true },
  ],
};

// ---------- PNG / ICO encoding ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function hex(c) { return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]; }
function png(grid, scale = 1) {
  const W = Math.round(S * scale);
  const raw = Buffer.alloc((W * 4 + 1) * W);
  for (let y = 0; y < W; y++) {
    raw[y * (W * 4 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const c = grid[Math.floor(y / scale)][Math.floor(x / scale)];
      const o = y * (W * 4 + 1) + 1 + x * 4;
      if (c) { const [r, g, b] = hex(c); raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255; }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(W, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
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

// ---------- write ----------
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png')) fs.unlinkSync(path.join(OUT, f));
let count = 0;
for (const [mood, frames] of Object.entries(MOODS)) {
  frames.forEach((f, i) => { fs.writeFileSync(path.join(OUT, `${mood}_${i + 1}.png`), png(drawPet({ mood, ...f }))); count++; });
}
fs.writeFileSync(path.join(OUT, 'pet.json'), JSON.stringify({
  name: 'Bolt (default)', fps: { idle: 4, listening: 6, thinking: 6, answering: 8, confused: 4 }, scale: 4,
}, null, 2));

// icons + a preview sheet
const face = drawPet({ mood: 'answering', eyes: 'happy', tail: 0, earsUp: true });
const assets = path.join(ROOT, 'assets');
fs.writeFileSync(path.join(assets, 'icon.png'), png(face, 8));
fs.writeFileSync(path.join(assets, 'tray.png'), png(drawPet({ mood: 'idle', tail: 0 }), 1));
fs.writeFileSync(path.join(assets, 'icon.ico'), ico([16, 32, 48, 64, 128, 256].map((size) => ({
  size, data: png(face, size / S),
}))));
// preview: every frame in a row per mood, 4x scale
const rows = Object.entries(MOODS);
const cols = Math.max(...rows.map(([, f]) => f.length));
const sheet = Array.from({ length: S * rows.length }, () => new Array(S * cols).fill(null));
rows.forEach(([mood, frames], r) => frames.forEach((f, c) => {
  const g = drawPet({ mood, ...f });
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) sheet[r * S + y][c * S + x] = g[y][x] || ((x + y) % 2 ? '#3a3f4b' : '#2f343e');
}));
// reuse png() by temporarily treating sheet as non-square: small dedicated encoder
function pngRect(grid, scale) {
  const H = grid.length * scale, W = grid[0].length * scale;
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = grid[Math.floor(y / scale)][Math.floor(x / scale)]; const o = y * (W * 4 + 1) + 1 + x * 4;
    if (c) { const [r, g, b] = hex(c); raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255; }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
fs.mkdirSync(path.join(ROOT, 'tools', 'out'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'tools', 'out', 'preview.png'), pngRect(sheet, 6));
console.log(`Wrote ${count} frames to ${path.relative(ROOT, OUT)} + icons + tools/out/preview.png`);
