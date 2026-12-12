'use strict';
const { app, BrowserWindow, Tray, Menu, ipcMain, globalShortcut, screen, clipboard, nativeImage, shell, protocol, net, session, dialog, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { solve } = require('./src/core/solver');
const { searchFurniture, furnitureWords } = require('./src/core/furniture');
const { createProjectManager, errorMessage } = require('./src/roomProjectManager');
const { ProjectError } = require('./src/core/roomProject');
const { createProjectExporter } = require('./src/roomProjectExport');
const { createRoomAssistant } = require('./src/core/roomCommands');
const { parseCommands, normalized } = require('./src/core/roomCommandParser');
const { RoomGeometryError } = require('./src/core/roomGeometry');
const { MAX_BYTES: MAX_REFERENCE_BYTES, FORMATS: REFERENCE_FORMATS, ReferenceImageError, inspectImage } = require('./src/core/roomReference');
const ocr = require('./src/ocr');
const { WORDS: VOICE_WORDS, voiceToDisplay } = require('./src/core/voiceText');
const { convertNumberWords } = require('./src/core/numberWords');
const { desktopPreferences, loginItemOptions, formatShortcut, microphonePage } = require('./src/desktopPlatform');
const mac = process.platform === 'darwin';
const desktop = desktopPreferences(process.platform);

// Offline voice: the renderer's vosk-browser fetches the bundled model through this private scheme
// (it cannot fetch file: URLs). Packaged builds unpack the model from the asar (build.asarUnpack).
const VOICE_MODEL = path.join(__dirname, 'assets', 'models', 'vosk-model-small-en-in-0.4.tar.gz')
  .replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
protocol.registerSchemesAsPrivileged([
  { scheme: 'deskpup', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

if (process.platform === 'win32') app.setAppUserModelId('app.deskpup.desktop');
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

// ---------------- settings ----------------
const DEFAULTS = {
  decimals: 2,
  bubbleTimeout: 8,          // seconds
  pet: 'default',
  petScale: 4,               // display size = 32px x scale (the 64px sprite at half that)
  hotkeyType: desktop.hotkeyType,
  hotkeyVoice: desktop.hotkeyVoice,
  startWithWindows: false,
  startAtLogin: false,
  furnitureUnit: 'mm',
  x: null, y: null,          // pet's top-left on screen
};
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settings = { ...DEFAULTS };
function loadSettings() {
  try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; } catch { settings = { ...DEFAULTS }; }
}
function saveSettings() {
  try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch (e) { console.error(e); }
}

// ---------------- pet assets ----------------
const MOODS = ['idle', 'listening', 'thinking', 'answering', 'confused'];
// Built-in pets ship in assets/pets/<dir>. "default" (Duster) is used when nothing else loads.
const BUILTIN_PETS = [
  { id: 'default', dir: 'duster', name: 'Duster (built-in)' },
  { id: '@biscuit', dir: 'biscuit', name: 'Biscuit (built-in)' },
];
const builtinPetDir = (b) => path.join(__dirname, 'assets', 'pets', b.dir);
function loadPet(dir) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'pet.json'), 'utf8')); } catch {}
  const frames = {};
  for (const mood of MOODS) {
    frames[mood] = files
      .map((f) => ({ f, m: new RegExp(`^${mood}_(\\d+)\\.png$`, 'i').exec(f) }))
      .filter((x) => x.m).sort((a, b) => a.m[1] - b.m[1])
      .map((x) => pathToFileURL(path.join(dir, x.f)).href);
  }
  if (!frames.idle.length) return null;
  for (const mood of MOODS) if (!frames[mood].length) frames[mood] = frames.idle; // missing mood -> idle
  const fps = typeof meta.fps === 'number' ? Object.fromEntries(MOODS.map((m) => [m, meta.fps])) : { idle: 4, listening: 6, thinking: 6, answering: 8, confused: 4, ...(meta.fps || {}) };
  const scale = typeof meta.scale === 'number' && isFinite(meta.scale) ? Math.min(2, Math.max(0.5, meta.scale)) : 1;
  return { frames, fps, scale };
}
// Custom pets: %APPDATA%/DeskPup/pets/<folder>/ with idle_1.png, idle_2.png, ... and an optional pet.json.
function userPetsDir() {
  const d = path.join(app.getPath('userData'), 'pets');
  try { fs.mkdirSync(d, { recursive: true }); } catch {}
  return d;
}
function listPets() {
  const pets = BUILTIN_PETS.filter((b) => fs.existsSync(path.join(builtinPetDir(b), 'idle_1.png'))).map(({ id, name }) => ({ id, name }));
  let dirs = [];
  try { dirs = fs.readdirSync(userPetsDir(), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).filter((n) => !n.startsWith('@')); } catch {}
  for (const id of dirs.sort((a, b) => a.localeCompare(b))) {
    const dir = path.join(userPetsDir(), id);
    let files = [];
    try { files = fs.readdirSync(dir); } catch {}
    if (!files.some((f) => /^idle_\d+\.png$/i.test(f))) continue;
    let name = id;
    try { const m = JSON.parse(fs.readFileSync(path.join(dir, 'pet.json'), 'utf8')); if (m && typeof m.name === 'string' && m.name.trim()) name = m.name.trim(); } catch {}
    pets.push({ id, name });
  }
  return pets;
}
let pet = null;
function currentPet() {
  let p = null;
  const builtin = BUILTIN_PETS.find((b) => b.id === settings.pet);
  if (builtin) p = loadPet(builtinPetDir(builtin));
  else if (settings.pet) p = loadPet(path.join(userPetsDir(), path.basename(settings.pet)));
  for (const b of BUILTIN_PETS) p = p || loadPet(builtinPetDir(b));
  pet = p;
  return pet;
}

