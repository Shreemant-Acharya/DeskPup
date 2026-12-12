'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlannerSession } = require('../src/core/roomPlanner');
const { createRoom, addWall, serializeRoom, deserializeRoom } = require('../src/core/roomGeometry');
const { proposal, saveElement } = require('../src/core/roomElements');
const { snapTarget } = require('../renderer/roomElements');

function referenceRoom() {
  const session = createPlannerSession();
  session.dispatch('unit', { unit: 'ft' });
  session.dispatch('properties', { height: '10 ft' });
  for (const [length, angle] of [['14', 0], ['12', 270], ['14', 180], ['12', 90]]) {
    session.dispatch('add', { length, angle });
  }
  return session;
}

function save(session, type, values, id) {
  return session.dispatch('save-element', { type, id, values, revision: session.snapshot().revision });
}

const codes = view => view.validation.errors.map(error => error.code);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' ≠ ' + expected);

test('reference room stores all seven element measurements and preserves the original boundary totals', () => {
  const session = referenceRoom(), before = session.snapshot();
  const [a, b, c, d] = before.room.walls.map(wall => wall.id);
  save(session, 'corner-pillar', { vertexId: before.room.vertices[0].id, width: '1 ft 6 in', depth: '18 in' });
  save(session, 'wall-pillar', { wallId: b, offset: '7 ft', width: '2 ft', depth: '1 ft' });
  save(session, 'standalone-pillar', { x: '7 ft', y: '-5 ft', width: '1 ft', depth: '304.8 mm', angle: '45' });
  save(session, 'door', { wallId: a, offset: '8 ft', width: '3 ft', height: '7 ft', hinge: 'end', swing: 'outward', openingAngle: '65', leaves: '2' });
  save(session, 'window', { wallId: c, offset: '2 ft', width: '5 ft', height: '4 ft', base: '3 ft', depth: '80 mm' });
  save(session, 'beam', { wallId: d, offset: '3 ft', width: '3 ft', depth: '8 in', height: '1 ft' });
  const state = save(session, 'niche', { wallId: a, offset: '3 ft', width: '2 ft', height: '3 ft', depth: '6 in' });
  assert.deepEqual(state.totals, { perimeter: '52 ft', gross: '520 sq ft', selected: '520 sq ft', floor: '168 sq ft' });
  assert.deepEqual(state.room.vertices, before.room.vertices);
  assert.deepEqual(state.room.walls.map(({ architecturalElementIds, ...wall }) => wall), before.room.walls.map(({ architecturalElementIds, ...wall }) => wall));
  assert.equal(state.elements.length, 7);
  assert.ok(state.elements.every(view => codes(view).length === 0));
  const [corner, wall, free, door, window, beam, niche] = state.elements;
  near(corner.widthMm, 457.2);
  near(corner.effectiveHeightMm, 3048);
  assert.deepEqual(corner.cornerWalls, [a, d]);
  assert.deepEqual(corner.concealedFaces, ['back', 'left']);
  assert.deepEqual(corner.coverage.map(entry => entry.face), ['right', 'front']);
  near(wall.position.y, -2133.6);
  near(free.xMm, 2133.6);
  near(free.yMm, -1524);
  assert.equal(free.angle, 45);
  assert.deepEqual(door.door, { hinge: 'end', swing: 'outward', angle: 65, leaves: 2 });
  near(door.widthMm, 914.4);
  near(window.topMm, 2133.6);
  near(window.depthMm, 80);
  near(beam.depthMm, 203.2);
  near(beam.bottomMm, 2743.2);
  assert.equal(niche.validation.warnings[0].code, 'UNKNOWN_WALL_THICKNESS');
  near(niche.depthMm, 152.4);
  assert.equal(niche.coverage.length, 5);
  assert.deepEqual(state.room.walls[0].architecturalElementIds, [door.id, niche.id]);
  assert.deepEqual(deserializeRoom(serializeRoom(state.room)), state.room);
  assert.deepEqual(session.dispatch('unit', { unit: 'cm' }).room.architecturalElements, state.room.architecturalElements);
});

