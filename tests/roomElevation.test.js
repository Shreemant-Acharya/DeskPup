'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlannerSession } = require('../src/core/roomPlanner');
const { createRoom, addWall } = require('../src/core/roomGeometry');
const { wallFrame, worldToWall, wallToWorld, heightAt } = require('../src/core/roomElevation');
const { moveCandidate } = require('../renderer/roomElevation');
const { fitCamera, project, unproject, zoomCamera } = require('../renderer/roomPlanView');

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' ≠ ' + expected);

function room() {
  const session = createPlannerSession();
  session.dispatch('unit', { unit: 'ft' });
  session.dispatch('properties', { height: '10 ft' });
  for (const [length, angle] of [['14', 0], ['12', 270], ['14', 180], ['12', 90]]) {
    session.dispatch('add', { length, angle });
  }
  return session;
}

function save(session, payload) {
  return session.dispatch('save-element', { ...payload, revision: session.snapshot().revision });
}

test('wall-local projection starts at the stored starting vertex, including diagonal walls and screen conversion', () => {
  let geometry = createRoom({ origin: { x: 17000, y: -2300 } });
  geometry = addWall(geometry, 5000, 137, { startHeight: 2100, endHeight: 3100 });
  const frame = wallFrame(geometry, geometry.walls[0].id);
  near(worldToWall(frame, geometry.vertices[0]).x, 0);
  near(worldToWall(frame, geometry.vertices[1]).x, 5000);
  near(heightAt(frame, frame.length / 2), 2600);
  const local = { x: 1700, y: 543, normal: -123 };
  const world = wallToWorld(frame, local);
  const again = worldToWall(frame, world, world.z);
  near(again.x, local.x); near(again.y, local.y); near(again.normal, local.normal);
  const size = { width: 700, height: 480 };
  const view = fitCamera({ minX: 0, maxX: 5000, minY: 0, maxY: 3100 }, size);
  const screen = project(local, size, view);
  assert.ok(screen.y < project({ x: local.x, y: 0 }, size, view).y);
  const zoomed = zoomCamera(view, size, 1.8, screen);
  near(unproject(screen, size, zoomed).x, local.x);
  near(unproject(screen, size, zoomed).y, local.y);
});