// ---------------- history ----------------
const historyFile = () => path.join(app.getPath('userData'), 'history.json');
let history = [];
function loadHistory() {
  try { const h = JSON.parse(fs.readFileSync(historyFile(), 'utf8')); history = Array.isArray(h) ? h.filter((x) => x && typeof x.q === 'string').slice(-20) : []; } catch { history = []; }
}
function addHistory(entry) {
  const q = String(entry && entry.q || '').trim().slice(0, 300);
  if (!q) return;
  const r = String(entry && entry.r || '').slice(0, 100);
  history = history.filter((h) => h.q !== q);
  history.push({ q, r });
  history = history.slice(-20);
  try { fs.mkdirSync(path.dirname(historyFile()), { recursive: true }); fs.writeFileSync(historyFile(), JSON.stringify(history, null, 2)); } catch (e) { console.error(e); }
  for (const w of [win, settingsWin]) if (w) w.webContents.send('history', history);
  if (tray) buildTrayMenu();
}

// ---------------- geometry ----------------
// The window is larger than the pet: room for the bubble on either side and buttons/input above/below.
const SIDE = 340, TOP = 120, BOTTOM = 132; // TOP/BOTTOM leave room for the input box plus a strip of snip thumbnails
const petSize = () => Math.round(32 * settings.petScale * ((pet && pet.scale) || 1));
const winSize = () => ({ width: petSize() + SIDE * 2, height: petSize() + TOP + BOTTOM });
const petOffset = () => ({ x: SIDE, y: TOP });

