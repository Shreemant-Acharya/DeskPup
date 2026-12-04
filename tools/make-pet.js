'use strict';
// Generates DeskPup's default pet, "Biscuit", a chubby white Labrador puppy, as 64x64 PNG frames,
// plus the app/tray icons and preview sheets. Every pixel is computed here from simple shapes;
// no dependencies (a tiny PNG/ICO encoder lives at the bottom).
//   node tools/make-pet.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const S = 64; // sprite size
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'assets', 'pets', 'default');

const C = {
  outline: '#4a2f22',               // soft dark brown silhouette line
  line: '#c9a47c',                  // softer line between overlapping parts
  furLight: '#ffffff', fur: '#fff8ec', fur1: '#f5e5c8', fur2: '#e4ca9f',
  ear: '#f2dab2', ear1: '#e5c796', ear2: '#d4b07c',
  eye: '#2a1b14', eyeHi: '#ffffff', eyeGlint: '#7a5a4a', sclera: '#fffaf2', brow: '#b48a62',
  nose: '#2a1b14', noseHi: '#7d5d4c',
  mouth: '#6e3229', tongue: '#f27b8d', tongue1: '#d65a70',
  cheek: '#f8b2ab',
  collar: '#d9343c', collar1: '#a8232b', tag: '#f5c63a', tag1: '#c8961c', tagHi: '#fff1b0',
  wave: '#6cc4ff', dot: '#ffffff', question: '#ffb340',
  shadow: '#3c3c4659',
};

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
// round-ish body shading, light from the top-left
function shadeE(cx, cy, rx, ry, [light, base, s1, s2]) {
  return (x, y) => {
    const nx = (x + 0.5 - cx) / rx, ny = (y + 0.5 - cy) / ry;
    const d = nx * 0.45 + ny * 0.9;
    if (d > 0.68) return s2;
    if (d > 0.32) return s1;
    if (d < -0.5 && nx * nx + ny * ny < 0.45) return light;
    return base;
  };
}
const FUR = [C.furLight, C.fur, C.fur1, C.fur2];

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
function outlined(g, color = C.outline) {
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

// ---------- face parts ----------
const EYES = {
  normal: ['.eeee.', 'eHHeee', 'eHHeee', 'eeeeee', 'eeeege', 'eeeeee', '.eeee.'],
  blink: ['......', '......', '......', 'e....e', '.eeee.', '......', '......'],
  happy: ['......', '......', '.eeee.', 'e....e', '......', '......', '......'],
  up: ['.eeee.', 'ewweee', 'ewweHe', 'ewwwee', 'ewwwwe', 'ewwwwe', '.eeee.'],
  upL: ['.eeee.', 'eeewwe', 'eHewwe', 'eewwwe', 'ewwwwe', 'ewwwwe', '.eeee.'],
  upR: ['.eeee.', 'ewweee', 'ewweHe', 'ewweee', 'ewwwwe', 'ewwwwe', '.eeee.'],
  half: ['......', '......', 'eeeeee', 'eHHeee', 'eeeege', 'eeeeee', '.eeee.'],
};
const EYE_MAP = { e: C.eye, H: C.eyeHi, g: C.eyeGlint, w: C.sclera };
const MOUTHS = { // origin (21,30), 12 wide; m = mouth line, t/T = tongue
  open: ['m....mm....m', '.mmmmmmmmmm.', '..mmttttmm..', '...mtTTtm...', '....mmmm....'],
  tongue: ['m....mm....m', '.mmmmmmmmmm.', '..mmttttmm..', '...mtTTtm...', '...mtTTtm...', '....mttm....', '.....mm.....'],
  w: ['.....mm.....', '...m.mm.m...', '....m..m....'],
  o: ['.....mm.....', '.....mm.....', '....mttm....', '.....mm.....'],
};
const MOUTH_MAP = { m: C.mouth, t: C.tongue, T: C.tongue1 };

const EARS = {
  flop: [
    [[17, 10], [11, 12], [7, 20], [7, 28], [10, 33], [14, 32], [17, 25], [19, 14]],
    [[44, 9], [50, 12], [54, 20], [54, 27], [51, 32], [47, 30], [45, 23], [43, 14]],
  ],
  perk: [
    [[19, 11], [13, 6], [7, 6], [4, 10], [6, 15], [12, 17], [18, 15]],
    [[43, 10], [49, 5], [55, 5], [58, 9], [56, 14], [50, 16], [44, 14]],
  ],
};
function earColor(pts) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const tall = y1 - y0 > x1 - x0;
  const outward = pts[0][0] < 31 ? (x) => (x1 - x) / (x1 - x0) : (x) => (x - x0) / (x1 - x0);
  return (x, y) => {
    const t = tall ? (y + 0.5 - y0) / (y1 - y0) : outward(x + 0.5);
    return t > 0.84 ? C.ear2 : t > 0.6 ? C.ear1 : C.ear;
  };
}

