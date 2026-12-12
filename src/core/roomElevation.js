'use strict';

const { TOLERANCE_MM } = require('./roomGeometry');
const { formatLength } = require('./furniture');

const OPENINGS = new Set(['door', 'window']);
const NAMES = {
  front: 'Front face', back: 'Back face', left: 'Left side', right: 'Right side', bottom: 'Underside',
  'left-reveal': 'Left reveal', 'right-reveal': 'Right reveal', 'top-reveal': 'Top reveal', 'bottom-reveal': 'Bottom reveal',
};
const EDGE_FACES = ['back', 'right', 'front', 'left'];
const HORIZONTAL_FACES = new Set(['top', 'bottom', 'top-reveal', 'bottom-reveal']);

function wallLabel(index) {
  let label = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + (n - 1) % 26) + label;
  }
  return label;
}

function wallHeights(room, wall) {
  const height = wall.heightMm ?? room.defaultHeightMm;
  return [wall.startHeightMm ?? height, wall.endHeightMm ?? height];
}

function wallFrame(room, wallId) {
  const index = room.walls.findIndex(wall => wall.id === wallId);
  if (index < 0) return null;
  const wall = room.walls[index];
  const start = room.vertices[index], end = room.vertices[index + 1];
  if (![start?.x, start?.y, end?.x, end?.y].every(Number.isFinite)) return null;
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  if (length <= TOLERANCE_MM) return null;
  const [startHeight, endHeight] = wallHeights(room, wall);
  return { id: wall.id, start, end, length, startHeight, endHeight,
    along: { x: (end.x - start.x) / length, y: (end.y - start.y) / length } };
}

function worldToWall(frame, point, height = 0) {
  const x = point.x - frame.start.x, y = point.y - frame.start.y;
  return { x: x * frame.along.x + y * frame.along.y, y: height, normal: y * frame.along.x - x * frame.along.y };
}

function wallToWorld(frame, point) {
  const normal = point.normal ?? 0;
  return { x: frame.start.x + frame.along.x * point.x - frame.along.y * normal,
    y: frame.start.y + frame.along.y * point.x + frame.along.x * normal, z: point.y };
}

function heightAt(frame, offset) {
  return frame.startHeight + (frame.endHeight - frame.startHeight) * offset / frame.length;
}

function minimumCeiling(frame, from, to) {
  const clamp = x => Math.max(0, Math.min(frame.length, x));
  return Math.min(heightAt(frame, clamp(from)), heightAt(frame, clamp(to)));
}

function beamContact(frame, footprint) {
  if (!footprint) return null;
  const polygon = footprint.map(point => worldToWall(frame, point));
  const offsets = [];
  let face = null;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    const onA = Math.abs(a.normal) <= TOLERANCE_MM, onB = Math.abs(b.normal) <= TOLERANCE_MM;
    if (onA) offsets.push(a.x);
    if (onA && onB && Math.min(a.x, b.x) < frame.length && Math.max(a.x, b.x) > 0) face = EDGE_FACES[i];
    if (!onA && !onB && Math.sign(a.normal) !== Math.sign(b.normal)) {
      offsets.push(a.x + (b.x - a.x) * a.normal / (a.normal - b.normal));
    }
  }
  const left = Math.max(0, Math.min(...offsets)), right = Math.min(frame.length, Math.max(...offsets));
  return right - left > TOLERANCE_MM ? { left, right, face } : null;
}

function elevationElement(frame, item) {
  if (![item.bottomMm, item.topMm].every(Number.isFinite)) return null;
  let left, right, face, contact = false;
  if (item.wallId === frame.id) {
    left = item.offsetMm;
    right = left + item.widthMm;
    face = item.type === 'niche' ? 'back' : OPENINGS.has(item.type) ? null : 'front';
  } else if (item.type === 'corner-pillar' && item.cornerWalls?.includes(frame.id)) {
    const outgoing = item.cornerWalls[0] === frame.id;
    left = outgoing ? 0 : frame.length - item.depthMm;
    right = outgoing ? item.widthMm : frame.length;
    face = outgoing ? 'front' : 'right';
  } else if (item.type === 'spanning-beam') {
    const slice = beamContact(frame, item.footprint);
    if (!slice) return null;
    ({ left, right, face } = slice);
    contact = true;
  } else return null;

  const { id, name, label, type, bottomMm: bottom, topMm: top, depthMm: depth, validation } = item;
  if (![left, right, bottom, top].every(Number.isFinite)) return null;
  const edgeIndex = EDGE_FACES.indexOf(face);
  const edgeStart = item.footprint?.[edgeIndex], edgeEnd = item.footprint?.[(edgeIndex + 1) % 4];
  const faceOrigin = edgeIndex >= 0 && edgeStart && edgeEnd ? worldToWall(frame, edgeStart).x : null;
  const faceDirection = faceOrigin === null ? null : Math.sign(worldToWall(frame, edgeEnd).x - faceOrigin);
  return {
    id, name, label, type, left, right, bottom, top, depth, contact,
    faceOrigin, faceDirection,
    faceId: face ? elementFaceId(id, face) : null,
    attached: item.wallId === frame.id, invalid: Boolean(validation.errors.length),
  };
}