test('rejects non-orthogonal corners and a rotated footprint spanning a concave cutout', () => {
  let triangle = createRoom();
  for (const [length, angle] of [[4000, 0], [Math.hypot(2000, 3000), Math.atan2(3000, -2000) * 180 / Math.PI], [Math.hypot(2000, 3000), Math.atan2(-3000, -2000) * 180 / Math.PI]]) {
    triangle = addWall(triangle, length, angle);
  }
  assert.throws(() => saveElement(triangle, { type: 'corner-pillar', values: { vertexId: triangle.vertices[0].id } }),
    { code: 'ELEMENT_CORNER_ANGLE' });
  let room = createRoom();
  for (const [length, angle] of [[6000, 0], [6000, 90], [2000, 180], [4000, 270], [2000, 180], [4000, 90], [2000, 180], [6000, 270]]) {
    room = addWall(room, length, angle);
  }
  const tooWide = proposal(room, { type: 'standalone-pillar', values: { x: '3 m', y: '4 m', width: '4 m', depth: '0.4 m' } }).view;
  assert.ok(codes(tooWide).includes('ELEMENT_OUTSIDE_ROOM'));
  const rotated = proposal(room, { type: 'standalone-pillar', values: { x: '1 m', y: '4 m', width: '170 cm', depth: '95 cm', angle: '65' } }).view;
  assert.deepEqual(codes(rotated), []);
});

test('validates openings, sloping heights, recess depth and wall projections', () => {
  const session = referenceRoom(), [wall] = session.snapshot().walls;
  const draft = (type, values) => session.previewElement({ type, values: { wallId: wall.id, ...values } });
  assert.ok(codes(draft('door', { width: '3 ft', offset: '12 ft' })).includes('ELEMENT_WALL_BOUNDS'));
  assert.ok(codes(draft('window', { height: '5 ft', base: '6 ft' })).includes('ELEMENT_VERTICAL_BOUNDS'));
  assert.ok(codes(draft('projection', { depth: '13 ft' })).includes('ELEMENT_OUTSIDE_ROOM'));
  assert.ok(codes(draft('niche', { depth: '-6 in' })).includes('ELEMENT_MEASUREMENT'));
  assert.ok(codes(draft('door', { width: '0' })).includes('ELEMENT_MEASUREMENT'));
  assert.ok(codes(draft('door', { width: 'Infinity' })).includes('ELEMENT_MEASUREMENT'));
  assert.ok(codes(draft('door', { width: 'pencil' })).includes('ELEMENT_MEASUREMENT'));
  const old = session.snapshot();
  assert.throws(() => save(session, 'projection', { wallId: wall.id, height: '0' }), { code: 'ELEMENT_MEASUREMENT' });
  assert.deepEqual(session.snapshot(), old);
  session.dispatch('edit', { id: wall.id, startHeight: '10 ft', endHeight: '6 ft' });
  assert.ok(codes(draft('door', { offset: '11 ft', width: '3 ft', height: '7 ft' })).includes('ELEMENT_VERTICAL_BOUNDS'));
  const state = save(session, 'projection', { wallId: wall.id, width: '600 mm', depth: '200 mm', base: '100 mm', height: '1 m' });
  assert.deepEqual(state.elements[0].concealedFaces, ['back']);
  near(state.elements[0].bottomMm, 100);
});

test('tests solid footprints and openings at the same elevation and permits vertical separation', () => {
  const session = referenceRoom(), [wall] = session.snapshot().walls;
  save(session, 'standalone-pillar', { x: '7 ft', y: '-6 ft', width: '1 ft', depth: '1 ft', height: '4 ft' });
  const top = save(session, 'spanning-beam', { x: '7 ft', y: '-6 ft', width: '10 ft', depth: '8 in', height: '1 ft', angle: '15' });
  near(top.elements.at(-1).bottomMm, 2743.2);
  assert.throws(() => save(session, 'spanning-beam', { x: '7 ft', y: '-6 ft', width: '10 ft', depth: '8 in', height: '1 ft', base: '3 ft', ceilingGap: '' }),
    { code: 'ELEMENT_OVERLAP' });
  assert.throws(() => save(session, 'spanning-beam', { x: '7 ft', y: '-6 ft', height: '12 ft' }),
    { code: 'ELEMENT_VERTICAL_BOUNDS' });
  save(session, 'door', { wallId: wall.id, offset: '1 ft', width: '3 ft', height: '7 ft', swing: 'none' });
  assert.throws(() => save(session, 'window', { wallId: wall.id, offset: '2 ft', width: '3 ft', base: '3 ft' }), { code: 'ELEMENT_OVERLAP' });
  assert.throws(() => save(session, 'wall-pillar', { wallId: wall.id, offset: '2 ft' }), { code: 'ELEMENT_OVERLAP' });
  save(session, 'window', { wallId: wall.id, offset: '2 ft', width: '3 ft', base: '8 ft', height: '1 ft' });
});