function displayFor(pt) { return screen.getDisplayNearestPoint(pt); }
function clampPet(x, y) {
  const s = petSize();
  const wa = displayFor({ x: x + s / 2, y: y + s / 2 }).workArea;
  return {
    x: Math.round(Math.min(Math.max(x, wa.x), wa.x + wa.width - s)),
    y: Math.round(Math.min(Math.max(y, wa.y), wa.y + wa.height - s)),
  };
}
function defaultPetPos() {
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: wa.x + wa.width - petSize() - 60, y: wa.y + wa.height - petSize() - 30 };
}
function placeWindowForPet(px, py) {
  const off = petOffset(), sz = winSize();
  win.setBounds({ x: px - off.x, y: py - off.y, width: sz.width, height: sz.height });
}
function petPos() { const b = win.getBounds(), off = petOffset(); return { x: b.x + off.x, y: b.y + off.y }; }
function sendLayout() {
  if (!win) return;
  const p = petPos(), s = petSize();
  const wa = displayFor({ x: p.x + s / 2, y: p.y + s / 2 }).workArea;
  const roomRight = wa.x + wa.width - (p.x + s);
  const roomBelow = wa.y + wa.height - (p.y + s);
  const b = win.getBounds();
  win.webContents.send('layout', {
    petX: petOffset().x, petY: petOffset().y, petSize: s,
    bubbleSide: roomRight >= 320 ? 'right' : 'left',
    inputAbove: roomBelow < 120,
    menuBelow: p.y - wa.y < 48,
    visibleTop: Math.max(0, wa.y - b.y),
    visibleBottom: Math.min(b.height, wa.y + wa.height - b.y),
    visibleLeft: Math.max(0, wa.x - b.x),
    visibleRight: Math.min(b.width, wa.x + wa.width - b.x),
  });
}
function reclamp() {
  if (!win) return;
  const p = petPos(), c = clampPet(p.x, p.y);
  placeWindowForPet(c.x, c.y);
  settings.x = c.x; settings.y = c.y; saveSettings();
  sendLayout();
}

// ---------------- pet window ----------------
let win = null, tray = null, settingsWin = null, furnitureWin = null;
let roomPlannerWin = null, roomProjects = null, roomExport = null, roomQuitApproved = false;
let dragTimer = null, dragOffset = null;
const petWindowLevel = mac ? 'floating' : 'screen-saver';

