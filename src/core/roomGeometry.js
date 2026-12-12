'use strict';

const { randomUUID } = require('node:crypto');
const { unit } = require('mathjs');
const { parseLengthMm, roundTo } = require('./solver');

const SCHEMA_VERSION = 1;
// One nanometre, well below room-measurement precision. Applied to distances,
// endpoint coincidence and line tests. This is not a user-facing snap radius.
const TOLERANCE_MM = 1e-6;
const DIRECTIONS = { right: 0, up: 90, left: 180, down: 270 };
const CARDINAL_VECTORS = { 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] };
const DISPLAY_UNITS = ['mm', 'cm', 'm', 'in', 'ft', 'ft-in'];
const AREA_UNITS = {
  sqmm: ['mm^2', 'sq mm'],
  sqcm: ['cm^2', 'sq cm'],
  sqin: ['inch^2', 'sq in'],
  sqm: ['m^2', 'sq m'],
  sqft: ['ft^2', 'sq ft'],
};

class RoomGeometryError extends Error {
  constructor(errors) {
    super(errors[0].message);
    this.name = 'RoomGeometryError';
    this.code = errors[0].code;
    this.errors = errors;
  }
}

const issue = (code, message, fields = {}) => ({ code, message, ...fields });
const fail = (code, message, fields) => { throw new RoomGeometryError([issue(code, message, fields)]); };
const isId = (value) => typeof value === 'string' && value.trim().length > 0;
const isPoint = (point) => Number.isFinite(point?.x) && Number.isFinite(point?.y);
const isHeight = (height) => Number.isFinite(height) && height > 0;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Numbers are millimetres. Text can carry a unit (including 5'6"), and
// structured inputs accept { value, unit } or { feet, inches }.
function measurementMm(input) {
  if (!isRecord(input)) return parseLengthMm(input);
  if (Object.hasOwn(input, 'feet') || Object.hasOwn(input, 'inches')) {
    const { feet = 0, inches = 0 } = input;
    if (!Number.isFinite(feet) || !Number.isFinite(inches)) return NaN;
    if (feet < 0 || inches < 0) return -Infinity;
    return parseLengthMm(feet, 'ft') + parseLengthMm(inches, 'in');
  }
  return typeof input.value === 'number' ? parseLengthMm(input.value, input.unit) : NaN;
}

function requireLength(input, field = 'length') {
  const length = measurementMm(input);
  if (length < 0) fail('NEGATIVE_MEASUREMENT', 'Wall length must be positive.', { field });
  if (!Number.isFinite(length)) fail('INVALID_MEASUREMENT', 'Enter a finite length in a supported unit.', { field });
  if (length <= TOLERANCE_MM) fail('ZERO_LENGTH_WALL', 'A wall must have two distinct endpoints.', { field });
  return length;
}

function requireHeight(input, field) {
  const height = measurementMm(input);
  if (!isHeight(height)) fail('INVALID_HEIGHT', 'Wall and room heights must be finite and positive.', { field });
  return height;
}

function normalizeAngle(direction) {
  const degrees = typeof direction === 'string' ? DIRECTIONS[direction.trim().toLowerCase()] : direction;
  if (!Number.isFinite(degrees)) fail('INVALID_DIRECTION', 'Use a direction name or a finite angle in degrees.', { field: 'direction' });
  const angle = degrees % 360;
  return angle < 0 ? angle + 360 : angle || 0;
}

function calculateWallLength(start, end) {
  return Math.hypot(end.x - start.x, end.y - start.y);
}

function calculateWallAngle(start, end) {
  if (calculateWallLength(start, end) <= TOLERANCE_MM) return null;
  return normalizeAngle(Math.atan2(end.y - start.y, end.x - start.x) * 180 / Math.PI);
}

function endpoint(start, length, angle) {
  const radians = angle * Math.PI / 180;
  const [dx, dy] = CARDINAL_VECTORS[angle] ?? [Math.cos(radians), Math.sin(radians)];
  return { x: start.x + dx * length, y: start.y + dy * length };
}

function createRoom({
  id = randomUUID(), name = 'Untitled room', defaultHeight = 2700,
  measurementUnit = 'mm', origin = { x: 0, y: 0 }, surfaceCoverage = {},
} = {}) {
  if (!isId(id) || !isId(name)) fail('INVALID_ROOM', 'The room needs an ID and a name.');
  if (!isPoint(origin)) fail('INVALID_VERTEX', 'The origin needs finite millimetre coordinates.');
  if (!DISPLAY_UNITS.includes(measurementUnit)) fail('INVALID_UNIT', 'Use a supported room display unit.');
  const settings = { includeByDefault: true, ...surfaceCoverage };
  if (typeof settings.includeByDefault !== 'boolean') fail('INVALID_COVERAGE', 'Default wall coverage must be a boolean.');
  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    name,
    defaultHeightMm: requireHeight(defaultHeight, 'defaultHeight'),
    measurementUnit,
    vertices: [{ id: randomUUID(), x: origin.x, y: origin.y }],
    walls: [],
    // Architectural elements are room-owned with optional wall and vertex anchors.
    architecturalElements: [],
    surfaceCoverage: settings,
  };
}