test('reference elevations show each attachment, the correct opening and beam heights, and separate canonical faces', () => {
  const session = room(), initial = session.snapshot();
  const [a, b, c, d] = initial.walls.map(wall => wall.id);
  const vertex = initial.room.vertices[0].id;
  save(session, { type: 'door', values: { wallId: a, offset: '8 ft', width: '3 ft', height: '7 ft', hinge: 'end', swing: 'outward' } });
  save(session, { type: 'window', values: { wallId: c, offset: '2 ft', width: '5 ft', height: '4 ft', base: '3 ft' } });
  save(session, { type: 'corner-pillar', values: { vertexId: vertex, width: '18 in', depth: '1 ft 6 in' } });
  save(session, { type: 'wall-pillar', values: { wallId: b, offset: '7 ft', width: '2 ft', depth: '1 ft' } });
  save(session, { type: 'standalone-pillar', values: { x: '7 ft', y: '-5 ft', width: '1 ft', depth: '1 ft', angle: '19' } });
  save(session, { type: 'beam', values: { wallId: d, offset: '3 ft', width: '3 ft', depth: '8 in', height: '1 ft', ceilingGap: '4 in' } });
  save(session, { type: 'niche', values: { wallId: a, offset: '3 ft', width: '2 ft', height: '3 ft', depth: '6 in' } });
  const state = save(session, { type: 'projection', values: { wallId: b, offset: '2 ft', width: '2 ft', depth: '8 in', height: '5 ft' } });
  const walls = state.elevations.walls;
  assert.deepEqual(walls[a].sections.map(section => section.type), ['door', 'corner-pillar', 'niche']);
  assert.deepEqual(walls[b].sections.map(section => section.type), ['wall-pillar', 'projection']);
  assert.deepEqual(walls[c].sections.map(section => section.type), ['window']);
  assert.deepEqual(walls[d].sections.map(section => section.type), ['corner-pillar', 'beam']);
  const [door, window, corner, pillar, free, beam, niche] = state.elements;
  assert.equal(walls[a].sections[0].left, door.offsetMm);
  assert.equal(walls[a].sections[0].faceId, null);
  assert.equal(state.elevations.faces[door.id][0].state, 'opening');
  near(walls[c].sections[0].bottom, 914.4);
  near(walls[c].sections[0].top, 2133.6);
  near(walls[d].sections[1].bottom, 2641.6);
  near(walls[d].sections[1].depth, 203.2);
  near(walls[d].sections[0].right, walls[d].length);
  near(walls[d].sections[0].right - walls[d].sections[0].left, corner.depthMm);
  const cornerIds = [walls[a].sections[1].faceId, walls[d].sections[0].faceId];
  assert.equal(new Set(cornerIds).size, 2);
  const cornerFaces = state.elevations.faces[corner.id];
  assert.deepEqual(cornerFaces.filter(face => face.state === 'exposed').map(face => face.id).sort(), cornerIds.sort());
  near(state.elevations.faces[pillar.id].find(face => face.face === 'left').sizeMm[0], pillar.depthMm);
  assert.equal(state.elevations.faces[pillar.id].find(face => face.face === 'back').included, false);
  assert.equal(state.elevations.faces[free.id].length, 4);
  assert.equal(state.elevations.faces[niche.id].length, 5);
  assert.equal(state.elevations.faces[beam.id].find(face => face.face === 'bottom').name, 'Underside');
  const ids = Object.values(state.elevations.faces).flat().map(face => face.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(state.totals, initial.totals);
  assert.deepEqual(state.room.vertices, initial.room.vertices);
});

test('ceiling-spanning beams appear only at a wall their actual footprint touches', () => {
  const session = room();
  const [a, b, c, d] = session.snapshot().walls.map(wall => wall.id);
  let snapshot = save(session, { type: 'spanning-beam', values: { x: '7 ft', y: '-6 ft', width: '14 ft', depth: '8 in', height: '1 ft' } });
  const beam = snapshot.elements[0];
  for (const wall of [a, c]) assert.equal(snapshot.elevations.walls[wall].sections.length, 0);
  for (const wall of [b, d]) {
    const section = snapshot.elevations.walls[wall].sections[0];
    assert.equal(section.contact, true);
    assert.equal(section.attached, false);
    near(section.right - section.left, beam.depthMm);
    near(section.top, 3048);
  }
  assert.notEqual(snapshot.elevations.walls[b].sections[0].faceId, snapshot.elevations.walls[d].sections[0].faceId);
  snapshot = save(session, { id: beam.id, values: { width: '12 ft', angle: '5' } });
  assert.equal(Object.values(snapshot.elevations.walls).flatMap(wall => wall.sections).length, 0);
});

test('elevation proposals share existing opening validation, transactions, units and coverage', () => {
  const session = room(), [a] = session.snapshot().walls;
  save(session, { type: 'door', values: { wallId: a.id, offset: '0', width: '3 ft', height: '7 ft' } });
  const state = save(session, { type: 'window', values: { wallId: a.id, offset: '7 ft', width: '3 ft', height: '4 ft', base: '3 ft', depth: '6 cm' } });
  const window = state.elements[1];
  const move = { id: window.id, elevationMove: { wallId: a.id, offset: 2200, bottom: 820 } };
  near(session.previewElement(move).bottomMm, 820);
  assert.deepEqual(session.snapshot(), state);
  const moved = save(session, move);
  near(moved.elevations.walls[a.id].sections[1].left, 2200);
  near(moved.elevations.walls[a.id].sections[1].bottom, 820);
  assert.throws(() => save(session, { ...move, elevationMove: { ...move.elevationMove, offset: 50 } }), { code: 'ELEMENT_OVERLAP' });
  assert.throws(() => save(session, { ...move, elevationMove: { ...move.elevationMove, bottom: 3000 } }), { code: 'ELEMENT_VERTICAL_BOUNDS' });
  assert.deepEqual(session.snapshot(), moved);
  const edited = save(session, { ...move, values: { width: '4 ft 6 in', offset: '8 ft', base: '85 cm', coverage: { 'right-reveal': false } } });
  near(edited.elements[1].widthMm, 1371.6);
  near(edited.elements[1].offsetMm, 2438.4);
  near(edited.elements[1].bottomMm, 850);
  const changed = edited.elevations.faces[window.id].find(face => face.face === 'right-reveal');
  assert.equal(changed.included, false);
  assert.deepEqual(session.dispatch('undo').room, moved.room);
  assert.deepEqual(session.dispatch('undo').room, state.room);
  assert.deepEqual(session.dispatch('redo').room, moved.room);
  assert.deepEqual(session.dispatch('redo').room, edited.room);
  const metric = session.dispatch('unit', { unit: 'mm' });
  assert.deepEqual(metric.room.architecturalElements, edited.room.architecturalElements);
  assert.equal(metric.elevations.faces[window.id].find(face => face.face === 'right-reveal').id, changed.id);
  assert.notEqual(metric.elevations.faces[window.id].find(face => face.face === 'right-reveal').size, changed.size);
});

test('wall height edits revalidate elevation coverage and preserve unresolved element records', () => {
  const session = room(), [a] = session.snapshot().walls;
  const door = save(session, { type: 'door', values: { wallId: a.id, offset: '8 ft', width: '3 ft', height: '7 ft' } }).elements[0];
  const changed = session.dispatch('edit', { id: a.id, name: 'Entry wall', endHeight: '5 ft', included: false });
  const elevation = changed.elevations.walls[a.id];
  assert.equal(elevation.name, 'Entry wall');
  assert.equal(elevation.surface.id, 'wall:' + a.id);
  assert.equal(elevation.surface.included, false);
  near(elevation.outline[2].y, 1524);
  assert.equal(elevation.sections[0].invalid, true);
  assert.equal(changed.elevations.faces[door.id][0].state, 'unresolved');
  near(changed.elements[0].heightMm, door.heightMm);
  const restored = session.dispatch('undo');
  assert.equal(restored.elevations.walls[a.id].surface.included, true);
  assert.equal(restored.elevations.walls[a.id].sections[0].invalid, false);
});

test('elevation snapping uses screen tolerances and exact edits can omit snapping', () => {
  const item = { id: 'one', left: 400, right: 1000, bottom: 700, top: 1500 };
  const sibling = { id: 'two', left: 2000, right: 2500, bottom: 500, top: 1400 };
  const frame = { id: 'wall', startHeight: 2500, endHeight: 2500, length: 4000, sections: [item, sibling] };
  for (const scale of [0.1, 1]) {
    const snap = moveCandidate(frame, item, 1000 + 5 / scale, -700 + 5 / scale, scale, true, true);
    assert.deepEqual(snap.payload.elevationMove, { wallId: 'wall', offset: 1400, bottom: 0 });
    assert.deepEqual(snap.guides, { x: 2000, y: 0 });
    const exact = moveCandidate(frame, item, 1000 + 5 / scale, -700 + 5 / scale, scale, false, true);
    near(exact.payload.elevationMove.offset, 1400 + 5 / scale);
    near(exact.payload.elevationMove.bottom, 5 / scale);
    assert.equal(moveCandidate(frame, item, 0, 25, scale, true, false).payload.elevationMove.bottom, undefined);
  }
});