function revealWindow(window) {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function createPetWindow() {
  const sz = winSize();
  win = new BrowserWindow({
    ...sz,
    frame: false, transparent: true, hasShadow: false, resizable: false, maximizable: false, minimizable: false,
    fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, show: false, backgroundColor: '#00000000',
    title: 'DeskPup', icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, petWindowLevel);
  if (mac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(true, { forward: true });
  win.on('blur', () => { win.setAlwaysOnTop(true, petWindowLevel); win.webContents.send('blur'); stopDrag(); });
  win.on('closed', () => { win = null; });

  const start = settings.x != null ? clampPet(settings.x, settings.y) : defaultPetPos();
  placeWindowForPet(start.x, start.y);
  win.loadFile(path.join(__dirname, 'renderer', 'pet.html'));
  win.webContents.once('did-finish-load', () => {
    win.webContents.send('pet', currentPet());
    win.webContents.send('settings', settings);
    sendLayout();
    win.showInactive();
  });
}

function stopDrag() {
  if (!dragTimer) return;
  clearInterval(dragTimer); dragTimer = null; dragOffset = null;
  reclamp();
}

ipcMain.on('set-ignore', (_e, ignore) => {
  if (!win) return;
  if (ignore) win.setIgnoreMouseEvents(true, { forward: true }); else win.setIgnoreMouseEvents(false);
});
ipcMain.on('drag-start', () => {
  if (!win || dragTimer) return;
  const c = screen.getCursorScreenPoint(), b = win.getBounds();
  dragOffset = { x: c.x - b.x, y: c.y - b.y };
  const { width, height } = winSize();
  dragTimer = setInterval(() => {
    if (!win) return stopDrag();
    const p = screen.getCursorScreenPoint();
    win.setBounds({ x: p.x - dragOffset.x, y: p.y - dragOffset.y, width, height });
  }, 16);
});
ipcMain.on('drag-end', stopDrag);

ipcMain.handle('solve', (_e, q) => {
  const answer = solve(String(q || ''), { decimals: settings.decimals });
  return answer.ok ? answer : searchFurniture(q, { selected: settings.furnitureUnit }) || answer;
});
ipcMain.handle('furniture-search', (_e, query, category) => searchFurniture(query, {
  browse: true, category, selected: settings.furnitureUnit,
}));
ipcMain.handle('furniture-unit', (_e, selected) => {
  if (['mm', 'cm', 'm', 'in', 'ft', 'ft-in'].includes(selected) && selected !== settings.furnitureUnit) {
    settings.furnitureUnit = selected;
    saveSettings();
    if (win) win.webContents.send('furniture-unit', selected);
    if (furnitureWin) furnitureWin.webContents.send('furniture-unit', selected);
  }
  return settings.furnitureUnit;
});
ipcMain.handle('ocr', (_e, dataUrl) => ocr.recognize(dataUrl));
const roomVoiceWords = ('room planner create make rectangular rectangle wide width long length high height deep depth ' +
  'right left up down towards upwards downwards degrees wall walls angle go close rename delete remove draw edit ' +
  'door window windows pillar pillars standalone corner attached beam beams niche recess projection sill ' +
  'center centered centre centred start starting end ending opposite above floor ceiling level position move ' +
  'include exclude eligible exposed front back face faces underside top bottom surfaces ' +
  'perimeter area gross net selected wallpaper coverage cost costs price rupees rate material calculate estimate ' +
  'open show switch manual measurements drawing workspace elevation dimensions reference image hide select ' +
  'zoom fit view new project save as recent export report undo redo placement change last undo ' +
  'detach increase decrease named called b. d. e. f. g. p. n. pdf png').split(' ');
ipcMain.handle('voice-words', () => [...new Set([...VOICE_WORDS, ...furnitureWords, ...roomVoiceWords])]);
ipcMain.handle('voice-clean', (_e, text) => voiceToDisplay(String(text || ''), convertNumberWords));
ipcMain.on('copy', (_e, text) => clipboard.writeText(String(text)));
ipcMain.handle('get-history', () => history);
ipcMain.on('add-history', (_e, entry) => addHistory(entry));
ipcMain.handle('list-pets', () => listPets());
ipcMain.handle('open-pets-folder', () => shell.openPath(userPetsDir()));
ipcMain.on('focus-me', () => { if (win) { win.show(); win.focus(); } });

// ---------------- hotkeys ----------------
let hotkeyErrors = [];
function registerHotkeys() {
  globalShortcut.unregisterAll();
  hotkeyErrors = [];
  const bind = (acc, fn, name) => {
    if (!acc) return;
    try { if (!globalShortcut.register(acc, fn)) hotkeyErrors.push(`${name} (${acc}) is used by another app`); }
    catch { hotkeyErrors.push(`${name} (${acc}) is not a valid shortcut`); }
  };
  bind(settings.hotkeyType, () => openMode('type'), 'Type');
  bind(settings.hotkeyVoice, () => openMode('voice'), 'Voice');
  tray?.setToolTip('DeskPup · ' + (settings.hotkeyType ? formatShortcut(settings.hotkeyType) + ' to type' : 'Open the assistant from the menu'));
}
function openMode(mode) {
  if (!win) return;
  if (!win.isVisible()) win.showInactive();
  if (mode === 'type') { win.show(); win.focus(); }
  win.webContents.send('mode', mode);
}

// ---------------- tray ----------------
function togglePet() {
  if (!win) return;
  if (win.isVisible()) win.hide(); else { win.showInactive(); win.setAlwaysOnTop(true, petWindowLevel); }
  buildTrayMenu();
}
function buildTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: win && win.isVisible() ? 'Hide DeskPup' : 'Show DeskPup', click: togglePet },
    { label: 'Type a calculation', click: () => openMode('type') },
    { label: 'Room Planner', click: openRoomPlanner },
    { label: 'Recent answers', submenu: history.length
      ? history.slice().reverse().map((h) => ({ label: trayLabel(h), click: () => clipboard.writeText(h.r || h.q) }))
      : [{ label: '(none yet)', enabled: false }] },
    { type: 'separator' },
    { label: 'Settings…', click: openSettings },
    { label: desktop.loginLabel, type: 'checkbox', enabled: loginAvailable(), checked: !!settings[desktop.loginKey],
      click: item => setStartAtLogin(item.checked) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
}
function trayLabel(h) {
  const t = h.r ? `${h.q}  =  ${h.r}` : h.q;
  return (t.length > 60 ? t.slice(0, 59) + '…' : t).replace(/&/g, '&&');
}
function createTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
  let icon = img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 16, height: 16, quality: 'best' });
  if (mac) {
    icon = nativeImage.createEmpty();
    if (!img.isEmpty()) {
      icon.addRepresentation({ scaleFactor: 1, buffer: img.resize({ width: 16, height: 16 }).toPNG() });
      icon.addRepresentation({ scaleFactor: 2, buffer: img.toPNG() });
    }
    icon.setTemplateImage(true);
  }
  tray = new Tray(icon);
  if (!mac) tray.on('click', togglePet);
  buildTrayMenu();
}
function loginAvailable() { return !mac || app.isPackaged; }
let loginError = '';
function setStartAtLogin(on) {
  const options = loginItemOptions(process.platform, !!on, {
    packaged: app.isPackaged, execPath: process.execPath, appPath: app.getAppPath(),
  });
  loginError = '';
  try {
    if (options) {
      app.setLoginItemSettings(options);
      settings[desktop.loginKey] = !!on;
      saveSettings();
    }
  } catch (error) {
    console.error('Cannot update DeskPup login item:', error);
    loginError = 'Could not change startup. Check your system login item settings.';
  }
  buildTrayMenu();
  if (settingsWin) settingsWin.webContents.send('settings', publicSettings());
}