const elementFaceId = (id, face) => 'element:' + id + ':' + face;

function elementFaces(item, unit) {
  const size = (a, b) => unit && [a, b].every(n => Number.isFinite(n) && n > 0) ?
    formatLength(a, unit) + ' × ' + formatLength(b, unit) : null;
  const height = item.effectiveHeightMm, width = item.widthMm, depth = item.depthMm;
  const valid = item.validation.errors.length === 0;
  const faces = item.coverage?.map(({ face, included }) => {
    let axes;
    if (face === 'bottom' || face === 'top-reveal' || face === 'bottom-reveal') axes = [width, depth];
    else if (['left', 'right', 'left-reveal', 'right-reveal'].includes(face)) axes = [depth, height];
    else axes = [width, height];
    const name = item.type === 'niche' && face === 'back' ? 'Back of recess' : NAMES[face];
    const display = size(...axes);
    return { id: elementFaceId(item.id, face), face, name,
      included: HORIZONTAL_FACES.has(face) ? item.horizontalCoverage?.[face] === true : included,
      state: valid ? 'exposed' : 'unresolved',
      size: display, sizeMm: axes.every(n => Number.isFinite(n) && n > 0) ? axes : null };
  }) ?? [];
  for (const face of item.concealedFaces ?? []) {
    faces.push({ id: elementFaceId(item.id, face), face, name: NAMES[face], included: false, state: 'concealed',
      size: size(face === 'back' ? width : depth, height), sizeMm: [face === 'back' ? width : depth, height] });
  }
  if (OPENINGS.has(item.type)) faces.unshift({
    id: elementFaceId(item.id, 'opening'), face: 'opening', name: 'Opening', included: false,
    state: valid ? 'opening' : 'unresolved', size: size(width, height), sizeMm: [width, height],
  });
  return faces;
}

function describeElevations(room, elements, walls, validation) {
  const unit = room.measurementUnit;
  const length = mm => (mm < -TOLERANCE_MM ? '−' : '') + formatLength(Math.abs(mm), unit);
  const faces = Object.fromEntries(elements.map(item => [item.id, elementFaces(item, unit)]));
  const wallsById = Object.fromEntries(walls.flatMap(summary => {
    const frame = wallFrame(room, summary.id);
    if (!frame) return [];
    const state = validation.errors.some(error => error.wallId === frame.id || error.wallIds?.includes(frame.id) ||
      error.vertexIds?.some(id => id === frame.start.id || id === frame.end.id)) ? 'unresolved' : 'exposed';
    const surface = { id: 'wall:' + frame.id, name: 'Original wall', included: summary.included, state,
      size: summary.length + ' × ' + summary.height };
    const outline = [{ x: 0, y: 0 }, { x: frame.length, y: 0 },
      { x: frame.length, y: frame.endHeight }, { x: 0, y: frame.startHeight }];
    const sections = elements.map(item => elevationElement(frame, item)).filter(Boolean).map(section => ({
      ...section,
      measurements: {
        width: length(section.right - section.left), height: length(section.top - section.bottom),
        start: length(section.left), end: length(frame.length - section.right),
        floor: length(section.bottom), top: length(section.top),
        ceiling: length(minimumCeiling(frame, section.left, section.right) - section.top),
        depth: section.depth === null ? null : length(section.depth),
      },
    }));
    return [[summary.id, { ...frame, name: summary.name, label: summary.label, outline, surface, sections,
      dimensions: { length: summary.length, start: length(frame.startHeight), end: length(frame.endHeight) } }]];
  }));
  return { walls: wallsById, faces };
}

module.exports = { wallHeights, wallFrame, worldToWall, wallToWorld, heightAt, minimumCeiling, elevationElement, describeElevations,
  wallLabel, elementFaces, elementFaceId, EDGE_FACES, HORIZONTAL_FACES };
