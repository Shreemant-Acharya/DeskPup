'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createProjectManager } = require('../src/roomProjectManager');
const { createRoomAssistant } = require('../src/core/roomCommands');
const { parseCommands, normalized } = require('../src/core/roomCommandParser');

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'deskpup-assistant-'));
  let file;
  const manager = createProjectManager({ directory, getWindow: () => null, dialog: {
    showMessageBox: async () => ({ response: 1 }),
    showSaveDialog: async () => ({ canceled: !file, filePath: file }),
    showOpenDialog: async () => ({ canceled: !file, filePaths: [file] }),
  } });
  t.after(async () => { await manager.close(); await rm(directory, { recursive: true, force: true }); });
  const service = createRoomAssistant(manager);
  const execute = async (text, selection) => {
    const answer = await service.execute(text, selection);
    assert.equal(answer.status, 'ok', text + ' · ' + answer.message);
    return answer;
  };
  return { manager, service, execute, directory, choose: value => { file = value; } };
}

const sample = [
  'Create a rectangular room that is 14 feet wide, 12 feet long and 10 feet high',
  'Add a centered door on Wall A, 3 feet wide and 7 feet high',
  'Add a centered window on Wall C, 5 feet wide and 4 feet high, with a sill height of 3 feet',
  'Include all eligible original wall surfaces for wallpaper coverage',
  'Set wallpaper price to ₹100 per square foot',
];

test('recognizes bounded Room Planner intents without capturing calculator and furniture input', () => {
  for (const input of ['14 feet in mm', '12 by 14 feet', 'queen bed', 'add 5 and 6', 'How are you?', 'move the chair two feet right', 'center the text', 'eval process.exit()']) {
    assert.equal(parseCommands(input), null, input);
  }
  assert.equal(parseCommands('Open Room Planner')[0].target, 'planner');
  assert.equal(parseCommands('Change Wall B\'s angle to 90 degrees')[0].parameters.angle, '90');
  assert.equal(normalized('Three and a half feet'), '3.5 feet');
  assert.equal(normalized('Twelve feet six inches'), '12 feet 6 inches');
  assert.equal(parseCommands('Draw a wall at 45 degrees with a length of 5 feet')[0].parameters.angle, 45);
  assert.equal(parseCommands('a'.repeat(1201)), null);
});

test('reference workflow restores correct areas, rate, stable IDs and history', async t => {
  const { manager, execute, choose, directory } = await fixture(t);
  for (const input of sample) await execute(input);
  const verified = manager.snapshot();
  assert.deepEqual(verified.totals, { perimeter: '52 ft', gross: '520 sq ft', selected: '520 sq ft', floor: '168 sq ft' });
  assert.match((await execute('Calculate the wallpaper cost')).message, /479 sq ft.*₹47,900/);
  assert.match((await execute('How much wall area is deducted by doors and windows?')).message, /21 sq ft.*20 sq ft/);
  assert.match((await execute('How tall is Wall A?')).message, /10 ft/);
  assert.equal(manager.snapshot().revision, verified.revision);
  assert.deepEqual((await execute('Show Wall A\'s elevation')).effect, { type: 'elevation', id: verified.walls[0].id });
  await execute('Undo');
  assert.equal(manager.snapshot().project.price, '');
  await execute('Undo the window placement');
  assert.equal(manager.snapshot().elements.length, 1);
  await execute('Redo');
  await execute('Redo');
  assert.equal(manager.snapshot().project.price, '100');
  assert.deepEqual(manager.snapshot().room, verified.room);
  assert.deepEqual((await execute('Save as Master Bedroom')).effect,
    { type: 'project', operation: 'save-as', name: 'Master Bedroom' });
  assert.equal((await execute('Export the estimate as PDF')).effect.format, 'pdf');
  assert.equal((await execute('Export Wall A\'s elevation')).effect.wall, verified.walls[0].id);
  choose(path.join(directory, 'Reference room.deskroom'));
  await manager.execute('project-save');
  await manager.execute('project-new');
  await manager.execute('project-open');
  assert.deepEqual(manager.snapshot().room, verified.room);
  assert.match((await execute('Calculate the wallpaper cost')).message, /₹47,900/);
});

