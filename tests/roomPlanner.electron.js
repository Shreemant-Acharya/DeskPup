'use strict';

// Run under Electron with an isolated profile:
// node_modules\.bin\electron.cmd tests/roomPlanner.electron.js
const assert = require('node:assert/strict');
const { app, BrowserWindow, nativeTheme, nativeImage, dialog } = require('electron');
const { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync, existsSync, unlinkSync, copyFileSync, mkdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { fileURLToPath } = require('node:url');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const tempRoot = path.resolve(tmpdir());
const prefix = 'deskpup-planner-test-';
const profile = mkdtempSync(path.join(tempRoot, prefix));
app.setPath('userData', profile);
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
require('../main');

const run = (window, fn, ...args) => window.webContents.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`);

async function until(read, description) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await delay(40);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

function windowFor(file) {
  return BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/' + file) &&
    !window.webContents.isLoadingMainFrame());
}

const click = (win, selector) => run(win, sel => document.querySelector(sel).click(), selector);
const read = (win, selector) => run(win, sel => document.querySelector(sel).textContent, selector);
const checkText = (win, selector, value) => until(async () => await read(win, selector) === value, `${selector} to show ${value}`);
const fill = (win, selector, value) => run(win, (sel, text) => {
  const input = document.querySelector(sel);
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}, selector, value);
const change = (win, selector, value) => run(win, (sel, text) => {
  const input = document.querySelector(sel);
  input.value = text;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}, selector, value);
const key = (win, selector, key, modifiers = {}) => run(win, (sel, name, mods) => {
  const target = document.querySelector(sel);
  target.focus();
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...mods }));
}, selector, key, modifiers);


function elementCount(win, count) {
  return until(() => run(win, n => document.querySelectorAll('#elementList button').length === n, count), count + ' confirmed elements');
}

const elementField = (win, name, value) => fill(win, '#elementFields [name="' + name + '"]', value);
const editorOpen = win => run(win, () => !document.getElementById('elementEditor').hidden);
const clickAt = (win, [x, y]) => run(win, (x, y) => {
  const canvas = document.getElementById('floorPlan'), bounds = canvas.getBoundingClientRect();
  canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: bounds.left + x, clientY: bounds.top + y }));
}, x, y);
const wallPoint = (win, index, fraction) => run(win, (i, fraction) => {
  const line = document.querySelectorAll('.wall-hit')[i];
  return [line.x1.baseVal.value + (line.x2.baseVal.value - line.x1.baseVal.value) * fraction,
    line.y1.baseVal.value + (line.y2.baseVal.value - line.y1.baseVal.value) * fraction];
}, index, fraction);

async function verifyArchitecturalElements(win, references) {
  await click(win, '[data-mode="manual"]');
  await resetDrawingRoom(win);
  for (const [i, [length, direction]] of [['14 ft', 'ArrowRight'], ['12 ft', 'ArrowDown'],
    ['14 ft', 'ArrowLeft'], ['12 ft', 'ArrowUp']].entries()) {
    await addWithKey(win, length, direction, i + 1);
  }
  const original = await snapshotOf(win);
  references.set('A', original);
  assert.deepEqual(original.totals, { perimeter: '52 ft', gross: '520 sq ft', selected: '520 sq ft', floor: '168 sq ft' });
  await click(win, '#openElements');
  await click(win, '[data-element-tool="door"]');
  let point = await wallPoint(win, 0, 0.65);
  await pointer(win, 'pointermove', ...point);
  await until(() => run(win, () => !!document.querySelector('#planElementDraft .ghost.door .door-arc')), 'door ghost and swing arc');
  await clickAt(win, point);
  await until(() => editorOpen(win), 'provisional door measurements');
  await elementField(win, 'width', '99 ft');
  await until(async () => (await read(win, '#elementValidation')).includes('beyond'), 'invalid door width');
  assert.deepEqual((await snapshotOf(win)).room, original.room);
  await key(win, '#elementFields [name="width"]', 'Escape');
  assert.equal(await editorOpen(win), false);
  assert.deepEqual((await snapshotOf(win)).room, original.room);

  async function place(tool, index, fraction, fields, count, subtype) {
    await click(win, '[data-element-tool="' + tool + '"]');
    if (subtype) await change(win, '#elementSubtype', subtype);
    const location = index === null ?
      await run(win, () => {
        const rect = document.getElementById('floorPlan').getBoundingClientRect();
        return [rect.width / 2, rect.height / 2];
      }) : await wallPoint(win, index, fraction);
    await clickAt(win, location);
    await until(() => editorOpen(win), 'editor for ' + tool);
    for (const [name, value] of Object.entries(fields)) await elementField(win, name, value);
    await click(win, '#saveElement');
    await elementCount(win, count);
  }

  await place('pillar', 0, 0, { width: '1 ft 6 in', depth: '18 in' }, 1, 'corner-pillar');
  await place('pillar', 1, 0.65, { width: '2 ft', depth: '1 ft', offset: '7 ft' }, 2, 'wall-pillar');
  await place('pillar', null, 0, { width: '1 ft', depth: '1 ft', x: '7 ft', y: '-5 ft', angle: '22' }, 3, 'standalone-pillar');
  await place('door', 0, 0.7, { width: '3 ft', height: '7 ft', offset: '8 ft', hinge: 'end', swing: 'outward', openingAngle: '70' }, 4);
  await place('window', 2, 0.4, { width: '5 ft', height: '4 ft', base: '3 ft', offset: '2 ft' }, 5);
  await place('beam', 3, 0.35, { depth: '8 in', height: '1 ft', offset: '3 ft' }, 6);
  await place('niche', 0, 0.25, { width: '2 ft', height: '3 ft', depth: '6 in', offset: '3 ft' }, 7);
  const placed = await snapshotOf(win), door = placed.elements[3], standalone = placed.elements[2];
  assert.deepEqual(placed.totals, original.totals);
  assert.deepEqual(placed.room.vertices, original.room.vertices);
  assert.equal(placed.elements[6].coverage.length, 5);
  assert.equal(placed.elements[6].validation.warnings[0].code, 'UNKNOWN_WALL_THICKNESS');

  const symbols = await run(win, () => {
    const scale = document.querySelectorAll('.wall-hit')[0].getBBox().width / 14;
    const a = document.querySelector('#planElements .corner-pillar polygon').getBBox();
    const b = document.querySelector('#planElements .window polygon').getBBox();
    return [a.width / scale, a.height / scale, b.width / scale,
      document.querySelectorAll('.plan-wall[data-wall]')[0].querySelectorAll('.wall-line').length,
      document.querySelectorAll('#planOverhead .beam').length];
  });
  assert.ok(Math.abs(symbols[0] - 1.5) < 1e-5);
  assert.ok(Math.abs(symbols[1] - 1.5) < 1e-5);
  assert.ok(Math.abs(symbols[2] - 5) < 1e-5);
  assert.deepEqual(symbols.slice(3), [2, 1]);

  await run(win, id => document.querySelector('[data-element-id="' + id + '"] .opening-hit').dispatchEvent(
    new MouseEvent('click', { bubbles: true })), door.id);
  assert.equal(await run(win, () => document.querySelector('#elementList [aria-pressed="true"] strong').textContent), door.name);
  await change(win, '[name="reference"]', 'end');
  await until(() => run(win, () => document.querySelector('[name="offset"]').value === '914.4 mm'), 'offset from wall end');
  await elementField(win, 'name', 'Entry door');
  await click(win, '#saveElement');
  await until(async () => (await snapshotOf(win)).elements[3].name === 'Entry door', 'renamed door');
  assert.equal((await snapshotOf(win)).elements[3].offsetMm, door.offsetMm);
  await click(win, '#duplicateElement');
  await clickAt(win, await wallPoint(win, 3, 0.75));
  await until(() => editorOpen(win), 'duplicate enters provisional placement');
  assert.equal((await snapshotOf(win)).elements.length, 7);
  await key(win, '#elementFields [name="name"]', 'Escape');

  const center = await run(win, id => {
    const rect = document.querySelector('[data-element-id="' + id + '"] polygon').getBBox();
    return [rect.x + rect.width / 2, rect.y + rect.height / 2];
  }, standalone.id);
  const moved = [center[0] + 33, center[1] + 12];
  await run(win, (id, [x, y]) => {
    const canvas = document.getElementById('floorPlan'), rect = canvas.getBoundingClientRect();
    document.querySelector('[data-element-id="' + id + '"] polygon').dispatchEvent(new PointerEvent('pointerdown',
      { bubbles: true, pointerId: 17, clientX: rect.left + x, clientY: rect.top + y, button: 0 }));
  }, standalone.id, center);
  await pointer(win, 'pointermove', ...moved);
  await pointer(win, 'pointerup', ...moved);
  await until(() => run(win, () => document.querySelector('#elementEditorTitle').textContent === 'Edit Standalone pillar' &&
    document.querySelector('#planElementDraft .standalone-pillar.ghost')), 'provisional reposition');
  assert.deepEqual((await snapshotOf(win)).room.architecturalElements[2], placed.room.architecturalElements[2]);
  await click(win, '#saveElement');
  await until(async () => (await snapshotOf(win)).elements[2].xMm !== standalone.xMm, 'confirmed reposition');
  await click(win, '#undo');
  await until(async () => (await snapshotOf(win)).elements[2].xMm === standalone.xMm, 'undo reposition');
  await click(win, '#redo');
  await until(async () => (await snapshotOf(win)).elements[2].xMm !== standalone.xMm, 'redo reposition');

  const beforeNavigation = (await snapshotOf(win)).room;
  await click(win, '#zoomIn');
  await click(win, '[data-pan="right"]');
  await click(win, '[data-mode="manual"]');
  await click(win, '[data-mode="drawing"]');
  assert.deepEqual((await snapshotOf(win)).room, beforeNavigation);
  await click(win, '#wallList button');
  await click(win, '#deleteWall');
  await until(() => run(win, () => document.querySelector('dialog').open), 'attachment resolution dialog');
  assert.match(await read(win, '#confirmDescription'), /Entry door/);
  await click(win, '#confirmAction');
  await checkText(win, '#wallCount', '3');
  const removed = await snapshotOf(win);
  assert.equal(removed.elements[3].wallId, null);
  assert.ok(removed.elements[3].validation.errors.length);
  await click(win, '#undo');
  await checkText(win, '#wallCount', '4');
  await click(win, '#elementList li:nth-child(4) button');
  await click(win, '#deleteElement');
  await click(win, '#confirmAction');
  await elementCount(win, 6);
  await click(win, '#undo');
  await elementCount(win, 7);
  assert.deepEqual((await snapshotOf(win)).totals, original.totals);
}


const elevationOf = (win, id) => run(win, id => {
  const path = document.querySelector('[data-elevation-element="' + id + '"] .elevation-shape');
  if (!path) return null;
  const box = path.getBBox();
  return { x: box.x, y: box.y, width: box.width, height: box.height };
}, id);

function elevationPointer(win, name, x, y, id, button = 0) {
  return run(win, (kind, dx, dy, element, button) => {
    const canvas = document.getElementById('elevationCanvas'), rect = canvas.getBoundingClientRect();
    const target = element ? canvas.querySelector('[data-elevation-element="' + element + '"] .elevation-shape') : canvas;
    target.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, pointerId: 29,
      clientX: rect.left + dx, clientY: rect.top + dy, button, pointerType: 'mouse' }));
  }, name, x, y, id, button);
}

async function verifyElevations(win, references) {
  // The previous scenario left the seven Phase 7.4 reference elements in place.
  await click(win, '[data-mode="drawing"]');
  await click(win, '#openElements');
  await click(win, '[data-element-tool="projection"]');
  await clickAt(win, await wallPoint(win, 1, 0.24));
  await until(() => editorOpen(win), 'projection editor');
  for (const [key, value] of Object.entries({ width: '2 ft', depth: '8 in', height: '5 ft', offset: '2 ft' })) {
    await elementField(win, key, value);
  }
  await click(win, '#saveElement');
  await elementCount(win, 8);
  const initial = await snapshotOf(win);
  references.set('C', initial);
  const [a, b, c, d] = initial.walls.map(wall => wall.id);
  const corner = initial.elements.find(item => item.type === 'corner-pillar');
  const standalone = initial.elements.find(item => item.type === 'standalone-pillar');
  const door = initial.elements.find(item => item.type === 'door');
  const window = initial.elements.find(item => item.type === 'window');
  const projection = initial.elements.find(item => item.type === 'projection');
  await click(win, '#wallList button');
  await click(win, '#viewElevation');
  await checkText(win, '#elevationTitle', 'A · Wall A');

  async function showWall(id, title, types) {
    await change(win, '#elevationWall', id);
    await checkText(win, '#elevationTitle', title);
    const result = await run(win, () => [...document.querySelectorAll('#elevationGeometry [data-elevation-element]')]
      .map(node => node.classList[1]));
    assert.deepEqual(result, types);
    assert.equal(await run(win, () => document.querySelector('[data-mini-wall][aria-pressed="true"]').dataset.miniWall), id);
  }
  await showWall(a, 'A · Wall A', ['corner-pillar', 'door', 'niche']);
  assert.notEqual(await elevationOf(win, door.id), null);
  await click(win, '#nextWall');
  await showWall(b, 'B · Wall B', ['wall-pillar', 'projection']);
  const projectionRect = await elevationOf(win, projection.id);
  // Chromium returns SVG bounding boxes with single-precision rounding.
  assert.ok(Math.abs(projectionRect.width / projectionRect.height - 2 / 5) < 1e-6);
  await showWall(d, 'D · Wall D', ['corner-pillar', 'beam']);
  const cornerInD = await elevationOf(win, corner.id);
  assert.ok(Math.abs(cornerInD.width / cornerInD.height - 1.5 / 10) < 1e-6);
  await key(win, '[data-mini-wall="' + c + '"]', 'Enter');
  await showWall(c, 'C · Wall C', ['window']);
  await key(win, '[data-elevation-element="' + window.id + '"]', 'Enter');
  assert.match(await read(win, '#elementFaceHint'), /sill 3 ft.*top 7 ft/);
  assert.equal(await run(win, id => document.querySelector('[data-list-element="' + id + '"]').getAttribute('aria-pressed'), window.id), 'true');

  const oldWindow = await elevationOf(win, window.id);
  await elementField(win, 'width', '4 ft 6 in');
  await until(() => run(win, () => !!document.querySelector('#elevationPreview .ghost.window')), 'numeric elevation preview');
  assert.deepEqual(await elevationOf(win, window.id), oldWindow);
  await click(win, '#saveElement');
  await until(() => run(win, id => {
    const opening = document.querySelector('[data-elevation-element="' + id + '"] .elevation-shape').getBBox().width;
    const wall = document.querySelector('.elevation-wall').getBBox().width;
    return Math.abs(14 * opening / wall - 4.5) < 1e-6;
  }, window.id), 'window resized in elevation');
  const resized = await snapshotOf(win);
  await click(win, '#drawingFromElevation');
  const widthInPlan = await run(win, id => {
    const opening = document.querySelector('[data-element-id="' + id + '"] .opening-hit');
    const wall = document.querySelectorAll('.wall-hit')[2];
    const length = line => Math.hypot(line.x2.baseVal.value - line.x1.baseVal.value, line.y2.baseVal.value - line.y1.baseVal.value);
    return 14 * length(opening) / length(wall);
  }, window.id);
  assert.ok(Math.abs(widthInPlan - 4.5) < 1e-6);
  await click(win, '#openElevation');
  await checkText(win, '#elevationTitle', 'C · Wall C');

  async function dragWindow(dx, dy) {
    const box = await elevationOf(win, window.id);
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await elevationPointer(win, 'pointerdown', x, y, window.id);
    await elevationPointer(win, 'pointermove', x + dx, y + dy);
    await elevationPointer(win, 'pointerup', x + dx, y + dy);
    await until(() => run(win, () => !document.getElementById('elevationDraftActions').hidden), 'pending elevation movement');
  }
  await dragWindow(30, -18);
  assert.deepEqual((await snapshotOf(win)).room, resized.room);
  await key(win, '#elevationCanvas', 'Escape');
  assert.equal(await run(win, () => document.getElementById('elevationDraftActions').hidden), true);
  assert.deepEqual((await snapshotOf(win)).room, resized.room);

  await dragWindow(-145, 0);
  await until(() => run(win, () => !!document.querySelector('#elevationPreview .ghost.unresolved') &&
    document.getElementById('elevationConfirm').disabled), 'invalid drag rejects confirmation');
  assert.deepEqual((await snapshotOf(win)).room, resized.room);
  await click(win, '#elevationCancel');
  await dragWindow(32, -18);
  await click(win, '#elevationConfirm');
  await until(async () => (await snapshotOf(win)).elements.find(item => item.id === window.id).bottomMm !== window.bottomMm, 'confirmed window movement');
  const moved = await snapshotOf(win);
  assert.notEqual(moved.elements.find(item => item.id === window.id).offsetMm, window.offsetMm);
  await click(win, '#manualFromElevation');
  await click(win, '#undo');
  await until(async () => (await snapshotOf(win)).revision > moved.revision, 'undo movement in manual mode');
  assert.deepEqual((await snapshotOf(win)).room, resized.room);
  await click(win, '#openElevation');
  await click(win, '#elevationRedo');
  await until(async () => (await snapshotOf(win)).elements.find(item => item.id === window.id).bottomMm !== window.bottomMm, 'redo movement in elevation');
  assert.deepEqual((await snapshotOf(win)).room, moved.room);

  await run(win, id => document.querySelector('[data-list-element="' + id + '"]').click(), standalone.id);
  const faces = await run(win, () => [...document.querySelectorAll('#elementSurfaces [data-surface-id]')].map(node => node.dataset.surfaceId));
  assert.equal(new Set(faces).size, 4);
  assert.equal(await run(win, () => document.getElementById('faceInspection').hidden), false);
  assert.equal(await elevationOf(win, standalone.id), null);
  await click(win, '#elementSurfaces li:first-child input');
  await until(async () => (await snapshotOf(win)).elevations.faces[standalone.id][0].included === false, 'face inclusion toggled');
  await click(win, '#elevationUndo');
  await until(async () => (await snapshotOf(win)).elevations.faces[standalone.id][0].included === true, 'face coverage undo');
  assert.deepEqual((await snapshotOf(win)).elevations.faces[standalone.id].map(face => face.id), faces);

  await showWall(b, 'B · Wall B', ['wall-pillar', 'projection']);
  await key(win, '[data-elevation-element="' + projection.id + '"]', 'Enter');
  assert.equal(await run(win, () => document.querySelector('#elementSurfaces [data-surface-state="concealed"] input').disabled), true);
  await click(win, '#wallSurface input');
  await until(async () => (await snapshotOf(win)).elevations.walls[b].surface.included === false, 'original wall coverage toggled');
  await click(win, '#elevationUndo');
  await until(async () => (await snapshotOf(win)).elevations.walls[b].surface.included === true, 'original wall coverage undo');
  await click(win, '#elevationCoverage');
  assert.equal(await run(win, () => document.getElementById('elevationLegend').hidden), false);
  await click(win, '#elevationDimensions');
  assert.equal(await run(win, () => document.getElementById('elevationAnnotations').childElementCount), 0);
  await click(win, '#elevationDimensions');
  const navigated = await snapshotOf(win);
  await click(win, '#elevationZoomIn');
  const zoomed = await elevationOf(win, projection.id);
  await click(win, '#elevationPan');
  await elevationPointer(win, 'pointerdown', 120, 180);
  await elevationPointer(win, 'pointermove', 150, 195);
  await elevationPointer(win, 'pointerup', 150, 195);
  assert.ok((await elevationOf(win, projection.id)).x > zoomed.x);
  await click(win, '#elevationPan');
  await click(win, '#elevationFit');
  assert.deepEqual((await snapshotOf(win)).room, navigated.room);

  await change(win, '#elevationUnit', 'cm');
  await until(async () => (await snapshotOf(win)).room.measurementUnit === 'cm', 'metric elevation units');
  assert.deepEqual((await snapshotOf(win)).room.architecturalElements, navigated.room.architecturalElements);
  await change(win, '#elevationUnit', 'ft');
  await until(async () => (await snapshotOf(win)).room.measurementUnit === 'ft', 'restore feet');

  await showWall(a, 'A · Wall A', ['corner-pillar', 'door', 'niche']);
  await fill(win, '#editEndHeight', '5 ft');
  await click(win, '#wallEditor button[type="submit"]');
  await until(() => run(win, id => document.querySelector('[data-elevation-element="' + id + '"]').classList.contains('unresolved'), door.id),
    'wall height change revalidates its opening');
  await click(win, '#elevationUndo');
  await until(() => run(win, id => !document.querySelector('[data-elevation-element="' + id + '"]').classList.contains('unresolved'), door.id),
    'undo wall height restores opening');

  const initialTheme = nativeTheme.themeSource;
  try {
    nativeTheme.themeSource = 'light';
    await until(() => run(win, () => getComputedStyle(document.getElementById('elevationViewport')).backgroundColor === 'rgb(243, 247, 253)'), 'light elevation');
    nativeTheme.themeSource = 'dark';
    await until(() => run(win, () => getComputedStyle(document.getElementById('elevationViewport')).backgroundColor === 'rgb(17, 27, 44)'), 'dark elevation');
  } finally { nativeTheme.themeSource = initialTheme; }

  const oldBounds = win.getBounds();
  win.setSize(500, 650);
  await until(() => run(win, () => innerWidth < 650 && document.documentElement.scrollWidth <= innerWidth &&
    document.getElementById('elevationCanvas').getBoundingClientRect().width > 300), 'compact elevation layout');
  win.setBounds(oldBounds);
  assert.deepEqual((await snapshotOf(win)).totals, initial.totals);
  await click(win, '#drawingFromElevation');
}


async function verifyNetSurfaces(win) {
  await click(win, '[data-mode="manual"]');
  await resetDrawingRoom(win);
  await until(() => run(win, () => document.getElementById('netSurfacePanel').dataset.calculationStatus === 'provisional'), 'open-room coverage status');
  await fill(win, '#wallpaperPrice', '100');
  await checkText(win, '#wallpaperCostTotal', '—');
  await checkText(win, '#wallpaperCostStatus', 'A complete coverage calculation is needed for a cost estimate.');
  for (const [i, [length, direction]] of [['14 ft', 'ArrowRight'], ['12 ft', 'ArrowDown'],
    ['14 ft', 'ArrowLeft'], ['12 ft', 'ArrowUp']].entries()) {
    await addWithKey(win, length, direction, i + 1);
  }
  await checkText(win, '#netSelectedArea', '520 sq ft');
  await checkText(win, '#wallpaperCostTotal', '₹52,000');
  await fill(win, '#wallpaperPrice', '-2');
  await checkText(win, '#wallpaperCostTotal', '—');
  assert.equal(await run(win, () => document.getElementById('wallpaperPrice').getAttribute('aria-invalid')), 'true');
  await fill(win, '#wallpaperPrice', '0');
  await checkText(win, '#wallpaperCostTotal', '₹0');
  await fill(win, '#wallpaperPrice', '80.51');
  await checkText(win, '#wallpaperCostTotal', '₹41,865.20');
  await fill(win, '#wallpaperPrice', '100');
  await click(win, '#openElements');
  await click(win, '[data-element-tool="door"]');
  await clickAt(win, await wallPoint(win, 0, 0.7));
  await until(() => editorOpen(win), 'coverage reference door editor');
  await elementField(win, 'offset', '8 ft');
  await elementField(win, 'width', '3 ft');
  await elementField(win, 'height', '7 ft');
  await checkText(win, '#netSelectedArea', '520 sq ft');
  await click(win, '#saveElement');
  await checkText(win, '#netSelectedArea', '499 sq ft');
  await checkText(win, '#wallpaperCostTotal', '₹49,900');

  await click(win, '[data-element-tool="pillar"]');
  await change(win, '#elementSubtype', 'wall-pillar');
  await clickAt(win, await wallPoint(win, 1, 0.53));
  await until(() => editorOpen(win), 'coverage reference pillar editor');
  for (const [field, value] of Object.entries({ offset: '4 ft', width: '2 ft', depth: '1 ft', height: '10 ft' })) {
    await elementField(win, field, value);
  }
  await click(win, '#saveElement');
  await checkText(win, '#netSelectedArea', '519 sq ft');
  await checkText(win, '#wallpaperCostTotal', '₹51,900');
  const snapshot = await snapshotOf(win);
  const [a, b] = snapshot.walls.map(wall => wall.id);
  const pillar = snapshot.netSurfaces.elements[1];
  assert.match(await read(win, '#surfaceSummary'), /Door openings21 sq ft.*Concealed wall20 sq ft/);
  assert.match(await read(win, '#surfaceElementRows'), /Front face · Included.*2 ft × 10 ft = 20 sq ft/);

  await click(win, '#surfaceWallDetails > summary');
  await click(win, '[data-report-key="wall:' + b + '"] > summary');
  await click(win, '[data-report-wall="' + b + '"]');
  await checkText(win, '#elevationTitle', 'B · Wall B');
  if (!await run(win, () => document.getElementById('elevationCoverage').checked)) await click(win, '#elevationCoverage');
  assert.equal(await run(win, () => document.querySelectorAll('.coverage-region.concealed').length), 1);
  assert.equal(await run(win, () => document.querySelector('.coverage-wall-fill').getAttribute('fill-rule')), 'evenodd');
  await key(win, '[data-elevation-element="' + pillar.id + '"]', 'Enter');
  await click(win, '[data-surface-id="element:' + pillar.id + ':left"] input');
  await checkText(win, '#netSelectedArea', '509 sq ft');
  await checkText(win, '#wallpaperCostTotal', '₹50,900');
  await click(win, '#elevationUndo');
  await checkText(win, '#wallpaperCostTotal', '₹51,900');
  await click(win, '#elevationRedo');
  await checkText(win, '#wallpaperCostTotal', '₹50,900');
  const baseline = (await snapshotOf(win)).netSurfaces;
  await change(win, '#surfaceAreaUnit', 'in');
  await checkText(win, '#netSelectedArea', '73296 sq in');
  await checkText(win, '#wallpaperCostArea', '509 sq ft');
  await checkText(win, '#wallpaperCostTotal', '₹50,900');
  await change(win, '#elevationUnit', 'cm');
  await until(async () => (await snapshotOf(win)).room.measurementUnit === 'cm', 'metric room units');
  await checkText(win, '#wallpaperCostTotal', '₹50,900');
  await change(win, '#elevationUnit', 'ft');
  await until(async () => (await snapshotOf(win)).room.measurementUnit === 'ft', 'restore room units');
  await change(win, '#surfaceAreaUnit', 'auto');
  await click(win, '#elevationZoomIn');
  await click(win, '#elevationFit');
  assert.deepEqual((await snapshotOf(win)).netSurfaces, baseline);
  await change(win, '#elevationWall', a);
  await checkText(win, '#elevationTitle', 'A · Wall A');
  assert.equal(await run(win, () => document.querySelectorAll('.coverage-region.door').length), 1);
  await fill(win, '#editEndHeight', '5 ft');
  await click(win, '#wallEditor button[type="submit"]');
  await until(() => run(win, () => document.getElementById('netSurfacePanel').dataset.calculationStatus === 'unresolved'), 'unresolved invalid opening');
  assert.equal((await snapshotOf(win)).netSurfaces.finalSelectedMm2, null);
  await checkText(win, '#previousNetArea', 'Last complete calculation · 509 sq ft');
  await checkText(win, '#wallpaperCostTotal', '—');
  await click(win, '#elevationUndo');
  await checkText(win, '#netSelectedArea', '509 sq ft');
  await checkText(win, '#wallpaperCostTotal', '₹50,900');
  await until(() => run(win, () => document.getElementById('previousNetArea').hidden), 'hide previous amount after undo');
  await click(win, '#drawingFromElevation');
  assert.deepEqual((await snapshotOf(win)).netSurfaces, baseline);
}


const raster = (win, mime) => run(win, async type => {
  const canvas = document.createElement('canvas');
  canvas.width = 1400; canvas.height = 1200;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, 1400, 1200);
  context.strokeStyle = '#000';
  context.strokeRect(.5, .5, 1399, 1199);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, type));
  return [...new Uint8Array(await blob.arrayBuffer())];
}, mime);

const referenceEvent = (win, kind, name, mime, data) => run(win, (kind, name, mime, bytes) => {
  const target = document.getElementById('floorPlan');
  const transfer = new DataTransfer();
  transfer.items.add(new File([Uint8Array.from(bytes)], name, { type: mime }));
  const event = kind === 'paste' ? new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }) :
    new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer });
  target.dispatchEvent(event);
}, kind, name, mime, data);

const imageVisible = win => run(win, () => {
  const image = document.getElementById('planReferenceImage');
  return image.getAttribute('visibility') === 'visible' && image.getAttribute('href')?.startsWith('blob:');
});

const imagePoint = (win, x, y) => run(win, (x, y) => {
  const image = document.getElementById('planReferenceImage');
  const transform = image.transform.baseVal.consolidate().matrix;
  const p = new DOMPoint(x, y).matrixTransform(transform);
  return [p.x, p.y];
}, x, y);

async function verifyReferenceTracing(win) {
  await click(win, '[data-mode="manual"]');
  await resetDrawingRoom(win);
  await click(win, '[data-mode="drawing"]');
  await click(win, '#referenceControls > summary');
  const png = await raster(win, 'image/png');

  const file = path.join(profile, 'synthetic-plan.png');
  writeFileSync(file, Buffer.from(png));
  const originalDialog = dialog.showOpenDialog;
  let usedDialog = false;
  dialog.showOpenDialog = async (_window, options) => {
    usedDialog = true;
    assert.ok(options.filters[0].extensions.includes('bmp'));
    return { canceled: false, filePaths: [file] };
  };
  try {
    await click(win, '#importReference');
    await until(() => imageVisible(win), 'reference loaded from native dialog path');
  } finally { dialog.showOpenDialog = originalDialog; }
  assert.equal(usedDialog, true);
  const initial = await snapshotOf(win);
  assert.equal(initial.reference.width, 1400);
  assert.equal(initial.reference.height, 1200);

  const bad = png.slice(0, 33).concat([0, 0, 0, 0, 73, 69, 78, 68, 0, 0, 0, 0]);
  await referenceEvent(win, 'drop', 'damaged.png', 'image/png', bad);
  await until(async () => (await read(win, '#referenceStatus')).includes('could not decode'), 'malformed raster rejected after decoding');
  assert.equal((await snapshotOf(win)).reference.id, initial.reference.id);
  await referenceEvent(win, 'paste', 'pasted.png', 'image/png', png);
  await until(async () => (await snapshotOf(win)).reference.name === 'pasted.png', 'clipboard image import');
  await until(() => imageVisible(win), 'pasted image visible');
  const webp = await raster(win, 'image/webp');
  await referenceEvent(win, 'drop', 'trace.webp', 'image/webp', webp);
  await until(async () => (await snapshotOf(win)).reference.name === 'trace.webp', 'dropped WebP import');
  const bmp = Buffer.alloc(54 + 12, 0);
  bmp.write('BM');
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeUInt32LE(2, 18);
  bmp.writeUInt32LE(1, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  bmp.fill(160, 54);
  await referenceEvent(win, 'drop', 'trace.bmp', 'image/bmp', [...bmp]);
  await until(async () => (await snapshotOf(win)).reference.name === 'trace.bmp', 'dropped BMP import');
  const jpeg = await raster(win, 'image/jpeg');
  await referenceEvent(win, 'drop', 'trace.jpg', 'image/jpeg', jpeg);
  await until(async () => (await snapshotOf(win)).reference.name === 'trace.jpg', 'dropped JPEG import');
  await until(() => imageVisible(win), 'dropped image visible');

  await click(win, '[data-tool="rectangle"]');
  await drag(win, await imagePoint(win, 30, 30), await imagePoint(win, 1370, 1160));
  await until(() => run(win, () => !document.getElementById('exactDrawing').hidden), 'trace preview');
  await checkText(win, '#drawingStatus', 'Uncalibrated reference · Enter exact dimensions.');
  assert.equal(await run(win, () => document.querySelectorAll('#planSketch .dimension').length), 0);
  await click(win, '#confirmDrawing');
  await until(async () => (await read(win, '#drawingStatus')).includes('Calibrate the reference'), 'uncalibrated confirmation rejected');
  assert.equal((await snapshotOf(win)).walls.length, 0);
  await key(win, '#floorPlan', 'Escape');

  async function measure(button, known, left = [20, 20], right = [1380, 20]) {
    await click(win, button);
    await clickAt(win, await imagePoint(win, ...left));
    await clickAt(win, await imagePoint(win, ...right));
    await until(() => run(win, () => !document.getElementById('referenceMeasureForm').hidden), 'reference measurement form');
    await fill(win, '#referenceDistance', known);
    await click(win, '#acceptReferenceMeasure');
  }
  await measure('#calibrateReference', '13.6 ft');
  await until(async () => (await snapshotOf(win)).reference.locked === true, 'calibrated reference locked');
  assert.match(await read(win, '#referenceScale'), /Calibrated · .*mm\/px/);
  assert.equal(await run(win, () => document.querySelectorAll('#planReferenceMarkers circle').length), 2);
  await measure('#verifyReference', '18 ft');
  await until(async () => (await read(win, '#referenceStatus')).includes('Scale differs here'), 'inconsistent verification warning');
  await key(win, '#floorPlan', 'Escape');

  await click(win, '[data-tool="rectangle"]');
  await drag(win, await imagePoint(win, 15, 15), await imagePoint(win, 1385, 1185));
  await until(() => run(win, () => !document.getElementById('exactDrawing').hidden), 'calibrated trace preview');
  await fill(win, '#exactWidth', '14 ft');
  await fill(win, '#exactLength', '12 ft');
  await click(win, '#confirmDrawing');
  await checkText(win, '#floorArea', '168 sq ft');
  await checkText(win, '#wallCount', '4');
  const rectangle = await snapshotOf(win);
  assert.equal(rectangle.totals.perimeter, '52 ft');
  assert.equal(rectangle.totals.gross, '520 sq ft');
  assert.ok(Math.abs(rectangle.reference.calibration.millimetres - 4145.28) < 1e-6);

  await measure('#calibrateReference', '15 ft');
  await until(() => run(win, () => document.getElementById('confirmDialog').open), 'recalibration warning with traced walls');
  await click(win, '#confirmDialog button[value="cancel"]');
  assert.deepEqual((await snapshotOf(win)).room, rectangle.room);
  assert.equal((await snapshotOf(win)).reference.scale, rectangle.reference.scale);
  await key(win, '#floorPlan', 'Escape');

  await click(win, '#openElements');
  await click(win, '[data-element-tool="door"]');
  await clickAt(win, await wallPoint(win, 0, .68));
  await until(() => editorOpen(win), 'traced door editor');
  await click(win, '#saveElement');
  await until(async () => (await read(win, '#elementValidation')).includes('physical measurements'), 'requires physical door dimensions');
  for (const [field, value] of Object.entries({ width: '3 ft', height: '7 ft', base: '0', offset: '8 ft' })) await elementField(win, field, value);
  await click(win, '#saveElement');
  await elementCount(win, 1);
  await click(win, '[data-element-tool="window"]');
  await clickAt(win, await wallPoint(win, 2, .4));
  await until(() => editorOpen(win), 'traced window editor');
  for (const [field, value] of Object.entries({ width: '5 ft', height: '4 ft', base: '3 ft', offset: '2 ft' })) await elementField(win, field, value);
  await click(win, '#saveElement');
  await elementCount(win, 2);
  await checkText(win, '#netSelectedArea', '479 sq ft');
  await fill(win, '#wallpaperPrice', '100');
  await checkText(win, '#wallpaperCostTotal', '₹47,900');
  const completed = await snapshotOf(win);

  const projected = await wallPoint(win, 0, 0);
  const refBefore = await imagePoint(win, 15, 15);
  assert.ok(Math.hypot(projected[0] - refBefore[0], projected[1] - refBefore[1]) < 2);
  await click(win, '#zoomIn');
  await click(win, '[data-pan="right"]');
  const movedRef = await imagePoint(win, 15, 15), movedWall = await wallPoint(win, 0, 0);
  assert.ok(Math.hypot(movedRef[0] - movedWall[0], movedRef[1] - movedWall[1]) < 2.5);
  const originalBounds = win.getBounds();
  const viewportWidth = () => run(win, () => document.getElementById('floorPlan').getBoundingClientRect().width);
  const beforeResize = await viewportWidth();
  win.setSize(originalBounds.width - 100, originalBounds.height - 40);
  await until(async () => await viewportWidth() !== beforeResize, 'resized tracing viewport');
  const resizedRef = await imagePoint(win, 15, 15), resizedWall = await wallPoint(win, 0, 0);
  assert.ok(Math.hypot(resizedRef[0] - resizedWall[0], resizedRef[1] - resizedWall[1]) < 2.5);
  win.setBounds(originalBounds);
  await until(async () => await viewportWidth() === beforeResize, 'restored tracing viewport');
  await change(win, '#roomUnit', 'mm');
  await until(async () => (await snapshotOf(win)).room.measurementUnit === 'mm', 'tracing display changed to millimetres');
  await checkText(win, '#wallpaperCostTotal', '₹47,900');
  assert.deepEqual((await snapshotOf(win)).reference, completed.reference);
  await change(win, '#roomUnit', 'ft');
  await until(async () => (await snapshotOf(win)).room.measurementUnit === 'ft', 'restored tracing display to feet');
  const beforeAppearance = (await snapshotOf(win)).revision;
  await click(win, '[data-mode="manual"]');
  assert.equal(await imageVisible(win), false);
  await click(win, '#openElevation');
  await checkText(win, '#wallpaperCostTotal', '₹47,900');
  await click(win, '#drawingFromElevation');
  assert.equal(await imageVisible(win), true);
  await click(win, '#referenceVisible');
  await until(async () => !await imageVisible(win), 'reference hidden');
  assert.equal((await snapshotOf(win)).revision, beforeAppearance);
  await click(win, '#referenceVisible');
  await until(() => imageVisible(win), 'reference shown');
  await click(win, '#referenceLocked');
  await until(async () => !(await snapshotOf(win)).reference.locked, 'unlock calibrated reference');
  await click(win, '#moveReference');
  const imageCenter = await imagePoint(win, 700, 600);
  await drag(win, imageCenter, [imageCenter[0] + 30, imageCenter[1] + 18]);
  await until(async () => (await snapshotOf(win)).reference.x !== completed.reference.x, 'reference drag');
  await click(win, '#undo');
  await until(async () => (await snapshotOf(win)).reference.x === completed.reference.x, 'undo reference position');
  await fill(win, '#referenceRotation', '30');
  await click(win, '#rotateReference');
  await until(async () => (await snapshotOf(win)).reference.rotation === 30, 'reference rotated');
  await click(win, '#removeReference');
  await until(async () => (await snapshotOf(win)).reference === null, 'reference removed');
  assert.deepEqual((await snapshotOf(win)).room, completed.room);
  await checkText(win, '#wallpaperCostTotal', '₹47,900');
  await click(win, '#undo');
  await until(() => imageVisible(win), 'undo restored the rotated reference');
  await click(win, '#redo');
  await until(async () => (await snapshotOf(win)).reference === null, 'redo restored removal');
  return file;
}

async function verifyProjects(win, pet, referenceFile) {
  const original = path.join(profile, 'Studio बैठक.deskroom');
  const portable = path.join(profile, 'Portable plan.deskroom');
  const planPNG = path.join(profile, 'floor plan.png');
  const noReferencePNG = path.join(profile, 'no reference.png');
  const landscapePDF = path.join(profile, 'room report.pdf');
  const portraitPDF = path.join(profile, 'draft report.pdf');
  let saveTarget = original.replace(/\.deskroom$/, ''), openTarget = original, response = 1;
  let reportMarkup = '';
  const inspectReport = (_event, window) => window.webContents.on('did-finish-load', () => {
    const url = window.webContents.getURL();
    if (url.endsWith('/report.html')) reportMarkup = readFileSync(fileURLToPath(url), 'utf8');
  });
  const open = dialog.showOpenDialog, save = dialog.showSaveDialog, ask = dialog.showMessageBox;
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: saveTarget });
  dialog.showOpenDialog = async (_window, options) => ({ canceled: false,
    filePaths: [options.properties.includes('openDirectory') ? profile : openTarget] });
  dialog.showMessageBox = async () => ({ response });
  app.on('browser-window-created', inspectReport);
  async function action(win, name) { await click(win, '[data-project-action="' + name + '"]'); }
  async function exportFile(win, format, target, options = {}) {
    saveTarget = target;
    await action(win, 'export');
    await change(win, '#projectExportFormat', format);
    await run(win, entries => {
      for (const [key, value] of Object.entries(entries)) {
        const input = document.querySelector('[data-export-option="' + key + '"]');
        if (input.type === 'checkbox') input.checked = value;
        else input.value = value;
      }
    }, options);
    await click(win, '#projectExportSubmit');
    await until(async () => {
      const notice = await read(win, '#actionNotice');
      if (await run(win, () => document.getElementById('actionNotice').classList.contains('error'))) throw new Error(notice);
      return notice.startsWith('Saved ') || notice.includes('exported to ');
    }, 'native output ' + format);
  }
  function imageStats(file) {
    const image = nativeImage.createFromPath(file);
    assert.deepEqual(image.getSize(), { width: 2400, height: 1600 });
    return image.toBitmap();
  }

  try {
    await action(win, 'details');
    await fill(win, '#projectNameInput', 'Studio <&> बैठक');
    await fill(win, '#projectNotes', 'Portable measurement check');
    await click(win, '#projectDetailsSubmit');
    await checkText(win, '#projectTitle', 'Studio <&> बैठक');
    await checkText(win, '#projectState', 'Unsaved changes');
    await key(win, '#wallpaperPrice', 's', { ctrlKey: true });
    await checkText(win, '#projectState', 'Saved');
    assert.ok(existsSync(original));
    const source = (await snapshotOf(win)).room;

    // Exercise native window close, then reopen the saved project using the pet entry point.
    win.close();
    await until(() => win.isDestroyed(), 'closed clean Room Planner');
    await click(pet, '#btnRoomPlanner');
    win = await until(() => windowFor('roomPlanner.html'), 'reopened Room Planner');
    await checkText(win, '#projectState', 'Saved');
    await action(win, 'open');
    await until(async () => (await snapshotOf(win)).revision === 0 && (await snapshotOf(win)).project.file === original, 'project reopened');
    assert.deepEqual((await snapshotOf(win)).room, source);
    await checkText(win, '#perimeter', '52 ft');
    await checkText(win, '#floorArea', '168 sq ft');
    await checkText(win, '#grossArea', '520 sq ft');
    await checkText(win, '#netSelectedArea', '479 sq ft');
    await checkText(win, '#wallpaperCostTotal', '₹47,900');

    await click(win, '[data-mode="drawing"]');
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [referenceFile] });
    try {
      await click(win, '#importReference');
      await until(() => imageVisible(win), 'external image selected for portable project');
    } finally {
      dialog.showOpenDialog = async (_window, options) => ({ canceled: false,
        filePaths: [options.properties.includes('openDirectory') ? profile : openTarget] });
    }
    // Use the same two-point calibration operation as the reference tracing workspace.
    const unscaled = (await snapshotOf(win)).reference;
    const calibrated = await run(win, async id => pup.roomPlanner('reference-calibrate', {
      id, first: { x: 15, y: 15 }, second: { x: 1375, y: 15 }, distance: '14 ft', confirmed: true,
    }), unscaled.id);
    assert.equal(calibrated.ok, true);
    saveTarget = portable;
    await key(win, '#wallLength', 'S', { ctrlKey: true, shiftKey: true });
    await until(async () => (await snapshotOf(win)).project.file === portable, 'portable Save As');
    assert.notEqual(JSON.parse(readFileSync(original, 'utf8')).project.id, JSON.parse(readFileSync(portable, 'utf8')).project.id);
    assert.equal(JSON.parse(readFileSync(original, 'utf8')).reference, null);
    unlinkSync(referenceFile);
    await action(win, 'new');
    await checkText(win, '#projectState', 'New project');
    openTarget = portable;
    await action(win, 'open');
    await checkText(win, '#wallpaperCostTotal', '₹47,900');
    await until(() => imageVisible(win), 'embedded image restored without its original file');
    const reopened = await snapshotOf(win);
    assert.deepEqual(reopened.reference, calibrated.data.reference);
    assert.deepEqual(reopened.room, source);
    assert.equal(reopened.canUndo, false);
    await click(win, '#zoomIn');
    await click(win, '[data-pan="right"]');
    await checkText(win, '#projectState', 'Saved');

    await exportFile(win, 'plan', planPNG, { reference: true, coverage: true, grid: false });
    await exportFile(win, 'plan', noReferencePNG, { reference: false, coverage: true, grid: false });
    const colored = imageStats(planPNG), plain = imageStats(noReferencePNG);
    assert.notDeepEqual(colored, plain, 'embedded image contributes to the export');
    // Included wall strokes have known PNG colors; their shared bounds verify equal X/Y scale.
    let minX = 2400, maxX = -1, minY = 1600, maxY = -1;
    for (let y = 0; y < 1600; y++) for (let x = 0; x < 2400; x++) {
      const i = (y * 2400 + x) * 4;
      if (plain[i] !== 87 || plain[i + 1] !== 115 || plain[i + 2] !== 18) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    assert.ok(Math.abs((maxX - minX) / (maxY - minY) - 14 / 12) < .02);

    await exportFile(win, 'pdf', landscapePDF, { orientation: 'landscape', wallElevations: true, reference: true });
    const report = readFileSync(landscapePDF).toString('latin1');
    assert.match(report, /^%PDF-/);
    assert.match(report, /\/MediaBox \[0 0 84\d(?:\.\d+)? 59\d/);
    assert.ok((report.match(/\/Type \/Page\b/g) ?? []).length > 1);
    for (const text of ['52 ft', '168 sq ft', '520 sq ft', '479 sq ft', '₹47,900.00',
      'Studio &lt;&amp;&gt; बैठक', 'Portable measurement check', 'Wall surface breakdown', 'Wallpaper coverage breakdown', 'Architectural elements']) {
      assert.ok(reportMarkup.includes(text), text);
    }
    assert.match(reportMarkup, /data:image\/png;base64/);
    assert.doesNotMatch(reportMarkup, /data-vertex=|wall-hit.*draft-line/);

    await exportFile(win, 'elevations', null, { elevationScope: 'all' });
    const folders = readdirSync(profile).filter(name => name.includes('-elevations-'));
    assert.equal(folders.length, 1);
    const elevations = readdirSync(path.join(profile, folders[0]));
    assert.deepEqual(elevations.map(name => name.slice(0, 6)), ['wall-A', 'wall-B', 'wall-C', 'wall-D']);
    elevations.forEach(name => imageStats(path.join(profile, folders[0], name)));

    await change(win, '#roomUnit', 'mm');
    await checkText(win, '#projectState', 'Unsaved changes');
    await checkText(win, '#wallpaperCostTotal', '₹47,900');
    await key(win, '#fitView', 'z', { ctrlKey: true });
    await checkText(win, '#projectState', 'Saved');
    await key(win, '#fitView', 'y', { ctrlKey: true });
    await checkText(win, '#projectState', 'Unsaved changes');
    response = 2;
    win.close();
    await delay(100);
    assert.equal(win.isDestroyed(), false);
    await checkText(win, '#wallpaperCostTotal', '₹47,900');

    await click(win, '[data-mode="manual"]');
    await resetDrawingRoom(win);
    await addWithKey(win, '10 ft', 'ArrowRight', 1);
    await exportFile(win, 'pdf', portraitPDF, { orientation: 'portrait', wallElevations: false, reference: false });
    assert.match(readFileSync(portraitPDF).toString('latin1'), /\/MediaBox \[0 0 59\d(?:\.\d+)? 84\d/);
    assert.match(reportMarkup, /Pending complete coverage/);
    assert.doesNotMatch(reportMarkup, /₹47,900/);
    const review = process.env.DESKPUP_PROJECT_TEST_OUTPUT;
    if (review) {
      mkdirSync(review, { recursive: true });
      for (const [source, label] of [
        [original, 'reference-room.deskroom'], [portable, 'calibrated-reference-room.deskroom'],
        [landscapePDF, 'reference-room-report.pdf'], [portraitPDF, 'unfinished-room-report.pdf'],
        [planPNG, 'reference-floor-plan.png'], [noReferencePNG, 'floor-plan.png'],
        ...elevations.map(name => [path.join(profile, folders[0], name), name]),
      ]) copyFileSync(source, path.join(review, label));
    }
    console.log('Verified project save, close and reopen, Save As, portable image, PDF orientation and report values, 2400 × 1600 plan and elevation PNGs.');
    return win;
  } finally {
    app.removeListener('browser-window-created', inspectReport);
    dialog.showOpenDialog = open;
    dialog.showSaveDialog = save;
    dialog.showMessageBox = ask;
  }
}

async function addWithKey(win, text, direction, count) {
  await fill(win, '#wallLength', text);
  await key(win, '#wallLength', direction);
  await checkText(win, '#wallCount', String(count));
  assert.deepEqual(await run(win, () => [document.getElementById('wallLength').value, document.activeElement.id]), ['', 'wallLength']);
}

const snapshotOf = win => run(win, async () => (await pup.roomPlanner('snapshot')).data);
const pointer = (win, name, x, y, button = 0) => run(win, (kind, dx, dy, pressed) => {
  const canvas = document.getElementById('floorPlan');
  const box = canvas.getBoundingClientRect();
  canvas.dispatchEvent(new PointerEvent(kind, {
    bubbles: true, cancelable: true, pointerId: 17, pointerType: 'mouse',
    clientX: box.left + dx, clientY: box.top + dy, button: pressed,
  }));
}, name, x, y, button);

async function drag(win, start, end) {
  await pointer(win, 'pointerdown', ...start);
  await pointer(win, 'pointermove', ...end);
  await pointer(win, 'pointerup', ...end);
}

async function resetDrawingRoom(win) {
  await click(win, '#reset');
  await click(win, '#confirmAction');
  await checkText(win, '#wallCount', '0');
}

async function verifyDrawing(win) {
  await resetDrawingRoom(win);
  await click(win, '[data-mode="drawing"]');
  await key(win, '#floorPlan', 'r');
  await drag(win, [120, 100], [365, 285]);
  await until(() => run(win, () => !document.getElementById('exactDrawing').hidden), 'rectangle length entry');
  assert.equal(await run(win, () => document.activeElement.id), 'exactWidth');
  await fill(win, '#exactWidth', '12 ft');
  await fill(win, '#exactLength', '10 ft');
  await checkText(win, '#drawingStatus', '12 ft × 10 ft');
  assert.equal(await read(win, '#wallCount'), '0');
  await click(win, '#confirmDrawing');
  await checkText(win, '#floorArea', '120 sq ft');
  const rectangle = await snapshotOf(win);
  assert.equal(rectangle.totals.gross, '440 sq ft');
  assert.equal(rectangle.totals.perimeter, '44 ft');
  await click(win, '[data-mode="manual"]');
  await checkText(win, '#wallCount', '4');
  await click(win, '[data-mode="drawing"]');
  assert.deepEqual((await snapshotOf(win)).room, rectangle.room);
  await key(win, '#floorPlan', 'z', { metaKey: true });
  await checkText(win, '#wallCount', '0');
  await key(win, '#floorPlan', 'Z', { metaKey: true, shiftKey: true });
  await checkText(win, '#wallCount', '4');
  await resetDrawingRoom(win);

  await key(win, '#floorPlan', 'l');
  await drag(win, [120, 240], [285, 235]);
  await until(() => run(win, () => !document.getElementById('exactDrawing').hidden), 'exact wall entry');
  assert.equal(await run(win, () => document.activeElement.id), 'exactLength');
  await fill(win, '#exactLength', '12 ft');
  await checkText(win, '#drawingStatus', '12 ft at 0° · Horizontal');
  await click(win, '#confirmDrawing');
  await checkText(win, '#wallCount', '1');
  await click(win, '[data-mode="manual"]');
  await addWithKey(win, '10 ft', 'ArrowDown', 2);
  await addWithKey(win, '12 ft', 'ArrowLeft', 3);
  const beforeSnap = await snapshotOf(win);
  await click(win, '[data-mode="drawing"]');
  const pixels = await run(win, () => ['.vertex.endpoint', '.vertex.start'].map(selector => {
    const dot = document.querySelector(selector);
    return [dot.cx.baseVal.value, dot.cy.baseVal.value];
  }));
  await drag(win, pixels[0], pixels[1]);
  await until(() => run(win, () => !document.getElementById('exactDrawing').hidden && !!document.querySelector('.snap-target')), 'closing snap');
  await fill(win, '#exactLength', '9 ft');
  await until(() => run(win, () => !document.getElementById('snapConflict').hidden), 'snap discrepancy');
  assert.deepEqual((await snapshotOf(win)).room, beforeSnap.room);
  await click(win, '#useSnapped');
  await until(() => run(win, () => document.querySelector('dialog').open), 'closing confirmation');
  await click(win, '#confirmAction');
  await checkText(win, '#floorArea', '120 sq ft');
  await key(win, '#floorPlan', 'v');
  await run(win, () => document.querySelector('[data-vertex="1"]').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await until(() => run(win, () => !!document.querySelector('.vertex-handle.selected') && !!document.querySelector('.plan-wall.selected')), 'vertex and wall selection');
  const closed = await snapshotOf(win);
  await run(win, () => {
    const svg = document.getElementById('floorPlan'), box = svg.getBoundingClientRect();
    svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -190, clientX: box.left + 240, clientY: box.top + 190 }));
  });
  await key(win, '#floorPlan', 'h');
  await drag(win, [210, 180], [270, 220]);
  await checkText(win, '#viewportState', 'Manual view');
  assert.deepEqual((await snapshotOf(win)).room, closed.room);
  await click(win, '[data-command="fitView"]');
  await checkText(win, '#viewportState', 'Auto fit');
  await resetDrawingRoom(win);
  await key(win, '#floorPlan', 'l');
  await key(win, '#floorPlan', 'o');
  await drag(win, [130, 115], [260, 230]);
  await until(() => run(win, () => !document.getElementById('exactAngleLabel').hidden), 'diagonal angle editor');
  await fill(win, '#exactLength', '5 ft');
  await fill(win, '#exactAngle', '315');
  await checkText(win, '#drawingStatus', '5 ft at 315°');
  await key(win, '#exactAngle', 'Escape');
  await until(() => run(win, () => document.getElementById('exactDrawing').hidden && !document.querySelector('#planSketch .draft-line')), 'Escape cancels pointer draft');
  assert.equal(await read(win, '#wallCount'), '0');
}

async function verifyRoomAssistant(win, pet) {
  const originalDialog = dialog.showMessageBox, save = dialog.showSaveDialog, open = dialog.showOpenDialog;
  const saved = path.join(profile, 'Assistant reference.deskroom');
  let printSelection;
  dialog.showMessageBox = async () => ({ response: 1 });
  dialog.showSaveDialog = async (_window, options) => {
    printSelection = options.defaultPath;
    return { canceled: false, filePath: saved };
  };
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [saved] });
  const command = async (input, expected) => {
    await fill(win, '#assistantInput', input);
    await click(win, '#assistantRun');
    await until(async () => (await read(win, '#assistantMessage')).includes(expected),
      input + ' → ' + expected);
  };
  const all = [
    ['Create a rectangular room that is 14 feet wide, 12 feet long and 10 feet high', 'Created a 14 ft by 12 ft room'],
    ['Add a centered door on Wall A, 3 feet wide and 7 feet high', 'Door added to wall A.'],
    ['Add a centered window on Wall C, 5 feet wide and 4 feet high, with a sill height of 3 feet', 'Window added to wall C.'],
    ['Include all eligible original wall surfaces for wallpaper coverage', 'Included 4 eligible original walls.'],
    ['Set wallpaper price to ₹100 per square foot', 'Set wallpaper price to ₹100'],
    ['Calculate the wallpaper cost', '₹47,900'],
  ];
  try {
    await run(win, () => { document.getElementById('assistantPanel').open = true; });
    await command('Create a new project', 'Continue in Room Planner.');
    await checkText(win, '#projectState', 'New project');

    // Existing pet text entry routes through the same command pipeline and updates the open planner.
    await run(pet, () => document.getElementById('btnType').click());
    await fill(pet, '#q', all[0][0]);
    await key(pet, '#q', 'Enter');
    await checkText(win, '#perimeter', '52 ft');
    for (const [input, expected] of all.slice(1)) await command(input, expected);
    await checkText(win, '#floorArea', '168 sq ft');
    await checkText(win, '#grossArea', '520 sq ft');
    await checkText(win, '#netSelectedArea', '479 sq ft');
    await checkText(win, '#wallpaperCostTotal', '₹47,900');
    const room = (await snapshotOf(win)).room;
    await command('Show Wall A’s elevation', 'elevation.');
    await checkText(win, '#elevationTitle', 'A · Wall A');
    await command('Show the floor plan', 'Showing the floor plan.');
    assert.equal(await run(win, () => !!document.querySelector('#planElements .door')), true);
    await command('Switch to manual measurements', 'Showing manual measurements.');
    await command('Show the measurement breakdown', 'measurement breakdown.');
    await command('Undo', 'Undid the last room change.');
    await checkText(win, '#wallpaperCostTotal', '—');
    await command('Undo the window placement', 'Undid the last room change.');
    await elementCount(win, 1);
    await command('Redo', 'Redid the last room change.');
    await elementCount(win, 2);
    await command('Redo', 'Redid the last room change.');
    await checkText(win, '#wallpaperCostTotal', '₹47,900');
    await command('Save as Master Bedroom', 'Continue in Room Planner.');
    await checkText(win, '#projectState', 'Saved');
    assert.ok(printSelection.endsWith('Master Bedroom.deskroom'));
    await command('Export the estimate as PDF', 'Choose export options');
    await until(() => run(win, () => document.getElementById('projectPanel').open &&
      document.getElementById('projectExportFormat').value === 'pdf'), 'PDF export choices');
    await click(win, '#projectPanelCancel');
    await command('Open a project', 'Continue in Room Planner.');
    await until(async () => (await snapshotOf(win)).revision === 0, 'reopened assistant project');
    assert.deepEqual((await snapshotOf(win)).room, room);
    await checkText(win, '#wallpaperCostTotal', '₹47,900');
    await command('Create a new project', 'Continue in Room Planner.');
    await checkText(win, '#projectState', 'New project');

    // Feed deterministic transcriptions into the actual voice capture callbacks.
    await run(win, () => {
      globalThis.assistantVoiceTest = { text: '', denied: true };
      const fixture = globalThis.assistantVoiceTest;
      const stream = { getTracks: () => [{ stop() {} }] };
      navigator.mediaDevices.getUserMedia = async () => {
        if (fixture.denied) throw new DOMException('Permission denied', 'NotAllowedError');
        return stream;
      };
      globalThis.AudioContext = class {
        createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
        createScriptProcessor() { return { connect() {}, disconnect() {} }; }
        get destination() { return {}; }
        async close() {}
      };
      globalThis.Vosk = { async createModel() {
        return { KaldiRecognizer: class {
          #listeners = {};
          on(name, listener) { this.#listeners[name] = listener; }
          retrieveFinalResult() { this.#listeners.result({ result: { text: fixture.text } }); }
          remove() {}
        } };
      } };
    });
    await click(win, '#assistantMic');
    const microphoneHelp = await run(win, () => pup.getSettings().then(settings => settings.microphoneHelp));
    await checkText(win, '#assistantMessage', microphoneHelp);
    await run(win, () => { globalThis.assistantVoiceTest.denied = false; });
    const spoken = [
      'create a rectangular room fourteen feet wide twelve feet long and ten feet high',
      'add a centered door on wall a. three feet wide and seven feet high',
      'add a centered window on wall c. five feet wide four feet high with a sill height of three feet',
      'include all eligible original wall surfaces for wallpaper coverage',
      'wallpaper costs one hundred rupees per square foot',
      'calculate the wallpaper cost',
    ];
    for (const [index, phrase] of spoken.entries()) {
      const revision = (await snapshotOf(win)).revision;
      await run(win, text => { globalThis.assistantVoiceTest.text = text; }, phrase);
      await click(win, '#assistantMic');
      await checkText(win, '#assistantMessage', 'Listening…');
      await click(win, '#assistantMic');
      await checkText(win, '#assistantMessage', 'Review or correct the transcription, then choose Run.');
      assert.equal((await snapshotOf(win)).revision, revision);
      assert.match(await read(win, '#assistantHeard'), /^Heard:/);
      await click(win, '#assistantRun');
      await until(async () => (await read(win, '#assistantMessage')).includes(all[index][1]), 'confirmed voice command ' + index);
    }
    await checkText(win, '#netSelectedArea', '479 sq ft');
    await checkText(win, '#wallpaperCostTotal', '₹47,900');
    // Exercise the bundled recognizer and CSP without activating a real microphone.
    await new Promise(resolve => {
      win.webContents.once('did-finish-load', resolve);
      win.reload();
    });
    await until(() => run(win, () => document.getElementById('workspace').getAttribute('aria-busy') === 'false'), 'assistant after reload');
    await run(win, () => {
      document.getElementById('assistantPanel').open = true;
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Permission denied', 'NotAllowedError'); };
    });
    await click(win, '#assistantMic');
    await until(async () => {
      const text = await read(win, '#assistantMessage');
      if (await run(win, () => document.getElementById('assistantMessage').dataset.tone === 'error') &&
          text !== microphoneHelp) throw new Error(text);
      return text === microphoneHelp;
    }, 'bundled offline recognizer loading without microphone activation');
    console.log('Room Planner assistant verified: pet text, planner text, reviewed mock speech, denied microphone, exact results, navigation, Save As and reopen.');
  } finally {
    dialog.showMessageBox = originalDialog;
    dialog.showSaveDialog = save;
    dialog.showOpenDialog = open;
  }
}

async function verifyReleaseMedia(planner, pet) {
  const media = (window, constraints) => run(window, async options => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(options);
      const kinds = stream.getTracks().map(track => track.kind);
      stream.getTracks().forEach(track => track.stop());
      return kinds;
    } catch (error) { return error.name; }
  }, constraints);
  assert.deepEqual(await media(pet, { audio: true }), ['audio']);
  assert.deepEqual(await media(planner, { audio: true }), ['audio']);
  assert.equal(await media(planner, { video: true }), 'NotAllowedError');
  await run(pet, () => pup.openFurniture('king bed'));
  const library = await until(() => windowFor('library.html'), 'Furniture Library window');
  assert.deepEqual(await media(library, { audio: true }), ['audio']);
  library.close();

  await run(pet, () => pup.openSettings());
  const settings = await until(() => windowFor('settings.html'), 'Settings window');
  await until(() => run(settings, () => document.getElementById('pet').options.length > 0), 'Settings initial state');
  const original = await run(settings, () => pup.getSettings());
  await change(settings, '#decimals', String(original.decimals === 4 ? 3 : 4));
  await checkText(settings, '#saved', 'Saved ✓');
  assert.equal((await run(settings, () => pup.getSettings())).decimals, original.decimals === 4 ? 3 : 4);
  await change(settings, '#decimals', String(original.decimals));
  await click(settings, '#micTest');
  await checkText(settings, '#micTest', 'Stop');
  await click(settings, '#micTest');
  await until(async () => (await read(settings, '#micTest')) !== 'Stop', 'Settings microphone stops');
  settings.close();

  const page = path.join(profile, 'unprivileged.html');
  writeFileSync(page, '<!doctype html><title>Unprivileged local page</title>');
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  try {
    await window.loadFile(page);
    assert.equal(await media(window, { audio: true }), 'NotAllowedError');
  } finally { window.destroy(); }
}

async function verifyReleaseLayout(planner) {
  const previousBounds = planner.getBounds();
  const previousTheme = nativeTheme.themeSource;
  try {
    await click(planner, '[data-mode="drawing"]');
    for (const [width, height, scale, theme] of [
      [440, 580, 1, 'light'], [750, 640, 1.25, 'dark'], [1040, 740, 1.5, 'light'], [1920, 1080, 1.75, 'dark'],
    ]) {
      planner.setSize(width, height);
      planner.webContents.setZoomFactor(scale);
      nativeTheme.themeSource = theme;
      await until(() => run(planner, () => {
        const svg = document.getElementById('floorPlan'), box = svg.getBoundingClientRect();
        const ctm = svg.getScreenCTM();
        if (!ctm || box.width < 267 || document.documentElement.scrollWidth > innerWidth || !svg.viewBox.baseVal.width) return false;
        const point = new DOMPoint(svg.viewBox.baseVal.width / 2, svg.viewBox.baseVal.height / 2);
        const projected = point.matrixTransform(ctm);
        const mapped = roomPlanView.pointer(svg, { clientX: projected.x, clientY: projected.y });
        const canvasFirst = document.getElementById('workspace').firstElementChild.id === 'floorPlanPanel';
        const narrow = innerWidth <= 650;
        return Math.hypot(mapped.x - point.x, mapped.y - point.y) < .01 && canvasFirst === narrow;
      }), 'usable drawing layout and pointer projection at ' + scale);
    }
    await click(planner, '#projectMenu > summary');
    assert.equal(await run(planner, () => document.getElementById('projectMenu').open), true);
    await key(planner, '#projectMenu [data-project-action="save"]', 'Escape');
    assert.deepEqual(await run(planner, () => [
      document.getElementById('projectMenu').open, document.activeElement === document.querySelector('#projectMenu > summary'),
    ]), [false, true]);
    await click(planner, '#openElevation');
    await until(() => run(planner, () => !document.getElementById('elevationPanel').hidden &&
      document.getElementById('elevationCanvas').getBoundingClientRect().width > 260), 'readable elevation at high zoom');
    await click(planner, '#openLayout');
    assert.equal(await run(planner, () => document.activeElement.id), 'wallLength');
  } finally {
    planner.webContents.setZoomFactor(1);
    planner.setBounds(previousBounds);
    nativeTheme.themeSource = previousTheme;
  }
}

async function verifyReferenceMatrix(win, references) {
  const { serializeProject, metadata } = require('../src/core/roomProject');
  const previous = { open: dialog.showOpenDialog, save: dialog.showSaveDialog, message: dialog.showMessageBox };
  let file, output;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
  dialog.showMessageBox = async () => ({ response: 1 });
  try {
    for (const [letter, name, expected] of references) {
      const slug = 'project-' + letter.toLowerCase();
      file = path.join(profile, slug + '.deskroom');
      writeFileSync(file, serializeProject({ ...metadata(name), price: letter === 'F' ? '100' : '' },
        { room: expected.room, reference: null, asset: null }));
      await click(win, '[data-project-action="open"]');
      await checkText(win, '#projectTitle', name);
      const reopened = await snapshotOf(win);
      assert.deepEqual(reopened.room, expected.room, letter);
      assert.deepEqual(reopened.netSurfaces, expected.netSurfaces, letter);
      assert.deepEqual(reopened.totals, expected.totals, letter);
      await click(win, '#openLayout');
      await change(win, '#roomUnit', reopened.room.measurementUnit === 'ft' ? 'mm' : 'ft');
      await checkText(win, '#projectState', 'Unsaved changes');
      assert.deepEqual((await snapshotOf(win)).room.vertices, reopened.room.vertices);
      await key(win, '#fitView', 'z', { ctrlKey: true });
      await checkText(win, '#projectState', 'Saved');
      if (letter === 'F') await checkText(win, '#wallpaperCostTotal', '₹47,900');

      await click(win, '#openElevation');
      await until(() => run(win, () => !!document.querySelector('#elevationGeometry .elevation-wall')), 'reference elevation ' + letter);
      await click(win, '#drawingFromElevation');
      await until(() => run(win, () => !!document.querySelector('#planDrawing .wall-line')), 'reference floor plan ' + letter);
      if (letter === 'C') {
        assert.equal(await run(win, () => {
          const svg = document.getElementById('floorPlan');
          const arc = svg.querySelector('.door-arc');
          if (!arc) return false;
          const bounds = arc.getBBox(), view = svg.viewBox.baseVal;
          return bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= view.width &&
            bounds.y + bounds.height <= view.height;
        }), true);
      }

      for (const [format, extension] of [['pdf', 'pdf'], ['plan', 'png']]) {
        output = path.join(profile, slug + '.' + extension);
        await click(win, '[data-project-action="export"]');
        await change(win, '#projectExportFormat', format);
        if (format === 'pdf') {
          await run(win, show => {
            document.querySelector('[data-export-option="wallElevations"]').checked = show;
          }, letter === 'C');
        }
        await click(win, '#projectExportSubmit');
        await until(() => existsSync(output), slug + ' ' + extension);
        await until(async () => (await read(win, '#actionNotice')).includes('exported to'), slug + ' export finished');
        if (extension === 'pdf') {
          const bytes = readFileSync(output).toString('latin1');
          assert.match(bytes, /^%PDF-/);
          if (letter === 'C') assert.ok((bytes.match(/\/Type \/Page\b/g) ?? []).length >= 4);
        } else assert.deepEqual(nativeImage.createFromPath(output).getSize(), { width: 2400, height: 1600 });
        const review = process.env.DESKPUP_PROJECT_TEST_OUTPUT;
        if (review) copyFileSync(output, path.join(review, path.basename(output)));
      }
      const previousSave = JSON.parse(readFileSync(file, 'utf8')).project.modifiedAt;
      await key(win, '#fitView', 's', { ctrlKey: true });
      await until(async () => (await snapshotOf(win)).project.modifiedAt !== previousSave, slug + ' manual save completed');
      await checkText(win, '#projectState', 'Saved');
      assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).room, reopened.room);
      const review = process.env.DESKPUP_PROJECT_TEST_OUTPUT;
      if (review) copyFileSync(file, path.join(review, path.basename(file)));
    }
    console.log('Reference project matrix verified: rectangle A, openings B, architectural details C, irregular D, portable reference E and assistant F.');
  } finally {
    dialog.showOpenDialog = previous.open;
    dialog.showSaveDialog = previous.save;
    dialog.showMessageBox = previous.message;
  }
}

async function test() {
  const references = new Map();
  const pet = await until(() => windowFor('pet.html'), 'DeskPup pet');
  assert.equal((await run(pet, () => pup.solve('5 feet to mm'))).main.text, '1524 mm');
  assert.equal((await run(pet, () => pup.solve('king bed'))).items[0].name, 'King bed');

  assert.equal(await run(pet, () => document.getElementById('btnRoomPlanner').title), 'Room Planner');
  await key(pet, '#pet', 'Enter');
  assert.equal(await run(pet, () => document.getElementById('pet').getAttribute('aria-expanded')), 'true');
  await click(pet, '#btnRoomPlanner');
  let planner = await until(() => windowFor('roomPlanner.html'), 'Room Planner from pet menu');
  await until(() => run(planner, () => document.getElementById('workspace').getAttribute('aria-busy') === 'false'), 'planner data');
  await click(pet, '#btnRoomPlanner');
  assert.equal(BrowserWindow.getAllWindows().filter(win => win.getTitle().startsWith('DeskPup Room Planner')).length, 1);

  await change(planner, '#roomUnit', 'ft');
  await until(() => run(planner, async () => (await pup.roomPlanner('snapshot')).data.room.measurementUnit === 'ft'), 'feet preference');
  await fill(planner, '#roomHeight', '10');
  await click(planner, '#saveRoom');
  await until(() => run(planner, async () => (await pup.roomPlanner('snapshot')).data.room.defaultHeightMm === 3048), '10 foot height');
  await fill(planner, '#wallLength', '12 ft');
  await checkText(planner, '#draftStatus', '12 ft entered. Choose a direction.');
  assert.equal(await run(planner, () => document.querySelectorAll('.draft-line').length), 0);
  await change(planner, '#draftDirection', '0');
  await until(() => run(planner, () => !!document.querySelector('.draft-line')), 'dashed preview');
  assert.notEqual(await run(planner, () => getComputedStyle(document.querySelector('.draft-line')).strokeDasharray), 'none');
  await fill(planner, '#wallLength', '13 ft');
  await checkText(planner, '#draftStatus', 'Draft: 13 ft at 0° · Right');
  assert.equal(await read(planner, '#wallCount'), '0');
  await key(planner, '#wallLength', 'Escape');
  await until(() => run(planner, () => !document.querySelector('.draft-line')), 'Escape clears the draft');

  await fill(planner, '#wallLength', 'bad input');
  await click(planner, '[data-direction="0"]');
  await until(() => run(planner, () => document.getElementById('wallLength').getAttribute('aria-invalid') === 'true'), 'invalid measurement shown');
  assert.equal(await read(planner, '#wallCount'), '0');
  await fill(planner, '#wallLength', '12');
  await click(planner, '[data-direction="0"]');
  await checkText(planner, '#wallCount', '1');
  assert.equal(await run(planner, () => document.activeElement.id), 'wallLength');
  await addWithKey(planner, '10 ft', 'ArrowDown', 2);
  await addWithKey(planner, '12 ft', 'ArrowLeft', 3);
  await checkText(planner, '#closingSuggestion', '10 ft at 90° · Up');
  await click(planner, '#closeRoom');
  assert.equal(await run(planner, () => document.querySelector('dialog').open), true);
  assert.equal(await read(planner, '#wallCount'), '3');
  await click(planner, '#confirmAction');
  await checkText(planner, '#floorArea', '120 sq ft');
  assert.equal(await read(planner, '#perimeter'), '44 ft');
  assert.equal(await read(planner, '#grossArea'), '440 sq ft');

  const metrics = await run(planner, () => [...document.querySelectorAll('.wall-line')].map(line =>
    Math.hypot(line.x2.baseVal.value - line.x1.baseVal.value, line.y2.baseVal.value - line.y1.baseVal.value)));
  assert.ok(Math.abs(metrics[0] / metrics[1] - 12 / 10) < 1e-6);
  assert.match(await read(planner, '.dimension'), /A · 12 ft/);
  await run(planner, () => document.querySelector('.wall-hit').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  assert.equal(await run(planner, () => document.querySelector('.plan-wall').getAttribute('aria-pressed')), 'true');
  assert.equal(await run(planner, () => document.querySelector('#wallList button').getAttribute('aria-pressed')), 'true');
  await click(planner, '#editCoverage');
  await click(planner, '#wallEditor button[type="submit"]');
  await checkText(planner, '#selectedArea', '320 sq ft');

  await key(planner, '#editLength', 'z', { ctrlKey: true });
  assert.equal(await read(planner, '#selectedArea'), '320 sq ft');
  await key(planner, '#fitView', 'z', { ctrlKey: true });
  await checkText(planner, '#selectedArea', '440 sq ft');
  await key(planner, '#fitView', 'Z', { ctrlKey: true, shiftKey: true });
  await checkText(planner, '#selectedArea', '320 sq ft');

  const beforeUnits = await run(planner, async () => (await pup.roomPlanner('snapshot')).data.room.vertices);
  await change(planner, '#roomUnit', 'mm');
  await until(() => run(planner, async () => (await pup.roomPlanner('snapshot')).data.room.measurementUnit === 'mm'), 'metric preference');
  assert.deepEqual(await run(planner, async () => (await pup.roomPlanner('snapshot')).data.room.vertices), beforeUnits);

  await click(planner, '#reset');
  await click(planner, 'dialog button[value="cancel"]');
  assert.equal(await read(planner, '#wallCount'), '4');
  await click(planner, '#reset');
  await click(planner, '#confirmAction');
  await checkText(planner, '#wallCount', '0');
  await change(planner, '#draftDirection', 'custom');
  await click(planner, '[data-angle="45"]');
  await fill(planner, '#wallLength', '150 cm');
  await checkText(planner, '#draftStatus', 'Draft: 1500 mm at 45°');
  await click(planner, '#addDraft');
  await checkText(planner, '#wallCount', '1');
  await click(planner, '#zoomIn');
  await click(planner, '[data-pan="left"]');
  assert.equal(await read(planner, '#viewportState'), 'Manual view');
  await addWithKey(planner, '1.5 m', 'ArrowUp', 2);
  assert.equal(await read(planner, '#viewportState'), 'Manual view');
  await click(planner, '#fitView');
  await checkText(planner, '#viewportState', 'Auto fit');

  await click(planner, '#reset');
  await click(planner, '#confirmAction');
  await checkText(planner, '#wallCount', '0');
  await change(planner, '#roomUnit', 'ft');
  await until(() => run(planner, async () => (await pup.roomPlanner('snapshot')).data.room.measurementUnit === 'ft'), 'feet preference again');
  const walls = [['14 ft', 'ArrowRight'], ['6 ft', 'ArrowDown'], ['3.5 ft', 'ArrowLeft'],
    ['7 ft', 'ArrowDown'], ['10.5 ft', 'ArrowLeft'], ['13 ft', 'ArrowUp']];
  for (const [index, [length, direction]] of walls.entries()) await addWithKey(planner, length, direction, index + 1);
  await checkText(planner, '#floorArea', '157.5 sq ft');
  assert.equal(await read(planner, '#grossArea'), '540 sq ft');
  assert.equal(await read(planner, '#perimeter'), '54 ft');
  references.set('D', await snapshotOf(planner));
  await click(planner, '#wallList button');
  await fill(planner, '#editLength', '15 ft');
  await click(planner, '#wallEditor button[type="submit"]');
  await checkText(planner, '#floorArea', 'Awaiting valid closure');
  assert.ok(await run(planner, () => document.querySelectorAll('.plan-wall.invalid').length > 0));
  await key(planner, '#fitView', 'Delete');
  await checkText(planner, '#wallCount', '5');

  await verifyDrawing(planner);
  await verifyArchitecturalElements(planner, references);
  await verifyElevations(planner, references);
  await verifyNetSurfaces(planner);
  const referenceForProject = await verifyReferenceTracing(planner);

  const originalTheme = nativeTheme.themeSource;
  try {
    const palette = () => run(planner, () => getComputedStyle(document.documentElement).getPropertyValue('--plan').trim());
    nativeTheme.themeSource = 'light';
    await until(async () => await palette() === '#f3f7fd', 'light theme');
    nativeTheme.themeSource = 'dark';
    await until(async () => await palette() === '#111b2c', 'dark theme');
    planner.setSize(440, 580);
    await until(() => run(planner, () => innerWidth <= 650 && document.documentElement.scrollWidth <= innerWidth &&
      document.getElementById('floorPlan').getBoundingClientRect().width > 250 &&
      document.getElementById('drawingTools').getBoundingClientRect().width > 20), 'compact drawing layout without horizontal overflow');
    await click(planner, '[data-mode="manual"]');
    await until(() => run(planner, () => document.getElementById('wallLength').getBoundingClientRect().width > 100 &&
      document.documentElement.scrollWidth <= innerWidth), 'compact manual layout without horizontal overflow');
  } finally { nativeTheme.themeSource = originalTheme; }

  planner.setSize(1280, 820);
  planner = await verifyProjects(planner, pet, referenceForProject);
  await verifyReleaseMedia(planner, pet);
  await verifyReleaseLayout(planner);
  await verifyRoomAssistant(planner, pet);
  await verifyReferenceMatrix(planner, [
    ['A', 'Empty rectangle', references.get('A')],
    ['C', 'Architectural elements', references.get('C')],
    ['D', 'Irregular L-shaped room', references.get('D')],
    ['F', 'Assistant reference room', await snapshotOf(planner)],
  ]);

  console.log('Room Planner Electron smoke test passed: manual and pointer drawing, architectural elements, interactive elevations, net surface reporting, wallpaper cost, reference tracing, shared history, themes and resize.');
}

app.on('quit', () => {
  if (path.dirname(profile) === tempRoot && path.basename(profile).startsWith(prefix)) {
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chromium can still hold profile files on Windows. */ }
  }
});
app.whenReady().then(test).then(() => {
  app.exit(0);
}, error => {
  console.error(error);
  app.exit(1);
});
