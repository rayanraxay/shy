// The only bridge from the page to the desktop shell: whether the pointer is over the island, and a focus
// request when you click it to type.
const { contextBridge, ipcRenderer } = require('electron');

let placement, placeIsland;
ipcRenderer.on('island:placement', (_event, next) => {
  placement = next;
  placeIsland?.(next);
});

contextBridge.exposeInMainWorld('bobDesktop', {
  hover: (over) => ipcRenderer.send('hover', !!over),
  focus: () => ipcRenderer.send('focus'),
  settings: () => ipcRenderer.send('island:settings'),
  command: (text) => ipcRenderer.invoke('island:desktop-command', text),
  drag: (phase) => {
    const rect = phase === 'start' && document.getElementById('island')?.getBoundingClientRect();
    ipcRenderer.send('island:drag', phase, rect ? { x:rect.left + rect.width / 2, y:rect.top } : undefined);
  },
  onPlacement: (callback) => { placeIsland = callback; if (placement) callback(placement); },
  onPlaybackStart: (callback) => ipcRenderer.on('island:playback-start', () => callback()),
  // While his hands ask "may I?", Return and Esc answer it from any app.
  keys: (on) => ipcRenderer.send('keys', !!on),
  onKey: (cb) => ipcRenderer.on('key', (_e, k) => cb(String(k))),
});