test('wall edits preserve physical geometry and offsets, and removal requires a resolution recorded in shared history', () => {
  const session = referenceRoom(), [a, b] = session.snapshot().walls;
  const placed = save(session, 'door', { wallId: b.id, offset: '2 ft', width: '3 ft' });
  const door = placed.elements[0];
  const turned = session.dispatch('edit', { id: a.id, angle: '10' });
  near(turned.elements[0].offsetMm, door.offsetMm);
  near(turned.elements[0].widthMm, door.widthMm);
  assert.notDeepEqual(turned.elements[0].position, door.position);
  const short = session.dispatch('edit', { id: b.id, length: '4 ft' });
  assert.ok(codes(short.elements[0]).includes('ELEMENT_WALL_BOUNDS'));
  assert.throws(() => session.dispatch('remove', { id: b.id }), { code: 'ELEMENT_RESOLUTION' });
  assert.deepEqual(session.snapshot(), short);
  const removed = session.dispatch('remove', { id: b.id, elements: 'detach' });
  assert.equal(removed.elements[0].id, door.id);
  assert.equal(removed.elements[0].wallId, null);
  assert.ok(codes(removed.elements[0]).includes('ELEMENT_WALL'));
  assert.deepEqual(session.dispatch('undo').room, short.room);
  assert.deepEqual(session.dispatch('redo').room, removed.room);
  const reassigned = save(session, null, { wallId: a.id, name: 'Hall', offset: '9 ft', fromEnd: true }, door.id);
  near(reassigned.elements[0].offsetMm, 609.6);
  assert.equal(reassigned.elements[0].name, 'Hall');
  assert.equal(session.dispatch('delete-element', { id: door.id }).elements.length, 0);
  assert.deepEqual(session.dispatch('undo').room, reassigned.room);
});

test('corner pillars follow stable vertex IDs and are detached when an adjacent wall is removed', () => {
  const session = referenceRoom(), before = session.snapshot();
  const corner = save(session, 'corner-pillar', { vertexId: before.room.vertices[0].id }).elements[0];
  const lastWall = before.walls.at(-1).id;
  assert.throws(() => session.dispatch('remove', { id: lastWall }), { code: 'ELEMENT_RESOLUTION' });
  const result = session.dispatch('remove', { id: lastWall, elements: 'detach' });
  assert.equal(result.elements[0].vertexId, null);
  assert.equal(result.elements[0].id, corner.id);
  assert.equal(session.dispatch('undo').elements[0].vertexId, corner.vertexId);
});

test('previews have no history, exact values override snaps and edits preserve face choices', () => {
  const session = referenceRoom(), before = session.snapshot();
  const target = { point: { x: 1300, y: -800 } };
  const preview = session.previewElement({ type: 'standalone-pillar', target, values: { x: '4 ft', coverage: { front: false } } });
  near(preview.xMm, 1219.2);
  assert.deepEqual(session.snapshot(), before);
  const { id } = save(session, 'standalone-pillar', { x: '4 ft', y: '-5 ft', coverage: { front: false } }).elements[0];
  const changed = save(session, undefined, { angle: '77', coverage: { left: false } }, id);
  assert.equal(changed.elements[0].coverage.find(face => face.face === 'front').included, false);
  assert.equal(changed.elements[0].coverage.find(face => face.face === 'left').included, false);
  assert.equal(changed.elements[0].angle, 77);
  assert.throws(() => session.dispatch('save-element', { id, revision: before.revision }), { code: 'STALE_ELEMENT' });
  assert.equal(session.dispatch('undo').elements[0].angle, 0);
  assert.equal(session.dispatch('redo').elements[0].angle, 77);
});

test('wall and corner pick tolerance stays in screen pixels while grid snapping is optional', () => {
  const snapshot = referenceRoom().snapshot();
  for (const scale of [0.15, 1.4]) {
    const view = {
      screen: p => ({ x: p.x * scale, y: -p.y * scale }),
      world: p => ({ x: p.x / scale, y: -p.y / scale }),
      gridStepMm: 100,
    };
    assert.equal(snapTarget('door', { x: 70, y: 10 }, snapshot, view).target.wallId, snapshot.walls[0].id);
    assert.equal(snapTarget('door', { x: 70, y: 16 }, snapshot, view), null);
    assert.equal(snapTarget('corner-pillar', { x: 8, y: 7 }, snapshot, view).target.vertexId, snapshot.room.vertices[0].id);
    const free = snapTarget('standalone-pillar', { x: 155, y: 88 }, snapshot, view, { grid: true, align: false });
    assert.equal(free.point.x % 100, 0);
    assert.equal(free.point.y % 100 || 0, 0);
  }
});
