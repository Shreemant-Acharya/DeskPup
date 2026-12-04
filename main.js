'use strict';
const { app, BrowserWindow, Tray, Menu, ipcMain, globalShortcut, screen, clipboard, nativeImage, shell, protocol, net, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { solve } = require('./src/core/solver');
const ocr = require('./src/ocr');
const { WORDS: VOICE_WORDS, voiceToDisplay } = require('./src/core/voiceText');
const { convertNumberWords } = require('./src/core/numberWords');

// Offline voice: the renderer's vosk-browser fetches the bundled model through this private scheme
// (it cannot fetch file: URLs). Packaged builds unpack the model from the asar (build.asarUnpack).
const VOICE_MODEL = path.join(__dirname, 'assets', 'models', 'vosk-model-small-en-in-0.4.tar.gz')
  .replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
protocol.registerSchemesAsPrivileged([
  { scheme: 'deskpup', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

app.setAppUserModelId('app.deskpup.desktop');
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

// ---------------- settings ----------------
const DEFAULTS = {
  decimals: 2,
  bubbleTimeout: 8,          // seconds
  pet: 'default',
  petScale: 4,               // display size = 32px x scale (the 64px sprite at half that)
  hotkeyType: 'Control+Shift+Space',
  hotkeyVoice: 'Control+Shift+M',
  startWithWindows: false,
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
  win.webContents.send('layout', {
    petX: petOffset().x, petY: petOffset().y, petSize: s,
    bubbleSide: roomRight >= 320 ? 'right' : 'left',
    inputAbove: roomBelow < 120,
    menuBelow: p.y - wa.y < 48,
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
let win = null, tray = null, settingsWin = null;
let dragTimer = null, dragOffset = null;

function createPetWindow() {
  const sz = winSize();
  win = new BrowserWindow({
    ...sz,
    frame: false, transparent: true, hasShadow: false, resizable: false, maximizable: false, minimizable: false,
    fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, show: false, backgroundColor: '#00000000',
    title: 'DeskPup', icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.on('blur', () => { win.setAlwaysOnTop(true, 'screen-saver'); win.webContents.send('blur'); stopDrag(); });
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

ipcMain.handle('solve', (_e, q) => solve(String(q || ''), { decimals: settings.decimals }));
ipcMain.handle('ocr', (_e, dataUrl) => ocr.recognize(dataUrl));
ipcMain.handle('voice-words', () => VOICE_WORDS);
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
  if (win.isVisible()) win.hide(); else { win.showInactive(); win.setAlwaysOnTop(true, 'screen-saver'); }
  buildTrayMenu();
}
function buildTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: win && win.isVisible() ? 'Hide DeskPup' : 'Show DeskPup', click: togglePet },
    { label: 'Type a calculation', click: () => openMode('type') },
    { label: 'Recent answers', submenu: history.length
      ? history.slice().reverse().map((h) => ({ label: trayLabel(h), click: () => clipboard.writeText(h.r || h.q) }))
      : [{ label: '(none yet)', enabled: false }] },
    { type: 'separator' },
    { label: 'Settings…', click: openSettings },
    { label: 'Start with Windows', type: 'checkbox', checked: !!settings.startWithWindows, click: (i) => setStartWithWindows(i.checked) },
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
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 16, height: 16, quality: 'best' }));
  tray.setToolTip('DeskPup — Ctrl+Shift+Space to type. Click a recent answer in the menu to copy it.');
  tray.on('click', togglePet);
  buildTrayMenu();
}
function setStartWithWindows(on) {
  settings.startWithWindows = !!on; saveSettings();
  const opts = { openAtLogin: !!on };
  if (!app.isPackaged) { opts.path = process.execPath; opts.args = [app.getAppPath()]; }
  app.setLoginItemSettings(opts);
  buildTrayMenu();
  if (settingsWin) settingsWin.webContents.send('settings', publicSettings());
}

// ---------------- settings window ----------------
function publicSettings() { return { ...settings, hotkeyErrors }; }
function openSettings() {
  if (settingsWin) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 460, height: 760, resizable: false, maximizable: false, minimizable: false, title: 'DeskPup Settings',
    icon: path.join(__dirname, 'assets', 'icon.png'), autoHideMenuBar: true, backgroundColor: '#1b2235',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  settingsWin.setMenu(null);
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
  if (patch.startWithWindows != null && !!patch.startWithWindows !== prev.startWithWindows) setStartWithWindows(patch.startWithWindows);
  if (win) {
    const petChanged = clean.pet != null && clean.pet !== prev.pet;
    if (petChanged) win.webContents.send('pet', currentPet());
    if (petChanged || settings.petScale !== prev.petScale) { const p = petPos(); const c = clampPet(p.x, p.y); placeWindowForPet(c.x, c.y); settings.x = c.x; settings.y = c.y; saveSettings(); sendLayout(); }
    win.webContents.send('settings', settings);
  }
  return publicSettings();
});
ipcMain.on('open-settings', openSettings);

// ---------------- app lifecycle ----------------
function setupVoice() {
  protocol.handle('deskpup', async (req) => {
    if (new URL(req.url).pathname !== '/models/vosk-model-small-en-in-0.4.tar.gz') return new Response('not found', { status: 404 });
    const r = await net.fetch(pathToFileURL(VOICE_MODEL).toString());
    return new Response(r.body, { headers: { 'content-type': 'application/gzip', 'access-control-allow-origin': '*' } });
  });
  // Only the microphone, and only for our own pages.
  const ours = (url) => /^file:/.test(String(url || ''));
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) =>
    cb(perm === 'media' && ours(details && details.requestingUrl || wc.getURL()) && !(details && details.mediaTypes || []).includes('video')));
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => perm === 'media' && (ours(origin) || ours(wc && wc.getURL())));
}

app.whenReady().then(() => {
  loadSettings();
  loadHistory();
  currentPet(); // sets the pet size before the window is made
  userPetsDir();
  if (settings.startWithWindows) setStartWithWindows(true); // keep the Run entry pointing at this install
  setupVoice();
  createPetWindow();
  createTray();
  registerHotkeys();
  const re = () => setTimeout(reclamp, 300);
  screen.on('display-metrics-changed', re);
  screen.on('display-added', re);
  screen.on('display-removed', re);
});
app.on('second-instance', () => { if (win) { win.showInactive(); openMode('type'); } });
app.on('will-quit', () => { globalShortcut.unregisterAll(); ocr.shutdown(); });
app.on('window-all-closed', (e) => e.preventDefault && e.preventDefault()); // live in the tray
