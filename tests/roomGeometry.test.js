'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SCHEMA_VERSION, TOLERANCE_MM, RoomGeometryError,
  createRoom, addWall, addWallFromEndpoints, editWallLength, editWallDirection, removeWall,
  calculateWallLength, calculateWallAngle, calculatePerimeter, calculateFloorArea, calculateBoundingBox,
  isRoomClosed, calculateClosingGap, suggestClosingWall, validateRoom,
  calculateWallSurfaceArea, calculateRoomSurfaces, formatArea, serializeRoom, deserializeRoom,
} = require('../src/core/roomGeometry');

const fromDirections = (walls, options) => walls.reduce((room, [length, direction, wallOptions]) =>
  addWall(room, length, direction, wallOptions), createRoom(options));

function fromPoints(points, options) {
  return points.slice(1).reduce((room, point, i) =>
    addWallFromEndpoints(room, points[i], point), createRoom(options));
}

const codes = room => validateRoom(room).errors.map(error => error.code);
const rejects = (code, fn) => assert.throws(fn, error =>
  error instanceof RoomGeometryError && error.code === code && error.errors[0].code === code);
const near = (actual, expected, tolerance = 1e-8) => assert.ok(
  Math.abs(actual - expected) <= tolerance, `Expected ${actual} to be within ${tolerance} of ${expected}`,
);
const ft = value => value * 304.8;
const xy = (x, y) => ({ x, y });

test('rectangular room computes 44 ft perimeter, 120 sq ft floor and 440 sq ft walls', () => {
  const room = fromDirections([['12 ft', 'right'], ['10 ft', 'up'], ['12 ft', 'left'], ['10 ft', 'down']],
    { name: 'Study', defaultHeight: '10 ft', measurementUnit: 'ft' });
  assert.equal(room.name, 'Study');
  assert.equal(room.defaultHeightMm, ft(10));
  assert.equal(room.measurementUnit, 'ft');
  assert.equal(room.schemaVersion, SCHEMA_VERSION);
  assert.ok(validateRoom(room).validClosed);
  const areas = calculateRoomSurfaces(room);
  near(areas.perimeterMm, ft(44));
  assert.equal(formatArea(areas.floorAreaMm2, 'sqft'), '120 sq ft');
  assert.equal(formatArea(areas.grossWallAreaMm2, 'sq ft'), '440 sq ft');
  assert.equal(areas.grossWallAreaMm2, areas.selectedWallAreaMm2);
});

test('directional L-shaped room closes without another wall and gives the specified areas', () => {
  const room = fromDirections([
    ['14 ft', 'right'], ['6 ft', 'down'], ['3.5 ft', 'left'],
    ['7 ft', 'down'], ['10.5 ft', 'left'], ['13 ft', 'up'],
  ], { defaultHeight: '10 ft' });
  assert.equal(room.walls.length, 6);
  assert.deepEqual(room.walls.map(wall => wall.directionDeg), [0, 270, 180, 270, 180, 90]);
  assert.ok(isRoomClosed(room));
  assert.ok(validateRoom(room).validClosed);
  assert.ok(calculateClosingGap(room) <= TOLERANCE_MM);
  assert.equal(suggestClosingWall(room), null);
  near(calculatePerimeter(room), ft(54));
  assert.equal(formatArea(calculateFloorArea(room), 'ft²'), '157.5 sq ft');
  assert.equal(formatArea(calculateRoomSurfaces(room).grossWallAreaMm2, 'ft2'), '540 sq ft');
  const bounds = calculateBoundingBox(room);
  near(bounds.minY, -ft(13));
  near(bounds.widthMm, ft(14));
  near(bounds.depthMm, ft(13));
});

test('explicit endpoints support a U-shaped concave polygon and negative coordinates', () => {
  const points = [[-3000, 0], [3000, 0], [3000, 5000], [1000, 5000],
    [1000, 2000], [-1000, 2000], [-1000, 5000], [-3000, 5000], [-3000, 0]];
  const room = fromPoints(points.map(([x, y]) => xy(x, y)));
  assert.equal(room.walls.length, 8);
  assert.equal(room.vertices[0].x, -3000);
  assert.equal(room.walls[0].endVertexId, room.walls[1].startVertexId);
  assert.ok(validateRoom(room).validClosed);
  assert.equal(calculateFloorArea(room), 24e6);
  assert.equal(calculatePerimeter(room), 28000);
  assert.deepEqual(calculateBoundingBox(room), { minX: -3000, minY: 0, maxX: 3000, maxY: 5000, widthMm: 6000, depthMm: 5000 });
});

