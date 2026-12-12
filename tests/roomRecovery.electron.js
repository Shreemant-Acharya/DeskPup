'use strict';

// Run with Electron. Only the two disposable child sessions use the test profile.
const assert = require('node:assert/strict');
const { app, BrowserWindow, dialog } = require('electron');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const mode = process.env.DESKPUP_TEST_RECOVERY_MODE;
const profile = process.env.DESKPUP_TEST_RECOVERY_PROFILE;
const state = window => window.webContents.executeJavaScript("pup.roomPlanner('snapshot').then(result => result.data)");
const command = (window, action, payload) => window.webContents.executeJavaScript(
  'pup.roomPlanner(' + JSON.stringify(action) + ',' + JSON.stringify(payload ?? {}) + ')');

async function waitFor(check, description) {
  for (let tries = 0; tries < 200; tries++) {
    const result = await check();
    if (result) return result;
    await delay(40);
  }
  throw new Error('Timed out waiting for ' + description);
}

function findWindow(name) {
  return BrowserWindow.getAllWindows().find(window => !window.webContents.isLoadingMainFrame() &&
    window.webContents.getURL().endsWith('/' + name));
}

async function child() {
  const file = path.join(profile, 'manual project.deskroom');
  const journal = path.join(profile, 'room-project-recovery.json');
  let quitChoice = 2, prompts = 0;
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  dialog.showMessageBox = async (_window, options) => {
    if (options.title === 'Recover Room Project') return { response: 0 };
    if (options.title === 'Unsaved Room Project') { prompts++; return { response: quitChoice }; }
    throw new Error('Unexpected dialog: ' + options.title);
  };
  const pet = await waitFor(() => findWindow('pet.html'), 'pet window');
  await pet.webContents.executeJavaScript('pup.openRoomPlanner()');
  const planner = await waitFor(() => findWindow('roomPlanner.html'), 'Room Planner');
  await waitFor(() => planner.webContents.executeJavaScript("document.getElementById('workspace').getAttribute('aria-busy') === 'false'"),
    'planner initialization and recovery prompt');
  if (mode === 'write') {
    assert.equal((await command(planner, 'add', { length: '14 ft', angle: 0 })).ok, true);
    assert.equal((await command(planner, 'project-save')).ok, true);
    assert.equal((await command(planner, 'add', { length: '12 ft', angle: 270 })).ok, true);
    await waitFor(async () => {
      try { return JSON.parse(await readFile(journal, 'utf8')).room.walls.length === 2; }
      catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    }, 'completed two-wall recovery journal');
    assert.equal(JSON.parse(await readFile(file, 'utf8')).room.walls.length, 1);
    app.exit(71);
    return;
  }
  const recovered = await state(planner);
  assert.equal(recovered.project.dirty, true);
  assert.equal(recovered.project.file, null);
  assert.equal(recovered.walls.length, 2);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).room.walls.length, 1);
  app.quit();
  await waitFor(() => prompts === 1, 'cancel quit with dirty recovered room');
  await delay(50);
  assert.equal(planner.isDestroyed(), false);
  assert.equal((await state(planner)).walls.length, 2);
  quitChoice = 1;
  app.quit();
}

function launch(runMode, directory, expected) {
  return new Promise((resolve, reject) => {
    const processHandle = spawn(process.execPath, [__filename], {
      env: { ...process.env, DESKPUP_TEST_RECOVERY_MODE: runMode, DESKPUP_TEST_RECOVERY_PROFILE: directory },
      stdio: 'inherit', windowsHide: true,
    });
    processHandle.once('error', reject);
    processHandle.once('exit', code => code === expected ? resolve() :
      reject(new Error('Recovery child ' + runMode + ' exited ' + code + ' instead of ' + expected)));
  });
}

async function parent() {
  const root = path.resolve(tmpdir());
  const prefix = 'deskpup-planner-restart-';
  const directory = await mkdtemp(path.join(root, prefix));
  try {
    await launch('write', directory, 71);
    await launch('restore', directory, 0);
    assert.equal(JSON.parse(await readFile(path.join(directory, 'manual project.deskroom'), 'utf8')).room.walls.length, 1);
    await assert.rejects(readFile(path.join(directory, 'room-project-recovery.json')), { code: 'ENOENT' });
    console.log('Recovery passed across an abrupt DeskPup exit and a fresh process. Cancel and Discard on app quit preserved the manual save.');
  } finally {
    if (path.dirname(directory) === root && path.basename(directory).startsWith(prefix)) {
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
}

function failure(error) { console.error(error); app.exit(1); }

if (mode) {
  app.setPath('userData', profile);
  require('../main');
  app.whenReady().then(child).catch(failure);
} else {
  app.whenReady().then(parent).then(() => app.exit(0), failure);
}