function deriveWall(wall, start, end, architecturalElementIds = wall.architecturalElementIds) {
  const lengthMm = calculateWallLength(start, end);
  const directionDeg = calculateWallAngle(start, end);
  return { ...wall, startVertexId: start.id, endVertexId: end.id, lengthMm, directionDeg, architecturalElementIds };
}

function previewWall(room, length, direction) {
  const start = room.vertices.at(-1);
  const requestedLength = requireLength(length);
  const directionDeg = normalizeAngle(direction);
  const end = endpoint(start, requestedLength, directionDeg);
  if (!isPoint(end)) fail('INVALID_VERTEX', 'The wall produces a non-finite endpoint.');
  return { start, end, lengthMm: requireLength(calculateWallLength(start, end)), directionDeg };
}

function addWall(room, length, direction, options) {
  const { start, end } = previewWall(room, length, direction);
  return addWallFromEndpoints(room, start, end, options);
}

function addWallFromEndpoints(room, start, end, {
  id = randomUUID(), height = null, startHeight = null, endHeight = null,
  includeInCoverage = room.surfaceCoverage.includeByDefault,
} = {}) {
  if (!isPoint(start) || !isPoint(end)) fail('INVALID_VERTEX', 'Wall endpoints need finite millimetre coordinates.');
  const last = room.vertices.at(-1);
  if (room.walls.length && calculateWallLength(last, start) > TOLERANCE_MM) {
    fail('DISCONNECTED_WALL', 'The wall must start at the previous endpoint.', { wallId: id, vertexId: last.id });
  }
  if (!isId(id) || room.walls.some(wall => wall.id === id)) fail('INVALID_WALL_ID', 'A wall needs a unique ID.', { wallId: id });
  if (typeof includeInCoverage !== 'boolean') fail('INVALID_COVERAGE', 'Wall coverage must be a boolean.', { wallId: id });
  const anchor = room.walls.length ? last : { ...last, x: start.x, y: start.y };
  const nextVertex = { id: randomUUID(), x: end.x, y: end.y };
  requireLength(calculateWallLength(anchor, nextVertex));
  const wall = {
    id,
    heightMm: height == null ? null : requireHeight(height, 'height'),
    startHeightMm: startHeight == null ? null : requireHeight(startHeight, 'startHeight'),
    endHeightMm: endHeight == null ? null : requireHeight(endHeight, 'endHeight'),
    includeInCoverage,
    architecturalElementIds: [],
  };
  return {
    ...room,
    vertices: [...room.vertices.slice(0, -1), anchor, nextVertex],
    walls: [...room.walls, deriveWall(wall, anchor, nextVertex)],
  };
}

function wallIndex(room, id) {
  const index = room.walls.findIndex(wall => wall.id === id);
  if (index < 0) fail('WALL_NOT_FOUND', 'The wall does not exist in this room.', { wallId: id });
  return index;
}