test('custom angles and diagonal endpoints produce a triangular floor', () => {
  let room = fromDirections([[3000, 360], [4000, -270], [5000, 180 + Math.atan2(4, 3) * 180 / Math.PI]]);
  assert.ok(validateRoom(room).validClosed);
  near(calculateFloorArea(room), 6e6);
  near(room.walls[2].lengthMm, 5000);
  near(calculateWallLength(xy(0, 0), xy(3, 4)), 5);
  near(calculateWallAngle(xy(3, 4), xy(0, 0)), room.walls[2].directionDeg);
  room = fromPoints([xy(0, 0), xy(3000, 0), xy(3000, 4000), xy(0, 0)]);
  assert.equal(calculateFloorArea(room), 6e6);
});

test('square floor works in either vertex winding order and far from the origin', () => {
  const x = 1e9, y = -1e9;
  const points = [xy(x, y), xy(x + 2000, y), xy(x + 2000, y + 2000), xy(x, y + 2000), xy(x, y)];
  assert.equal(calculateFloorArea(fromPoints(points)), 4e6);
  assert.equal(calculateFloorArea(fromPoints(points.reverse())), 4e6);
});

test('open outlines are valid drafts and suggest, but do not add, their closing wall', () => {
  const empty = createRoom();
  assert.ok(validateRoom(empty).valid);
  assert.equal(calculatePerimeter(empty), 0);
  assert.equal(suggestClosingWall(empty), null);
  const room = fromDirections([[3000, 'right'], [4000, 'up']]);
  const result = validateRoom(room);
  assert.equal(result.valid, true);
  assert.equal(result.closed, false);
  assert.equal(result.validClosed, false);
  assert.equal(result.warnings[0].code, 'UNCLOSED_PERIMETER');
  assert.equal(calculateClosingGap(room), 5000);
  assert.equal(calculatePerimeter(room), 7000);
  assert.equal(calculateFloorArea(room), null);
  const suggestion = suggestClosingWall(room);
  assert.equal(suggestion.lengthMm, 5000);
  near(suggestion.directionDeg, 233.130102354156);
  assert.ok(validateRoom(addWall(room, suggestion.lengthMm, suggestion.directionDeg)).validClosed);
  assert.equal(room.walls.length, 2);
});

test('closure tolerates floating-point noise but leaves larger gaps open', () => {
  const corners = [xy(0, 0), xy(1000, 0), xy(1000, 1000), xy(0, 1000)];
  const closed = fromPoints([...corners, xy(0, TOLERANCE_MM / 2)]);
  assert.ok(validateRoom(closed).validClosed);
  assert.equal(calculateFloorArea(closed), 1e6);
  const open = fromPoints([...corners, xy(0, TOLERANCE_MM * 2)]);
  assert.ok(!isRoomClosed(open));
  assert.equal(calculateFloorArea(open), null);
});

test('validation distinguishes crossing, overlapping, duplicate and degenerate geometry', () => {
  const crossed = fromPoints([xy(0, 0), xy(2000, 2000), xy(0, 2000), xy(2000, 0), xy(0, 0)]);
  assert.equal(isRoomClosed(crossed), true);
  assert.equal(validateRoom(crossed).validClosed, false);
  assert.ok(codes(crossed).includes('SELF_INTERSECTION'));
  assert.equal(calculateFloorArea(crossed), null);
  const overlapping = fromPoints([xy(0, 0), xy(2000, 0), xy(1000, 0), xy(0, 0)]);
  assert.ok(codes(overlapping).includes('OVERLAPPING_WALLS'));
  assert.ok(codes(overlapping).includes('DEGENERATE_POLYGON'));
  const repeated = fromPoints([xy(0, 0), xy(1000, 0), xy(1000, 1000), xy(0, 0), xy(-1000, 0)]);
  assert.ok(codes(repeated).includes('DUPLICATE_VERTEX'));
  assert.ok(codes(repeated).includes('SELF_INTERSECTION'));
});

