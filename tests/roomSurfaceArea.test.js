'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlannerSession } = require('../src/core/roomPlanner');
const { calculateNetSurfaces, unionRectangles } = require('../src/core/roomSurfaceArea');
const { formatArea } = require('../src/core/roomGeometry');

const SQFT = 304.8 ** 2;
const near = (actual, expected) => assert.ok(typeof actual === 'number' && Math.abs(actual - expected) <= 1e-5,
  'expected ' + expected + ', got ' + actual);
const sqft = (actual, expected) => near(actual, expected * SQFT);

function room(edges = [['14', 0], ['12', 270], ['14', 180], ['12', 90]]) {
  const session = createPlannerSession();
  session.dispatch('unit', { unit: 'ft' });
  session.dispatch('properties', { height: '10 ft' });
  for (const [length, angle] of edges) session.dispatch('add', { length, angle });
  return session;
}

function add(session, type, values) {
  return session.dispatch('save-element', { type, values, revision: session.snapshot().revision });
}

function edited(session, id, values) {
  return session.dispatch('save-element', { id, values, revision: session.snapshot().revision });
}

const face = (item, key) => item.faces.find(face => face.face === key);

test('reference A–G: rectangular room, openings, three pillar types, niche and ceiling beam', () => {
  const session = room();
  const initial = session.snapshot();
  const [a, b, c, d] = initial.walls.map(wall => wall.id);
  assert.deepEqual(initial.totals, { perimeter: '52 ft', gross: '520 sq ft', selected: '520 sq ft', floor: '168 sq ft' });
  sqft(initial.netSurfaces.finalSelectedMm2, 520);
  add(session, 'door', { wallId: a, offset: '8 ft', width: '3 ft', height: '7 ft', hinge: 'end', swing: 'outward', leaves: '2' });
  let state = add(session, 'window', { wallId: c, offset: '2 ft', width: '5 ft', height: '4 ft', base: '3 ft' }).netSurfaces;
  sqft(state.categoriesMm2.door, 21); sqft(state.categoriesMm2.window, 20); sqft(state.finalSelectedMm2, 479);
  assert.equal(face(state.elements[1], 'left-reveal').exposedMm2, null);
  state = add(session, 'wall-pillar', { wallId: b, offset: '7 ft', width: '2 ft', depth: '1 ft', height: '10 ft' }).netSurfaces;
  let item = state.elements.at(-1);
  sqft(item.removedWallMm2, 20); sqft(face(item, 'front').exposedMm2, 20); sqft(face(item, 'left').exposedMm2, 10);
  sqft(face(item, 'right').exposedMm2, 10); sqft(item.exposedMm2, 40); sqft(state.finalSelectedMm2, 499);
  assert.ok(['back', 'top', 'bottom'].every(key => face(item, key).state === 'concealed'));
  state = add(session, 'corner-pillar', { vertexId: initial.room.vertices[0].id, width: '1.5 ft', depth: '18 in', height: '10 ft' }).netSurfaces;
  item = state.elements.at(-1);
  assert.equal(item.deductions.length, 2);
  sqft(item.removedWallMm2, 30); sqft(item.exposedMm2, 30); sqft(state.finalSelectedMm2, 499);
  assert.equal(new Set(item.faces.map(face => face.id)).size, item.faces.length);
  state = add(session, 'standalone-pillar', { x: '7 ft', y: '-5 ft', width: '1 ft', depth: '1 ft', angle: '43', height: '10 ft' }).netSurfaces;
  item = state.elements.at(-1);
  sqft(item.removedWallMm2, 0); sqft(item.exposedMm2, 40); sqft(state.finalSelectedMm2, 539);
  state = add(session, 'niche', { wallId: a, offset: '3 ft', width: '2 ft', depth: '6 in', height: '3 ft',
    coverage: { back: true, 'left-reveal': true, 'right-reveal': true, 'top-reveal': true, 'bottom-reveal': true } }).netSurfaces;
  item = state.elements.at(-1);
  sqft(item.removedWallMm2, 6); sqft(item.exposedMm2, 11);
  sqft(face(item, 'back').exposedMm2, 6); sqft(face(item, 'left-reveal').exposedMm2, 1.5);
  sqft(face(item, 'right-reveal').exposedMm2, 1.5); sqft(face(item, 'top-reveal').exposedMm2, 1);
  sqft(face(item, 'bottom-reveal').exposedMm2, 1); sqft(state.selectedMm2, 544);
  assert.equal(state.status, 'provisional');
  assert.equal(state.finalSelectedMm2, null);
  assert.ok(state.warnings.some(w => w.code === 'UNKNOWN_WALL_THICKNESS'));
  state = add(session, 'beam', { wallId: d, offset: '3 ft', width: '6 ft', depth: '1 ft', height: '1 ft',
    coverage: { front: true, bottom: true, left: true, right: true } }).netSurfaces;
  item = state.elements.at(-1);
  sqft(item.removedWallMm2, 6); sqft(item.exposedMm2, 14); sqft(face(item, 'bottom').selectedMm2, 6);
  sqft(state.selectedMm2, 552); sqft(state.grossWallMm2, 520);
  sqft(state.grossWallMm2 - state.uniqueDeductionMm2, 417);
  assert.deepEqual(session.snapshot().totals, initial.totals);
});