test('spoken measurements, metric rectangles and wall batches use exact geometry and atomic undo', async t => {
  const { manager, execute } = await fixture(t);
  await execute('Draw a fourteen foot wall right then go down by six feet then go left by three and a half feet then go down by seven feet then go left by ten and a half feet then go up by thirteen feet');
  assert.equal(manager.snapshot().walls.length, 6);
  assert.equal(manager.snapshot().validation.validClosed, true);
  await execute('Undo');
  assert.equal(manager.snapshot().walls.length, 0);
  await execute('Redo');
  assert.equal(manager.snapshot().walls.length, 6);
  await manager.execute('project-new');
  await execute('Make a room 3.5 metres wide, 150 centimetres long and twelve feet six inches high');
  const state = manager.snapshot();
  assert.equal(state.room.measurementUnit, 'm');
  assert.ok(Math.abs(state.room.defaultHeightMm - 3810) < 1e-8);
  assert.equal(state.totals.floor, '5.25 sq m');
  await execute('Set room height to 2700 mm');
  assert.equal(manager.snapshot().room.defaultHeightMm, 2700);
});

test('asks for physical parameters and resolves contextual element edits', async t => {
  const { service, manager, execute } = await fixture(t);
  assert.equal((await service.execute('Create a room')).status, 'clarify');
  await execute('14 by 12 feet');
  assert.match((await service.execute('Add a window to Wall B')).message, /width, height, sill height/);
  assert.match((await service.execute('Five feet wide, four feet high and three feet above the floor')).message, /where/i);
  await execute('In the center');
  const original = manager.snapshot().room.architecturalElements[0];
  await execute('Move it two feet towards the end of its wall');
  assert.equal((await service.execute('Increase its height')).status, 'clarify');
  await execute('six inches');
  const updated = manager.snapshot().room.architecturalElements[0];
  assert.equal(Math.round(updated.offsetMm - original.offsetMm), 610);
  assert.equal(Math.round(updated.heightMm - original.heightMm), 152);
  await execute('Make it centered');
  assert.equal(manager.snapshot().room.architecturalElements[0].offsetMm, original.offsetMm);
  await execute('Delete the selected element', { element: updated.id });
  assert.equal(manager.snapshot().elements.length, 0);
});

test('rejects intersecting geometry and ambiguous targets without creating history', async t => {
  const { service, manager, execute } = await fixture(t);
  const failed = await service.execute('Go right by 14 feet then go down by 6 feet then go left by -5 feet');
  assert.equal(failed.status, 'error');
  assert.equal(manager.snapshot().walls.length, 0);
  assert.equal(manager.snapshot().canUndo, false);
  await execute(sample[0]);
  await execute('Rename Wall A to Hall Wall');
  await execute('Rename Wall B to Hall Wall');
  const state = manager.snapshot();
  assert.equal((await service.execute('Set Wall Hall Wall to 10 feet')).status, 'clarify');
  assert.deepEqual(manager.snapshot(), state);
  await execute('Wall A');
  assert.equal(manager.snapshot().walls[0].length, '10 ft');
  await execute('How tall is Wall B?');
  await execute('Change that wall to 13 feet');
  assert.equal(manager.snapshot().walls[1].length, '13 ft');
  assert.equal((await service.execute('Set wallpaper price')).status, 'clarify');
  await execute('85 rupees per square foot');
  assert.equal(manager.snapshot().project.price, '85');
  assert.equal((await service.execute('Create a 4 by 5 metres rectangular room')).status, 'error');
  assert.match((await execute('What is the floor area?')).message, /valid closed/);
});

test('wall and exposed face commands reuse shared coverage validation', async t => {
  const { service, manager, execute } = await fixture(t);
  for (const input of sample) await execute(input);
  await execute('Exclude Wall C');
  assert.match((await execute('What is the net wallpaper area?')).message, /359 sq ft/);
  await execute('Include all walls for wallpaper');
  assert.match((await execute('What is the net wallpaper area?')).message, /479 sq ft/);
  await execute('Add a centered 2 feet wide and 1 foot deep wall-attached pillar on Wall B');
  const pillar = manager.snapshot().elements.find(item => item.type === 'wall-pillar');
  assert.equal(pillar.validation.errors.length, 0);
  await execute('Exclude the front face of ' + pillar.name);
  assert.equal(manager.snapshot().netSurfaces.elements.find(item => item.id === pillar.id).faces
    .find(face => face.id.endsWith(':front')).included, false);
  assert.equal((await service.execute('Include the front face of Door 1')).status, 'error');
  const before = manager.snapshot();
  assert.equal((await service.execute('Wallpaper costs -85 rupees per square foot')).status, 'error');
  assert.deepEqual(manager.snapshot(), before);
});
