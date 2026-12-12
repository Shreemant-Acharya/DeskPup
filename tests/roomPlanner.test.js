'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlannerSession } = require('../src/core/roomPlanner');
const { fitCamera, project, annotation, moveCamera } = require('../renderer/roomPlanView');

const add = (session, length, angle) => session.dispatch('add', { length, angle });
function imperialRoom() {
  const session = createPlannerSession();
  session.dispatch('unit', { unit: 'ft' });
  session.dispatch('properties', { height: '10' });
  return session;
}

test('manual rectangular entry and explicit closure use the shared room totals', () => {
  const session = imperialRoom();
  add(session, '12', 0);
  add(session, '10 ft', 270);
  const draft = add(session, '12 ft', 180);
  assert.equal(draft.totals.floor, null);
  assert.equal(draft.suggestion.length, '10 ft');
  assert.equal(draft.suggestion.angle, 90);
  const closed = session.dispatch('close');
  assert.equal(closed.validation.validClosed, true);
  assert.deepEqual(closed.walls.map(wall => wall.label), ['A', 'B', 'C', 'D']);
  assert.deepEqual(closed.totals, { perimeter: '44 ft', gross: '440 sq ft', selected: '440 sq ft', floor: '120 sq ft' });
  assert.equal(session.dispatch('undo').closingGap, '10 ft');
  assert.equal(session.dispatch('redo').totals.floor, '120 sq ft');
});

test('manual L-shaped reference closes with the expected gross area and perimeter', () => {
  const session = imperialRoom();
  for (const [length, angle] of [['14 ft', 0], ['6 ft', 270], ['3.5 ft', 180], ['7 ft', 270], ['10.5 ft', 180], ['13 ft', 90]]) {
    add(session, length, angle);
  }
  const saved = session.snapshot();
  assert.equal(saved.validation.validClosed, true);
  assert.deepEqual(saved.totals, { perimeter: '54 ft', gross: '540 sq ft', selected: '540 sq ft', floor: '157.5 sq ft' });
});

test('drafts update with mixed units and angle without changing room or history', () => {
  const session = createPlannerSession();
  const before = session.snapshot();
  assert.deepEqual(session.preview({ length: '150 cm', angle: null }), { revision: 0, length: '1500 mm', wall: null });
  const first = session.preview({ length: '1.5 m', angle: 45 });
  const second = session.preview({ length: '1500.25 mm', angle: 45 });
  assert.ok(Math.abs(first.wall.end.x - first.wall.end.y) < 1e-9);
  assert.equal(second.length, '1500.25 mm');
  assert.ok(second.wall.end.y > first.wall.end.y);
  assert.deepEqual(session.preview({ length: '5 feet 6 inches', angle: 270 }).wall.end, { x: 0, y: -1676.4 });
  assert.equal(session.preview({ length: `5'6"`, angle: 0 }).length, '1676.4 mm');
  assert.throws(() => session.preview({ length: '1.', angle: 45 }), { code: 'INVALID_MEASUREMENT' });
  assert.throws(() => add(session, '10 ft', 361), { code: 'INVALID_DIRECTION' });
  assert.throws(() => add(session, '15 sq ft', 0), { code: 'INVALID_MEASUREMENT' });
  assert.deepEqual(session.snapshot(), before);
});

test('changing display units leaves physical values untouched and plain inputs use the new unit', () => {
  const session = createPlannerSession();
  const prior = add(session, '1500 mm', 0);
  const next = session.dispatch('unit', { unit: 'ft-in' });
  assert.deepEqual(next.room.vertices, prior.room.vertices);
  assert.equal(next.room.defaultHeightMm, 2700);
  assert.equal(next.walls[0].length, '4′ 11.06″');
  assert.equal(add(session, '2', 90).room.walls[1].lengthMm, 609.6);
  assert.equal(add(session, '60 in', 180).walls[2].length, '5′ 0″');
});