// ---------- the pup ----------
const HEAD = { cx: 31, cy: 23, rx: 18, ry: 15.5 };
const NECK = [31, 37]; // pivot for head tilts

function drawHead(o) {
  const g = layer(ell(HEAD.cx, HEAD.cy, HEAD.rx, HEAD.ry), shadeE(HEAD.cx, HEAD.cy, HEAD.rx, HEAD.ry, FUR));
  // muzzle: lighter, pushed a little left so the pup faces slightly to the side
  paint(g, ell(26.5, 30.5, 9.5, 6.5), (x, y) => (y >= 35 ? C.fur1 : x < 22 && y < 28 ? C.furLight : C.fur));
  for (const pts of EARS[o.ears || 'flop']) compose(g, layer(poly(pts), earColor(pts)), C.line);
  // cheeks
  paint(g, any(box(14, 27, 16, 28), box(36, 27, 38, 28)), C.cheek);
  // eyes
  const eyes = o.eyes || 'normal';
  stamp(g, EYES[eyes === 'confused' ? 'normal' : eyes], 17, 18, EYE_MAP);
  stamp(g, EYES[eyes === 'confused' ? 'normal' : eyes], 31, 18, EYE_MAP);
  if (eyes === 'confused') { // one eyebrow raised
    stamp(g, ['..bb', 'bb..'], 31, 14, { b: C.brow });
    stamp(g, ['bbbb'], 17, 16, { b: C.brow });
  }
  // nose
  stamp(g, ['.nnnn.', 'nhnnnn', '.nnnn.', '..nn..'], 24, 26, { n: C.nose, h: C.noseHi });
  stamp(g, MOUTHS[o.mouth || 'open'], 21, 30, MOUTH_MAP);
  return g;
}

const TAIL_ANGLES = [-18, -34, -50, -66];
function drawTail(pose) {
  const a = (TAIL_ANGLES[pose] * Math.PI) / 180, len = 12, base = [44.5, 51.5];
  const ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux; // n points "under" the tail
  const samples = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24, bend = Math.sin(Math.PI * t) * 1.5;
    samples.push({ x: base[0] + ux * len * t - nx * bend, y: base[1] + uy * len * t - ny * bend, r: 3.7 - 1.5 * t });
  }
  const g = canvas();
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const X = x + 0.5, Y = y + 0.5;
    let best = null;
    for (const s of samples) { const d = Math.hypot(X - s.x, Y - s.y); if (d <= s.r && (!best || d < best.d)) best = { d, s }; }
    if (!best) continue;
    const side = ((X - best.s.x) * nx + (Y - best.s.y) * ny) / best.s.r; // -1 top .. +1 underside
    g[y][x] = side > 0.45 ? C.fur2 : side > 0 ? C.fur1 : C.fur;
  }
  return g;
}

