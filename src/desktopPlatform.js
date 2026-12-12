'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');

function desktopPreferences(platform) {
  if (platform === 'darwin') return {
    hotkeyType: 'Command+Shift+Space', hotkeyVoice: 'Command+Shift+M',
    loginKey: 'startAtLogin', loginLabel: 'Open at Login',
    microphoneHelp: 'Microphone access is blocked. Open System Settings → Privacy & Security → Microphone, allow DeskPup, then reopen it.',
  };
  return {
    hotkeyType: 'Control+Shift+Space', hotkeyVoice: 'Control+Shift+M',
    loginKey: 'startWithWindows', loginLabel: 'Start with Windows',
    microphoneHelp: 'Microphone is blocked. Check Windows microphone privacy settings.',
  };
}

function loginItemOptions(platform, enabled, { packaged, execPath, appPath }) {
  if (!packaged && platform === 'darwin') return null;
  return !packaged && platform === 'win32'
    ? { openAtLogin: enabled, path: execPath, args: [appPath] }
    : { openAtLogin: enabled };
}

function formatShortcut(accelerator) {
  return String(accelerator ?? '').split('+').map(key =>
    ({ Command: 'Cmd', Meta: 'Cmd', Control: 'Ctrl', CommandOrControl: 'Cmd/Ctrl' })[key] ?? key).join('+');
}

function microphonePage(contents, details, windows, directory) {
  if (!contents || !details?.isMainFrame) return false;
  const match = windows.find(([window]) => window?.webContents === contents);
  if (!match) return false;
  const page = pathToFileURL(path.join(directory, match[1])).href;
  return (details.requestingUrl || contents.getURL()) === page;
}

module.exports = { desktopPreferences, loginItemOptions, formatShortcut, microphonePage };