// ---------------- settings window ----------------
function publicSettings() {
  return { ...settings, hotkeyErrors, loginLabel: desktop.loginLabel, microphoneHelp: desktop.microphoneHelp,
    loginEnabled: settings[desktop.loginKey], loginAvailable: loginAvailable(), loginError };
}
function createMacMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'DeskPup', submenu: [
      { label: 'Settings…', accelerator: 'Command+,', click: openSettings },
      { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
      { type: 'separator' }, { role: 'quit' },
    ] },
    { role: 'editMenu' },
    { label: 'Tools', submenu: [
      { label: 'Show or Hide Pet', click: togglePet },
      { label: 'Open Assistant', click: () => openMode('type') },
      { label: 'Furniture Dimensions Library', click: () => openFurniture() },
      { label: 'Room Planner', click: openRoomPlanner },
    ] },
    { role: 'windowMenu' },
  ]));
}
function openSettings() {
  if (settingsWin) { revealWindow(settingsWin); return; }
  settingsWin = new BrowserWindow({
    width: 460, height: 760, resizable: false, maximizable: false, minimizable: mac, title: 'DeskPup Settings',
    icon: path.join(__dirname, 'assets', 'icon.png'), autoHideMenuBar: true, backgroundColor: '#1b2235',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (!mac) settingsWin.setMenu(null);
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWin.on('closed', () => { settingsWin = null; });
}
ipcMain.handle('get-settings', () => publicSettings());
ipcMain.handle('save-settings', (_e, patch) => {
  const prev = { ...settings };
  const clean = {};
  if (patch.decimals != null) clean.decimals = Math.min(4, Math.max(0, Math.round(+patch.decimals)));
  if (patch.bubbleTimeout != null) clean.bubbleTimeout = Math.min(60, Math.max(2, +patch.bubbleTimeout));
  if (patch.petScale != null) clean.petScale = Math.min(6, Math.max(2, Math.round(+patch.petScale)));
  if (typeof patch.hotkeyType === 'string') clean.hotkeyType = patch.hotkeyType;
  if (typeof patch.hotkeyVoice === 'string') clean.hotkeyVoice = patch.hotkeyVoice;
  if (typeof patch.pet === 'string' && listPets().some((p) => p.id === patch.pet)) clean.pet = patch.pet;
  Object.assign(settings, clean);
  saveSettings();
  if (clean.hotkeyType !== prev.hotkeyType || clean.hotkeyVoice !== prev.hotkeyVoice) registerHotkeys();
  const login = patch.loginEnabled ?? (!mac ? patch.startWithWindows : undefined);
  if (typeof login === 'boolean' && login !== prev[desktop.loginKey]) setStartAtLogin(login);
  if (win) {
    const petChanged = clean.pet != null && clean.pet !== prev.pet;
    if (petChanged) win.webContents.send('pet', currentPet());
    if (petChanged || settings.petScale !== prev.petScale) { const p = petPos(); const c = clampPet(p.x, p.y); placeWindowForPet(c.x, c.y); settings.x = c.x; settings.y = c.y; saveSettings(); sendLayout(); }
    win.webContents.send('settings', settings);
  }
  return publicSettings();
});
ipcMain.on('open-settings', openSettings);

function openFurniture(query) {
  if (!furnitureWin) {
    furnitureWin = new BrowserWindow({
      width: 950, height: 690, minWidth: 360, minHeight: 360, show: false,
      title: 'Furniture Dimensions Library', backgroundColor: '#1b2235',
      icon: path.join(__dirname, 'assets', 'icon.png'), autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    if (!mac) furnitureWin.setMenu(null);
    furnitureWin.on('closed', () => { furnitureWin = null; });
    furnitureWin.loadFile(path.join(__dirname, 'renderer', 'library.html'));
  }
  const library = furnitureWin;
  const showLibrary = () => {
    if (library.isDestroyed()) return;
    library.webContents.send('furniture-query', String(query || '').slice(0, 200));
    library.show();
    library.focus();
  };
  if (library.webContents.isLoadingMainFrame()) library.webContents.once('did-finish-load', showLibrary);
  else showLibrary();
}
ipcMain.on('open-furniture', (_e, query) => openFurniture(query));
ipcMain.on('close-furniture', (event) => {
  if (furnitureWin?.webContents === event.sender) furnitureWin.close();
});

let roomAssistant, plannerReady, plannerSelection = {}, assistantBusy = false;

function openRoomPlanner() {
  if (roomPlannerWin) {
    if (roomPlannerWin.isMinimized()) roomPlannerWin.restore();
    if (!roomPlannerWin.webContents.isLoadingMainFrame()) roomPlannerWin.show();
    return;
  }
  roomExport ??= createProjectExporter({ dialog, tempDirectory: app.getPath('temp') });
  roomProjects ??= createProjectManager({
    directory: app.getPath('userData'), dialog, getWindow: () => roomPlannerWin, verifyImage: verifyProjectImage,
  });
  roomAssistant ??= createRoomAssistant(roomProjects);
  let markReady, settled = true;
  function resetReady() {
    if (!settled) return;
    settled = false;
    plannerReady = new Promise(resolve => { markReady = resolve; });
  }
  function finishReady(success) {
    settled = true;
    markReady(success);
  }
  resetReady();
  const window = roomPlannerWin = new BrowserWindow({
    width: 1280, height: 820, minWidth: 360, minHeight: 480, show: false, resizable: true,
    title: 'DeskPup Room Planner', icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: '#172033', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (!mac) window.setMenu(null);
  window.once('ready-to-show', () => window.show());
  let closeApproved = false, closing = false;
  window.on('close', event => {
    if (closeApproved || roomQuitApproved) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    roomProjects.close().then(approved => {
      if (approved && !window.isDestroyed()) { closeApproved = true; window.close(); }
    }).catch(error => showProjectError(window, error)).finally(() => { closing = false; });
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('did-start-loading', resetReady);
  window.webContents.on('render-process-gone', (_event, details) => {
    resetReady();
    finishReady(false);
    console.error('Room Planner renderer stopped:', details.reason);
  });
  window.webContents.ipc.on('room-assistant-ready', (event, success) => {
    if (event.senderFrame === window.webContents.mainFrame) finishReady(success === true);
  });
  window.on('closed', () => {
    finishReady(false);
    plannerSelection = {};
    roomPlannerWin = null;
  });
  window.loadFile(path.join(__dirname, 'renderer', 'roomPlanner.html')).catch(error => {
    finishReady(false);
    console.error('Room Planner could not open:', error);
    if (!window.isDestroyed()) window.close();
  });
}

ipcMain.on('room-assistant-selection', (event, selection) => {
  if (event.sender === roomPlannerWin?.webContents && event.senderFrame === event.sender.mainFrame) {
    plannerSelection = { wall: typeof selection?.wall === 'string' ? selection.wall : undefined,
      element: typeof selection?.element === 'string' ? selection.element : undefined };
  }
});

ipcMain.handle('room-assistant', async (event, input, review = false) => {
  const fromPlanner = event.sender === roomPlannerWin?.webContents;
  if (!(fromPlanner || event.sender === win?.webContents) || event.senderFrame !== event.sender.mainFrame ||
      typeof input !== 'string' || input.length > 1200) return null;
  const recognized = roomAssistant?.recognizes(input) ?? Boolean(parseCommands(input));
  if (review === true) return recognized ? { transcript: normalized(input) } : null;
  if (!fromPlanner && !recognized) {
    if (roomAssistant) roomAssistant.clearContext();
    return null;
  }
  if (assistantBusy) return { status: 'error', message: 'Finish the current Room Planner command first.' };
  assistantBusy = true;
  try {
    if (!fromPlanner) {
      openRoomPlanner();
      if (!await plannerReady || !roomPlannerWin) return { status: 'error', message: 'Room Planner could not open.' };
    }
    const result = await roomAssistant.execute(input, plannerSelection);
    if (fromPlanner) return result;
    if (roomPlannerWin && !roomPlannerWin.isDestroyed()) {
      roomPlannerWin.webContents.send('room-assistant-result', { input, result });
    }
    return { status: result.status, message: result.message };
  } finally { assistantBusy = false; }
});

ipcMain.on('open-room-planner', event => {
  if (win?.webContents === event.sender) openRoomPlanner();
});
async function chooseReferenceImage(window) {
  const selection = await dialog.showOpenDialog(window, {
    title: 'Import Reference Image', properties: ['openFile'],
    filters: [{ name: 'Reference images', extensions: Object.keys(REFERENCE_FORMATS) }],
  });
  if (selection.canceled || !selection.filePaths.length) return null;
  const file = selection.filePaths[0], name = path.basename(file);
  let handle;
  try {
    handle = await fs.promises.open(file, 'r');
    const stat = await handle.stat();
    if (!stat.isFile()) throw new ReferenceImageError('Select a locally stored image file.');
    if (stat.size > MAX_REFERENCE_BYTES) throw new ReferenceImageError('The image exceeds 16 MB. Export a smaller copy and try again.');
    const bytes = new Uint8Array(stat.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const { bytesRead } = await handle.read(bytes, count, bytes.length - count, count);
      if (!bytesRead) break;
      count += bytesRead;
    }
    if (count !== stat.size) throw new ReferenceImageError('The file changed while reading it. Try importing it again.');
    const data = bytes.slice(0, count);
    inspectImage(data, name);
    return { name, bytes: data };
  } catch (error) {
    if (error instanceof ReferenceImageError) throw error;
    throw new ReferenceImageError('The selected image could not be read. Check that it is available locally and try again.');
  } finally {
    await handle?.close();
  }
}

async function verifyProjectImage({ mime, bytes }, { width, height }) {
  const worker = new BrowserWindow({ show: false, webPreferences: {
    sandbox: true, contextIsolation: true, nodeIntegration: false,
  } });
  try {
    await worker.loadURL('about:blank');
    const source = 'data:' + mime + ';base64,' + Buffer.from(bytes).toString('base64');
    const decoded = await worker.webContents.executeJavaScript(
      '(async source => { const img = new Image(); img.src = source; try { await img.decode(); ' +
      'return [img.naturalWidth, img.naturalHeight]; } catch { return []; } })(' + JSON.stringify(source) + ')');
    if (decoded[0] !== width || decoded[1] !== height) throw new ProjectError('The embedded image could not be decoded.');
  } finally { if (!worker.isDestroyed()) worker.destroy(); }
}

function showProjectError(window, error) {
  if (!window?.isDestroyed()) void dialog.showMessageBox(window, {
    type: 'error', message: 'Room project action failed.', detail: errorMessage(error),
  });
}

ipcMain.handle('room-planner', async (event, action, payload) => {
  if (event.sender !== roomPlannerWin?.webContents || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Room Planner is unavailable in this window.');
  }
  try {
    if (action === 'snapshot') {
      const recovered = await roomProjects.offerRecovery();
      return { ok: true, data: recovered ?? roomProjects.snapshot() };
    }
    if (typeof action === 'string' && action.startsWith('project-')) {
      try { return { ok: true, data: await roomProjects.execute(action, payload, roomExport) }; }
      catch (error) { return { ok: false, errors: [{ code: 'PROJECT_FILE', message: errorMessage(error) }] }; }
    }
    const session = roomProjects.planner;
    if (action === 'preview') return { ok: true, data: session.preview(payload) };
    if (action === 'sketch') return { ok: true, data: session.sketch(payload) };
    if (action === 'preview-element') return { ok: true, data: session.previewElement(payload) };
    if (action === 'reference-choose') return { ok: true, data: await chooseReferenceImage(roomPlannerWin) };
    if (action === 'reference-asset') return { ok: true, data: session.referenceAsset(payload?.id) };
    if (action === 'reference-verify') return { ok: true, data: session.verifyReference(payload) };
    return { ok: true, data: roomProjects.dispatch(action, payload) };
  } catch (error) {
    if (error instanceof ProjectError) return { ok: false, errors: [{ code: 'PROJECT_FILE', message: error.message }] };
    if (error instanceof RoomGeometryError) return { ok: false, errors: error.errors };
    if (error instanceof ReferenceImageError) return { ok: false, errors: [{ code: 'REFERENCE_IMAGE', message: error.message }] };
    throw error;
  }
});

// ---------------- app lifecycle ----------------
function setupVoice() {
  protocol.handle('deskpup', async (req) => {
    if (new URL(req.url).pathname !== '/models/vosk-model-small-en-in-0.4.tar.gz') return new Response('not found', { status: 404 });
    const r = await net.fetch(pathToFileURL(VOICE_MODEL).toString());
    return new Response(r.body, { headers: { 'content-type': 'application/gzip', 'access-control-allow-origin': '*' } });
  });
  const renderer = path.join(__dirname, 'renderer');
  const allowed = (contents, details) => microphonePage(contents, details, [
    [win, 'pet.html'], [roomPlannerWin, 'roomPlanner.html'], [settingsWin, 'settings.html'], [furnitureWin, 'library.html'],
  ], renderer);
  session.defaultSession.setPermissionRequestHandler((contents, permission, reply, details) =>
    reply(permission === 'media' && allowed(contents, details) &&
      details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio'));
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
    permission === 'media' && allowed(contents, details) && details.mediaType !== 'video');
}

app.whenReady().then(() => {
  loadSettings();
  loadHistory();
  currentPet(); // sets the pet size before the window is made
  userPetsDir();
  if (!mac && settings.startWithWindows) setStartAtLogin(true); // Keep the Windows entry pointed at this install.
  if (mac && app.isPackaged) {
    // Login Items can be changed from System Settings while DeskPup is closed.
    try { settings.startAtLogin = app.getLoginItemSettings().openAtLogin; }
    catch (error) { console.warn('Cannot read DeskPup login item:', error.message); }
  }
  setupVoice();
  createPetWindow();
  createTray();
  if (mac) createMacMenu();
  registerHotkeys();
  const re = () => setTimeout(reclamp, 300);
  screen.on('display-metrics-changed', re);
  screen.on('display-added', re);
  screen.on('display-removed', re);
  if (mac) powerMonitor.on('resume', re);
});
if (mac) app.on('activate', () => {
  if (roomQuitApproved) return;
  const tool = [roomPlannerWin, furnitureWin, settingsWin].find(window => window && (window.isVisible() || window.isMinimized()));
  if (tool) revealWindow(tool);
  else if (win) { revealWindow(win); buildTrayMenu(); }
  else createPetWindow();
});
app.on('second-instance', () => { if (win) { win.showInactive(); openMode('type'); } });
let roomQuitPending = false;
app.on('before-quit', event => {
  if (!roomPlannerWin || roomQuitApproved) return;
  event.preventDefault();
  if (roomQuitPending) return;
  roomQuitPending = true;
  roomProjects.close({ quitting: true }).then(approved => {
    if (approved) { roomQuitApproved = true; app.quit(); }
  }).catch(error => showProjectError(roomPlannerWin, error)).finally(() => { roomQuitPending = false; });
});
app.on('will-quit', () => { globalShortcut.unregisterAll(); ocr.shutdown(); });
app.on('window-all-closed', (e) => e.preventDefault && e.preventDefault()); // live in the tray
