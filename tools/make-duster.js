'use strict';
// Draws "Duster" — a senior black American Cocker Spaniel, sitting in a 3/4 view facing right —
// as 64x64 pixel-art frames for DeskPup. Notes from the reference photos are in DUSTER.md.
//   node tools/make-duster.js           -> assets/pets/duster/*.png + pet.json, previews in tools/out/
//   node tools/make-duster.js --icons   -> also the app/tray/installer icons from his face
const path = require('path');
const P = require('./pixel');
const { S, ROOT, canvas, inside, ell, box, any, paint, compose, layer, shift, rotate, stamp, squareCrop } = P;

const OUT = path.join(ROOT, 'assets', 'pets', 'duster');

// ---------- palette ----------
const K = ['#06070b', '#0f121a', '#181d28', '#242b39']; // glossy black, darkest -> lit
const SH = ['#2f3a4f', '#47566f', '#6a7b98'];           // blue-grey shine on the curls, dim -> bright
const G = ['#5d636d', '#8b919a', '#b6bbc2', '#dde0e4']; // grizzled muzzle / paw tips
const C = {
  outline: '#a3acba', line: '#040508', shadow: '#7c828c55',
  nose: '#030304', noseHi: '#59627a', nostril: '#000000',
  iris: '#6a3c20', irisDk: '#3b200f', pupil: '#1a0d06', glint: '#ffffff', lid: '#323a4a', rim: '#3a2626',
  mouth: '#1b1b20', red: '#c3212b', redHi: '#e5464d', redDk: '#7f1219', silver: '#dfe3e8', silverDk: '#8c95a1',
};

// ---------- fur ----------
const hash = (i, j) => {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
// Ringlets: jittered curl centres on an offset 4px grid; the upper-left arc of each catches light.
function curlAt(x, y) {
  const cs = 4, cj = Math.floor(y / cs);
  let best = 9, bx = 0, by = 0;
  for (let j = cj - 1; j <= cj + 1; j++) {
    const off = j & 1 ? 2 : 0, ci = Math.floor((x - off) / cs);
    for (let i = ci - 1; i <= ci + 1; i++) {
      const cx = i * cs + off + 1 + hash(i, j) * 2, cy = j * cs + 1 + hash(j + 7, i + 3) * 2;
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d = Math.hypot(dx, dy);
      if (d < best) { best = d; bx = dx; by = dy; }
    }
  }
  if (best < 0.9 || best > 1.9) return 0;
  const s = bx * 0.6 + by;
  return s < -0.25 ? 1 : s > 0.7 ? -1 : 0;
}
// Shaded fur for a part centred at (cx,cy) with radii (rx,ry); light comes from the upper left.
function fur(cx, cy, rx, ry, { curls = true, bias = 0 } = {}) {
  return (x, y) => {
    const nx = (x + 0.5 - cx) / rx, ny = (y + 0.5 - cy) / ry;
    let l = -0.45 * nx - 0.7 * ny + 0.1 + bias;
    if (nx * nx + ny * ny > 0.7) l -= 0.3; // rolls into shadow at the edge
    const t = l > 0.55 ? 3 : l > 0.05 ? 2 : l > -0.45 ? 1 : 0;
    const c = (typeof curls === 'function' ? curls(x, y) : curls) ? curlAt(x, y) : 0;
    if (c > 0) return t === 3 ? SH[2] : t === 2 ? SH[1] : t === 1 ? SH[0] : K[2];
    if (c < 0) return K[Math.max(0, t - 1)];
    return K[t];
  };
}
// 1px tufts on a part's edge, so the silhouette reads as curly rather than smooth.
function fluff(g, where = () => true, p = 0.3) {
  const n = g.map((r) => r.slice());
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (g[y][x] || !where(x, y) || hash(x + 101, y + 57) >= p) continue;
    const src = [[0, -1], [1, 0], [-1, 0], [0, 1]].find(([dx, dy]) => inside(x + dx, y + dy) && g[y + dy][x + dx]);
    if (src) n[y][x] = K[1];
  }
  return n;
}

