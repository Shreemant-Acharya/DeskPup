'use strict';

const { access, rename, unlink } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { createPlannerSession } = require('./core/roomPlanner');
const {
  ProjectError, metadata, priceText, serializeProject, parseProject, readBounded, writeAtomic, projectExtension,
} = require('./core/roomProject');

const recentLimit = 12;
const recentBytes = 64 * 1024;
const recoveryDelay = 800;
const filter = { name: 'DeskPup room project', extensions: ['deskroom'] };
const now = () => new Date().toISOString();
const safeFilename = name => name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/g, '').slice(0, 80) || 'Room project';
const samePath = (a, b) => a && b && (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const errorMessage = error => {
  if (error instanceof ProjectError || error.name === 'ReferenceImageError') return error.message;
  if (error.errors?.[0]?.message) return error.errors[0].message;
  if (error.code === 'ENOSPC') return 'There is not enough disk space to finish this action.';
  if (['EACCES', 'EPERM', 'EBUSY'].includes(error.code)) return 'DeskPup cannot access this location. Check permissions or close the file in other apps.';
  if (error.code === 'ENOENT') return 'The file or location is no longer available.';
  return 'DeskPup could not complete the project file operation.';
};

function createProjectManager({ directory, dialog, getWindow, verifyImage = async () => {} }) {
  const recoveryFile = path.join(directory, 'room-project-recovery.json');
  const recentsFile = path.join(directory, 'room-project-recents.json');
  let planner = createPlannerSession(), meta = metadata(), file = null, recent = [];
  let timer, running = false, closed = false, recoveryKnown = false, initialized;
  let journal = Promise.resolve(), signedRoom, roomSignature;
  let baseline = signature(), observed = baseline, forceUnsaved = false;

  function signature() {
    const { room, reference } = planner.projectSource();
    if (signedRoom !== room) {
      signedRoom = room;
      roomSignature = JSON.stringify(room);
    }
    return roomSignature + JSON.stringify([reference, meta.name, meta.notes, planner.wallpaperPrice()]);
  }

  function dirty() { return forceUnsaved || signature() !== baseline; }

  function currentMeta() { return { ...meta, price: planner.wallpaperPrice() }; }

  function info() { return { ...currentMeta(), file, dirty: dirty(), recent }; }

  function snapshot(next = planner.snapshot()) { return { ...next, project: info() }; }

  function removeRecovery() {
    clearTimeout(timer);
    journal = journal.catch(() => {}).then(() => unlink(recoveryFile).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    }));
    return journal;
  }

  function queueRecovery() {
    const source = planner.projectSource(), time = now();
    const details = { ...currentMeta(), modifiedAt: time < meta.createdAt ? meta.createdAt : time };
    journal = journal.catch(() => {}).then(() => writeAtomic(recoveryFile, serializeProject(details, source)));
    return journal;
  }

  function journalError(error) {
    const window = getWindow();
    if (window && !window.isDestroyed()) {
      window.webContents.send('room-project-recovery-error', 'Crash recovery could not be updated. ' + errorMessage(error));
    }
  }

  function afterChange() {
    const current = signature();
    if (observed === current) return;
    observed = current;
    clearTimeout(timer);
    if (dirty()) timer = setTimeout(() => queueRecovery().catch(journalError), recoveryDelay);
    else void removeRecovery().catch(journalError);
  }

  function dispatch(action, payload) {
    if (running || closed) throw new ProjectError('Finish the current project action first.');
    const next = planner.dispatch(action, payload);
    afterChange();
    return snapshot(next);
  }

  function applyCommandSteps(steps, label, verify) {
    if (running || closed || recoveryKnown) throw new ProjectError('Finish the current project action first.');
    const next = planner.applyCommandSteps(steps, label, verify);
    afterChange();
    return snapshot(next);
  }

  async function persistRecent() {
    try { await writeAtomic(recentsFile, JSON.stringify(recent), recentBytes); }
    catch (error) { journalError(error); }
  }

  async function remember() {
    recent = [{ name: meta.name, file, openedAt: now() }, ...recent.filter(entry => !samePath(entry.file, file))].slice(0, recentLimit);
    // The project write has succeeded even if the separate recent list cannot be updated.
    await persistRecent();
  }

  async function restore(filePath) {
    const data = parseProject(await readBounded(filePath));
    if (data.reference) await verifyImage(data.asset, data.reference);
    const next = createPlannerSession({ ...data, price: data.meta.price });
    next.snapshot();
    return { planner: next, meta: data.meta };
  }

  function replace(next, filePath = null, recovered = false) {
    planner = next.planner;
    meta = next.meta;
    file = filePath;
    baseline = observed = signature();
    forceUnsaved = recovered;
  }

  async function save(asCopy = false, suggestion) {
    let target = file;
    if (!target || asCopy) {
      const selection = await dialog.showSaveDialog(getWindow(), {
        title: asCopy ? 'Save Room Project As' : 'Save Room Project',
        defaultPath: suggestion ? path.join(file ? path.dirname(file) : '.', safeFilename(suggestion) + '.deskroom') : asCopy && file ? path.join(path.dirname(file), safeFilename(meta.name) + ' copy.deskroom') :
          safeFilename(meta.name) + '.deskroom',
        filters: [filter],
      });
      if (selection.canceled || !selection.filePath) return false;
      target = projectExtension(selection.filePath);
      if (asCopy && samePath(file, target)) throw new ProjectError('Choose a different file for Save As.');
      if (target !== selection.filePath) {
        const overwrite = await fileExists(target);
        if (overwrite) {
          const result = await dialog.showMessageBox(getWindow(), {
            type: 'warning', message: 'Replace the existing project file?', detail: target,
            buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1,
          });
          if (result.response !== 0) return false;
        }
      }
    }
    const time = now();
    const nextMeta = asCopy && file ? { ...metadata(meta.name, time), notes: meta.notes, price: planner.wallpaperPrice() } :
      { ...currentMeta(), modifiedAt: time < meta.createdAt ? meta.createdAt : time };
    await writeAtomic(target, serializeProject(nextMeta, planner.projectSource()));
    meta = nextMeta;
    file = target;
    baseline = observed = signature();
    forceUnsaved = false;
    await removeRecovery().catch(journalError);
    await remember();
    return true;
  }

  async function fileExists(target) {
    try { await access(target); return true; }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  }

  async function mayLeave() {
    if (!dirty()) return true;
    const result = await dialog.showMessageBox(getWindow(), {
      type: 'warning', title: 'Unsaved Room Project', message: 'Save changes to “' + meta.name + '”?',
      detail: 'Discard removes the unsaved work and its recovery snapshot.',
      buttons: ['Save', 'Discard', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
    });
    if (result.response === 0) return save();
    return result.response === 1;
  }

  function initialize() {
    initialized ??= (async () => {
      try {
        const value = JSON.parse(await readBounded(recentsFile, recentBytes));
        if (Array.isArray(value)) recent = value.slice(0, recentLimit).filter(entry =>
          typeof entry?.name === 'string' && entry.name.length <= 100 && typeof entry.file === 'string' &&
          entry.file.length <= 4096 && path.isAbsolute(entry.file) && /\.deskroom$/i.test(entry.file) &&
          Number.isFinite(Date.parse(entry.openedAt)));
      } catch (error) { if (error.code !== 'ENOENT') journalError(error); }
      try { recoveryKnown = await fileExists(recoveryFile); }
      catch (error) { journalError(error); }
    })();
    return initialized;
  }

  async function offerRecovery() {
    await initialize();
    if (!recoveryKnown || running || closed) return null;
    running = true;
    try {
      const result = await dialog.showMessageBox(getWindow(), {
        type: 'question', title: 'Recover Room Project', message: 'Recover the previous Room Planner session?',
        detail: 'DeskPup found an autosaved snapshot. Recover opens an unsaved copy and keeps the original project file intact.',
        buttons: ['Recover', 'Discard'], defaultId: 0, cancelId: 0, noLink: true,
      });
      if (result.response === 1) await removeRecovery();
      else {
        try { replace(await restore(recoveryFile), null, true); }
        catch (error) {
          const choice = await dialog.showMessageBox(getWindow(), {
            type: 'warning', message: 'The autosaved project could not be recovered.', detail: errorMessage(error),
            buttons: ['Keep snapshot', 'Discard snapshot'], cancelId: 0, defaultId: 0,
          });
          if (choice.response === 1) await removeRecovery();
          else await rename(recoveryFile, path.join(directory, 'kept-recovery-' + randomUUID() + '.deskroom'));
        }
      }
      recoveryKnown = false;
      return snapshot();
    } finally { running = false; }
  }

  async function execute(action, payload, onExport) {
    await initialize();
    if (running || closed || recoveryKnown) throw new ProjectError('Finish the current project action first.');
    running = true;
    try {
      switch (action) {
        case 'project-save':
        case 'project-save-as':
          return await save(action === 'project-save-as', action === 'project-save-as' && typeof payload?.name === 'string' && payload.name.trim() ? payload.name.slice(0, 100) : undefined) ? { project: info() } : null;
        case 'project-new':
          if (!await mayLeave()) return null;
          await removeRecovery();
          replace({ planner: createPlannerSession(), meta: metadata() });
          return { snapshot: snapshot() };
        case 'project-open':
        case 'project-open-recent': {
          let target = recent.find(entry => entry.file === payload?.file)?.file;
          if (action === 'project-open') {
            const selection = await dialog.showOpenDialog(getWindow(), {
              title: 'Open Room Project', filters: [filter], properties: ['openFile'],
            });
            if (selection.canceled) return null;
            target = selection.filePaths[0];
          }
          if (!target || !/\.deskroom$/i.test(target)) throw new ProjectError('Select a .deskroom project file.');
          // Validate before asking to replace the project. A bad file leaves even its recovery snapshot intact.
          const restored = await restore(target);
          if (!await mayLeave()) return null;
          // Save may have just updated the file being opened.
          const next = samePath(file, target) && restored.meta.modifiedAt !== meta.modifiedAt ? await restore(target) : restored;
          await removeRecovery();
          replace(next, target);
          await remember();
          return { snapshot: snapshot() };
        }
        case 'project-details': {
          const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
          if (!name || name.length > 100 || typeof payload.notes !== 'string' || payload.notes.length > 8000) {
            throw new ProjectError('Enter a project name of up to 100 characters and notes of up to 8,000 characters.');
          }
          meta = { ...meta, name, notes: payload.notes };
          afterChange();
          return { project: info() };
        }
        case 'project-price': {
          if (!priceText(payload?.price)) throw new ProjectError('Enter a non-negative wallpaper price.');
          planner.setWallpaperPrice(payload.price, false);
          afterChange();
          return { project: info() };
        }
        case 'project-forget':
          recent = recent.filter(entry => entry.file !== payload?.file);
          await persistRecent();
          return { project: info() };
        case 'project-export': case 'project-export-elevations': case 'project-export-elevation': case 'project-export-finish':
          return await onExport(action, getWindow(), payload, meta, planner.snapshot());
        default:
          throw new ProjectError('That project action is unavailable.');
      }
    } finally { running = false; }
  }

  function applyAssistantPrice(price) {
    if (running || closed || recoveryKnown) throw new ProjectError('Finish the current project action first.');
    if (!priceText(price)) throw new ProjectError('Enter a non-negative wallpaper price.');
    const next = planner.setWallpaperPrice(price, true);
    afterChange();
    return snapshot(next);
  }

  async function close({ quitting = false } = {}) {
    if (running) return false;
    running = true;
    try {
      if (!await mayLeave()) return false;
      if (!recoveryKnown) await removeRecovery();
      if (dirty()) replace({ planner: createPlannerSession(), meta: metadata() });
      closed = quitting;
      return true;
    } finally { running = false; }
  }

  return { get planner() { return planner; }, initialize, offerRecovery, snapshot, dispatch, applyCommandSteps, applyAssistantPrice, execute, close };
}

module.exports = { createProjectManager, safeFilename, errorMessage };
