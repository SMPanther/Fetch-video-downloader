'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('fetchHost', {
  request: (op, payload) => ipcRenderer.invoke('request', op, payload),
  subscribe: (fn) => ipcRenderer.on('event', (_e, type, value) => fn(type, value)),
});