// ---------- head (with ears and collar), in head space ----------
const NECK = [34, 33];
const HEAD = ell(33, 19, 12.5, 11.5);
const TOPKNOT = any(ell(26.5, 10, 4, 3), ell(31.5, 8, 4.2, 3), ell(37, 8.8, 4, 3));
const CHEEK = ell(38.5, 25, 8, 6);
const MUZZLE = ell(42.5, 25, 6.5, 5);
const CHIN = ell(41, 29.6, 4.6, 2.4);
const NOSE = ell(47, 22.6, 3.2, 2.6);
const NEAR_EAR = any(ell(22.5, 16.5, 5.5, 6), ell(21.5, 23.5, 6.5, 6), ell(21, 30.5, 7, 6), ell(21.5, 37.5, 7, 5.5), ell(22.5, 43, 5.5, 3.5));
const FAR_EAR = any(ell(45.5, 29.5, 4, 5), ell(46, 36, 4.5, 5), ell(45.5, 41.5, 4, 3.5));

// eye stamps: row 0 is the lid, rows 1-2 the iris (glint top middle)
const EYES = {
  open: ['LLL', 'iwd', 'iid'],
  half: ['LLL', 'LLL', 'iid'],
  blink: ['...', 'LLL', '...'],
};
const EYE_MAP = { L: C.lid, i: C.iris, w: C.glint, d: C.pupil };

function drawEye(g, kind, x, y, narrow) {
  let rows = EYES[kind] || EYES.open;
  if (narrow) rows = rows.map((r) => r.slice(1)); // far eye is foreshortened to 2px wide
  stamp(g, rows, x, y, EYE_MAP);
  if (kind !== 'blink') paint(g, box(x, y + 3, x + rows[0].length - 1, y + 3), C.rim); // droopy lower lid
}

function drawHead(o) {
  const g = canvas();
  // far ear hangs behind the muzzle on the far side
  compose(g, fluff(layer(FAR_EAR, fur(45, 33, 6, 10, { bias: -0.35 })), (x, y) => y > 26));
  // skull, topknot, cheek; curls only on the crown and the back of the head
  const crown = (x, y) => y < 12 || x < 27;
  compose(g, fluff(layer(any(HEAD, TOPKNOT), fur(31, 15, 13, 13, { curls: crown })), (x, y) => y < 12), C.line);
  paint(g, CHEEK, fur(36, 21, 12, 10, { curls: false }));
  paint(g, MUZZLE, fur(41, 21, 9, 7, { curls: false }));
  // grizzled grey on the lips and chin; speckled where it meets the black
  const greyAt = (x, y) => {
    if (CHIN(x, y)) return G[y > 30 ? 1 : 2];
    if (!MUZZLE(x, y) || y < 25) return y === 24 && MUZZLE(x, y) && hash(x, y) < 0.45 ? G[0] : null;
    if (y === 25 && hash(x, y) < 0.4) return null;
    return x > 44 ? G[3] : x > 40 ? G[2] : G[1];
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const c = greyAt(x, y); if (c) g[y][x] = c; }
  // a few grey whiskers out of the muzzle
  for (const [x, y] of [[49, 27], [50, 28], [48, 29]]) g[y][x] = G[1];
  // big black nose with a highlight
  paint(g, NOSE, C.nose);
  g[21][45] = C.noseHi; g[21][46] = C.noseHi; g[23][48] = C.nostril; g[23][49] = '#16181f';
  // closed mouth line under the grey lips
  for (const [x, y] of [[46, 27], [45, 28], [44, 28], [43, 28], [42, 28]]) g[y][x] = C.mouth;
  // brow bumps catch the light over each eye
  for (const [x, y] of [[29, 15], [30, 14], [31, 14], [32, 15], [38, 14], [39, 14], [40, 15]]) g[y][x] = SH[1];
  drawEye(g, o.eyes, 29, 16, false);
  drawEye(g, o.eyes, 39, 16, true);
  // red collar under the chin with a silver buckle and hanging clip
  const top = (x) => 31.5 + (x - 26) * 0.1;
  const collar = (x, y) => x >= 25 && x <= 45 && y >= Math.round(top(x)) && y <= Math.round(top(x)) + 2;
  const cg = layer(collar, (x, y) => (y === Math.round(top(x)) ? C.redHi : y === Math.round(top(x)) + 2 ? C.redDk : C.red));
  stamp(cg, ['ss', 'sd', 'ss', '.s'], 36, 33, { s: C.silver, d: C.silverDk });
  compose(g, cg, C.line);
  // near ear: long, heavy, wavy; hangs from high on the skull down to the chest
  const ear = fluff(layer(NEAR_EAR, fur(19, 26, 8, 16, { bias: 0.1 })), (x, y) => y > 14 && x < 26, 0.35);
  compose(g, shift(ear, 0, o.earDrop || 0), C.line);
  return g;
}

