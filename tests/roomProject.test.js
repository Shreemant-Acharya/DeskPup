'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { createPlannerSession } = require('../src/core/roomPlanner');
const { createProjectManager } = require('../src/roomProjectManager');
const { metadata, parseProject, serializeProject, writeAtomic, readBounded } = require('../src/core/roomProject');
const { estimateWallpaperCost } = require('../renderer/roomWallpaperCost');

function rectangle(dispatch) {
  dispatch('properties', { height: '10 ft' });
  dispatch('unit', { unit: 'ft' });
  [['14 ft', 0], ['12 ft', 270], ['14 ft', 180], ['12 ft', 90]].forEach(([length, angle]) =>
    dispatch('add', { length, angle }));
}

function referenceRoom() {
  const session = createPlannerSession();
  rectangle(session.dispatch);
  const [a, , c] = session.snapshot().walls;
  for (const [type, wallId, values] of [
    ['door', a.id, { width: '3 ft', height: '7 ft', offset: '8 ft' }],
    ['window', c.id, { width: '5 ft', height: '4 ft', base: '3 ft', offset: '2 ft' }],
  ]) {
    session.dispatch('save-element', { type, target: { wallId }, values, revision: session.snapshot().revision });
  }
  const bytes = Buffer.from('89504e470d0a1a0a0000000d4948445200000578000004b00000000000000000000000000049454e4400000000', 'hex');
  const ref = session.dispatch('reference-import', { name: 'Plan.png', width: 1400, height: 1200, bytes }).reference;
  session.dispatch('reference-calibrate', { id: ref.id, first: { x: 0, y: 0 }, second: { x: 1400, y: 0 }, distance: '14 ft', confirmed: true });
  session.dispatch('reference-appearance', { id: ref.id, visible: false, opacity: .25 });
  return session;
}

async function localFixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'deskpup-project-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const inputs = { target: '', open: '', answer: 2, questions: [] };
  const dialog = {
    showSaveDialog: async () => ({ canceled: !inputs.target, filePath: inputs.target }),
    showOpenDialog: async () => ({ canceled: !inputs.open, filePaths: [inputs.open] }),
    showMessageBox: async (_window, details) => { inputs.questions.push(details); return { response: inputs.answer }; },
  };
  const manager = () => createProjectManager({ directory, dialog, getWindow: () => null });
  return { inputs, manager, directory };
}

test('portable project round trip preserves identifiers, embedded calibration, and exact surface results', () => {
  const session = referenceRoom();
  const baseline = session.snapshot();
  const details = { ...metadata('Studio – बैठक'), notes: 'Door and window', price: '100' };
  const serialized = serializeProject(details, session.projectSource());
  const data = parseProject(serialized);
  assert.equal(JSON.parse(serialized).reference.image, Buffer.from(session.projectSource().asset.bytes).toString('base64'));
  assert.deepEqual(data.meta, details);
  const restored = createPlannerSession(data);
  assert.deepEqual(restored.snapshot(), { ...baseline, revision: 0, canUndo: false, canRedo: false });
  assert.equal(restored.snapshot().totals.perimeter, '52 ft');
  assert.equal(restored.snapshot().totals.floor, '168 sq ft');
  assert.equal(restored.snapshot().totals.gross, '520 sq ft');
  for (const unit of ['ft', 'mm']) {
    const snapshot = restored.dispatch('unit', { unit });
    const estimate = estimateWallpaperCost(snapshot.netSurfaces, data.meta.price, snapshot.surfaceUnits.ft);
    assert.equal(estimate.status, 'estimated');
    assert.ok(Math.abs(estimate.areaSqFt - 479) < 1e-8);
    assert.ok(Math.abs(estimate.total - 47900) < 1e-8);
  }
  restored.dispatch('undo');
  assert.equal(restored.snapshot().room.measurementUnit, 'ft');
  restored.dispatch('redo');
  assert.equal(restored.snapshot().room.measurementUnit, 'mm');
});

test('reopening preserves excluded wall surfaces and their recalculated coverage', () => {
  const session = referenceRoom();
  const wall = session.snapshot().walls[0];
  const excluded = session.dispatch('edit', { id: wall.id, included: false });
  const data = parseProject(serializeProject(metadata(), session.projectSource()));
  const restored = createPlannerSession(data).snapshot();
  assert.equal(restored.walls[0].included, false);
  assert.deepEqual(restored.netSurfaces, excluded.netSurfaces);
  assert.ok(Math.abs(restored.netSurfaces.finalSelectedMm2 / restored.surfaceUnits.ft ** 2 - 360) < 1e-8);
});

test('version, structural, numeric, and embedded image validation reject malformed project data', () => {
  const source = serializeProject(metadata(), referenceRoom().projectSource());
  assert.throws(() => parseProject('{'), /JSON/);
  assert.throws(() => parseProject(source.replace('"heightMm":null', '"heightMm":1e999')), /non-finite/);
  for (const [mutate, error] of [
    [data => { data.version = 2; }, /newer version/],
    [data => { data.version = 0; }, /unsupported/],
    [data => { data.project.price = '-99'; }, /price/],
    [data => { data.room.vertices[0].x = '0'; }, /coordinates/],
    [data => { data.room.walls[1].id = '__proto__'; }, /identifier/],
    [data => { data.room.architecturalElements[0].widthMm = -1; }, /element/],
    [data => { data.reference.image = '****'; }, /embedded image/],
    [data => { data.reference.transform.scale *= 2; }, /scale and calibration/],
  ]) {
    const data = JSON.parse(source);
    mutate(data);
    assert.throws(() => parseProject(JSON.stringify(data)), error);
  }
});

