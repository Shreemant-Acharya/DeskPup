'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { desktopPreferences, loginItemOptions, formatShortcut, microphonePage } = require('../src/desktopPlatform');

test('platform defaults preserve Windows hotkeys and choose Mac shortcuts', () => {
  const win = desktopPreferences('win32'), mac = desktopPreferences('darwin');
  assert.equal(win.hotkeyType, 'Control+Shift+Space');
  assert.equal(win.hotkeyVoice, 'Control+Shift+M');
  assert.equal(win.loginKey, 'startWithWindows');
  assert.equal(mac.hotkeyType, 'Command+Shift+Space');
  assert.equal(mac.hotkeyVoice, 'Command+Shift+M');
  assert.equal(mac.loginKey, 'startAtLogin');
  assert.equal(formatShortcut(mac.hotkeyVoice), 'Cmd+Shift+M');
  assert.match(mac.microphoneHelp, /System Settings/);
});

test('login options preserve Windows development arguments and use the installed Mac bundle', () => {
  const context = { packaged: false, execPath: 'C:/Program Files/Electron/electron.exe', appPath: 'C:/My projects/DeskPup' };
  assert.deepEqual(loginItemOptions('win32', true, context), { openAtLogin: true, path: context.execPath, args: [context.appPath] });
  assert.equal(loginItemOptions('darwin', true, context), null);
  for (const target of ['darwin', 'win32']) {
    assert.deepEqual(loginItemOptions(target, false, { ...context, packaged: true }), { openAtLogin: false });
  }
});

test('audio policy matches the owned top frame and encoded renderer URL', () => {
  const directory = path.resolve('DeskPup sample ü', 'renderer');
  const url = name => pathToFileURL(path.join(directory, name)).href;
  const furniture = { getURL: () => url('library.html') };
  const other = { getURL: () => url('library.html') };
  const windows = [[null, 'settings.html'], [{ webContents: furniture }, 'library.html']];
  assert.equal(microphonePage(furniture, { requestingUrl: url('library.html'), isMainFrame: true }, windows, directory), true);
  assert.equal(microphonePage(furniture, { isMainFrame: true }, windows, directory), true);
  assert.equal(microphonePage(furniture, { isMainFrame: false }, windows, directory), false);
  assert.equal(microphonePage(furniture, { requestingUrl: url('roomPlanner.html'), isMainFrame: true }, windows, directory), false);
  assert.equal(microphonePage(other, { isMainFrame: true }, windows, directory), false);
});