test('deduction union preserves vertical separation and subtracts overlaps once', () => {
  const rectangles = [{ left: 0, right: 5, bottom: 0, top: 4 }, { left: 3, right: 8, bottom: 2, top: 4 }];
  const result = unionRectangles(rectangles);
  assert.equal(result.areaMm2, 26);
  assert.deepEqual(unionRectangles(rectangles.reverse()), result);
  assert.equal(unionRectangles([...rectangles, { left: 1.2, right: 2.3, bottom: 5, top: 7 }]).areaMm2, 28.2);
});

test('asymmetric corner, diagonal geometry, wall height changes and open rooms', () => {
  assert.equal(room([]).snapshot().netSurfaces.status, 'provisional');
  const l = room([['14', 0], ['6', 270], ['3.5', 180], ['7', 270], ['10.5', 180], ['13', 90]]).snapshot();
  sqft(l.netSurfaces.selectedMm2, 540);
  const triangle = room([['3', 0], ['4', 90], ['5', Math.atan2(4, 3) * 180 / Math.PI + 180]]);
  let view = triangle.snapshot();
  sqft(view.netSurfaces.finalSelectedMm2, 120);
  const [a, , diagonal] = view.walls;
  view = add(triangle, 'door', { wallId: diagonal.id, offset: '2 ft', width: '3 ft', height: '7 ft', base: '1 ft', swing: 'none' });
  sqft(view.netSurfaces.finalSelectedMm2, 99);
  view = triangle.dispatch('edit', { id: a.id, startHeight: '8 ft', endHeight: '12 ft' });
  sqft(view.netSurfaces.grossWallMm2, 120);
  const rect = room();
  const corner = add(rect, 'corner-pillar', { vertexId: rect.snapshot().room.vertices[0].id, width: '3 ft', depth: '1 ft' }).netSurfaces.elements[0];
  assert.deepEqual(corner.deductions.map(record => Math.round(record.areaMm2 / SQFT)).sort((a, b) => a - b), [10, 30]);
  sqft(face(corner, 'front').exposedMm2, 30); sqft(face(corner, 'right').exposedMm2, 10);
});

test('multiple openings use their actual sill and base and expose only modeled reveals', () => {
  const session = room();
  const [a, b] = session.snapshot().walls;
  add(session, 'door', { wallId: a.id, offset: '0 ft', width: '2 ft', height: '6 ft', base: '1 ft' });
  add(session, 'door', { wallId: a.id, offset: '8 ft', width: '3 ft', height: '7 ft' });
  add(session, 'window', { wallId: b.id, offset: '0 ft', width: '3 ft', height: '3 ft', base: '1 ft' });
  let state = add(session, 'window', { wallId: b.id, offset: '9 ft', width: '3 ft', height: '3 ft', base: '4 ft', depth: '6 in' }).netSurfaces;
  sqft(state.categoriesMm2.door, 33); sqft(state.categoriesMm2.window, 18);
  sqft(state.elements.at(-1).exposedMm2, 6); sqft(state.elements.at(-1).selectedMm2, 3);
  const selected = state.elements.at(-1);
  state = edited(session, selected.id, { coverage: { 'top-reveal': true, 'right-reveal': false } }).netSurfaces;
  sqft(state.elements.at(-1).selectedMm2, 3);
  assert.deepEqual(state.elements.at(-1).faces.map(face => face.id), selected.faces.map(face => face.id));
});

