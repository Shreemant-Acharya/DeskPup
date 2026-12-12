'use strict';

const { TOLERANCE_MM: EPS, validateRoom } = require('./roomGeometry');
const { describeElements } = require('./roomElements');
const { wallFrame, wallLabel, minimumCeiling, elementFaceId, elementFaces, EDGE_FACES } = require('./roomElevation');

const SOLIDS = new Set(['wall-pillar', 'corner-pillar', 'standalone-pillar', 'projection', 'beam', 'spanning-beam']);
const CATEGORY = { door: 'door', window: 'window', niche: 'niche' };
const dot = (a, b) => a.x * b.x + a.y * b.y;
const cross = (a, b) => a.x * b.y - a.y * b.x;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const sum = (items, field) => items.reduce((total, item) => total + (item[field] ?? 0), 0);
const difference = (gross, hidden) => {
  const tolerance = Math.max(EPS ** 2, Math.abs(gross) * 128 * Number.EPSILON);
  if (![gross, hidden].every(Number.isFinite) || hidden > gross + tolerance) return null;
  return gross - hidden <= tolerance ? 0 : gross - hidden;
};
const positiveRectangle = r => [r.left, r.right, r.bottom, r.top].every(Number.isFinite) &&
  r.right > r.left && r.top > r.bottom;
const rectangleArea = r => (r.right - r.left) * (r.top - r.bottom);

