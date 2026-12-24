const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopOverlay', {
  update: (listener) => ipcRenderer.on('desktop-overlay:update', (_event, model) => listener(model)),
  point: (x, y) => ipcRenderer.send('desktop-overlay:point', { x, y }),
  cancel: () => ipcRenderer.send('desktop-overlay:cancel'),
  reportMarks: marks => ipcRenderer.send('desktop-overlay:marks', marks),
});