test('editing keeps wall IDs stable and handles slope and coverage in history', () => {
  const session = createPlannerSession();
  add(session, '3000', 0);
  const initial = add(session, '1000', 90);
  const id = initial.walls[0].id;
  const adjusted = session.dispatch('edit', {
    id, length: '4 m', angle: 0, height: '2.6 m', startHeight: '2.5 m', endHeight: '3.5 m', included: false,
  });
  assert.deepEqual(adjusted.walls.map(wall => wall.id), initial.walls.map(wall => wall.id));
  assert.equal(adjusted.walls[0].height, '2500 mm → 3500 mm');
  assert.equal(adjusted.totals.gross, '14.7 sq m');
  assert.equal(adjusted.totals.selected, '2.7 sq m');
  assert.equal(adjusted.walls[1].length, '1000 mm');
  assert.equal(session.dispatch('undo').totals.gross, initial.totals.gross);
  assert.equal(session.dispatch('redo').totals.gross, adjusted.totals.gross);
  assert.equal(session.dispatch('edit', { id, height: '', startHeight: '', endHeight: '' }).walls[0].height, '2700 mm');
});

test('invalid closing walls are rejected atomically and intersections identify the affected walls', () => {
  const session = createPlannerSession();
  add(session, '1000', 0);
  const draft = add(session, '1000', 0);
  assert.throws(() => session.dispatch('close'), { code: 'OVERLAPPING_WALLS' });
  assert.equal(session.snapshot().revision, draft.revision);
  assert.deepEqual(session.snapshot().room, draft.room);
  const overlap = add(session, '1500', 180);
  const issue = overlap.validation.errors.find(error => error.code === 'OVERLAPPING_WALLS');
  assert.ok(issue.wallIds.includes(overlap.walls[2].id));
  assert.equal(overlap.totals.floor, null);
});

test('history includes height, removal and reset, with redo cleared by a new operation', () => {
  const session = createPlannerSession();
  assert.equal(session.snapshot().defaultHeight, '2700 mm');
  const added = add(session, '3 m', 0);
  session.dispatch('properties', { name: 'Studio', height: '3000' });
  assert.equal(session.dispatch('undo').defaultHeight, '2700 mm');
  assert.equal(session.dispatch('redo').defaultHeight, '3000 mm');
  assert.equal(session.dispatch('remove', { id: added.walls[0].id }).walls.length, 0);
  assert.equal(session.dispatch('undo').walls.length, 1);
  const reset = session.dispatch('reset');
  assert.equal(reset.walls.length, 0);
  assert.equal(reset.room.name, 'Studio');
  assert.equal(reset.canRedo, false);
  assert.equal(session.dispatch('undo').walls.length, 1);
});

test('SVG fitting preserves aspect ratio and flips the mathematical vertical axis', () => {
  const size = { width: 600, height: 450 };
  const camera = fitCamera({ minX: 0, minY: -3000, maxX: 4000, maxY: 0 }, size);
  const start = project({ x: 0, y: 0 }, size, camera);
  const right = project({ x: 4000, y: 0 }, size, camera);
  const down = project({ x: 0, y: -3000 }, size, camera);
  assert.ok(down.y > start.y);
  assert.ok(Math.abs((right.x - start.x) / (down.y - start.y) - 4 / 3) < 1e-12);
  assert.equal(annotation(right, start).angle, 0);
  assert.equal(annotation(start, down).angle, 90);
  const draft = { x: 8000, y: 0 };
  const fitted = fitCamera({ minX: 0, minY: -3000, maxX: 4000, maxY: 0 }, size, draft);
  assert.ok(project(draft, size, fitted).x < size.width);
  const panned = moveCamera(camera, 'right');
  assert.equal(panned.scale, camera.scale);
  assert.ok(project({ x: 0, y: 0 }, size, panned).x < start.x);
});

test('describes immutable confirmed room data once and refreshes it on edits and history', () => {
  const session = createPlannerSession();
  const before = session.snapshot();
  const same = session.snapshot();
  assert.equal(same.netSurfaces, before.netSurfaces);
  assert.equal(same.elevations, before.elevations);
  const wall = session.dispatch('add', { length: '14 ft', angle: 0 });
  assert.notEqual(wall.netSurfaces, before.netSurfaces);
  assert.equal(session.snapshot().walls, wall.walls);
  assert.equal(session.setWallpaperPrice('100', true).netSurfaces, wall.netSurfaces);
  assert.equal(session.dispatch('undo').netSurfaces, wall.netSurfaces);
  assert.deepEqual(session.dispatch('undo').netSurfaces, before.netSurfaces);
  assert.deepEqual(session.dispatch('redo').netSurfaces, wall.netSurfaces);
});
