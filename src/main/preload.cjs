const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('app', {
  call: (name, ...args) => ipcRenderer.invoke('call', name, ...args),
  onEvent: (listener) => ipcRenderer.on('event', (_, event) => listener(event)),
});