function translateVertex(vertex, dx, dy) {
  const moved = { ...vertex, x: vertex.x + dx, y: vertex.y + dy };
  if (!isPoint(moved)) fail('INVALID_VERTEX', 'The edit produces a non-finite endpoint.', { vertexId: vertex.id });
  return moved;
}

// Keep the edited wall's start fixed and move the whole suffix rigidly.
// The closing vertex has its own ID, so a closed outline can become a draft.
function moveWallEnd(room, index, end) {
  if (!isPoint(end)) fail('INVALID_VERTEX', 'The edit produces a non-finite endpoint.');
  requireLength(calculateWallLength(room.vertices[index], end));
  const oldEnd = room.vertices[index + 1];
  const dx = end.x - oldEnd.x, dy = end.y - oldEnd.y;
  const vertices = [
    ...room.vertices.slice(0, index + 1),
    { ...oldEnd, ...end },
    ...room.vertices.slice(index + 2).map(vertex => translateVertex(vertex, dx, dy)),
  ];
  const walls = room.walls.map((wall, i) => i < index ? wall : deriveWall(wall, vertices[i], vertices[i + 1]));
  return { ...room, vertices, walls };
}

function editWallLength(room, id, length) {
  const index = wallIndex(room, id);
  const start = room.vertices[index], end = room.vertices[index + 1];
  const nextLength = requireLength(length);
  const oldLength = calculateWallLength(start, end);
  requireLength(oldLength);
  return moveWallEnd(room, index, {
    x: start.x + ((end.x - start.x) / oldLength) * nextLength,
    y: start.y + ((end.y - start.y) / oldLength) * nextLength,
  });
}

function editWallDirection(room, id, direction) {
  const index = wallIndex(room, id);
  const start = room.vertices[index], end = room.vertices[index + 1];
  return moveWallEnd(room, index, endpoint(start, requireLength(calculateWallLength(start, end)), normalizeAngle(direction)));
}

function removeWall(room, id) {
  const index = wallIndex(room, id);
  const start = room.vertices[index], end = room.vertices[index + 1];
  // Collapse the removed span and reattach the suffix to its start. Preserve
  // surviving wall IDs and detach elements on the removed wall for reassignment.
  const vertices = [
    ...room.vertices.slice(0, index + 1),
    ...room.vertices.slice(index + 2).map(vertex => translateVertex(vertex, start.x - end.x, start.y - end.y)),
  ];
  const walls = room.walls.filter(wall => wall.id !== id)
    .map((wall, i) => i < index ? wall : deriveWall(wall, vertices[i], vertices[i + 1]));
  const architecturalElements = room.architecturalElements.map(element => element.wallId === id ? { ...element, wallId: null } : element);
  return { ...room, vertices, walls, architecturalElements };
}

