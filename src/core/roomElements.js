'use strict';

const { randomUUID } = require('node:crypto');
const { parseLengthMm } = require('./solver');
const { formatLength } = require('./furniture');
const { wallHeights, minimumCeiling, HORIZONTAL_FACES } = require('./roomElevation');
const { TOLERANCE_MM: EPS, validateRoom, RoomGeometryError, withDerivedWalls } = require('./roomGeometry');

const TYPES = {
  'corner-pillar': { label: 'Corner pillar', anchor: 'corner', width: 450, depth: 450, faces: ['right', 'front'] },
  'wall-pillar': { label: 'Wall-attached pillar', anchor: 'wall', width: 600, depth: 300, faces: ['left', 'front', 'right'] },
  'standalone-pillar': { label: 'Standalone pillar', anchor: 'free', width: 300, depth: 300, faces: ['left', 'front', 'right', 'back'] },
  door: { label: 'Door', anchor: 'wall', width: 900, height: 2100, faces: [] },
  window: { label: 'Window', anchor: 'wall', width: 1200, height: 1200, base: 900, faces: ['left-reveal', 'right-reveal', 'top-reveal', 'bottom-reveal'] },
  beam: { label: 'Wall-attached beam', anchor: 'wall', width: 1200, depth: 200, height: 300, faces: ['left', 'front', 'right', 'bottom'] },
  'spanning-beam': { label: 'Ceiling-spanning beam', anchor: 'free', width: 2400, depth: 200, height: 300, faces: ['left', 'front', 'right', 'back', 'bottom'] },
  niche: { label: 'Niche / recess', anchor: 'wall', width: 600, depth: 150, height: 900, base: 600, faces: ['back', 'left-reveal', 'right-reveal', 'top-reveal', 'bottom-reveal'] },
  projection: { label: 'Wall projection', anchor: 'wall', width: 600, depth: 200, faces: ['left', 'front', 'right'] },
};

const add = (a, b, distance = 1) => ({ x: a.x + b.x * distance, y: a.y + b.y * distance });
const sub = (a, b) => add(a, b, -1);
const dot = (a, b) => a.x * b.x + a.y * b.y;
const cross = (a, b) => a.x * b.y - a.y * b.x;
const norm = a => Math.hypot(a.x, a.y);
const unit = a => ({ x: a.x / norm(a), y: a.y / norm(a) });
const left = a => ({ x: -a.y, y: a.x });
const issue = (code, message, field) => ({ code, message, field });
const isBeam = type => type === 'beam' || type === 'spanning-beam';
const isOpening = type => ['door', 'window', 'niche'].includes(type);
const finite = Number.isFinite;

function axes(room, index, winding) {
  const start = room.vertices[index], end = room.vertices[index + 1];
  const difference = sub(end, start);
  const along = unit(difference), normal = left(along);
  return { start, end, length: norm(difference), along, inward: { x: normal.x * winding, y: normal.y * winding } };
}

function context(room) {
  const valid = validateRoom(room);
  const relative = room.vertices.map(p => sub(p, room.vertices[0]));
  const winding = Math.sign(relative.slice(1).reduce((sum, p, i) => sum + cross(relative[i], p), 0)) || 1;
  const walls = new Map(room.walls.map((wall, i) => [wall.id, { ...axes(room, i, winding), wall }]));
  return { room, valid, winding, walls };
}

function heightAt(room, wall, fraction) {
  const [start, end] = wallHeights(room, wall);
  return start + (end - start) * fraction;
}

function rectangle(origin, along, inward, width, depth) {
  const end = add(origin, along, width);
  return [origin, end, add(end, inward, depth), add(origin, inward, depth)];
}

function pointInside(point, vertices) {
  let inside = false;
  for (let i = 0; i < vertices.length - 1; i++) {
    const a = vertices[i], b = vertices[i + 1], ab = sub(b, a), ap = sub(point, a);
    const distance = norm(ab);
    if (Math.abs(cross(ab, ap)) <= EPS * distance &&
        dot(ap, unit(ab)) >= -EPS && dot(ap, unit(ab)) <= distance + EPS) return true;
    if ((a.y > point.y) !== (b.y > point.y) &&
        point.x < a.x + (point.y - a.y) * ab.x / ab.y) inside = !inside;
  }
  return inside;
}

