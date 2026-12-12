'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlannerSession } = require('../src/core/roomPlanner');
const reference = require('../src/core/roomReference');
const { estimateWallpaperCost } = require('../renderer/roomWallpaperCost');

function pngHeader(width, height) {
  const bytes = Buffer.alloc(45);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes.write('IEND', 37);
  return bytes;
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' ≠ ' + expected);
const first = { x: 0, y: 0 }, second = { x: 1400, y: 0 };
const bottom = { x: 1400, y: 1200 };

function imported(session) {
  return session.dispatch('reference-import', { bytes: pngHeader(1400, 1200), name: 'reference.png', width: 1400, height: 1200 });
}

function calibrate(session, distance = '14 ft', extra = {}) {
  const state = session.snapshot();
  return session.dispatch('reference-calibrate', { id: state.reference.id, revision: state.revision, first, second, distance, ...extra });
}

test('raster headers and decoded dimensions are bounded and validated before rendering', () => {
  const png = pngHeader(1400, 1200);
  assert.deepEqual(reference.inspectImage(png, 'PLAN.PNG'), { width: 1400, height: 1200, mime: 'image/png' });
  assert.throws(() => reference.inspectImage(png, 'plan.svg'), /type and extension/);
  assert.throws(() => reference.inspectImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">')), /Choose a PNG/);
  assert.throws(() => reference.inspectImage(png.slice(0, 21)), /invalid dimensions/);
  assert.throws(() => reference.inspectImage(pngHeader(0, 900)), /invalid dimensions/);
  assert.throws(() => reference.inspectImage(pngHeader(8192, 8192)), /megapixels/);
  assert.throws(() => reference.inspectImage(Buffer.alloc(reference.MAX_BYTES + 1)), /16 MB/);
  assert.throws(() => reference.verifyDecodedSize(reference.inspectImage(png), 1200, 1400), /does not match/);
  const jpg = Buffer.from('ffd8ffc000080804b0057800', 'hex');
  const jpeg = reference.inspectImage(jpg, 'plan.jpeg');
  assert.deepEqual(jpeg, { width: 1400, height: 1200, mime: 'image/jpeg' });
  assert.doesNotThrow(() => reference.verifyDecodedSize(jpeg, 1200, 1400));
  const bmp = Buffer.alloc(54);
  bmp.write('BM');
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(1400, 18);
  bmp.writeInt32LE(-1200, 22);
  assert.equal(reference.inspectImage(bmp, 'plan.bmp').height, 1200);
  const webp = Buffer.alloc(26);
  webp.write('RIFF');
  webp.writeUInt32LE(18, 4);
  webp.write('WEBPVP8L', 8);
  webp.writeUInt32LE(5, 16);
  webp[20] = 0x2f;
  webp.writeUInt32LE(1399 | (1199 << 14), 21);
  assert.equal(reference.inspectImage(webp, 'plan.webp').width, 1400);
});

test('calibration, alignment, and rotation preserve physical coordinates and anchors', () => {
  const session = createPlannerSession();
  const initial = imported(session).reference;
  assert.equal(initial.opacity, 0.5);
  assert.equal(initial.calibration, null);
  let state = calibrate(session, '426.72 cm');
  assert.equal(state.reference.locked, true);
  near(state.reference.scale, 3.048);
  assert.deepEqual(reference.pixelToWorld(state.reference, first), reference.pixelToWorld(initial, first));
  const actual = reference.pixelToWorld(state.reference, bottom);
  const pixel = reference.worldToPixel(state.reference, actual);
  near(pixel.x, bottom.x); near(pixel.y, bottom.y);
  const id = state.reference.id;
  assert.throws(() => session.dispatch('reference-rotate', { id, rotation: 45 }), /Unlock/);
  state = session.dispatch('reference-lock', { id, locked: false });
  const center = reference.pixelToWorld(state.reference, { x: 700, y: 600 });
  state = session.dispatch('reference-rotate', { id, rotation: 37 });
  const sameCenter = reference.pixelToWorld(state.reference, { x: 700, y: 600 });
  near(center.x, sameCenter.x); near(center.y, sameCenter.y);
  const p = reference.worldToPixel(state.reference, reference.pixelToWorld(state.reference, bottom));
  near(p.x, bottom.x); near(p.y, bottom.y);
  state = session.dispatch('reference-align', { id, first, second, axis: 'vertical' });
  near(reference.pixelToWorld(state.reference, first).x, reference.pixelToWorld(state.reference, second).x);
  state = session.dispatch('reference-move', { id, x: 1000, y: -250 });
  assert.deepEqual(reference.pixelToWorld(state.reference, first), { x: 1000, y: -250 });
  assert.throws(() => session.dispatch('reference-move', { id, x: Infinity, y: 10 }), /finite reference position/);
  assert.throws(() => session.dispatch('reference-move', { id, revision: 0, x: 50, y: 10 }), /room changed/i);
});

test('calibration rejects invalid points and supports independent verification', () => {
  const session = createPlannerSession();
  const initial = imported(session);
  for (const distance of ['0', '-2 m', 'hello']) assert.throws(() => calibrate(session, distance), /positive distance/);
  assert.throws(() => calibrate(session, '14 ft', { second: first }), /distinct/);
  assert.throws(() => calibrate(session, '14 ft', { second: { x: 1800, y: 0 } }), /inside/);
  assert.deepEqual(session.snapshot(), initial);
  const state = calibrate(session, '13 ft 12 in'), id = state.reference.id;
  const measured = session.verifyReference({ id, first: second, second: bottom, distance: '12 ft' });
  near(measured.measuredMm, 3657.6);
  assert.equal(measured.inconsistent, false);
  assert.equal(session.verifyReference({ id, first: second, second: bottom, distance: '13 ft' }).inconsistent, true);
});

test('reference history shares image bytes and preserves geometry, appearance, and redo', () => {
  const session = createPlannerSession(), original = session.snapshot();
  const initial = imported(session), id = initial.reference.id;
  assert.equal(session.referenceAsset(id).bytes.byteLength, 45);
  assert.equal(Object.hasOwn(initial.reference, 'bytes'), false);
  assert.equal(session.dispatch('undo').reference, null);
  assert.equal(session.dispatch('redo').reference.id, id);
  const changed = session.dispatch('reference-appearance', { id, visible: false, opacity: .25 });
  assert.equal(changed.revision, initial.revision + 2);
  assert.equal(changed.reference.visible, false);
  const removed = session.dispatch('reference-remove', { id });
  assert.equal(removed.reference, null);
  assert.deepEqual(removed.room, original.room);
  const restored = session.dispatch('undo');
  assert.equal(restored.reference.opacity, .25);
  assert.equal(restored.reference.id, id);
  const replacement = imported(session);
  assert.notEqual(replacement.reference.id, id);
  assert.equal(session.dispatch('undo').reference.id, id);
  assert.equal(session.dispatch('redo').reference.id, replacement.reference.id);
});

test('uncalibrated drawing requires exact dimensions while manual entry stays available', () => {
  const session = createPlannerSession();
  const state = imported(session);
  const start = { x: 0, y: 0 }, end = { x: 2000, y: -1000 };
  const draft = { kind: 'rectangle', start, end, revision: state.revision };
  assert.equal(session.sketch(draft).requiresExact, true);
  assert.throws(() => session.dispatch('draw', draft), /Calibrate the reference or enter exact/);
  assert.throws(() => session.dispatch('draw', { ...draft, width: '14 ft' }), /exact/);
  const drawn = session.dispatch('draw', { ...draft, width: '14 ft', depth: '12 ft' });
  near(drawn.room.walls[0].lengthMm, 4267.2);
  assert.throws(() => calibrate(session), /Confirm changing/);
  const recalibrated = calibrate(session, '10 ft', { confirmed: true });
  assert.deepEqual(recalibrated.room, drawn.room);
  const another = createPlannerSession();
  imported(another);
  assert.equal(another.dispatch('add', { length: '14 ft', angle: 0 }).walls.length, 1);
});

test('trace the calibrated 1400 × 1200 reference through opening deductions and cost', () => {
  const session = createPlannerSession();
  session.dispatch('unit', { unit: 'ft' });
  session.dispatch('properties', { height: '10 ft' });
  imported(session);
  let state = calibrate(session);
  const image = state.reference;
  state = session.dispatch('draw', { kind: 'rectangle', start: reference.pixelToWorld(image, first),
    end: reference.pixelToWorld(image, bottom), revision: state.revision });
  near(state.room.walls[0].lengthMm, 4267.2);
  near(state.room.walls[1].lengthMm, 3657.6);
  assert.equal(state.totals.perimeter, '52 ft');
  assert.equal(state.totals.floor, '168 sq ft');
  assert.equal(state.totals.gross, '520 sq ft');
  const add = (type, values) => session.dispatch('save-element', { type, values, revision: session.snapshot().revision });
  add('door', { wallId: state.walls[0].id, offset: '8 ft', width: '3 ft', height: '7 ft' });
  state = add('window', { wallId: state.walls[2].id, offset: '2 ft', width: '5 ft', height: '4 ft', base: '3 ft' });
  const estimate = estimateWallpaperCost(state.netSurfaces, '100', state.surfaceUnits.ft);
  near(estimate.areaSqFt, 479); near(estimate.total, 47900);
  session.dispatch('reference-appearance', { id: image.id, visible: false });
  session.dispatch('reference-lock', { id: image.id, locked: false });
  session.dispatch('reference-rotate', { id: image.id, rotation: 90 });
  const removed = session.dispatch('reference-remove', { id: image.id });
  assert.deepEqual(removed.room, state.room);
  assert.deepEqual(removed.netSurfaces, state.netSurfaces);
  assert.equal(session.dispatch('undo').reference.rotation, 90);
});