function calculateBoundingBox(room) {
  const first = room.vertices[0];
  const bounds = { minX: first.x, minY: first.y, maxX: first.x, maxY: first.y };
  for (const { x, y } of room.vertices) {
    bounds.minX = Math.min(bounds.minX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxX = Math.max(bounds.maxX, x);
    bounds.maxY = Math.max(bounds.maxY, y);
  }
  return { ...bounds, widthMm: bounds.maxX - bounds.minX, depthMm: bounds.maxY - bounds.minY };
}

function calculateClosingGap(room) {
  return calculateWallLength(room.vertices[0], room.vertices.at(-1));
}

function suggestClosingWall(room) {
  const lengthMm = calculateClosingGap(room);
  if (room.walls.length < 2 || lengthMm <= TOLERANCE_MM) return null;
  const start = room.vertices.at(-1), end = room.vertices[0];
  return { lengthMm, directionDeg: calculateWallAngle(start, end) };
}

function calculatePerimeter(room) {
  return room.walls.reduce((sum, _, i) => sum + calculateWallLength(room.vertices[i], room.vertices[i + 1]), 0);
}

// Translate to the first vertex to reduce cancellation for plans far from zero.
function polygonArea(vertices) {
  const origin = vertices[0];
  let twiceArea = 0;
  for (let i = 1; i < vertices.length - 1; i++) {
    const a = vertices[i], b = vertices[i + 1];
    twiceArea += (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
  }
  return Math.abs(twiceArea) / 2;
}

function inspectStructure(room) {
  const errors = [];
  const add = (code, message, fields) => errors.push(issue(code, message, fields));
  if (!isRecord(room)) return [issue('INVALID_ROOM', 'Room data must be an object.')];
  if (room.schemaVersion !== SCHEMA_VERSION) add('UNSUPPORTED_SCHEMA', 'This room schema version is not supported.');
  if (!isId(room.id) || !isId(room.name)) add('INVALID_ROOM', 'The room needs an ID and a name.');
  if (!isHeight(room.defaultHeightMm)) add('INVALID_HEIGHT', 'Default room height must be finite and positive.', { field: 'defaultHeightMm' });
  if (!DISPLAY_UNITS.includes(room.measurementUnit)) add('INVALID_UNIT', 'Use a supported room display unit.');
  if (!isRecord(room.surfaceCoverage) || typeof room.surfaceCoverage.includeByDefault !== 'boolean') {
    add('INVALID_COVERAGE', 'The room needs a default wall coverage setting.');
  }
  const { vertices, walls, architecturalElements } = room;
  if (!Array.isArray(vertices) || !Array.isArray(walls) || !Array.isArray(architecturalElements)) {
    add('INVALID_ROOM', 'Vertices, walls and architectural elements must be arrays.');
    return errors;
  }
  if (vertices.length !== walls.length + 1) add('DISCONNECTED_WALL', 'The room requires one vertex after each wall.');
  const vertexIds = new Set(), wallIds = new Set(), elementIds = new Set();
  for (const vertex of vertices) {
    if (!isPoint(vertex) || !isId(vertex?.id)) add('INVALID_VERTEX', 'A vertex needs an ID and finite coordinates.', { vertexId: vertex?.id });
    if (vertexIds.has(vertex?.id)) add('DUPLICATE_ID', 'Vertex IDs must be unique.', { vertexId: vertex?.id });
    vertexIds.add(vertex?.id);
  }
  for (const [i, wall] of walls.entries()) {
    if (!isId(wall?.id) || wallIds.has(wall.id)) {
      add('INVALID_WALL_ID', 'A wall needs a unique ID.', { wallId: wall?.id });
      continue;
    }
    wallIds.add(wall.id);
    const start = vertices[i], end = vertices[i + 1];
    if (!start || !end || wall.startVertexId !== start.id || wall.endVertexId !== end.id) {
      add('DISCONNECTED_WALL', 'Wall endpoints must follow the ordered vertices.', { wallId: wall.id });
    } else if (isPoint(start) && isPoint(end) && !Number.isFinite(calculateWallLength(start, end))) {
      add('INVALID_MEASUREMENT', 'Wall length must be finite.', { wallId: wall.id });
    }
    for (const field of ['heightMm', 'startHeightMm', 'endHeightMm']) {
      if (wall[field] != null && !isHeight(wall[field])) {
        add('INVALID_HEIGHT', 'Wall height must be finite and positive.', { wallId: wall.id, field });
      }
    }
    if (typeof wall.includeInCoverage !== 'boolean') add('INVALID_COVERAGE', 'Wall coverage must be a boolean.', { wallId: wall.id });
  }
  for (const element of architecturalElements) {
    if (!isId(element?.id) || !isId(element.type) || elementIds.has(element.id) ||
        (element.wallId !== null && !wallIds.has(element.wallId))) {
      add('INVALID_ELEMENT', 'An architectural element needs a unique ID, a type and an existing wall ID or null.', { elementId: element?.id });
    }
    elementIds.add(element?.id);
  }
  return errors;
}

const coincident = (a, b) => calculateWallLength(a, b) <= TOLERANCE_MM;

function outlineIsClosed(room, errors) {
  return errors.every(error => !['INVALID_ROOM', 'INVALID_VERTEX', 'INVALID_WALL_ID', 'DISCONNECTED_WALL'].includes(error.code)) &&
    room.walls.length >= 3 && coincident(room.vertices[0], room.vertices.at(-1));
}

function isRoomClosed(room) {
  return outlineIsClosed(room, inspectStructure(room));
}

function orientation(a, b, point) {
  const length = calculateWallLength(a, b);
  const signedDistance = ((b.x - a.x) / length) * (point.y - a.y) - ((b.y - a.y) / length) * (point.x - a.x);
  return Math.abs(signedDistance) <= TOLERANCE_MM ? 0 : Math.sign(signedDistance);
}

function onSegment(a, b, p) {
  return p.x >= Math.min(a.x, b.x) - TOLERANCE_MM && p.x <= Math.max(a.x, b.x) + TOLERANCE_MM &&
    p.y >= Math.min(a.y, b.y) - TOLERANCE_MM && p.y <= Math.max(a.y, b.y) + TOLERANCE_MM;
}

function intersection(a, b, c, d) {
  const cSide = orientation(a, b, c), dSide = orientation(a, b, d);
  const aSide = orientation(c, d, a), bSide = orientation(c, d, b);
  if (cSide === 0 && dSide === 0 && aSide === 0 && bSide === 0) {
    const length = calculateWallLength(a, b);
    const project = p => ((b.x - a.x) / length) * (p.x - a.x) + ((b.y - a.y) / length) * (p.y - a.y);
    const pc = project(c), pd = project(d);
    const overlap = Math.min(length, Math.max(pc, pd)) - Math.max(0, Math.min(pc, pd));
    if (overlap > TOLERANCE_MM) return 'OVERLAPPING_WALLS';
    return overlap >= -TOLERANCE_MM ? 'SELF_INTERSECTION' : null;
  }
  if ((cSide * dSide < 0 && aSide * bSide < 0) ||
      (cSide === 0 && onSegment(a, b, c)) || (dSide === 0 && onSegment(a, b, d)) ||
      (aSide === 0 && onSegment(c, d, a)) || (bSide === 0 && onSegment(c, d, b))) return 'SELF_INTERSECTION';
  return null;
}

function validateRoom(room) {
  const errors = inspectStructure(room), warnings = [];
  const closed = outlineIsClosed(room, errors);
  if (errors.length) return { valid: false, closed, validClosed: false, errors, warnings };
  const { vertices, walls } = room;
  const add = (code, message, fields) => errors.push(issue(code, message, fields));
  const zeroWalls = new Set();
  for (let i = 0; i < vertices.length; i++) {
    for (let j = i + 1; j < vertices.length; j++) {
      // A closed outline may repeat its first position as the final vertex.
      if (closed && i === 0 && j === vertices.length - 1) continue;
      if (coincident(vertices[i], vertices[j])) {
        add('DUPLICATE_VERTEX', 'Two vertices occupy the same position.', { vertexIds: [vertices[i].id, vertices[j].id] });
        if (j === i + 1) zeroWalls.add(i);
      }
    }
  }
  for (const i of zeroWalls) add('ZERO_LENGTH_WALL', 'A wall must have two distinct endpoints.', { wallId: walls[i].id });
  for (let i = 0; i < walls.length; i++) {
    for (let j = i + 1; j < walls.length; j++) {
      if (zeroWalls.has(i) || zeroWalls.has(j)) continue;
      const type = intersection(vertices[i], vertices[i + 1], vertices[j], vertices[j + 1]);
      const adjacent = j === i + 1 || (closed && i === 0 && j === walls.length - 1);
      const fields = { wallIds: [walls[i].id, walls[j].id] };
      if (type === 'OVERLAPPING_WALLS') add(type, 'Two walls overlap along a segment.', fields);
      if (type === 'SELF_INTERSECTION' && !adjacent) add(type, 'Two non-adjacent walls intersect.', fields);
    }
  }
  if (closed) {
    const area = polygonArea(vertices.slice(0, -1));
    const perimeter = calculatePerimeter(room);
    if (!Number.isFinite(area) || !Number.isFinite(perimeter)) add('INVALID_MEASUREMENT', 'Room area and perimeter must be finite.');
    else if (area <= TOLERANCE_MM * perimeter / 2) add('DEGENERATE_POLYGON', 'The outline encloses no measurable floor area.');
  } else {
    warnings.push(issue('UNCLOSED_PERIMETER', 'The room is an open outline.', { gapMm: calculateClosingGap(room) }));
  }
  return { valid: errors.length === 0, closed, validClosed: closed && errors.length === 0, errors, warnings };
}

function calculateFloorArea(room) {
  return validateRoom(room).validClosed ? polygonArea(room.vertices.slice(0, -1)) : null;
}

function surfaceAt(room, index) {
  const wall = room.walls[index];
  const height = wall.heightMm ?? room.defaultHeightMm;
  const start = wall.startHeightMm ?? height, end = wall.endHeightMm ?? height;
  const length = calculateWallLength(room.vertices[index], room.vertices[index + 1]);
  return length * (start / 2 + end / 2);
}

function requireStructure(room) {
  const errors = inspectStructure(room);
  if (errors.length) throw new RoomGeometryError(errors);
}

function calculateWallSurfaceArea(room, id) {
  requireStructure(room);
  return surfaceAt(room, wallIndex(room, id));
}

function calculateRoomSurfaces(room) {
  requireStructure(room);
  const wallAreas = room.walls.map((wall, i) => ({
    wallId: wall.id, areaMm2: surfaceAt(room, i), includeInCoverage: wall.includeInCoverage,
  }));
  return {
    wallAreas,
    grossWallAreaMm2: wallAreas.reduce((sum, wall) => sum + wall.areaMm2, 0),
    selectedWallAreaMm2: wallAreas.reduce((sum, wall) => sum + (wall.includeInCoverage ? wall.areaMm2 : 0), 0),
    floorAreaMm2: calculateFloorArea(room),
    perimeterMm: calculatePerimeter(room),
  };
}

function formatArea(areaMm2, target = 'sqm', decimals = 2) {
  if (!Number.isFinite(areaMm2) || areaMm2 < 0) fail('INVALID_MEASUREMENT', 'Area must be finite and non-negative.');
  const key = typeof target === 'string' ? target.trim().toLowerCase().replace(/\s+/g, '').replace(/^(mm|cm|m|in|ft)(?:\^?2|²)$/, 'sq$1') : '';
  if (!Object.hasOwn(AREA_UNITS, key)) fail('INVALID_UNIT', 'Use square millimetres, centimetres, metres, inches or feet.');
  const [mathUnit, label] = AREA_UNITS[key];
  const places = Number.isInteger(decimals) ? Math.max(0, Math.min(4, decimals)) : 2;
  return `${roundTo(unit(areaMm2, 'mm^2').toNumber(mathUnit), places)} ${label}`;
}

function withDerivedWalls(room) {
  const elementsByWall = new Map();
  for (const element of room.architecturalElements) {
    if (element.wallId === null) continue;
    if (!elementsByWall.has(element.wallId)) elementsByWall.set(element.wallId, []);
    elementsByWall.get(element.wallId).push(element.id);
  }
  return {
    ...room,
    walls: room.walls.map((wall, i) => deriveWall(wall, room.vertices[i], room.vertices[i + 1], elementsByWall.get(wall.id) ?? [])),
  };
}

function serializeRoom(room) {
  requireStructure(room);
  return JSON.stringify(withDerivedWalls(room));
}

function deserializeRoom(json) {
  let room;
  try {
    if (typeof json !== 'string') throw new TypeError();
    room = JSON.parse(json);
  } catch {
    fail('INVALID_JSON', 'Room data must be valid JSON.');
  }
  requireStructure(room);
  return withDerivedWalls(room);
}

module.exports = {
  SCHEMA_VERSION, TOLERANCE_MM, DIRECTIONS, RoomGeometryError,
  createRoom, previewWall, addWall, addWallFromEndpoints, editWallLength, editWallDirection, removeWall,
  calculateWallLength, calculateWallAngle, calculatePerimeter, calculateFloorArea, calculateBoundingBox,
  isRoomClosed, calculateClosingGap, suggestClosingWall, validateRoom, withDerivedWalls,
  calculateWallSurfaceArea, calculateRoomSurfaces, formatArea, serializeRoom, deserializeRoom,
};
