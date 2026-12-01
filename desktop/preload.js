const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tunnelSnapDesktop', {
  version: '1.0.0',
  fetchLocal: (payload) => ipcRenderer.invoke('tunnelsnap-fetch-local', payload),
  openBrowserAuth: (mode) => ipcRenderer.invoke('tunnelsnap-open-browser-auth', mode),
  scanPorts: () => ipcRenderer.invoke('tunnelsnap-scan-ports')
});