function footprintInside(points, vertices) {
  if (!points.every(p => pointInside(p, vertices))) return false;
  // Split each edge at crossings and boundary vertices. Checking each interval
  // catches concave cutouts even where an edge passes exactly through a corner.
  return points.every((a, i) => {
    const b = points[(i + 1) % points.length], edge = sub(b, a), length = norm(edge);
    const direction = unit(edge), stops = [0, length];
    for (let j = 0; j < vertices.length - 1; j++) {
      const c = vertices[j], side = sub(vertices[j + 1], c), offset = sub(c, a);
      const denominator = cross(direction, side);
      if (Math.abs(cross(direction, offset)) <= EPS) {
        const t = dot(direction, offset);
        if (t > 0 && t < length) stops.push(t);
      }
      if (Math.abs(denominator) <= EPS) continue;
      const t = cross(offset, side) / denominator, u = cross(offset, direction) / denominator;
      if (t > 0 && t < length && u >= 0 && u <= 1) stops.push(t);
    }
    stops.sort((a, b) => a - b);
    return stops.slice(1).every((end, j) => pointInside(add(a, direction, (end + stops[j]) / 2), vertices));
  });
}

function footprintOverlap(a, b) {
  const origin = a[0];
  return [a, b].every(points => [0, 1].every(i => {
    const axis = left(unit(sub(points[i + 1], points[i])));
    const p = a.map(point => dot(sub(point, origin), axis));
    const q = b.map(point => dot(sub(point, origin), axis));
    return Math.min(Math.max(...p), Math.max(...q)) - Math.max(Math.min(...p), Math.min(...q)) > EPS;
  }));
}

function describeElement(ctx, element) {
  const { room, valid, walls, winding } = ctx;
  const { type, widthMm: width, depthMm: depth, offsetMm: offset, heightMm, baseMm, ceilingGapMm } = element;
  const spec = Object.hasOwn(TYPES, type) ? TYPES[type] : null;
  const errors = [], warnings = [];
  const fail = (code, message, field) => errors.push(issue(code, message, field));
  const display = mm => (mm < 0 ? '−' : '') + formatLength(Math.abs(mm), room.measurementUnit);
  const coverage = element.coverage?.map(entry => HORIZONTAL_FACES.has(entry.face) ?
    { ...entry, included: element.horizontalCoverage?.[entry.face] === true } : entry);
  const view = { ...element, coverage, label: spec?.label ?? type, anchor: spec?.anchor, validation: { errors, warnings } };
  if (!spec) return view;
  view.dimensions = [width, depth, heightMm].filter(finite).map(display).join(' × ');
  let position, along, inward, ceiling = room.defaultHeightMm;
  let wallLengthMm, cornerWalls;
  let offsetFits = true;
  if (spec.anchor === 'wall') {
    const frame = walls.get(element.wallId);
    if (!frame) {
      fail('ELEMENT_WALL', 'Choose an existing wall for this element.', 'wallId');
      return view;
    }
    ({ along, inward } = frame);
    wallLengthMm = frame.length;
    position = add(frame.start, along, offset);
    offsetFits = offset >= -EPS && offset + width <= frame.length + EPS;
    if (!offsetFits) fail('ELEMENT_WALL_BOUNDS', 'The element extends beyond this wall.', 'offset');
    const at = distance => heightAt(room, frame.wall, Math.max(0, Math.min(1, distance / frame.length)));
    ceiling = Math.min(at(offset), at(offset + width));
  } else if (spec.anchor === 'corner') {
    const i = room.vertices.findIndex(vertex => vertex.id === element.vertexId);
    const ring = valid.closed && i === room.walls.length ? 0 : i;
    const before = ring === 0 && valid.closed ? room.walls.length - 1 : ring - 1;
    if (ring < 0 || before < 0 || ring >= room.walls.length || !valid.validClosed) {
      fail('ELEMENT_CORNER', 'Choose a corner of a valid closed room.', 'vertexId');
      return view;
    }
    const outgoing = axes(room, ring, winding), incoming = axes(room, before, winding);
    along = outgoing.along;
    inward = { x: -incoming.along.x, y: -incoming.along.y };
    if (Math.abs(dot(along, inward)) > 1e-6 || cross(along, inward) * winding <= 0) {
      fail('ELEMENT_CORNER_ANGLE', 'Corner pillars require a convex 90° corner.', 'vertexId');
      return view;
    }
    position = outgoing.start;
    cornerWalls = [room.walls[ring].id, room.walls[before].id];
    if (width > outgoing.length + EPS || depth > incoming.length + EPS) {
      fail('ELEMENT_WALL_BOUNDS', 'The pillar extends past an adjacent wall.', 'width');
    }
    ceiling = Math.min(heightAt(room, room.walls[ring], 0), heightAt(room, room.walls[ring], Math.min(1, width / outgoing.length)),
      heightAt(room, room.walls[before], 1), heightAt(room, room.walls[before], Math.max(0, 1 - depth / incoming.length)));
  } else {
    position = add(room.vertices[0], { x: element.xMm, y: element.yMm });
    const angle = element.angle * Math.PI / 180;
    along = { x: Math.cos(angle), y: Math.sin(angle) };
    inward = left(along);
  }
  const z = ceilingGapMm === null ? baseMm : ceiling - ceilingGapMm - heightMm;
  const height = heightMm ?? ceiling - z;
  Object.assign(view, { position, along, inward, wallLengthMm, cornerWalls, bottomMm: z, topMm: z + height, effectiveHeightMm: height });
  view.dimensions = [width, depth, height].filter(finite).map(display).join(' × ');
  if (z < -EPS || height <= EPS || z + height > ceiling + EPS) {
    fail('ELEMENT_VERTICAL_BOUNDS', 'The element must fit between the floor and the available height.', 'height');
  }

  if (isOpening(type)) {
    view.span = [position, add(position, along, width)];
    // A narrow interior band tests openings against solid obstructions without
    // pretending a zero-thickness boundary specifies any real wall thickness.
    view.collision = rectangle(position, along, inward, width, 8 * EPS);
    if (type === 'niche') {
      const outward = { x: -inward.x, y: -inward.y };
      view.footprint = rectangle(position, along, outward, width, depth);
      warnings.push(issue('UNKNOWN_WALL_THICKNESS', 'Recess depth cannot be verified without wall thickness.', 'depth'));
    }
  } else {
    const origin = spec.anchor === 'free' ? add(add(position, along, -width / 2), inward, -depth / 2) : position;
    view.footprint = rectangle(origin, along, inward, width, depth);
    view.collision = view.footprint;
    if (valid.validClosed && offsetFits && !footprintInside(view.footprint, room.vertices)) {
      fail('ELEMENT_OUTSIDE_ROOM', 'The element footprint extends outside the room.', 'position');
    }
    if (!valid.validClosed && spec.anchor === 'free') fail('ELEMENT_OPEN_ROOM', 'Close a valid room before placing this element.', 'position');
    if (!valid.validClosed && spec.anchor === 'wall') {
      warnings.push(issue('ELEMENT_OPEN_ROOM', 'Inward side and footprint are provisional until the room is closed.', 'position'));
    }
    if (spec.anchor === 'free' && room.walls.some(wall => wall.heightMm !== null || wall.startHeightMm !== null || wall.endHeightMm !== null)) {
      warnings.push(issue('ELEMENT_CEILING_MODEL', 'Free-standing heights use the room default. Local ceiling slopes are unknown.', 'height'));
    }
  }
  return view;
}

