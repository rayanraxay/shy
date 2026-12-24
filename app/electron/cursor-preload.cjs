const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bobCursor', {
  onEvent: (callback) => ipcRenderer.on('cursor:event', (_event, payload) => callback(payload)),
  sampleScreen: () => ipcRenderer.invoke('cursor:sample-screen'),
  reportMarks: marks => ipcRenderer.send('cursor:marks', marks),
});