function mergeIntervals(intervals) {
  const merged = [];
  for (const [start, end] of intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

// The output slabs are non-overlapping and can also be used by the elevation.
function unionRectangles(rectangles) {
  const valid = rectangles.filter(positiveRectangle);
  const stops = [...new Set(valid.flatMap(r => [r.left, r.right]))].sort((a, b) => a - b);
  const regions = [];
  for (let i = 1; i < stops.length; i++) {
    const left = stops[i - 1], right = stops[i];
    const intervals = valid.filter(r => r.left < right && r.right > left).map(r => [r.bottom, r.top]);
    for (const [bottom, top] of mergeIntervals(intervals)) regions.push({ left, right, bottom, top });
  }
  return { regions, areaMm2: regions.reduce((total, region) => total + rectangleArea(region), 0) };
}

function edge(start, end, face) {
  const delta = sub(end, start), length = Math.hypot(delta.x, delta.y);
  return { start, end, length, along: { x: delta.x / length, y: delta.y / length }, face };
}

function collinearContact(first, second) {
  const a = sub(second.start, first.start), b = sub(second.end, first.start);
  if (Math.abs(cross(first.along, a)) > EPS || Math.abs(cross(first.along, b)) > EPS) return null;
  const projected = [dot(a, first.along), dot(b, first.along)];
  const left = Math.max(0, Math.min(...projected)), right = Math.min(first.length, Math.max(...projected));
  return right - left > EPS ? { left, right } : null;
}

// Clip a convex footprint in the target face's own axes. Adjacent solids
// touching the same side at the same elevation have disjoint interiors.
function footprintIntersectionArea(target, other) {
  const [origin, end, , side] = target;
  const u = edge(origin, end), v = edge(origin, side);
  let polygon = other.map(p => {
    const diff = sub(p, origin);
    return { x: dot(diff, u.along), y: dot(diff, v.along) };
  });
  for (const [axis, limit, sign] of [['x', 0, 1], ['x', u.length, -1], ['y', 0, 1], ['y', v.length, -1]]) {
    const next = [];
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      const da = (a[axis] - limit) * sign, db = (b[axis] - limit) * sign;
      if (da >= 0) next.push(a);
      if ((da < 0) !== (db < 0)) {
        const t = da / (da - db);
        next.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    polygon = next;
  }
  return Math.abs(polygon.reduce((total, p, i) => total + cross(p, polygon[(i + 1) % polygon.length]), 0)) / 2;
}

function faceRecord(owner, info, gross, hidden, orientation, occlusionRegions = []) {
  const exposed = gross === null || hidden === null ? null : difference(gross, hidden);
  const potentiallyEligible = !['opening', 'unmodeled', 'unresolved'].includes(info.state);
  const eligible = potentiallyEligible && exposed !== null && exposed > EPS ** 2;
  const state = exposed === null && potentiallyEligible ? 'unresolved' :
    potentiallyEligible && !eligible ? 'concealed' : info.state;
  return {
    ...info, owner, orientation, dimensionsMm: info.sizeMm ?? null, grossMm2: gross, concealedMm2: hidden,
    exposedMm2: exposed, eligible, state, selectedMm2: eligible && info.included ? exposed : 0,
    occlusionRegions, validation: state === 'unresolved' ? 'unresolved' : 'valid',
  };
}

function deduction(element, wallId, region, category) {
  return { id: element.id + ':' + wallId + ':' + category, elementId: element.id, name: element.name,
    wallId, category, region, areaMm2: rectangleArea(region) };
}

function collectContacts(item, model, walls) {
  const deductions = [], blockers = new Map(model.edges.map(side => [side.face, []]));
  const errors = [];
  for (const side of model.edges) {
    for (const wall of walls) {
      const contact = collinearContact(wall.frame, side);
      if (!contact) continue;
      if (item.topMm > minimumCeiling(wall.frame, contact.left, contact.right) + EPS) {
        errors.push({ code: 'CONTACT_ABOVE_WALL', wallId: wall.id, message: 'A solid touches a wall below the solid’s top. Its contact area is unresolved.' });
        continue;
      }
      const z = { bottom: Math.max(0, item.bottomMm), top: item.topMm };
      const region = { ...contact, ...z };
      deductions.push(deduction(item, wall.id, region, 'concealed'));
      const local = collinearContact(side, wall.frame);
      if (local) blockers.get(side.face).push({ ...local, ...z });
    }
  }
  return { deductions, blockers, errors };
}

function verticalBlockers(item, edge, solids, wallRegions) {
  const blocked = [...wallRegions];
  for (const other of solids) {
    if (other.item.id === item.id) continue;
    const z = { bottom: Math.max(item.bottomMm, other.item.bottomMm), top: Math.min(item.topMm, other.item.topMm) };
    if (z.top - z.bottom <= EPS) continue;
    for (const side of other.edges) {
      const span = collinearContact(edge, side);
      if (span) blocked.push({ ...span, ...z });
    }
  }
  return unionRectangles(blocked);
}

function horizontalHidden(item, face, gross, solids, ceiling) {
  const top = face === 'top', level = top ? item.topMm : item.bottomMm;
  if (!top && Math.abs(level) <= EPS) return gross;
  if (top && ceiling.uniform && Math.abs(level - ceiling.minimum) <= EPS) return gross;
  if (top && level >= ceiling.minimum - EPS && (!ceiling.uniform || level > ceiling.minimum + EPS)) return null;
  return solids.reduce((area, other) => {
    if (other.item.id === item.id) return area;
    const touch = top ? other.item.bottomMm : other.item.topMm;
    return Math.abs(level - touch) <= EPS ? area + footprintIntersectionArea(item.footprint, other.item.footprint) : area;
  }, 0);
}

function buildElement(item, solid, solids, walls, ceiling) {
  const associatedWalls = new Set([item.wallId, ...(item.cornerWalls ?? [])].filter(Boolean));
  const owner = { type: 'element', id: item.id };
  const errors = [...item.validation.errors];
  const warnings = [...item.validation.warnings];
  const dimensionsValid = [item.widthMm, item.effectiveHeightMm].every(n => Number.isFinite(n) && n > EPS);
  if (!dimensionsValid && !errors.length) errors.push({ code: 'MISSING_ELEMENT_DIMENSIONS', message: 'Required surface dimensions are missing or invalid.' });
  if (SOLIDS.has(item.type) && !solid && !errors.length) errors.push({ code: 'UNRESOLVED_FOOTPRINT', message: 'The solid footprint is missing or unsupported.' });
  if ((item.type === 'niche' || (item.type === 'window' && item.depthMm != null)) &&
      !(Number.isFinite(item.depthMm) && item.depthMm > EPS)) {
    errors.push({ code: 'INVALID_REVEAL_DEPTH', message: 'A modeled reveal or recess needs a positive depth.' });
  }

  const metadataByFace = new Map();
  for (const info of elementFaces(item)) {
    if (solid && !EDGE_FACES.includes(info.face) && !['top', 'bottom'].includes(info.face)) {
      errors.push({ code: 'UNSUPPORTED_FACE', faceId: info.id, message: 'This face is unsupported for a rectangular solid.' });
      continue;
    }
    const previous = metadataByFace.get(info.face);
    if (previous && previous.included !== info.included) {
      errors.push({ code: 'DUPLICATE_FACE_COVERAGE', faceId: info.id, message: 'A physical face has conflicting coverage settings.' });
    }
    metadataByFace.set(info.face, info);
  }

  let deductions = [], contact;
  if (!errors.length && solid) {
    contact = solid.contact;
    for (const record of contact.deductions) associatedWalls.add(record.wallId);
    errors.push(...contact.errors);
    if (!errors.length) deductions = contact.deductions;
  } else if (!errors.length && CATEGORY[item.type]) {
    const wall = walls.find(candidate => candidate.id === item.wallId);
    const region = { left: item.offsetMm, right: item.offsetMm + item.widthMm, bottom: item.bottomMm, top: item.topMm };
    if (!wall || !positiveRectangle(region) || region.left < -EPS || region.right > wall.frame.length + EPS ||
        region.bottom < -EPS || region.top > minimumCeiling(wall.frame, region.left, region.right) + EPS) {
      errors.push({ code: 'INVALID_OPENING_REGION', message: 'The opening does not fit an original wall.' });
    } else {
      region.left = Math.max(0, region.left);
      region.right = Math.min(wall.frame.length, region.right);
      region.bottom = Math.max(0, region.bottom);
      deductions.push(deduction(item, wall.id, region, CATEGORY[item.type]));
    }
  }

  const metadata = [...metadataByFace.values()];
  if (solid) for (const face of ['top', 'bottom']) {
    if (metadata.some(item => item.face === face)) continue;
    metadata.push({ id: elementFaceId(item.id, face), face, name: face === 'top' ? 'Top face' : 'Bottom face',
      included: item.horizontalCoverage?.[face] === true, state: 'exposed', sizeMm: [item.widthMm, item.depthMm] });
  }
  const faces = metadata.map(info => {
    const { face, sizeMm } = info;
    const orientation = face === 'top' || face === 'bottom-reveal' ? 'up' : face === 'bottom' || face === 'top-reveal' ? 'down' : 'vertical';
    const gross = sizeMm?.every(n => Number.isFinite(n) && n > EPS) ? sizeMm[0] * sizeMm[1] : null;
    if (errors.length) return faceRecord(owner, { ...info, state: 'unresolved' }, gross, null, orientation);
    if (info.state === 'opening') return { ...faceRecord(owner, info, gross, gross, orientation), dimensionsMm: sizeMm ?? null };
    if (gross === null && item.type === 'window' && item.depthMm == null) {
      return faceRecord(owner, { ...info, state: 'unmodeled' }, null, null, orientation);
    }
    if (!solid) return faceRecord(owner, info, gross, 0, orientation);
    if (orientation !== 'vertical') {
      const hidden = horizontalHidden(item, face, gross, solids, ceiling);
      if (hidden === null) warnings.push({ code: 'UNKNOWN_CEILING_CONTACT', faceId: info.id,
        message: 'The local ceiling above this face cannot be resolved from the wall heights.' });
      return faceRecord(owner, info, gross, hidden, orientation);
    }
    const side = solid.edges.find(edge => edge.face === face);
    const obstruction = verticalBlockers(item, side, solids, contact.blockers.get(face));
    return faceRecord(owner, { ...info, state: 'exposed' }, gross, obstruction.areaMm2, orientation, obstruction.regions);
  });
  const id = item.id;
  for (const face of faces) {
    if (face.state === 'unresolved' && !errors.length && !warnings.some(w => w.faceId === face.id)) {
      errors.push({ code: 'UNRESOLVED_FACE', faceId: face.id, message: 'A face area or its occlusion could not be resolved.' });
    }
  }
  return {
    id, name: item.name, type: item.type, label: item.label, wallIds: [...associatedWalls], deductions, faces, errors, warnings,
    removedWallMm2: sum(deductions, 'areaMm2'), exposedMm2: sum(faces.filter(face => face.eligible), 'exposedMm2'),
    selectedMm2: sum(faces, 'selectedMm2'), valid: !errors.length,
  };
}

function calculateNetSurfaces(room, { validation = validateRoom(room), elements } = {}) {
  const rawWalls = Array.isArray(room?.walls) ? room.walls : [];
  const vertices = Array.isArray(room?.vertices) ? room.vertices : [];
  const rawElements = Array.isArray(room?.architecturalElements) ? room.architecturalElements : [];
  const canDescribe = vertices.length === rawWalls.length + 1 &&
    vertices.every(point => [point?.x, point?.y].every(Number.isFinite)) &&
    rawWalls.every(wall => wall && typeof wall === 'object') && rawElements.every(item => item && typeof item === 'object');
  elements ??= canDescribe ? describeElements({ ...room, walls: rawWalls, vertices, architecturalElements: rawElements }) : [];
  const walls = rawWalls.flatMap((wall, index) => {
    if (!wall?.id) return [];
    const frame = wallFrame({ ...room, walls: rawWalls, vertices }, wall.id);
    if (!frame || ![frame.length, frame.startHeight, frame.endHeight].every(n => Number.isFinite(n) && n > 0)) return [];
    return [{ id: wall.id, frame, name: wall.name ?? 'Wall ' + wallLabel(index), included: wall.includeInCoverage }];
  });
  const heights = walls.flatMap(wall => [wall.frame.startHeight, wall.frame.endHeight]);
  const minimum = heights.length ? Math.min(...heights) : room?.defaultHeightMm;
  const ceiling = { minimum, uniform: heights.every(height => Math.abs(height - minimum) <= EPS) };
  const allSolids = elements.filter(item => SOLIDS.has(item.type) && item.footprint?.length === 4 &&
    item.footprint.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)) &&
    [item.bottomMm, item.topMm].every(Number.isFinite)).map(item => ({
    item, edges: item.footprint.map((p, i) => edge(p, item.footprint[(i + 1) % 4], EDGE_FACES[i])),
  }));
  const solidById = new Map(allSolids.map(solid => [solid.item.id, solid]));
  const solids = allSolids.filter(solid => {
    if (solid.item.validation.errors.length) return false;
    solid.contact = collectContacts(solid.item, solid, walls);
    return !solid.contact.errors.length;
  });
  const items = elements.map(item => buildElement(item, solidById.get(item.id), solids, walls, ceiling));
  const deductions = items.flatMap(item => item.deductions);
  const issues = validation.errors.map(error => ({ ...error, severity: 'error' }));
  const warnings = validation.warnings.map(warning => ({ ...warning, severity: 'warning' }));
  const wallResults = walls.map(({ id, frame, name, included }) => {
    const records = deductions.filter(record => record.wallId === id);
    const unique = unionRectangles(records.map(record => record.region));
    const area = frame.length * (frame.startHeight / 2 + frame.endHeight / 2);
    const gross = Number.isFinite(area) ? area : null;
    const unresolved = validation.errors.some(error => error.wallId === id || error.wallIds?.includes(id) ||
      error.vertexIds?.some(vertex => vertex === frame.start.id || vertex === frame.end.id));
    const info = { id: 'wall:' + id, name: 'Original wall', state: unresolved ? 'unresolved' : 'exposed',
      included, sizeMm: [frame.length, frame.startHeight, frame.endHeight] };
    const surface = faceRecord({ type: 'wall', id }, info, gross, unique.areaMm2, 'vertical', unique.regions);
    if (surface.exposedMm2 === null) issues.push({ code: 'WALL_AREA_BALANCE', wallId: id, severity: 'error',
      message: 'Original wall deductions cannot be reconciled with the wall area.' });
    return {
      id, name, lengthMm: frame.length, startHeightMm: frame.startHeight, endHeightMm: frame.endHeight,
      deductions: records, uniqueDeductionMm2: unique.areaMm2, grossMm2: gross, exposedMm2: surface.exposedMm2,
      included, selectedMm2: surface.selectedMm2, elementIds: items.filter(item => item.wallIds.includes(id)).map(item => item.id), surface,
    };
  });
  if (wallResults.length !== rawWalls.length) issues.push({ code: 'INVALID_WALL_AREA', severity: 'error', message: 'A wall has invalid or missing area dimensions.' });
  const exposedFaces = items.flatMap(item => item.faces);
  for (const item of items) {
    issues.push(...item.errors.map(error => ({ ...error, elementId: item.id, name: item.name, severity: 'error' })));
    warnings.push(...item.warnings.map(warning => ({ ...warning, elementId: item.id, name: item.name, severity: 'warning' })));
  }
  const surfaces = [...wallResults.map(wall => wall.surface), ...exposedFaces];
  const categoriesMm2 = Object.fromEntries(['door', 'window', 'concealed', 'niche'].map(category =>
    [category, sum(deductions.filter(record => record.category === category), 'areaMm2')]));
  const selectedMm2 = sum(surfaces, 'selectedMm2');
  const ambiguous = surfaces.some(face => face.included && face.state === 'unresolved');
  const conditionalRecess = warnings.some(warning => warning.code === 'UNKNOWN_WALL_THICKNESS');
  const status = issues.length || ambiguous ? 'unresolved' : !validation.validClosed || conditionalRecess ? 'provisional' : 'complete';
  return {
    status, valid: status === 'complete', issues, warnings, walls: wallResults, elements: items,
    grossWallMm2: sum(wallResults, 'grossMm2'), categoriesMm2, uniqueDeductionMm2: sum(wallResults, 'uniqueDeductionMm2'),
    exposedWallMm2: sum(wallResults, 'exposedMm2'), exposedArchitecturalMm2: sum(items, 'exposedMm2'),
    excludedMm2: sum(surfaces.filter(face => face.eligible && !face.included), 'exposedMm2'),
    selectedMm2, finalSelectedMm2: status === 'complete' ? selectedMm2 : null,
    includedSurfaceCount: surfaces.filter(face => face.selectedMm2 > 0).length,
  };
}

module.exports = { calculateNetSurfaces, unionRectangles };