function conflicts(a, b) {
  if (!a.collision || !b.collision || Math.min(a.topMm, b.topMm) - Math.max(a.bottomMm, b.bottomMm) <= EPS) return false;
  if (a.wallId && a.wallId === b.wallId && isOpening(a.type) && isOpening(b.type)) {
    return Math.min(a.offsetMm + a.widthMm, b.offsetMm + b.widthMm) - Math.max(a.offsetMm, b.offsetMm) > EPS;
  }
  return footprintOverlap(a.collision, b.collision);
}

function describeElements(room) {
  const ctx = context(room);
  const views = room.architecturalElements.map(record => describeElement(ctx, record));
  for (let i = 0; i < views.length; i++) {
    for (let j = i + 1; j < views.length; j++) {
      const a = views[i], b = views[j];
      if (!conflicts(a, b)) continue;
      for (const [target, other] of [[a, b], [b, a]]) {
        target.validation.errors.push({ ...issue('ELEMENT_OVERLAP', 'Overlaps ' + other.name + '.', 'position'), elementId: other.id });
      }
    }
  }
  return views;
}

function defaultName(room, type) {
  const name = type.endsWith('pillar') ? 'Pillar' : isBeam(type) ? 'Beam' : type === 'niche' ? 'Niche' : TYPES[type].label;
  const names = new Set(room.architecturalElements.map(element => element.name));
  let index = 1;
  while (names.has(name + ' ' + index)) index++;
  return name + ' ' + index;
}

