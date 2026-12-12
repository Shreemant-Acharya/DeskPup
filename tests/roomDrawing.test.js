'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlannerSession } = require('../src/core/roomPlanner');
const { fitCamera, project, unproject, zoomCamera } = require('../renderer/roomPlanView');
const { constrainPoint } = require('../renderer/roomDrawing');

const at = (x, y) => ({ x, y });
const draw = (session, options) => session.dispatch('draw', { revision: session.snapshot().revision, ...options });

function imperial() {
  const session = createPlannerSession();
  session.dispatch('unit', { unit: 'ft' });
  session.dispatch('properties', { height: '10 ft' });
  return session;
}

test('projection is reversible and cursor-based zoom preserves the cursor anchor', () => {
  const size = { width: 600, height: 500 };
  const camera = fitCamera({ minX: -2000, minY: 0, maxX: 4000, maxY: 3000 }, size);
  const world = at(2300, 1100);
  const pixel = project(world, size, camera);
  const next = zoomCamera(camera, size, 2.3, pixel);
  for (const view of [camera, next, { ...next, x: next.x + 500, y: next.y - 300 }]) {
    const back = unproject(project(world, size, view), size, view);
    assert.ok(Math.hypot(back.x - world.x, back.y - world.y) < 1e-8);
  }
  const zoomed = project(world, size, next);
  assert.ok(Math.hypot(zoomed.x - pixel.x, zoomed.y - pixel.y) < 1e-8);
});

test('Ortho, screen-space endpoint snapping, guides and optional grid use the viewport scale', () => {
  const start = at(0, 0), origin = at(1000, 0);
  const options = { ortho: true, snap: true, grid: false };
  for (const scale of [.1, 2]) {
    const view = { screen: point => at(point.x * scale, point.y * scale), gridStepMm: 200 };
    assert.deepEqual(constrainPoint(start, at(1000 + 6 / scale, 3 / scale), [origin], view, options).end, origin);
    assert.equal(constrainPoint(start, at(1000 + 15 / scale, 0), [origin], view, options).snapped, undefined);
    const diagonal = constrainPoint(start, at(400, 550), [], view, options);
    assert.deepEqual(diagonal.end, at(0, 550));
    assert.equal(diagonal.guides.vertical, true);
    const grid = constrainPoint(start, at(440, 655), [], view, { ortho: false, snap: false, grid: true });
    assert.deepEqual(grid.end, at(400, 600));
  }
  const align = constrainPoint(start, at(950, 650), [origin], { screen: p => at(p.x / 10, p.y / 10) },
    { ortho: false, snap: true, grid: false, canSnapVertex: () => false });
  assert.equal(align.end.x, 1000);
  assert.equal(align.guides.vertical, true);
});

test('pointer proposals and exact-length corrections do not mutate confirmed geometry', () => {
  const session = imperial();
  const before = session.snapshot();
  const segment = { start: at(100, 200), end: at(1000, 1100) };
  const approximate = session.sketch(segment);
  const precise = session.sketch({ ...segment, length: `12'6"` });
  assert.equal(approximate.angle, 45);
  assert.equal(precise.length, '12.5 ft');
  assert.equal(precise.angle, 45);
  assert.equal(precise.discrepancy, true);
  assert.deepEqual(session.snapshot(), before);
  assert.throws(() => draw(session, { ...segment, length: 'bad' }), { code: 'INVALID_MEASUREMENT' });
  const result = draw(session, { ...segment, length: `12'6"`, angle: '135' });
  assert.equal(result.walls[0].angle, 135);
  assert.ok(Math.abs(result.room.walls[0].lengthMm - 3810) < 1e-8);
  assert.deepEqual(result.room.vertices.map(v => v.id), session.dispatch('redo').room.vertices.map(v => v.id));
});

test('a 12 by 10 foot rectangle is one transaction and matches the manual and mixed totals', () => {
  const rectangle = imperial();
  const rectanglePayload = { kind: 'rectangle', start: at(0, 0), end: at(3400, -2900), width: '12', depth: '10' };
  assert.equal(rectangle.sketch(rectanglePayload).width, '12 ft');
  const outcome = draw(rectangle, rectanglePayload);
  assert.deepEqual(outcome.totals, { perimeter: '44 ft', gross: '440 sq ft', selected: '440 sq ft', floor: '120 sq ft' });
  assert.throws(() => draw(rectangle, rectanglePayload), { code: 'ROOM_EXISTS' });
  assert.equal(rectangle.dispatch('undo').walls.length, 0);
  assert.equal(rectangle.dispatch('redo').walls.length, 4);
  for (const methods of ['mmmm', 'mdmd', 'dddd']) {
    const session = imperial();
    const vectors = [[12, 0, 1, 0], [10, 270, 0, -1], [12, 180, -1, 0], [10, 90, 0, 1]];
    vectors.forEach(([length, angle, dx, dy], i) => {
      const start = session.snapshot().room.vertices.at(-1);
      if (methods[i] === 'm') session.dispatch('add', { length: String(length), angle });
      else draw(session, { start, end: at(start.x + dx * length * 304.8, start.y + dy * length * 304.8), confirmClosure: i === 3 });
    });
    assert.deepEqual(session.snapshot().totals, outcome.totals);
  }
});