test('validation rejects broken topology, invalid coordinates and invalid heights in imported data', () => {
  let room = fromDirections([[1000, 'right'], [2000, 'up']]);
  room.walls[1].startVertexId = room.vertices[0].id;
  assert.ok(codes(room).includes('DISCONNECTED_WALL'));
  room = fromDirections([[1000, 'right']]);
  room.vertices[1].x = 0;
  assert.ok(codes(room).includes('ZERO_LENGTH_WALL'));
  room.vertices[1].x = Infinity;
  assert.ok(codes(room).includes('INVALID_VERTEX'));
  room.walls[0].heightMm = -3;
  room.defaultHeightMm = NaN;
  assert.equal(codes(room).filter(code => code === 'INVALID_HEIGHT').length, 2);
});

test('edit operations reject invalid, negative and effectively zero measurements', () => {
  const room = createRoom();
  rejects('ZERO_LENGTH_WALL', () => addWall(room, 0, 'right'));
  rejects('ZERO_LENGTH_WALL', () => addWall(room, TOLERANCE_MM / 2, 'right'));
  rejects('NEGATIVE_MEASUREMENT', () => addWall(room, '-5 ft', 'right'));
  rejects('NEGATIVE_MEASUREMENT', () => addWall(room, { feet: 5, inches: -3 }, 'right'));
  for (const input of [NaN, Infinity, '', '1 kg', '12 sq ft', '1/0 m', '3 m + 2 m', '1 m to mm', { value: 1, unit: 'kg' }]) {
    rejects('INVALID_MEASUREMENT', () => addWall(room, input, 'right'));
  }
  rejects('INVALID_DIRECTION', () => addWall(room, 100, NaN));
  rejects('INVALID_DIRECTION', () => addWall(room, 100, 'diagonal'));
  rejects('INVALID_HEIGHT', () => createRoom({ defaultHeight: 0 }));
  rejects('INVALID_HEIGHT', () => addWall(room, 100, 'right', { startHeight: Infinity }));
  rejects('INVALID_VERTEX', () => addWallFromEndpoints(room, xy(0, 0), xy(NaN, 10)));
  const withWall = addWall(room, 100, 'right');
  rejects('DISCONNECTED_WALL', () => addWallFromEndpoints(withWall, xy(0, 0), xy(0, 100)));
  rejects('WALL_NOT_FOUND', () => editWallLength(withWall, 'missing', 10));
  assert.equal(room.walls.length, 0);
});

test('length and direction edits translate suffix vertices and preserve IDs and wall measurements', () => {
  let base = fromDirections([[3000, 'right'], [2000, 'up'], [3000, 'left'], [2000, 'down']]);
  const id = base.walls[0].id;
  base.architecturalElements.push({ id: 'door', type: 'door', wallId: id, offsetMm: 600 });
  base = deserializeRoom(serializeRoom(base));
  const shorter = editWallLength(base, id, '2 m');
  assert.deepEqual(shorter.walls.map(wall => wall.id), base.walls.map(wall => wall.id));
  assert.deepEqual(shorter.vertices.map(vertex => vertex.id), base.vertices.map(vertex => vertex.id));
  assert.deepEqual(shorter.walls.map(wall => wall.lengthMm), [2000, 2000, 3000, 2000]);
  assert.equal(calculateClosingGap(shorter), 1000);
  assert.equal(calculateFloorArea(shorter), null);
  assert.ok(validateRoom(shorter).valid);
  // Lengthening instead makes the final endpoint touch the first wall's interior.
  assert.ok(codes(editWallLength(base, id, '4 m')).includes('SELF_INTERSECTION'));
  const angled = editWallDirection(shorter, id, -45);
  assert.equal(angled.walls[0].directionDeg, 315);
  near(angled.walls[0].lengthMm, 2000);
  assert.deepEqual(angled.walls.slice(1).map(wall => wall.directionDeg), [90, 180, 270]);
  assert.deepEqual(angled.walls[0].architecturalElementIds, ['door']);
  assert.deepEqual(angled.architecturalElements, base.architecturalElements);
  angled.walls.slice(1).forEach((wall, i) => near(wall.lengthMm, base.walls[i + 1].lengthMm));
  assert.equal(base.walls[0].lengthMm, 3000);
  assert.ok(validateRoom(base).validClosed);
});

