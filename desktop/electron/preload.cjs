'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Strict, minimal preload surface: no fs, no path, no child_process, no arbitrary IPC channels.
contextBridge.exposeInMainWorld('articulate', Object.freeze({
  isElectron: true,
  listTakes: () => ipcRenderer.invoke('takes:list'),
  getTakeMedia: (id) => ipcRenderer.invoke('takes:media', { id }),
  saveTake: (record, mediaBytes, mime) => ipcRenderer.invoke('takes:save', { record, mediaBytes, mime }),
  updateNote: (id, expectedRevision, note) => ipcRenderer.invoke('takes:updateNote', { id, expectedRevision, note }),
  deleteTake: (id) => ipcRenderer.invoke('takes:delete', { id }),
  analyzeAudio: (requestId, wavBytes) => ipcRenderer.invoke('speech:analyze', { requestId, wavBytes }),
  cancelAnalyze: (requestId) => ipcRenderer.invoke('speech:cancel', { requestId }),
}));