test('partial vertical and horizontal solid contact subtracts only the shared footprint', () => {
  const session = room();
  add(session, 'standalone-pillar', { x: '1 m', y: '-1 m', width: '1 m', depth: '1 m', height: '2 m' });
  let state = add(session, 'standalone-pillar', { x: '2 m', y: '-1 m', width: '1 m', depth: '1 m', height: '1 m', base: '0.5 m' }).netSurfaces;
  near(face(state.elements[0], 'right').concealedMm2, 1000000);
  near(face(state.elements[0], 'right').exposedMm2, 1000000);
  assert.equal(face(state.elements[1], 'left').state, 'concealed');
  state = add(session, 'standalone-pillar', { x: '1 m', y: '-1 m', width: '30 cm', depth: '30 cm', height: '50 cm', base: '2 m',
    angle: '45', coverage: { bottom: true } }).netSurfaces;
  near(face(state.elements[0], 'top').concealedMm2, 90000);
  near(face(state.elements[0], 'top').exposedMm2, 910000);
  assert.equal(face(state.elements[0], 'top').selectedMm2, 0);
  assert.equal(face(state.elements[2], 'bottom').state, 'concealed');
  assert.equal(face(state.elements[2], 'bottom').selectedMm2, 0);
  state = edited(session, state.elements[0].id, { coverage: { top: true } }).netSurfaces;
  near(face(state.elements[0], 'top').selectedMm2, 910000);
});

test('spanning ends and touching freestanding solids deduct actual wall contact only', () => {
  const session = room();
  const [a, b, , d] = session.snapshot().walls;
  let report = add(session, 'spanning-beam', { x: '7 ft', y: '-6 ft', width: '14 ft', depth: '8 in', height: '1 ft' }).netSurfaces;
  let item = report.elements[0];
  assert.deepEqual(new Set(item.wallIds), new Set([b.id, d.id]));
  sqft(item.removedWallMm2, 4 / 3);
  assert.equal(face(item, 'left').state, 'concealed');
  assert.equal(face(item, 'right').state, 'concealed');
  assert.equal(face(item, 'bottom').selectedMm2, 0);
  report = add(session, 'standalone-pillar', { x: '5 ft', y: '-0.5 ft', width: '2 ft', depth: '1 ft', height: '3 ft' }).netSurfaces;
  item = report.elements[1];
  assert.deepEqual(item.wallIds, [a.id]);
  sqft(item.removedWallMm2, 6);
  assert.equal(face(item, 'front').state, 'concealed');
});

test('invalid intersections and missing attachments cannot finalize or contribute unverified area', () => {
  const session = room(), [a, b] = session.snapshot().walls;
  add(session, 'door', { wallId: a.id, offset: '1 ft', width: '3 ft', height: '7 ft' });
  const initial = add(session, 'window', { wallId: a.id, offset: '6 ft', width: '3 ft', height: '4 ft' });
  const overlapping = { ...initial.room, architecturalElements: initial.room.architecturalElements.map((item, i) =>
    i ? { ...item, offsetMm: 750 } : item) };
  const conflicts = calculateNetSurfaces(overlapping);
  assert.equal(conflicts.status, 'unresolved');
  assert.equal(conflicts.finalSelectedMm2, null);
  assert.equal(conflicts.uniqueDeductionMm2, 0);
  assert.ok(conflicts.issues.some(issue => issue.code === 'ELEMENT_OVERLAP'));
  const orphan = { ...initial.room, architecturalElements: initial.room.architecturalElements.map((item, i) =>
    i ? { ...item, wallId: null } : item) };
  assert.ok(calculateNetSurfaces(orphan).issues.some(issue => issue.code === 'ELEMENT_WALL'));
  const beamState = add(session, 'spanning-beam', { x: '7 ft', y: '-6 ft', width: '14 ft', depth: '1 ft', height: '1 ft' });
  const beam = beamState.netSurfaces.elements.at(-1);
  const short = session.dispatch('edit', { id: b.id, height: '8 ft' }).netSurfaces;
  assert.equal(short.status, 'unresolved');
  assert.ok(short.issues.some(issue => issue.code === 'CONTACT_ABOVE_WALL' && issue.elementId === beam.id));
});