function drawBody(o) {
  const g = drawTail(o.tail ?? 1); // behind everything
  const B = { cx: 33, cy: 47, rx: 14, ry: 12.5 };
  const body = layer(ell(B.cx, B.cy, B.rx, B.ry), shadeE(B.cx, B.cy, B.rx, B.ry, FUR));
  paint(body, (x, y) => ell(B.cx, B.cy, B.rx, B.ry)(x, y) && ell(30.5, 48.5, 8, 7.5)(x, y), (x, y) => (y > 53 ? C.fur1 : x < 27 && y < 46 ? C.furLight : C.fur)); // belly
  // collar follows the neck: lowest in the middle
  for (let x = 17; x <= 49; x++) {
    const yc = Math.round(36 + 3 * (1 - ((x - 32) / 15) ** 2));
    if (body[yc] && body[yc][x]) body[yc][x] = C.collar;
    if (body[yc + 1] && body[yc + 1][x]) body[yc + 1][x] = C.collar1;
  }
  compose(g, body, C.line);
  compose(g, layer(ell(43.5, 51.5, 7, 7), shadeE(43.5, 51.5, 7, 7, FUR)), C.line); // hind haunch
  compose(g, layer(ell(46.5, 58, 5, 2.3), (x, y) => (y >= 59 ? C.fur1 : C.fur)), C.line); // hind paw
  for (const lx of [22, 34]) { // stubby front legs, the round belly shows between and above them
    const mask = any(box(lx, 51, lx + 5, 56), ell(lx + 3, 57.7, 4, 2.5));
    compose(g, layer(mask, (x, y) => (x >= lx + 5 || y >= 59 ? C.fur1 : x <= lx && y < 55 ? C.furLight : C.fur)), C.line);
    px(g, lx + 2, 58, C.line); px(g, lx + 4, 58, C.line); // toes
  }
  px(g, 45, 58, C.line); px(g, 47, 58, C.line);
  // collar tag
  stamp(g, ['..k.', '.kk.', 'kyyk', 'khyk', '.kk.'], 30, 39, { k: C.tag1, y: C.tag, h: C.tagHi });
  return g;
}

function effects(o) {
  const g = canvas();
  if (o.waves) { // sound arcs on both sides of the head
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      for (const [cx, sideSign] of [[15, -1], [47, 1]]) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - 24, r = Math.hypot(dx, dy);
        if (Math.sign(dx) !== sideSign || Math.abs(dy) > Math.abs(dx) * 0.7) continue;
        if (Math.abs(r - 10) < 0.6 || (o.waves > 1 && Math.abs(r - 13.5) < 0.6)) g[y][x] = C.wave;
      }
    }
  }
  if (o.dots) for (let i = 0; i < o.dots; i++) paint(g, box(45 + i * 5, 3, 46 + i * 5, 4), C.dot);
  if (o.question != null) {
    stamp(g, ['.####.', '##..##', '....##', '...##.', '..##..', '..##..', '......', '..##..', '..##..'], 51, 1 + o.question, { '#': C.question });
  }
  return outlined(g);
}

function drawPet(o) {
  const g = drawBody(o);
  let head = drawHead(o);
  head = rotate(head, o.tilt || 0, NECK[0], NECK[1]);
  head = shift(head, 0, o.bob || 0);
  compose(g, head, C.line);
  const out = outlined(g);
  compose(out, effects(o));
  paint(out, (x, y) => !out[y][x] && ell(33, 61.2, 21, 2.4)(x, y), C.shadow);
  return out;
}

