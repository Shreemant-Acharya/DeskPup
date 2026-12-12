'use strict';

// Native project exchange verification. With a destination argument, change the
// notes and save the temporary copy before returning it to the next runner.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, dialog } = require('electron');
const { parseProject } = require('../src/core/roomProject');
const { estimateWallpaperCost } = require('../renderer/roomWallpaperCost');

const [original, destination] = process.argv.slice(2);

async function windowFor(name) {
  for (let i = 0; i < 200; i++) {
    const window = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/' + name) && !win.webContents.isLoadingMainFrame());
    if (window) return window;
    await delay(50);
  }
  throw new Error('Window unavailable: ' + name);
}

async function test() {
  const source = path.join(app.getPath('userData'), 'Exchange परियोजना.deskroom');
  await fs.copyFile(original, source);
  const before = parseProject(await fs.readFile(source, 'utf8'));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
  const pet = await windowFor('pet.html');
  await pet.webContents.executeJavaScript('pup.openRoomPlanner()');
  const planner = await windowFor('roomPlanner.html');
  const run = (name, payload) => planner.webContents.executeJavaScript(
    'pup.roomPlanner(' + JSON.stringify(name) + ',' + JSON.stringify(payload ?? {}) + ')');
  const opened = await run('project-open');
  assert.equal(opened.ok, true, JSON.stringify(opened.errors));
  const view = opened.data.snapshot;
  assert.deepEqual(view.room, before.room);
  assert.deepEqual(view.reference, before.reference);
  assert.equal(view.project.price, '100');
  assert.equal(view.totals.perimeter, '52 ft');
  assert.equal(view.totals.floor, '168 sq ft');
  assert.equal(view.totals.gross, '520 sq ft');
  assert.ok(Math.abs(view.netSurfaces.categoriesMm2.door / view.surfaceUnits.ft ** 2 - 21) < 1e-9);
  assert.ok(Math.abs(view.netSurfaces.categoriesMm2.window / view.surfaceUnits.ft ** 2 - 20) < 1e-9);
  assert.ok(Math.abs(view.netSurfaces.finalSelectedMm2 / view.surfaceUnits.ft ** 2 - 479) < 1e-9);
  const estimate = estimateWallpaperCost(view.netSurfaces, view.project.price, view.surfaceUnits.ft);
  assert.equal(estimate.status, 'estimated');
  assert.ok(Math.abs(estimate.total - 47900) < 1e-8);
  assert.ok(view.reference?.calibration);
  const asset = await run('reference-asset', { id: view.reference.id });
  assert.equal(asset.ok, true);
  assert.deepEqual(Buffer.from(asset.data.bytes), before.asset.bytes);

  if (destination) {
    const reply = await run('project-details', { name: view.project.name, notes: 'Verified on ' + process.platform + '/' + process.arch });
    assert.equal(reply.ok, true);
    assert.equal((await run('project-save')).ok, true);
    const edited = parseProject(await fs.readFile(source, 'utf8'));
    assert.deepEqual(edited.room, before.room);
    assert.deepEqual(edited.reference, before.reference);
    assert.deepEqual(edited.asset.bytes, before.asset.bytes);
    assert.equal(edited.meta.id, before.meta.id);
    assert.equal(edited.meta.price, before.meta.price);
    assert.equal(edited.meta.notes, 'Verified on ' + process.platform + '/' + process.arch);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(source, destination);
  } else if (process.platform === 'win32') {
    assert.match(view.project.notes, /^Verified on darwin\/(arm64|x64)$/);
  }
  console.log('Portable project verified on ' + process.platform + '/' + process.arch);
}

async function main() {
  if (!original) throw new Error('Usage: electron tests/roomExchange.electron.js <reference> [edited-output]');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'deskpup-exchange-'));
  app.setPath('userData', profile);
  require('../main');
  await app.whenReady();
  app.on('quit', () => {
    try { require('node:fs').rmSync(profile, { recursive: true, force: true }); }
    catch { /* Chromium can hold a temporary profile during native shutdown. */ }
  });
  await test();
}

main().then(() => app.exit(0), error => { console.error(error); app.exit(1); });