// ---------- body ----------
const HAUNCH = ell(22, 48, 12, 10.5);
const CHEST = ell(34, 41, 11, 11);
const BACK_FOOT = ell(15, 57.5, 6, 2.6);
const NEAR_LEG = box(32, 46, 38, 56);
const FAR_LEG = box(40, 47, 44, 56);
const NEAR_PAW = ell(35.5, 57.6, 5.2, 2.9);
const FAR_PAW = ell(43, 57.4, 4.3, 2.6);
const TAIL = any(ell(9.5, 47, 3.5, 2.8), ell(6.5, 45.5, 2.6, 2));
const TAIL_ANGLES = [0, -14, -28, 12];

const frost = (paw) => (x, y) => (y >= 57 && hash(x + 3, y + 9) < 0.6 ? G[y >= 59 ? 1 : 0] : paw(x, y));

function drawBody(o) {
  const g = canvas();
  compose(g, rotate(fluff(layer(TAIL, fur(9, 45, 5, 4))), TAIL_ANGLES[o.tail || 0], 13, 50));
  compose(g, layer(HAUNCH, fur(20, 44, 13, 12)), C.line);
  compose(g, layer(BACK_FOOT, frost(fur(14, 56, 7, 3))), C.line);
  compose(g, layer(CHEST, fur(32, 38, 12, 12)), C.line);
  compose(g, layer(FAR_LEG, fur(41, 50, 5, 9, { bias: -0.3 })), C.line);
  compose(g, layer(NEAR_LEG, fur(33, 50, 6, 9)), C.line);
  compose(g, layer(FAR_PAW, frost(fur(42, 56, 5, 3, { bias: -0.2 }))), C.line);
  compose(g, layer(NEAR_PAW, frost(fur(34, 56, 6, 3))), C.line);
  return fluff(g, (x, y) => y > 34 && y < 59);
}

function drawPet(o) {
  const g = drawBody(o);
  let head = drawHead(o);
  head = rotate(head, o.tilt || 0, NECK[0], NECK[1]);
  head = shift(head, 0, o.bob || 0);
  compose(g, head, C.line);
  const out = P.outlined(g, C.outline);
  paint(out, (x, y) => !out[y][x] && ell(31, 61.3, 22, 2.4)(x, y), C.shadow);
  return out;
}

const MOODS = {
  // Idle: slow breathing (head bobs, the heavy ear lags a frame), lazy tail, a slow blink.
  idle: [
    { tail: 0 }, { tail: 1, bob: 1 }, { tail: 2, bob: 1, earDrop: 1 },
    { tail: 1, earDrop: 1 }, { tail: 0, eyes: 'half' }, { tail: 0, eyes: 'blink' },
  ],
};

// ---------- write ----------
const count = P.writeFrames(OUT, MOODS, drawPet, {
  name: 'Duster', fps: { idle: 3, listening: 6, thinking: 4, answering: 8, confused: 4 },
});
if (process.argv.includes('--icons')) P.writeIcons(squareCrop(P.outlined(drawHead({}), C.outline)));
P.writePreviews('preview-duster', MOODS, drawPet);
console.log(`Wrote ${count} frames to ${path.relative(ROOT, OUT)} + tools/out/preview-duster-{dark,light}.png`);
