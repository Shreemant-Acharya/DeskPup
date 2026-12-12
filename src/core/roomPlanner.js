'use strict';

const { randomUUID } = require('node:crypto');
const { parseLengthMm, roundTo } = require('./solver');
const { formatLength } = require('./furniture');
const { describeElements, proposal, saveElement, deleteElement, affectedByWallRemoval } = require('./roomElements');
const { describeElevations, wallHeights, wallLabel } = require('./roomElevation');
const { calculateNetSurfaces } = require('./roomSurfaceArea');
const referenceTools = require('./roomReference');
const {
  TOLERANCE_MM, RoomGeometryError, createRoom, previewWall, addWall, addWallFromEndpoints,
  editWallLength, editWallDirection, removeWall, calculateBoundingBox, calculateClosingGap,
  suggestClosingWall, validateRoom, calculateRoomSurfaces, formatArea,
  calculateWallLength, calculateWallAngle, isRoomClosed,
} = require('./roomGeometry');

const UNITS = ['mm', 'cm', 'm', 'in', 'ft', 'ft-in'];
const HISTORY_LIMIT = 100;
const SURFACE_UNITS = Object.fromEntries(UNITS.slice(0, -1).map(unit => [unit, parseLengthMm(1, unit)]));

function reject(code, message) {
  throw new RoomGeometryError([{ code, message }]);
}

function inputLength(text, displayUnit, height = false) {
  const input = typeof text === 'string' && text.length <= 100 ? text.trim() : '';
  const millimetres = parseLengthMm(input, displayUnit === 'ft-in' ? 'ft' : displayUnit);
  if (!Number.isFinite(millimetres) || millimetres <= (height ? 0 : TOLERANCE_MM)) {
    reject(height ? 'INVALID_HEIGHT' : 'INVALID_MEASUREMENT',
      height ? 'Enter a positive height, such as 2700 mm.' : 'Enter a positive wall length, such as 1500 mm or 5 ft.');
  }
  return millimetres;
}

function inputAngle(value) {
  if ((typeof value !== 'string' && typeof value !== 'number') || String(value).trim() === '') {
    reject('INVALID_DIRECTION', 'Enter an angle from 0° to 360°.');
  }
  const angle = Number(value);
  if (!Number.isFinite(angle) || angle < 0 || angle > 360) reject('INVALID_DIRECTION', 'Enter an angle from 0° to 360°.');
  return angle;
}

function describeRoom(room) {
  const display = room.measurementUnit;
  const length = mm => formatLength(mm, display);
  const area = mm2 => formatArea(mm2, ['in', 'ft', 'ft-in'].includes(display) ? 'sqft' : 'sqm');
  const validation = validateRoom(room);
  const surfaces = calculateRoomSurfaces(room);
  const suggestion = suggestClosingWall(room);
  const elements = describeElements(room);
  const walls = room.walls.map((wall, index) => {
    const label = wallLabel(index);
    const [start, end] = wallHeights(room, wall);
    return {
      id: wall.id, label, name: wall.name ?? `Wall ${label}`, length: length(wall.lengthMm), angle: roundTo(wall.directionDeg, 2),
      height: start === end ? length(start) : `${length(start)} → ${length(end)}`,
      heightOverride: wall.heightMm === null ? '' : length(wall.heightMm),
      startHeight: wall.startHeightMm === null ? '' : length(wall.startHeightMm),
      endHeight: wall.endHeightMm === null ? '' : length(wall.endHeightMm),
      included: wall.includeInCoverage,
    };
  });
  const netSurfaces = calculateNetSurfaces(room, { elements, validation });
  const elevations = describeElevations(room, elements, walls, validation);
  for (const wall of netSurfaces.walls) {
    const frame = elevations.walls[wall.id];
    if (frame) frame.surface = { ...frame.surface, ...wall.surface };
  }
  for (const item of netSurfaces.elements) {
    const faces = elevations.faces[item.id];
    const original = new Map(faces.map(face => [face.id, face]));
    elevations.faces[item.id] = item.faces.filter(face => original.has(face.id) || face.eligible || face.state === 'unresolved').map(face => ({
      ...original.get(face.id), ...face,
      size: face.dimensionsMm?.every(Number.isFinite) ? face.dimensionsMm.map(length).join(' × ') : null,
    }));
  }
  return {
    room,
    elements, walls, elevations, netSurfaces, surfaceUnits: SURFACE_UNITS,
    bounds: calculateBoundingBox(room),
    validation,
    closingGap: length(calculateClosingGap(room)),
    suggestion: suggestion && {
      ...suggestion, length: length(suggestion.lengthMm), angle: roundTo(suggestion.directionDeg, 2),
    },
    totals: {
      perimeter: length(surfaces.perimeterMm),
      gross: area(surfaces.grossWallAreaMm2),
      selected: area(surfaces.selectedWallAreaMm2),
      floor: surfaces.floorAreaMm2 === null ? null : area(surfaces.floorAreaMm2),
    },
    defaultHeight: length(room.defaultHeightMm),
  };
}