function proposal(room, payload = {}) {
  const { id, sourceId, target, elevationMove, values = {} } = payload;
  const source = room.architecturalElements.find(record => record.id === (id ?? sourceId));
  if ((id || sourceId) && !source) throw new RoomGeometryError([issue('ELEMENT_NOT_FOUND', 'Select an existing element.')]);
  const type = source?.type ?? payload.type;
  if (!Object.hasOwn(TYPES, type)) throw new RoomGeometryError([issue('ELEMENT_TYPE', 'Choose an architectural element type.')]);
  const spec = TYPES[type], ctx = context(room);
  const errors = [];
  const field = (key, fallback, mode = 'positive') => {
    if (!Object.hasOwn(values, key)) return fallback;
    const input = values[key];
    if (input === '' && mode === 'optional') return null;
    const display = room.measurementUnit === 'ft-in' ? 'ft' : room.measurementUnit;
    const result = typeof input === 'string' && input.length <= 100 ? parseLengthMm(input, display) : NaN;
    if (!finite(result) || (mode !== 'signed' && result < 0) || (mode === 'positive' && result <= EPS)) {
      errors.push(issue('ELEMENT_MEASUREMENT', 'Enter a valid measurement for ' + key + '.', key));
    }
    return finite(result) ? result : fallback;
  };
  const numericAngle = (key, fallback, max) => {
    if (!Object.hasOwn(values, key)) return fallback;
    const angle = typeof values[key] === 'string' && values[key].trim() ? Number(values[key]) : NaN;
    if (finite(angle) && angle >= 0 && angle <= max) return angle;
    errors.push(issue('ELEMENT_ANGLE', 'Enter ' + key + ' between 0° and ' + max + '°.', key));
    return fallback;
  };
  const name = Object.hasOwn(values, 'name') ? (typeof values.name === 'string' ? values.name.trim().slice(0, 100) : '') :
    id ? source.name : defaultName(room, type);
  if (!name) errors.push(issue('ELEMENT_NAME', 'Enter an element name.', 'name'));
  const widthMm = field('width', source?.widthMm ?? spec.width);
  const depthMm = spec.depth ? field('depth', source?.depthMm ?? spec.depth) :
    type === 'window' ? field('depth', source?.depthMm ?? null, 'optional') : null;
  const inherited = Object.hasOwn(source ?? {}, 'heightMm') ? source.heightMm : spec.height ?? null;
  const heightMm = field('height', inherited, spec.height ? 'positive' : 'optional');
  if (heightMm !== null && heightMm <= EPS) errors.push(issue('ELEMENT_MEASUREMENT', 'Height must be positive.', 'height'));
  if (type === 'window' && depthMm !== null && depthMm <= EPS) errors.push(issue('ELEMENT_MEASUREMENT', 'Reveal depth must be positive.', 'depth'));
  const beam = isBeam(type);
  let baseMm = field('base', source?.baseMm ?? spec.base ?? 0, 'nonnegative');
  let ceilingGapMm = beam ? field('ceilingGap', source ? source.ceilingGapMm : 0, 'optional') : null;
  const wallId = spec.anchor === 'wall' ? (values.wallId ?? target?.wallId ?? source?.wallId ?? null) || null : null;
  let vertexId = spec.anchor === 'corner' ? (values.vertexId ?? target?.vertexId ?? source?.vertexId ?? null) || null : null;
  if (ctx.valid.closed && vertexId === room.vertices.at(-1).id) vertexId = room.vertices[0].id;
  const frame = ctx.walls.get(wallId);
  const hit = finite(target?.point?.x) && finite(target?.point?.y) ? target.point : null;
  let offsetMm = source?.offsetMm ?? 0;
  if (finite(target?.offsetMm) && frame) offsetMm = target.offsetMm;
  if (frame && hit) {
    const centered = dot(sub(hit, frame.start), frame.along) - widthMm / 2;
    offsetMm = Math.max(0, Math.min(frame.length - widthMm, centered));
  }
  if (elevationMove) {
    const { offset, bottom } = elevationMove;
    if (!id || !frame || frame.wall.id !== elevationMove.wallId || !finite(offset) || (bottom !== undefined && !finite(bottom))) {
      throw new RoomGeometryError([issue('ELEMENT_ELEVATION_MOVE', 'Choose an attached element and a finite position on this wall.')]);
    }
    offsetMm = offset;
  }
  if (Object.hasOwn(values, 'offset')) {
    const value = field('offset', offsetMm, 'nonnegative');
    offsetMm = values.fromEnd && frame ? frame.length - widthMm - value : value;
  }
  if (elevationMove?.bottom !== undefined && !Object.hasOwn(values, 'base') && !Object.hasOwn(values, 'ceilingGap')) {
    if (ceilingGapMm === null) baseMm = elevationMove.bottom;
    else {
      const [startHeight, endHeight] = wallHeights(room, frame.wall);
      const ceiling = minimumCeiling({ length: frame.length, startHeight, endHeight }, offsetMm, offsetMm + widthMm);
      ceilingGapMm = ceiling - heightMm - elevationMove.bottom;
    }
  }
  const relative = hit ? sub(hit, room.vertices[0]) : null;
  const xMm = spec.anchor === 'free' ? field('x', relative?.x ?? source?.xMm ?? 0, 'signed') : null;
  const yMm = spec.anchor === 'free' ? field('y', relative?.y ?? source?.yMm ?? 0, 'signed') : null;
  const angle = spec.anchor === 'free' ? numericAngle('angle', source?.angle ?? 0, 360) % 360 : null;
  const horizontalFaces = spec.faces.filter(face => HORIZONTAL_FACES.has(face));
  if (spec.depth && !isOpening(type)) horizontalFaces.push('top', 'bottom');
  const horizontalCoverage = Object.fromEntries([...new Set(horizontalFaces)].flatMap(face => {
    const included = values.coverage?.[face] ?? source?.horizontalCoverage?.[face];
    return typeof included === 'boolean' ? [[face, included]] : [];
  }));
  const coverage = spec.faces.map(face => ({
    face, included: HORIZONTAL_FACES.has(face) ? horizontalCoverage[face] === true :
      typeof values.coverage?.[face] === 'boolean' ? values.coverage[face] :
        source?.coverage?.find(entry => entry.face === face)?.included ?? room.surfaceCoverage.includeByDefault,
  }));
  const concealedFaces = spec.anchor === 'corner' ? ['back', 'left'] :
    spec.anchor === 'wall' && !isOpening(type) ? ['back'] : [];
  const door = type !== 'door' ? null : {
    hinge: ['start', 'end'].includes(values.hinge) ? values.hinge : source?.door?.hinge ?? 'start',
    swing: ['inward', 'outward', 'none'].includes(values.swing) ? values.swing : source?.door?.swing ?? 'inward',
    leaves: Number(values.leaves) === 2 ? 2 : values.leaves !== undefined ? 1 : source?.door?.leaves ?? 1,
    angle: numericAngle('openingAngle', source?.door?.angle ?? 90, 180),
  };
  const record = {
    id: id ?? randomUUID(), type, name, wallId, vertexId, widthMm, depthMm, heightMm, baseMm, ceilingGapMm,
    offsetMm: spec.anchor === 'wall' ? offsetMm : null, xMm, yMm, angle,
    coverage, concealedFaces, door,
  };
  if (Object.keys(horizontalCoverage).length) record.horizontalCoverage = horizontalCoverage;
  const view = describeElement(ctx, record);
  view.validation.errors.unshift(...errors);
  if (!view.validation.errors.length) {
    for (const existing of room.architecturalElements) {
      if (existing.id === id) continue;
      if (conflicts(view, describeElement(ctx, existing))) {
        view.validation.errors.push({ ...issue('ELEMENT_OVERLAP', 'Overlaps ' + existing.name + '.', 'position'), elementId: existing.id });
      }
    }
  }
  return { record, view };
}