test('save, open, Save As and recent projects preserve the original with Unicode and spaces', async t => {
  const { manager, inputs, directory } = await localFixture(t);
  const project = manager();
  rectangle(project.dispatch);
  await project.execute('project-price', { price: '80.50' });
  await project.execute('project-details', { name: 'Café बैठक', notes: 'Client notes' });
  inputs.target = path.join(directory, 'Café बैठक');
  const original = inputs.target + '.deskroom';
  const saved = (await project.execute('project-save')).project;
  const originalBytes = await readBounded(original);
  assert.equal(saved.dirty, false);
  assert.equal(saved.file, original);
  project.dispatch('unit', { unit: 'cm' });
  inputs.target = path.join(directory, 'second plan.deskroom');
  const copy = (await project.execute('project-save-as')).project;
  assert.notEqual(copy.id, saved.id);
  assert.equal(await readBounded(original), originalBytes);
  assert.equal(copy.recent.length, 2);
  inputs.open = original;
  const restored = (await project.execute('project-open')).snapshot;
  assert.equal(restored.project.price, '80.50');
  assert.equal(restored.project.notes, 'Client notes');
  assert.equal(restored.room.measurementUnit, 'ft');
  assert.equal(restored.canUndo, false);
  await fs.unlink(inputs.target);
  await assert.rejects(project.execute('project-open-recent', { file: inputs.target }), { code: 'ENOENT' });
  assert.equal(project.snapshot().project.file, original);
  const recent = (await project.execute('project-forget', { file: inputs.target })).project.recent;
  assert.deepEqual(recent.map(entry => entry.file), [original]);
  assert.equal(await readBounded(original), originalBytes);
});

test('unsaved changes survive cancellation, failed open and failed write', async t => {
  const { manager, inputs, directory } = await localFixture(t);
  const project = manager();
  rectangle(project.dispatch);
  const initial = project.snapshot().room;
  assert.equal(await project.execute('project-new'), null);
  assert.equal(await project.close(), false);
  inputs.answer = 0;
  assert.equal(await project.close(), false);
  assert.deepEqual(project.snapshot().room, initial);
  inputs.target = path.join(directory, 'absent', 'cannot write.deskroom');
  await assert.rejects(project.execute('project-save'), { code: 'ENOENT' });
  assert.equal(project.snapshot().project.dirty, true);
  inputs.open = path.join(directory, 'invalid.deskroom');
  await writeAtomic(inputs.open, '{broken');
  await assert.rejects(project.execute('project-open'), /JSON/);
  assert.deepEqual(project.snapshot().room, initial);
  inputs.answer = 1;
  assert.equal(await project.close(), true);
  assert.equal(project.snapshot().walls.length, 0);
});

test('debounced recovery restores an unsaved copy and keeps the last manual save intact', async t => {
  const { manager, inputs, directory } = await localFixture(t);
  const project = manager();
  rectangle(project.dispatch);
  inputs.target = path.join(directory, 'original.deskroom');
  await project.execute('project-save');
  const savedBytes = await readBounded(inputs.target);
  await project.execute('project-price', { price: '100' });
  project.dispatch('unit', { unit: 'cm' });
  const file = path.join(directory, 'room-project-recovery.json');
  for (let count = 0; count < 100; count++) {
    try { await fs.access(file); break; }
    catch (error) { if (error.code !== 'ENOENT') throw error; await delay(25); }
  }
  const recoveredManager = manager();
  inputs.answer = 0;
  const result = await recoveredManager.offerRecovery();
  assert.equal(result.project.file, null);
  assert.equal(result.project.dirty, true);
  assert.equal(result.project.price, '100');
  assert.equal(result.room.measurementUnit, 'cm');
  assert.equal(result.room.id, project.snapshot().room.id);
  assert.equal(await readBounded(inputs.target), savedBytes);
  const discardManager = manager();
  inputs.answer = 1;
  const discarded = await discardManager.offerRecovery();
  assert.equal(discarded.walls.length, 0);
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
});

test('a failed atomic replacement preserves the previous file and removes staging bytes', async t => {
  const { directory } = await localFixture(t);
  const destination = path.join(directory, 'existing.deskroom');
  await writeAtomic(destination, 'previous complete data');
  const rename = t.mock.method(fs, 'rename', async () => {
    throw Object.assign(new Error('Simulated filesystem interruption during replacement'), { code: 'EIO' });
  });
  try {
    await assert.rejects(writeAtomic(destination, 'new data'), { code: 'EIO' });
    assert.equal(await readBounded(destination), 'previous complete data');
    assert.deepEqual(await fs.readdir(directory), ['existing.deskroom']);
  } finally { rename.mock.restore(); }
});

test('irregular and diagonal projects preserve identities, layout and surfaces after serialization', () => {
  for (const lengths of [
    [['14 ft', 0], ['6 ft', 270], ['3.5 ft', 180], ['7 ft', 270], ['10.5 ft', 180], ['13 ft', 90]],
    [['4 m', 0], ['4 m', 135], ['3 m', 180]],
  ]) {
    const session = createPlannerSession();
    session.dispatch('unit', { unit: 'ft' });
    for (const [length, angle] of lengths) session.dispatch('add', { length, angle });
    if (!session.snapshot().validation.closed) session.dispatch('close');
    const before = session.snapshot();
    const restored = createPlannerSession(parseProject(serializeProject(metadata(), session.projectSource())));
    const after = restored.snapshot();
    assert.deepEqual(after.room, before.room);
    assert.deepEqual(after.netSurfaces, before.netSurfaces);
    assert.deepEqual(after.elevations, before.elevations);
    assert.equal(after.validation.validClosed, true);
    assert.deepEqual(restored.dispatch('unit', { unit: 'mm' }).room.vertices, before.room.vertices);
    assert.deepEqual(restored.dispatch('undo').totals, before.totals);
  }
});