function editWall(room, { id, name, length, angle, height, startHeight, endHeight, included }) {
  if (!room.walls.some(wall => wall.id === id)) reject('WALL_NOT_FOUND', 'Select a wall to edit.');
  const unit = room.measurementUnit;
  let next = room;
  if (length !== undefined) next = editWallLength(next, id, inputLength(length, unit));
  if (angle !== undefined) next = editWallDirection(next, id, inputAngle(angle));
  const fields = {};
  if (name !== undefined) {
    const text = typeof name === 'string' ? name.trim().slice(0, 100) : '';
    if (!text) reject('INVALID_WALL_NAME', 'Enter a wall name.');
    fields.name = text;
  }
  for (const [key, value] of Object.entries({ heightMm: height, startHeightMm: startHeight, endHeightMm: endHeight })) {
    if (value === undefined) continue;
    fields[key] = value === '' ? null : inputLength(value, unit, true);
  }
  if (typeof included === 'boolean') fields.includeInCoverage = included;
  if (!Object.keys(fields).length) return next;
  return { ...next, walls: next.walls.map(wall => wall.id === id ? { ...wall, ...fields } : wall) };
}

function closeRoom(room) {
  if (!suggestClosingWall(room)) reject('NO_CLOSING_WALL', 'Add at least two walls with distinct endpoints to suggest a closing wall.');
  const candidate = addWallFromEndpoints(room, room.vertices.at(-1), room.vertices[0]);
  const validation = validateRoom(candidate);
  if (!validation.validClosed) {
    throw new RoomGeometryError(validation.errors.length
      ? validation.errors : [{ code: 'INVALID_CLOSURE', message: 'The suggested wall cannot close this outline.' }]);
  }
  return candidate;
}

function drawingProposal(room, { kind = 'wall', start, end, length, angle, width, depth } = {}) {
  if (kind === 'rectangle' && room.walls.length) reject('ROOM_EXISTS', 'Start with an empty room to draw a rectangle.');
  if (isRoomClosed(room)) reject('ROOM_CLOSED', 'The room is closed. Edit or undo a wall to reopen it.');
  if (!['wall', 'rectangle'].includes(kind)) reject('UNKNOWN_ACTION', 'Choose a wall or rectangle.');
  const anchor = room.walls.length ? room.vertices.at(-1) : start;
  if (![anchor?.x, anchor?.y, end?.x, end?.y].every(Number.isFinite)) {
    reject('INVALID_VERTEX', 'Choose two points on the plan.');
  }
  const display = value => formatLength(value, room.measurementUnit);
  if (kind === 'rectangle') {
    const dx = end.x - anchor.x, dy = end.y - anchor.y;
    const widthMm = width === undefined ? Math.abs(dx) : inputLength(width, room.measurementUnit);
    const depthMm = depth === undefined ? Math.abs(dy) : inputLength(depth, room.measurementUnit);
    if (![widthMm, depthMm].every(Number.isFinite) || Math.min(widthMm, depthMm) <= TOLERANCE_MM) {
      reject('INVALID_MEASUREMENT', 'Give the rectangle a finite width and length.');
    }
    const x = anchor.x + (dx < 0 ? -widthMm : widthMm);
    const y = anchor.y + (dy < 0 ? -depthMm : depthMm);
    if (![x, y].every(Number.isFinite)) reject('INVALID_MEASUREMENT', 'The rectangle exceeds the supported size.');
    return { kind, points: [anchor, { x, y: anchor.y }, { x, y }, { x: anchor.x, y }, anchor],
      width: display(widthMm), depth: display(depthMm) };
  }
  const approximateLength = calculateWallLength(anchor, end);
  if (!Number.isFinite(approximateLength)) reject('INVALID_MEASUREMENT', 'The wall exceeds the supported length.');
  const approximateAngle = calculateWallAngle(anchor, end);
  if (approximateAngle === null) reject('INVALID_MEASUREMENT', 'Move away from the starting point to draw a wall.');
  const hasCorrection = length !== undefined || angle !== undefined;
  const target = hasCorrection ? previewWall({ vertices: [anchor] },
    length === undefined ? approximateLength : inputLength(length, room.measurementUnit),
    angle === undefined ? approximateAngle : inputAngle(angle)).end : end;
  const closing = room.walls.length >= 2 && calculateWallLength(target, room.vertices[0]) <= TOLERANCE_MM;
  return {
    kind, start: anchor, end: target, length: display(calculateWallLength(anchor, target)),
    angle: roundTo(calculateWallAngle(anchor, target), 2), closing,
    discrepancy: hasCorrection && calculateWallLength(target, end) > TOLERANCE_MM,
    targetLength: display(approximateLength), targetAngle: roundTo(approximateAngle, 2),
  };
}