function saveElement(room, payload) {
  const { record, view } = proposal(room, payload);
  if (view.validation.errors.length) throw new RoomGeometryError(view.validation.errors);
  const elements = room.architecturalElements;
  if (payload.id && JSON.stringify(elements.find(item => item.id === payload.id)) === JSON.stringify(record)) return room;
  const next = payload.id ? elements.map(element => element.id === record.id ? record : element) : [...elements, record];
  return withDerivedWalls({ ...room, architecturalElements: next });
}

function deleteElement(room, id) {
  const next = room.architecturalElements.filter(element => element.id !== id);
  return next.length === room.architecturalElements.length ? room : withDerivedWalls({ ...room, architecturalElements: next });
}

function affectedByWallRemoval(room, id) {
  const wall = room.walls.find(wall => wall.id === id);
  if (!wall) return [];
  const closed = room.walls.length >= 3 && norm(sub(room.vertices[0], room.vertices.at(-1))) <= EPS;
  return room.architecturalElements.filter(element => element.wallId === id ||
    (element.type === 'corner-pillar' && (element.vertexId === wall.startVertexId || element.vertexId === wall.endVertexId ||
      closed && wall.endVertexId === room.vertices.at(-1).id && element.vertexId === room.vertices[0].id)));
}

module.exports = { TYPES, describeElements, proposal, saveElement, deleteElement, affectedByWallRemoval };
