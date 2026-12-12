'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (ch) => (fn) => ipcRenderer.on(ch, (_e, data) => fn(data));

contextBridge.exposeInMainWorld('pup', {
  platform: process.platform,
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
  openFurniture: query => ipcRenderer.send('open-furniture', query),
  closeFurniture: () => ipcRenderer.send('close-furniture'),
  openRoomPlanner: () => ipcRenderer.send('open-room-planner'),
  roomPlanner: (action, payload) => ipcRenderer.invoke('room-planner', action, payload),
  roomAssistant: (input, review) => ipcRenderer.invoke('room-assistant', input, review),
  roomAssistantReady: success => ipcRenderer.send('room-assistant-ready', success),
  roomAssistantSelection: selection => ipcRenderer.send('room-assistant-selection', selection),
  onRoomAssistant: on('room-assistant-result'),
  onRoomRecoveryError: callback => ipcRenderer.on('room-project-recovery-error', (_event, message) => callback(message)),
  searchFurniture: (query, category = '') => ipcRenderer.invoke('furniture-search', query, category),
  furnitureUnit: selected => ipcRenderer.invoke('furniture-unit', selected),
  onFurnitureQuery: on('furniture-query'),
  onFurnitureUnit: on('furniture-unit'),
  onPet: on('pet'),
  onLayout: on('layout'),
  onMode: on('mode'),
  onBlur: on('blur'),
  onSettings: on('settings'),
  onHistory: on('history'),
  getHistory: () => ipcRenderer.invoke('get-history'),
  addHistory: (q, r) => ipcRenderer.send('add-history', { q, r }),
  // settings window
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (patch) => ipcRenderer.invoke('save-settings', patch),
  listPets: () => ipcRenderer.invoke('list-pets'),
  openPetsFolder: () => ipcRenderer.invoke('open-pets-folder'),
});
