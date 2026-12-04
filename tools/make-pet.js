'use strict';
// Generates DeskPup's second pet, "Biscuit", a chubby white Labrador puppy, as 64x64 PNG frames.
// Every pixel is computed here from simple shapes; shared helpers and the PNG encoder live in pixel.js.
//   node tools/make-pet.js [--icons]   (--icons also writes the app/tray icons from Biscuit's face)
const path = require('path');
const P = require('./pixel');
const { S, ROOT, canvas, px, ell, box, any, poly, paint, compose, layer, shift, rotate, stamp, squareCrop } = P;
const OUT = path.join(ROOT, 'assets', 'pets', 'biscuit');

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

const outlined = (g, color = C.outline) => P.outlined(g, color);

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

// ---------- write ----------
const count = P.writeFrames(OUT, MOODS, drawPet, {
  name: 'Biscuit', fps: { idle: 3, listening: 6, thinking: 4, answering: 8, confused: 4 },
});
if (process.argv.includes('--icons')) P.writeIcons(squareCrop(outlined(drawHead({ eyes: 'happy', mouth: 'tongue' }))));
P.writePreviews('preview-biscuit', MOODS, drawPet);
console.log(`Wrote ${count} frames to ${path.relative(ROOT, OUT)} + tools/out/preview-biscuit-{dark,light}.png`);