test('wall and face choices, mixed units, previews and shared history reconcile exactly', () => {
  const session = room(), [a] = session.snapshot().walls;
  let snapshot = add(session, 'projection', { wallId: a.id, offset: '4 ft', width: '2 ft', depth: '1 ft', height: '5 ft',
    base: '1 ft', coverage: { top: true, left: false } });
  const item = snapshot.netSurfaces.elements[0];
  sqft(item.removedWallMm2, 10); sqft(item.selectedMm2, 17);
  sqft(snapshot.netSurfaces.excludedMm2, 7);
  snapshot = session.dispatch('edit', { id: a.id, included: false });
  sqft(snapshot.netSurfaces.walls[0].selectedMm2, 0);
  sqft(snapshot.netSurfaces.elements[0].selectedMm2, 17);
  const before = snapshot.netSurfaces;
  const moved = session.previewElement({ id: item.id, elevationMove: { wallId: a.id, offset: 700, bottom: 500 } });
  assert.ok(moved.validation.errors.length === 0);
  assert.deepEqual(session.snapshot().netSurfaces, before);
  const metric = session.dispatch('unit', { unit: 'cm' });
  assert.deepEqual(metric.netSurfaces, before);
  assert.equal(formatArea(SQFT, 'in²'), '144 sq in');
  assert.equal(formatArea(SQFT, 'cm²'), '929.03 sq cm');
  assert.equal(formatArea(SQFT, 'sqft'), '1 sq ft');
  const deleted = session.dispatch('delete-element', { id: item.id });
  assert.equal(deleted.netSurfaces.elements.length, 0);
  assert.deepEqual(session.dispatch('undo').netSurfaces, before);
  assert.deepEqual(session.dispatch('redo').netSurfaces, deleted.netSurfaces);
});

test('legacy horizontal defaults and duplicate face rows cannot add unintended coverage', () => {
  const session = room(), [a] = session.snapshot().walls;
  const snapshot = add(session, 'beam', { wallId: a.id, offset: '1 ft', width: '4 ft', depth: '1 ft', height: '1 ft' });
  const item = snapshot.room.architecturalElements[0];
  const legacy = { ...item, coverage: item.coverage.map(entry => entry.face === 'bottom' ? { ...entry, included: true } : entry) };
  legacy.coverage.push({ face: 'left', included: true });
  let report = calculateNetSurfaces({ ...snapshot.room, architecturalElements: [legacy] });
  assert.equal(face(report.elements[0], 'bottom').selectedMm2, 0);
  assert.equal(report.elements[0].faces.filter(face => face.face === 'left').length, 1);
  legacy.coverage.push({ face: 'left', included: false });
  report = calculateNetSurfaces({ ...snapshot.room, architecturalElements: [legacy] });
  assert.equal(report.finalSelectedMm2, null);
  assert.ok(report.issues.some(issue => issue.code === 'DUPLICATE_FACE_COVERAGE'));
});

test('malformed geometry and an ambiguous selected ceiling face stay unresolved', () => {
  assert.equal(calculateNetSurfaces(null).status, 'unresolved');
  const session = room(), initial = session.snapshot();
  assert.equal(calculateNetSurfaces({ ...initial.room, vertices: initial.room.vertices.slice(0, -1) }).status, 'unresolved');
  session.dispatch('edit', { id: initial.walls[2].id, height: '8 ft' });
  const state = add(session, 'standalone-pillar', { x: '7 ft', y: '-5 ft', height: '9 ft', coverage: { top: true } }).netSurfaces;
  assert.equal(state.status, 'unresolved');
  assert.equal(face(state.elements[0], 'top').exposedMm2, null);
  assert.ok(state.warnings.some(warning => warning.code === 'UNKNOWN_CEILING_CONTACT'));
});