test('manual, drawing and mixed L-shaped rooms match and share undo and redo', () => {
  const steps = [[14, 0, 1, 0], [6, 270, 0, -1], [3.5, 180, -1, 0],
    [7, 270, 0, -1], [10.5, 180, -1, 0], [13, 90, 0, 1]];
  const expected = { perimeter: '54 ft', gross: '540 sq ft', selected: '540 sq ft', floor: '157.5 sq ft' };
  for (const mode of ['manual', 'drawn', 'mixed']) {
    const room = imperial();
    steps.forEach(([length, angle, dx, dy], i) => {
      const state = room.snapshot();
      const start = state.room.vertices.at(-1);
      if (mode === 'manual' || (mode === 'mixed' && i % 2 === 0)) room.dispatch('add', { length: String(length), angle });
      else draw(room, { start, end: i === 5 ? state.room.vertices[0]
        : at(start.x + dx * length * 304.8, start.y + dy * length * 304.8), length: String(length), confirmClosure: i === 5 });
    });
    const done = room.snapshot();
    assert.deepEqual(done.totals, expected);
    assert.equal(room.dispatch('undo').totals.floor, null);
    assert.deepEqual(room.dispatch('redo').room, done.room);
    assert.throws(() => draw(room, { end: at(100, 100) }), { code: 'ROOM_CLOSED' });
  }
});

test('closing snap requires confirmation and does not replace an entered length', () => {
  const room = imperial();
  room.dispatch('add', { length: '12', angle: 0 });
  room.dispatch('add', { length: '10', angle: 270 });
  room.dispatch('add', { length: '12', angle: 180 });
  const target = room.snapshot().room.vertices[0];
  const edited = room.sketch({ end: target, length: '9 ft' });
  assert.equal(edited.discrepancy, true);
  assert.equal(edited.closing, false);
  assert.equal(room.sketch({ end: target }).closing, true);
  assert.throws(() => draw(room, { end: target }), { code: 'CONFIRM_CLOSURE' });
  const exact = draw(room, { end: target, length: '9 ft' });
  assert.equal(exact.closingGap, '1 ft');
  assert.equal(exact.validation.validClosed, false);
  room.dispatch('undo');
  assert.equal(draw(room, { end: target, confirmClosure: true }).totals.floor, '120 sq ft');
});

test('crossing and overlapping walls or stale pointer proposals fail atomically', () => {
  const room = createPlannerSession();
  room.dispatch('add', { length: '1000', angle: 0 });
  room.dispatch('add', { length: '1000', angle: 90 });
  room.dispatch('add', { length: '600', angle: 180 });
  const before = room.snapshot();
  assert.throws(() => draw(room, { end: at(400, -600) }), { code: 'SELF_INTERSECTION' });
  assert.throws(() => draw(room, { end: at(800, 1000) }), { code: 'OVERLAPPING_WALLS' });
  assert.deepEqual(room.snapshot(), before);
  room.dispatch('unit', { unit: 'cm' });
  assert.deepEqual(room.snapshot().room.vertices, before.room.vertices);
  assert.throws(() => room.dispatch('draw', { revision: before.revision, end: at(500, 1800) }), { code: 'STALE_DRAWING' });
});

test('crowded dimension labels avoid duplicate positions and keep the selected caption', () => {
  const { layoutCaptions } = require('../renderer/roomPlanView');
  const captions = Array.from({ length: 8 }, (_, id) => ({
    id, start: { x: 70, y: 65 }, end: { x: 180, y: 65 }, text: 'Wall ' + id + ' · 14 ft', priority: id === 7,
  }));
  const layout = layoutCaptions(captions, { width: 240, height: 110 });
  assert.equal(layout[0].id, 7);
  assert.ok(layout.length < captions.length);
  assert.equal(new Set(layout.map(item => item.at.y)).size, layout.length);
  assert.equal(layoutCaptions(captions, { width: 240, height: 110 }, true).length, captions.length);
});

test('plan bounds include the farthest point of a wide outward door swing', () => {
  const { planExtentPoints } = require('../renderer/roomElements');
  const door = { type: 'door', widthMm: 900, span: [{ x: 0, y: 0 }, { x: 900, y: 0 }],
    along: { x: 1, y: 0 }, inward: { x: 0, y: 1 }, door: { leaves: 1, hinge: 'end', swing: 'outward', angle: 120 } };
  const extent = planExtentPoints(door);
  assert.equal(Math.min(...extent.map(point => point.y)), -900);
  assert.ok(Math.max(...extent.map(point => point.x)) > 1300);
  const window = { ...door, type: 'window', depthMm: 25 };
  assert.equal(Math.max(...planExtentPoints(window).map(point => point.y)), 25);
});
