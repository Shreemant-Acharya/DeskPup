'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { serializeRoom, deserializeRoom } = require('./roomGeometry');
const { TYPES } = require('./roomElements');
const images = require('./roomReference');

const VERSION = 1;
const FORMAT = 'deskpup-room';
const MAX_PROJECT_BYTES = 24 * 1024 * 1024;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max) => typeof value === 'string' && value.length <= max;
const bounded = value => Number.isFinite(value) && Math.abs(value) <= 1e12;
const date = value => text(value, 30) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const coordinate = value => isObject(value) && bounded(value.x) && bounded(value.y);
const identifier = value => text(value, 128) && /^[a-zA-Z0-9_-]+$/.test(value) &&
  !Object.hasOwn(Object.prototype, value) && value !== 'prototype';
const priceText = value => text(value, 80) && (value === '' ||
  (/^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number.isFinite(Number(value))));

class ProjectError extends Error {}

function requireData(condition, message) {
  if (!condition) throw new ProjectError(message);
}

function metadata(name = 'Untitled project', now = new Date().toISOString()) {
  return { id: randomUUID(), name, createdAt: now, modifiedAt: now, notes: '', price: '' };
}

function readMetadata(value) {
  requireData(isObject(value) && identifier(value.id) && text(value.name, 100) && value.name.trim() &&
    date(value.createdAt) && date(value.modifiedAt) && value.modifiedAt >= value.createdAt &&
    text(value.notes, 8000) && priceText(value.price), 'The project details, dates or wallpaper price are invalid.');
  return value;
}

function readRoom(value) {
  requireData(isObject(value) && Array.isArray(value.walls) && value.walls.length <= 500 &&
    Array.isArray(value.vertices) && value.vertices.length <= 501 &&
    Array.isArray(value.architecturalElements) && value.architecturalElements.length <= 500,
  'The room exceeds the project limit of 500 walls or architectural elements.');
  const room = deserializeRoom(JSON.stringify(value));
  requireData(identifier(room.id) && text(room.name, 100) && bounded(room.defaultHeightMm) &&
    room.vertices.every(vertex => coordinate(vertex) && identifier(vertex.id)) &&
    room.walls.every(wall => identifier(wall.id) && (wall.name == null || text(wall.name, 100)) &&
      ['heightMm', 'startHeightMm', 'endHeightMm'].every(key => wall[key] == null || bounded(wall[key]))),
  'The room contains invalid coordinates, heights or identifiers.');
  const vertexIds = new Set(room.vertices.map(vertex => vertex.id));
  for (const element of room.architecturalElements) {
    const coverage = element.coverage, door = element.door, horizontal = element.horizontalCoverage;
    requireData(identifier(element.id) && Object.hasOwn(TYPES, element.type) && text(element.name, 100) &&
      (element.vertexId === null || vertexIds.has(element.vertexId)) &&
      ['widthMm', 'depthMm', 'heightMm', 'baseMm', 'ceilingGapMm'].every(key =>
        element[key] === null || (bounded(element[key]) && element[key] >= 0)) &&
      element.widthMm > 0 && (element.offsetMm === null || bounded(element.offsetMm)) &&
      ['xMm', 'yMm', 'angle'].every(key => element[key] === null || bounded(element[key])) &&
      Array.isArray(coverage) && coverage.length <= 20 &&
      coverage.every(face => isObject(face) && identifier(face.face) && typeof face.included === 'boolean') &&
      new Set(coverage.map(face => face.face)).size === coverage.length &&
      Array.isArray(element.concealedFaces) && element.concealedFaces.length <= 20 && element.concealedFaces.every(identifier) &&
      (horizontal === undefined || (isObject(horizontal) && Object.entries(horizontal).every(([key, flag]) =>
        ['top', 'bottom'].includes(key) && typeof flag === 'boolean'))) &&
      (element.type === 'door' ? isObject(door) && ['start', 'end'].includes(door.hinge) &&
        ['inward', 'outward', 'none'].includes(door.swing) && [1, 2].includes(door.leaves) &&
        Number.isFinite(door.angle) && door.angle >= 0 && door.angle <= 180 : door === null),
    'An architectural element contains invalid dimensions, attachments or coverage data.');
  }
  return room;
}