function addDrawing(room, payload) {
  const proposal = drawingProposal(room, payload);
  if (proposal.closing && payload.confirmClosure !== true) reject('CONFIRM_CLOSURE', 'Confirm the closing wall measurements.');
  if (proposal.closing) return closeRoom(room);
  const points = proposal.points ?? [proposal.start, proposal.end];
  let candidate = room;
  for (let i = 1; i < points.length; i++) candidate = addWallFromEndpoints(candidate, points[i - 1], points[i]);
  const { errors } = validateRoom(candidate);
  if (errors.length) throw new RoomGeometryError(errors);
  return candidate;
}

// One in-memory session per app instance. The renderer holds view state and
// uncommitted text, while every confirmed operation goes through this history.
function createPlannerSession(initial) {
  const past = [], future = [];
  const assets = new Map();
  let room = initial?.room ?? createRoom(), reference = null, revision = 0, price = initial?.price ?? '';
  if (initial?.reference) {
    const { name, visible, opacity, ...transform } = initial.reference;
    reference = transform;
    assets.set(reference.id, { ...initial.asset, name, visible, opacity });
  }

  function projectSource() {
    return { room, reference: currentReference(), asset: reference ? assets.get(reference.id) : null };
  }

  function currentReference() {
    if (!reference) return null;
    const { name, visible, opacity } = assets.get(reference.id);
    return { ...reference, name, visible, opacity };
  }

  // Committed room objects are replaced on edits. Keep only the current description.
  let description;
  function snapshot() {
    if (description?.room !== room) description = describeRoom(room);
    return { ...description, reference: currentReference(), revision, canUndo: past.length > 0, canRedo: future.length > 0 };
  }

  function preview({ length, angle } = {}) {
    const lengthMm = inputLength(length, room.measurementUnit);
    const formatted = formatLength(lengthMm, room.measurementUnit);
    return { revision, length: formatted, wall: angle == null ? null : previewWall(room, lengthMm, inputAngle(angle)) };
  }

  function sketch(payload) {
    return { ...drawingProposal(room, payload), revision, uncalibratedReference: uncalibratedReference(),
      requiresExact: uncalibratedReference() && !hasExactLength(payload) };
  }

  function previewElement(payload) {
    return { ...proposal(room, payload).view, revision };
  }

  function uncalibratedReference() {
    return Boolean(reference && !reference.calibration && assets.get(reference.id).visible);
  }

  function hasExactLength(payload) {
    return payload.kind === 'rectangle' ? payload.width !== undefined && payload.depth !== undefined : payload.length !== undefined;
  }

  function retainedAssetIds(entries) {
    return new Set(entries.flatMap(entry => entry.reference ? [entry.reference.id] : []));
  }

  function pruneAssets() {
    const used = retainedAssetIds([...past, { reference }, ...future]);
    for (const id of assets.keys()) if (!used.has(id)) assets.delete(id);
  }

  function commit(next, nextReference = reference, label = null, nextPrice = price) {
    if (next === room && nextReference === reference && nextPrice === price) return snapshot();
    past.push({ room, reference, label, price: nextPrice === price ? undefined : price });
    price = nextPrice;
    if (past.length > HISTORY_LIMIT) past.shift();
    room = next;
    reference = nextReference;
    future.length = 0;
    pruneAssets();
    revision++;
    return snapshot();
  }

  function importReference(payload) {
    const { bytes } = payload;
    const name = typeof payload.name === 'string' ? payload.name.replace(/[\\/]/g, '').slice(0, 140) : '';
    const info = referenceTools.inspectImage(bytes, name);
    const { width, height } = payload;
    referenceTools.verifyDecodedSize(info, width, height);
    const retained = retainedAssetIds([...past.slice(Math.max(0, past.length + 1 - HISTORY_LIMIT)), { reference }]);
    const size = [...retained].reduce((count, id) => count + assets.get(id).bytes.byteLength, bytes.byteLength);
    if (size > referenceTools.HISTORY_BYTES) reject('REFERENCE_MEMORY', 'Reference image history is full. Try a smaller image or start another DeskPup session.');
    const id = randomUUID(), bounds = calculateBoundingBox(room);
    const scale = Math.max(6000, bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) / Math.max(width, height);
    const x = bounds.minX + (bounds.maxX - bounds.minX - width * scale) / 2;
    const y = bounds.minY + (bounds.maxY - bounds.minY + height * scale) / 2;
    assets.set(id, { name: name || 'Reference image', mime: info.mime, bytes: Uint8Array.from(bytes), visible: true, opacity: 0.5 });
    return commit(room, { id, width, height, x, y, scale, rotation: 0, locked: false, calibration: null });
  }

  function requireReference(payload) {
    if (!reference || payload.id !== reference.id) reject('STALE_REFERENCE', 'The reference changed. Try the action again.');
    if (payload.revision !== undefined && payload.revision !== revision) reject('STALE_REFERENCE', 'The room changed. Start the reference action again.');
  }

  function referenceDistance(input) {
    const unit = room.measurementUnit === 'ft-in' ? 'ft' : room.measurementUnit;
    const value = typeof input === 'string' && input.length <= 100 ? parseLengthMm(input.trim(), unit) : NaN;
    if (!Number.isFinite(value) || value <= 0) reject('REFERENCE_DISTANCE', 'Enter a positive distance such as 14 ft or 2.5 m.');
    return value;
  }

  function verifyReference(payload) {
    requireReference(payload);
    const result = referenceTools.verifyReference(reference, payload.first, payload.second, referenceDistance(payload.distance));
    return { ...result, measured: formatLength(result.measuredMm, room.measurementUnit),
      expected: formatLength(result.expectedMm, room.measurementUnit), difference: formatLength(result.discrepancyMm, room.measurementUnit) };
  }

  function referenceAsset(id) {
    // A renderer only needs the current asset. The byte store remains shared by history entries.
    requireReference({ id });
    const { mime, bytes } = assets.get(id);
    return { mime, bytes };
  }

  function editReference(action, payload) {
    requireReference(payload);
    if (action === 'reference-remove') return commit(room, null);
    if (action === 'reference-appearance') {
      const asset = assets.get(reference.id);
      if (typeof payload.visible === 'boolean') asset.visible = payload.visible;
      if (Number.isFinite(payload.opacity) && payload.opacity >= 0 && payload.opacity <= 1) asset.opacity = payload.opacity;
      return snapshot();
    }
    if (action === 'reference-lock') {
      const locked = payload.locked === true;
      return commit(room, locked === reference.locked ? reference : { ...reference, locked });
    }
    if (action === 'reference-calibrate') {
      if (room.walls.length && payload.confirmed !== true) reject('REFERENCE_CONFIRM_CALIBRATION', 'Confirm changing the reference scale while walls exist.');
      return commit(room, referenceTools.calibrateReference(reference, payload.first, payload.second, referenceDistance(payload.distance)));
    }
    if (reference.locked) reject('REFERENCE_LOCKED', 'Unlock the reference before moving or rotating it.');
    if (action === 'reference-rotate') return commit(room, referenceTools.rotateReference(reference, payload.rotation));
    if (action === 'reference-align') return commit(room, referenceTools.alignReference(reference, payload.first, payload.second, payload.axis));
    return commit(room, referenceTools.place(reference, payload.x, payload.y));
  }

  function dispatch(action, payload = {}) {
    switch (action) {
      case 'add':
        return commit(addWall(room, inputLength(payload.length, room.measurementUnit), inputAngle(payload.angle)));
      case 'draw':
        if (payload.revision !== revision) reject('STALE_DRAWING', 'The room changed. Start this segment again.');
        if (uncalibratedReference() && !hasExactLength(payload)) {
          reject('REFERENCE_UNCALIBRATED', 'Calibrate the reference or enter exact measurements before adding the traced segment.');
        }
        return commit(addDrawing(room, payload));
      case 'edit':
        return commit(editWall(room, payload));
      case 'remove': {
        const affected = affectedByWallRemoval(room, payload.id);
        if (affected.length && !['detach', 'delete'].includes(payload.elements)) {
          throw new RoomGeometryError([{
            code: 'ELEMENT_RESOLUTION', message: 'Choose how to handle the attached elements.',
            elements: affected.map(({ id, name }) => ({ id, name })),
          }]);
        }
        const next = removeWall(room, payload.id);
        if (!affected.length) return commit(next);
        const ids = new Set(affected.map(element => element.id));
        next.architecturalElements = next.architecturalElements.flatMap(element => {
          if (!ids.has(element.id)) return [element];
          return payload.elements === 'delete' ? [] : [{ ...element, wallId: null, vertexId: null }];
        });
        return commit(next);
      }
      case 'save-element':
        if (payload.revision !== revision) reject('STALE_ELEMENT', 'The room changed. Refresh the element before saving.');
        return commit(saveElement(room, payload), reference, payload.id ? 'element-edit' : 'placement:' + payload.type);
      case 'delete-element':
        return commit(deleteElement(room, payload.id));
      case 'close':
        return commit(closeRoom(room));
      case 'reset':
        return commit(createRoom({ name: room.name, defaultHeight: room.defaultHeightMm, measurementUnit: room.measurementUnit }));
      case 'unit':
        if (!UNITS.includes(payload.unit)) reject('INVALID_UNIT', 'Select a supported measurement unit.');
        return commit(room.measurementUnit === payload.unit ? room : { ...room, measurementUnit: payload.unit });
      case 'properties': {
        const name = payload.name === undefined ? room.name : String(payload.name).trim().slice(0, 100);
        if (!name) reject('INVALID_ROOM_NAME', 'Enter a room name.');
        const defaultHeightMm = payload.height === undefined ? room.defaultHeightMm : inputLength(payload.height, room.measurementUnit, true);
        if (name === room.name && defaultHeightMm === room.defaultHeightMm) return snapshot();
        return commit({ ...room, name, defaultHeightMm });
      }
      case 'undo':
        if (past.length) {
          const previous = past.pop();
          future.push({ room, reference, label: previous.label, price: previous.price === undefined ? undefined : price });
          if (previous.price !== undefined) price = previous.price;
          ({ room, reference } = previous);
          revision++;
        }
        return snapshot();
      case 'redo':
        if (future.length) {
          const next = future.pop();
          past.push({ room, reference, label: next.label, price: next.price === undefined ? undefined : price });
          if (next.price !== undefined) price = next.price;
          ({ room, reference } = next);
          revision++;
        }
        return snapshot();
      case 'reference-import':
        return importReference(payload);
      case 'reference-remove': case 'reference-appearance': case 'reference-lock': case 'reference-calibrate':
      case 'reference-rotate': case 'reference-align': case 'reference-move':
        return editReference(action, payload);
      default:
        reject('UNKNOWN_ACTION', 'That room action is unavailable.');
    }
  }

  function applyCommandSteps(steps, label, verify) {
    const staged = createPlannerSession({ room });
    let next = staged.snapshot();
    for (const { action, payload } of steps) {
      next = staged.dispatch(action, { ...payload, revision: next.revision });
    }
    verify(next);
    return commit(staged.projectSource().room, reference, label);
  }

  return { snapshot, projectSource, preview, sketch, previewElement, referenceAsset, verifyReference, dispatch,
    applyCommandSteps, lastChange: () => past.at(-1)?.label,
    wallpaperPrice: () => price,
    setWallpaperPrice(value, record) {
      if (record) return commit(room, reference, 'wallpaper-price', value);
      price = value;
    },
  };
}

module.exports = { createPlannerSession };