test('removing a middle wall preserves surviving IDs and detaches its elements', () => {
  let room = fromDirections([[3000, 'right'], [2000, 'up'], [1000, 'right']]);
  const [first, removed, last] = room.walls;
  room.architecturalElements = [
    { id: 'window', type: 'window', wallId: removed.id },
    { id: 'door', type: 'door', wallId: last.id },
  ];
  room = deserializeRoom(serializeRoom(room));
  const shorter = removeWall(room, removed.id);
  assert.deepEqual(shorter.walls.map(wall => wall.id), [first.id, last.id]);
  assert.equal(shorter.walls[0].endVertexId, shorter.walls[1].startVertexId);
  assert.equal(shorter.walls[1].lengthMm, 1000);
  assert.equal(shorter.vertices.at(-1).id, room.vertices.at(-1).id);
  assert.equal(shorter.vertices.at(-1).y, 0);
  assert.equal(shorter.architecturalElements[0].wallId, null);
  assert.equal(shorter.architecturalElements[1].wallId, last.id);
  assert.deepEqual(shorter.walls[1].architecturalElementIds, ['door']);
  assert.equal(room.architecturalElements[0].wallId, removed.id);
  assert.ok(validateRoom(shorter).valid);
});

test('mixed units preserve precision regardless of the room display preference', () => {
  const room = fromDirections([
    ['5\'6"', 'right'], [{ value: 10, unit: 'in' }, 'up'], [{ feet: 5, inches: 6 }, 'left'],
    ['25.4 cm', 'down'],
  ], { measurementUnit: 'ft-in', defaultHeight: { value: 2.3456789, unit: 'm' } });
  assert.ok(validateRoom(room).validClosed);
  near(room.defaultHeightMm, 2345.6789);
  near(room.walls[0].lengthMm, 1676.4);
  near(room.walls[1].lengthMm, 254);
  assert.equal(formatArea(calculateFloorArea(room), 'mm²'), '425805.6 sq mm');
  assert.equal(formatArea(calculateFloorArea(room), 'm^2', 4), '0.4258 sq m');
  const precise = addWall(room, '0.123456 mm', 'right');
  near(precise.walls.at(-1).lengthMm, 0.123456);
});

test('sloping wall uses the mean height and exposes its individual area', () => {
  const room = addWall(createRoom(), '4 m', 'right', { startHeight: '2.5 m', endHeight: '3.5 m' });
  const id = room.walls[0].id;
  assert.equal(formatArea(calculateWallSurfaceArea(room, id), 'sqm'), '12 sq m');
  assert.equal(calculateRoomSurfaces(room).wallAreas[0].areaMm2, 12e6);
});

test('height overrides and coverage flags affect the correct totals', () => {
  let room = createRoom({ defaultHeight: 3000, surfaceCoverage: { includeByDefault: false } });
  room = addWall(room, 1000, 'right');
  room = addWall(room, 2000, 'up', { height: '4 m', includeInCoverage: true });
  room = addWall(room, 1000, 'left', { height: '3.2 m', endHeight: '4 m', includeInCoverage: true });
  const result = calculateRoomSurfaces(room);
  assert.deepEqual(result.wallAreas.map(wall => wall.areaMm2), [3e6, 8e6, 3.6e6]);
  assert.equal(result.grossWallAreaMm2, 14.6e6);
  assert.equal(result.selectedWallAreaMm2, 11.6e6);
  assert.equal(result.perimeterMm, 4000);
  assert.equal(result.floorAreaMm2, null);
});

test('JSON round-trip rebuilds derived values and preserves IDs, heights and elements', () => {
  const room = fromDirections([[1700, 35, { id: 'wall-a', startHeight: 2100, includeInCoverage: false }]],
    { id: 'room-a', name: 'Draft', origin: xy(-50, 250), measurementUnit: 'cm' });
  room.architecturalElements.push({ id: 'door-a', type: 'door', wallId: 'wall-a', offsetMm: 500 });
  const json = serializeRoom(room);
  const canonical = deserializeRoom(json);
  assert.equal(serializeRoom(canonical), json);
  assert.equal(canonical.vertices[1].id, room.vertices[1].id);
  assert.equal(canonical.walls[0].startHeightMm, 2100);
  assert.equal(canonical.walls[0].includeInCoverage, false);
  assert.deepEqual(canonical.walls[0].architecturalElementIds, ['door-a']);
  assert.ok(validateRoom(canonical).valid);
  const imported = JSON.parse(json);
  imported.walls[0].lengthMm = -200;
  imported.walls[0].directionDeg = 180;
  assert.deepEqual(deserializeRoom(JSON.stringify(imported)), canonical);
  imported.schemaVersion = 99;
  rejects('UNSUPPORTED_SCHEMA', () => deserializeRoom(JSON.stringify(imported)));
  rejects('INVALID_JSON', () => deserializeRoom('{'));
});