function readReference(source) {
  if (source === null) return { reference: null, asset: null };
  requireData(isObject(source) && isObject(source.transform), 'The reference image record is invalid.');
  const { transform: reference, image } = source;
  requireData(identifier(reference.id) && text(reference.name, 140) && coordinate(reference) &&
    Number.isInteger(reference.width) && Number.isInteger(reference.height) &&
    Number.isFinite(reference.scale) && reference.scale >= 1e-7 && reference.scale <= 1e7 &&
    Number.isFinite(reference.rotation) && reference.rotation >= 0 && reference.rotation < 360 &&
    typeof reference.locked === 'boolean' && typeof reference.visible === 'boolean' &&
    Number.isFinite(reference.opacity) && reference.opacity >= 0 && reference.opacity <= 1 &&
    text(image, Math.ceil(images.MAX_BYTES / 3) * 4) && image.length > 0 && image.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(image), 'The embedded image or its transform is invalid.');
  const bytes = Buffer.from(image, 'base64');
  requireData(bytes.toString('base64') === image, 'The embedded image encoding is invalid.');
  const info = images.inspectImage(bytes, reference.name);
  images.verifyDecodedSize(info, reference.width, reference.height);
  if (reference.calibration !== null) {
    const calibration = reference.calibration;
    requireData(isObject(calibration) && coordinate(calibration.first) && coordinate(calibration.second),
      'The reference calibration points are invalid.');
    const calibrated = images.calibrateReference(reference, calibration.first, calibration.second, calibration.millimetres);
    requireData(Math.abs(calibrated.scale - reference.scale) <= reference.scale * 1e-9, 'The reference scale and calibration disagree.');
  }
  return { reference, asset: { mime: info.mime, bytes } };
}

function validateJSONTree(source) {
  const pending = [[source, 0]];
  let count = 0;
  while (pending.length) {
    const [value, depth] = pending.pop();
    requireData(depth <= 32 && ++count <= 250000, 'The project data is too deeply nested or complex.');
    if (typeof value === 'number') requireData(Number.isFinite(value), 'The project contains a non-finite number.');
    if (value && typeof value === 'object') {
      const children = Object.values(value);
      requireData(children.length <= 2000, 'A project record exceeds the supported size.');
      for (const child of children) pending.push([child, depth + 1]);
    }
  }
}

function migrateProject(source) {
  requireData(isObject(source) && source.format === FORMAT && Number.isSafeInteger(source.version),
    'This file is not a DeskPup room project.');
  requireData(source.version <= VERSION, 'This project was created by a newer version of DeskPup.');
  requireData(source.version === VERSION, 'This DeskPup project version is unsupported.');
  return source;
}

function parseProject(json) {
  let source;
  try { source = JSON.parse(json); }
  catch { throw new ProjectError('The project file is not valid JSON.'); }
  const versioned = migrateProject(source);
  validateJSONTree(versioned);
  const meta = readMetadata(versioned.project);
  const room = readRoom(versioned.room);
  return { meta, room, ...readReference(versioned.reference) };
}

function serializeProject(meta, { room, reference, asset }) {
  readMetadata(meta);
  readRoom(room);
  const source = { format: FORMAT, version: VERSION, project: meta, room: JSON.parse(serializeRoom(room)),
    reference: reference ? { transform: reference, image: Buffer.from(asset.bytes).toString('base64') } : null };
  return JSON.stringify(source);
}

async function readBounded(file, maximum = MAX_PROJECT_BYTES) {
  const handle = await fs.open(file, 'r');
  try {
    const info = await handle.stat();
    requireData(info.isFile() && info.size <= maximum, 'The selected file is unavailable or exceeds the supported size.');
    const bytes = Buffer.alloc(info.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const { bytesRead } = await handle.read(bytes, count, bytes.length - count, count);
      if (!bytesRead) break;
      count += bytesRead;
    }
    requireData(count === info.size, 'The file changed while it was being read. Try again.');
    return bytes.subarray(0, count).toString('utf8');
  } finally {
    await handle.close();
  }
}

async function writeAtomic(file, data, maximum = MAX_PROJECT_BYTES) {
  requireData(Buffer.byteLength(data) <= maximum, 'The data exceeds the supported file size.');
  const temporary = path.join(path.dirname(file), '.deskpup-' + randomUUID() + '.tmp');
  const handle = await fs.open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.unlink(temporary).catch(() => {});
    throw error;
  }
}

const projectExtension = file => /\.deskroom$/i.test(file) ? file : file + '.deskroom';

module.exports = { ProjectError, metadata, priceText, serializeProject, parseProject, readBounded, writeAtomic, projectExtension };
