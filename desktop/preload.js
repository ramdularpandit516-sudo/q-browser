const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('qbrowserDesktop', {
  isDesktop: true,
  openExternal: (url) => ipcRenderer.invoke('qb-open-external', url),
  toggleFullscreen: () => ipcRenderer.invoke('qb-toggle-fullscreen')
});
