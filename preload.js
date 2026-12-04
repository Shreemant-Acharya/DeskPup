'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (ch) => (fn) => ipcRenderer.on(ch, (_e, data) => fn(data));

contextBridge.exposeInMainWorld('pup', {
  // pet window
  setIgnore: (ignore) => ipcRenderer.send('set-ignore', !!ignore),
  dragStart: () => ipcRenderer.send('drag-start'),
  dragEnd: () => ipcRenderer.send('drag-end'),
  solve: (q) => ipcRenderer.invoke('solve', q),
  ocr: (dataUrl) => ipcRenderer.invoke('ocr', dataUrl),
  voiceWords: () => ipcRenderer.invoke('voice-words'),
  voiceClean: (text) => ipcRenderer.invoke('voice-clean', text),
  copy: (text) => ipcRenderer.send('copy', text),
  focusMe: () => ipcRenderer.send('focus-me'),
  openSettings: () => ipcRenderer.send('open-settings'),
  onPet: on('pet'),
  onLayout: on('layout'),
  onMode: on('mode'),
  onBlur: on('blur'),
  onSettings: on('settings'),
  // settings window
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (patch) => ipcRenderer.invoke('save-settings', patch),
});