const MOODS = {
  // 2-6 frames per mood (Plan.md). Idle: slow breathing wag with a blink at the end of the loop.
  idle: [
    { tail: 0 }, { tail: 1, bob: 1 }, { tail: 2, bob: 1 },
    { tail: 1 }, { tail: 0, eyes: 'half' }, { tail: 0, eyes: 'blink' },
  ],
  // Listening: ears up, head tilted, sound waves pulse, one ear twitch.
  listening: [
    { ears: 'perk', tilt: 7, mouth: 'w', waves: 1, tail: 1 },
    { ears: 'perk', tilt: 7, mouth: 'w', waves: 2, tail: 1 },
    { ears: 'perk', tilt: 8, mouth: 'w', waves: 1, tail: 2, bob: 1 },
    { ears: 'perk', tilt: 7, mouth: 'w', waves: 2, tail: 2 },
  ],
  // Thinking: eyes wander up-left, up, up-right while the dots fill in.
  thinking: [
    { eyes: 'upL', mouth: 'w', dots: 1, tail: 1 }, { eyes: 'up', mouth: 'w', dots: 2, tail: 1 },
    { eyes: 'upR', mouth: 'w', dots: 3, tail: 1 }, { eyes: 'up', mouth: 'w', dots: 0, tail: 1, bob: 1 },
  ],
  // Answering: happy eyes, tongue out, fast wag and a little hop.
  answering: [
    { eyes: 'happy', mouth: 'tongue', tail: 0 }, { eyes: 'happy', mouth: 'tongue', tail: 3, bob: -1 },
    { eyes: 'happy', mouth: 'tongue', tail: 0, bob: -2 }, { eyes: 'happy', mouth: 'tongue', tail: 3, bob: -1 },
  ],
  // Confused: head tilt, one brow up, the "?" bobs.
  confused: [
    { eyes: 'confused', mouth: 'o', tilt: -10, question: 1, tail: 1 },
    { eyes: 'confused', mouth: 'o', tilt: -12, question: 0, tail: 1 },
    { eyes: 'confused', mouth: 'o', tilt: -10, question: 1, tail: 1 },
    { eyes: 'confused', mouth: 'o', tilt: -8, question: 2, tail: 1, bob: 1 },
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

// ---------- write ----------
fs.mkdirSync(OUT, { recursive: true });
const keep = new Set(Object.entries(MOODS).flatMap(([m, fr]) => fr.map((_, i) => `${m}_${i + 1}.png`)));
for (const f of fs.readdirSync(OUT)) {
  if (!f.endsWith('.png') || keep.has(f)) continue; // frames we write are overwritten in place
  try { fs.unlinkSync(path.join(OUT, f)); } catch (e) { console.warn(`Could not remove stale ${f}: ${e.code}`); }
}
let count = 0;
for (const [mood, frames] of Object.entries(MOODS)) {
  frames.forEach((f, i) => { fs.writeFileSync(path.join(OUT, `${mood}_${i + 1}.png`), pngGrid(drawPet(f))); count++; });
}
fs.writeFileSync(path.join(OUT, 'pet.json'), JSON.stringify({
  name: 'Biscuit (default)', fps: { idle: 3, listening: 6, thinking: 4, answering: 8, confused: 4 },
}, null, 2));

// icons: the puppy's happy face at every size (installer, Start menu, taskbar, tray, window)
const assets = path.join(ROOT, 'assets');
const face = squareCrop(outlined(drawHead({ eyes: 'happy', mouth: 'tongue' })));
// Small sizes are area-averaged; big ones are scaled by a whole number (crisp pixels) and centred.
function faceIcon(size) {
  const k = Math.floor(size / face.length);
  if (k < 1) return resized(face, size);
  const off = Math.floor((size - face.length * k) / 2);
  return encode(size, size, (x, y) => {
    const gx = Math.floor((x - off) / k), gy = Math.floor((y - off) / k);
    return rgba(x >= off && y >= off && face[gy] && face[gy][gx]);
  });
}
fs.writeFileSync(path.join(assets, 'icon.png'), faceIcon(256));
fs.writeFileSync(path.join(assets, 'tray.png'), faceIcon(32));
fs.writeFileSync(path.join(assets, 'icon.ico'), ico([16, 20, 24, 32, 40, 48, 64, 128, 256].map((size) => ({ size, data: faceIcon(size) }))));

// preview sheets on dark and light backgrounds
const rows = Object.entries(MOODS), cols = Math.max(...rows.map(([, f]) => f.length));
fs.mkdirSync(path.join(ROOT, 'tools', 'out'), { recursive: true });
for (const [name, bg] of [['dark', ['#2b303b', '#323845']], ['light', ['#f4f4f4', '#e8e8e8']]]) {
  const sheet = Array.from({ length: S * rows.length }, () => new Array(S * cols).fill(null));
  rows.forEach(([, frames], r) => frames.forEach((f, c) => {
    const g = drawPet(f);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const base = bg[((x >> 3) + (y >> 3)) % 2], p = g[y][x];
      let col = base;
      if (p && p.length === 9) { // blend translucent shadow
        const [r1, g1, b1, a] = rgba(p), [r0, g0, b0] = rgba(base), t = a / 255;
        col = '#' + [r0 + (r1 - r0) * t, g0 + (g1 - g0) * t, b0 + (b1 - b0) * t].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
      } else if (p) col = p;
      sheet[r * S + y][c * S + x] = col;
    }
  }));
  fs.writeFileSync(path.join(ROOT, 'tools', 'out', `preview-${name}.png`), pngGrid(sheet, 3));
}
console.log(`Wrote ${count} frames to ${path.relative(ROOT, OUT)} + icons + tools/out/preview-{dark,light}.png`);
