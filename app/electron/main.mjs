// Desktop shell: a frameless, transparent, always-on-top window at the top of the screen showing the page
// (the island), a tray menu, and the same menu on right-click.
import { app, BrowserWindow, Menu, Tray, desktopCapturer, dialog, globalShortcut, ipcMain, nativeImage, nativeTheme, powerSaveBlocker, screen, shell, systemPreferences } from 'electron';
import { execFile, execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import readline from 'node:readline';
import { menuItems } from './menu.mjs';
import { activeGroqProviders, ISLAND_BACKGROUNDS, motionSettings, providerSettings, readCursorSettings } from './settings.mjs';
import { readCustomProvider } from '../server/custom-provider.ts';
import { readAcpProfile } from '../server/acp-agent.ts';
import { localModels } from './local-models.mjs';
import { diveVision } from './dive-vision.mjs';
import { windowsDesktop } from './windows-desktop.mjs';
import { connectDesktop } from './desktop-tasks.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Shy's spoken replies are played from the island (sometimes without a click there first); allow audio.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const iconFile = (name) => path.join(import.meta.dirname, '..', 'assets', 'icon', name);
// Electron's nativeTheme follows the app theme; the taskbar / Start menu follow SystemUsesLightTheme, which can
// differ from it. Read the Windows registry so tray + Start icons always match the dark/light taskbar.
function usesDarkTaskbar() {
  if (!WINDOWS) return nativeTheme.shouldUseDarkColors;
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'], { windowsHide: true, encoding: 'utf8' });
    const sys = /SystemUsesLightTheme\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out);
    const app = /AppsUseLightTheme\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out);
    if (sys) return sys[1] === '0';
    if (app) return app[1] === '0';
  } catch { /* fall back to Electron */ }
  return nativeTheme.shouldUseDarkColors;
}
const themeIconName = (ext) => `shy-${usesDarkTaskbar() ? 'dark' : 'light'}.${ext}`;
const windowIconPath = () => iconFile(WINDOWS ? `shy-taskbar-bot-${usesDarkTaskbar() ? 'dark' : 'light'}.ico` : themeIconName('png'));
const shyAppId = 'rayanraxay.Shy';
function applyWindowIcon(window) {
  const icon = windowIconPath();
  window.setIcon(icon);
  if (WINDOWS) window.setAppDetails({
    appId: shyAppId, appIconPath: icon, appIconIndex: 0,
    relaunchCommand: `"${process.execPath}"`, relaunchDisplayName: 'Shy',
  });
}
function trayIconImage(dark = usesDarkTaskbar()) {
  if (MAC) return nativeImage.createFromPath(path.join(import.meta.dirname, 'trayTemplate.png'));
  // Windows allocates 16 logical pixels. Use artwork drawn for the physical pixel grid.
  const size = Math.round(16 * screen.getPrimaryDisplay().scaleFactor);
  const base = `shy-tray-${dark ? 'dark' : 'light'}`;
  const icon = nativeImage.createFromPath(iconFile(`${base}-${size}.png`));
  if (!icon.isEmpty()) return icon;
  return nativeImage.createFromPath(iconFile(`${base}.png`)).resize({ width: size, height: size });
}
function updateShyShortcutIcon() {
  if (!WINDOWS) return;
  try {
    const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Shy.lnk');
    if (!fs.existsSync(lnk)) return;
    shell.writeShortcutLink(lnk, 'update', {
      target: process.execPath, cwd: path.dirname(process.execPath),
      icon: windowIconPath(), iconIndex: 0, description: 'Shy', appUserModelId: shyAppId,
    });
  } catch { /* shortcut stays as-is */ }
}
const PORT = process.env.BOB_PORT ?? '4848';
const URL = `http://127.0.0.1:${PORT}/`;
const MAC = process.platform === 'darwin';
const WINDOWS = process.platform === 'win32';
const LINUX = process.platform === 'linux';
if (WINDOWS) app.setAppUserModelId(shyAppId);
// The single-instance lock and window.json live in userData: give each extra port its own, so a
// second server (BOB_PORT=4791 npm run dev) gets its own window instead of being turned away.
if (PORT !== '4848') app.setPath('userData', `${app.getPath('userData')}-${PORT}`);
const primary = app.requestSingleInstanceLock();
// The island lives at the top centre of the main screen, over the menu bar and the notch. The window is
// big enough for the island fully open; everything outside the island is click-through (see 'hover').
const WIN = { width: 460, height: 760 };   // tall enough for a long reply plus two rows of cards; click-through outside them
const locationFile = path.join(app.getPath('userData'), 'shy-data-location.json');
const legacyHome = path.join(os.homedir(), '.bob');
const legacyEngineHome = process.env.OPENSKY_HOME ?? path.join(os.homedir(), '.opensky');
function savedLocation() {
  try {
    const { folder } = JSON.parse(fs.readFileSync(locationFile, 'utf8'));
    if (path.isAbsolute(folder) && fs.statSync(folder).isDirectory()) return folder;
  } catch { /* first launch or disconnected drive */ }
  if (process.env.SHY_HOME || process.env.BOB_HOME) return process.env.SHY_HOME || process.env.BOB_HOME;
  const home = path.join(os.homedir(), '.shy');
  if (primary && !fs.existsSync(home) && fs.existsSync(legacyHome)) {
    try { fs.renameSync(legacyHome, home); }
    catch { return legacyHome; }
  }
  return home;
}
const BOB_HOME = savedLocation();
const local = localModels(BOB_HOME);
const vision = diveVision(BOB_HOME);
const engineHome = path.join(BOB_HOME, 'opensky');
process.env.BOB_HOME = BOB_HOME;
process.env.SHY_HOME = BOB_HOME;
process.env.OPENSKY_HOME = engineHome;
const nodeEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1',
  ...(MAC ? { PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? '/usr/bin:/bin'}` } : {}) };
const stateFile = path.join(BOB_HOME, 'window.json');
const legacyStateFile = path.join(app.getPath('userData'), 'window.json');

// demo: the tray's old Demo mode tick, dropped so it isn't saved back forever.
const load = () => {
  for (const file of [stateFile, legacyStateFile]) {
    try { const { demo: _, ...saved } = JSON.parse(fs.readFileSync(file, 'utf8')); return saved; } catch { /* try legacy preferences */ }
  }
  return {};
};
// The ticks the server needs (Show under the notch, Nudges and alerts, Keep Mac awake): all on by default.
const SERVER_PREFS = ['meetings', 'music', 'water', 'bed', 'health', 'awake'];
const prefs = { muted: true, speak: false, sessions: false, provider: 'claude', ...Object.fromEntries(SERVER_PREFS.map((k) => [k, true])), ...load() };
if (prefs.fallbackProvider === undefined && prefs.provider === 'acp' && readCustomProvider(BOB_HOME)) {
  prefs.fallbackProvider = 'custom';
}
function save() {
  fs.mkdirSync(BOB_HOME, { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify(prefs));
}
let movingData = false;
async function chooseDataFolder(owner) {
  if (local.state().installing) return { error: 'Wait for the local model download to finish before moving Shy’s data.' };
  if (movingData) return { error: 'Shy is already moving its settings.' };
  movingData = true;
  try {
    const result = await dialog.showOpenDialog(owner, { title: 'Choose an empty folder for Shy’s data', defaultPath: BOB_HOME, properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled) return { canceled: true };
    const folder = fs.realpathSync(result.filePaths[0]);
    const current = fs.realpathSync(BOB_HOME);
    if (path.relative(current, folder) === '') return { folder };
    if (fs.readdirSync(folder).length) return { error: 'Choose an empty folder so Shy won’t overwrite existing files.' };
    const relative = path.relative(current, folder);
    const fromApp = path.relative(path.dirname(process.execPath), folder);
    const isInside = rel => !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`);
    if (isInside(relative) || isInside(fromApp)) return { error: 'Choose a folder outside Shy’s current data and installation folders.' };
    save();
    for (const entry of await fs.promises.readdir(current, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || ['pc-audio.json', 'app.log'].includes(entry.name)) continue;
      await fs.promises.cp(path.join(current, entry.name), path.join(folder, entry.name), {
        recursive: true, force: false, errorOnExist: true, filter: source => !fs.lstatSync(source).isSymbolicLink(),
      });
    }
    fs.mkdirSync(path.dirname(locationFile), { recursive: true });
    fs.writeFileSync(`${locationFile}.tmp`, JSON.stringify({ folder }));
    fs.renameSync(`${locationFile}.tmp`, locationFile);
    app.relaunch();
    app.quit();
    return { folder };
  } catch (error) {
    return { error: `Could not switch data folders: ${error.message}` };
  } finally { movingData = false; }
}
let server;
function sendSpeechProvider() {
  if (server?.connected) server.send({ kind: 'shy-speech-provider', ...activeGroqProviders(BOB_HOME) }, () => {});
}
async function sendCleanupScreenshot(child, id, purpose) {
  let image;
  if (purpose === 'desktop-result' || purpose === 'screen-question' || activeGroqProviders(BOB_HOME).cleanup?.vision) {
    try {
      const point = purpose === 'desktop-result' ? lastDesktopPoint : undefined;
      const display = screen.getDisplayNearestPoint(point ?? screen.getCursorScreenPoint());
      image = (await displayThumbnail(display, 1400))?.toJPEG(80).toString('base64');
    } catch { /* the task reports that no screenshot was available */ }
  }
  if (child.connected) child.send({ kind: 'shy-cleanup-screenshot', id, image }, () => {});
}
async function displayThumbnail(display, maxEdge) {
  const thumb = Math.min(1, maxEdge / Math.max(display.size.width, display.size.height));
  const sources = await desktopCapturer.getSources({
    types: ['screen'], thumbnailSize: { width: Math.round(display.size.width * thumb), height: Math.round(display.size.height * thumb) },
  });
  const image = (sources.find(entry => entry.display_id === String(display.id))
    ?? (!WINDOWS && sources.length === 1 && screen.getAllDisplays().length === 1 ? sources[0] : undefined))?.thumbnail;
  if (image && !image.isEmpty()) return image;
}
const post = (route, body, signal) => fetch(`${URL}${route}`, { method: 'POST', body: JSON.stringify(body), signal });
let { enabled: cursorEnabled, size: cursorSize, clickEffect } = readCursorSettings(BOB_HOME);
let lastDesktopPoint;

const openSettings = providerSettings(BOB_HOME, chooseProvider, {
  localModels: local,
  diveVision: vision,
  setBrainChoices: async (primary, fallback) => {
    if (primary === 'local' && local.state().installed) await local.start();
    prefs.provider = primary;
    prefs.fallbackProvider = fallback;
    save();
    return sendProvider();
  },
  onSpeechChange: sendSpeechProvider,
  getDataFolder: () => BOB_HOME,
  chooseDataFolder,
  getTalkShortcut: () => talkShortcut,
  setTalkShortcut,
  windowIcon: windowIconPath,
  applyWindowIcon,
  getPrefs: () => ({ provider: prefs.provider, fallbackProvider: prefs.fallbackProvider,
    speak: prefs.speak === true, muted: prefs.muted === true, islandBackground: prefs.islandBackground, motion: prefs.motion }),
  setMotion: motion => {
    const previous = prefs.motion;
    prefs.motion = motion;
    try { save(); } catch (error) { prefs.motion = previous; throw error; }
    applyMotion();
  },
  setPref: (key, value) => {
    if (key !== 'speak' && key !== 'muted' && !(key === 'islandBackground' && ISLAND_BACKGROUNDS.includes(value))) return;
    const previous = prefs[key];
    prefs[key] = key === 'islandBackground' ? value : Boolean(value);
    try { save(); } catch (error) { prefs[key] = previous; throw error; }
    applyPrefs();
  },
  setCursorSize: size => {
    cursorSize = size;
    resizeCursor();
  },
  previewCursorSize: resizeCursor,
  setCursorEnabled: (value) => {
    cursorEnabled = Boolean(value);
    if (!cursorEnabled) showCursorEvent({ op: 'hidePointer' });
  },
  setClickEffect: (value) => {
    clickEffect = value;
    if (!value) {
      for (const overlay of [cursorWin, secondaryPointerWin]) {
        if (overlay && !overlay.isDestroyed()) overlay.webContents.send('cursor:event', { op: 'hideClickEffect' });
      }
    }
  },
});

// Custom Shy cursor: a click-through overlay that follows the OpenSky engine's point/pulse events, so you
// can see where Shy is about to click or type. The server relays events on /desktop-stream.
let cursorWin;
let secondaryPointerWin;
let cursorStream;
let cursorReady = false;
let pointerRevision = 0;
function reportOverlayMarks(source, marks, display) {
  if (!server?.connected || !Array.isArray(marks)) return;
  const projected = marks.slice(-100).map(mark => {
    const box = mark?.bounds;
    if (!box || ![box.x, box.y, box.w, box.h].every(Number.isFinite)) return null;
    return {
      ...mark,
      bounds: { x:box.x + display.x, y:box.y + display.y, w:box.w, h:box.h },
      position: { x:box.x/display.width, y:box.y/display.height, w:box.w/display.width, h:box.h/display.height },
    };
  }).filter(Boolean);
  server.send({ kind:'shy-overlay-state', source, marks:projected }, () => {});
}
ipcMain.on('cursor:marks', (event, marks) => {
  if (!cursorWin || event.sender !== cursorWin.webContents || event.senderFrame !== event.sender.mainFrame) return;
  reportOverlayMarks('assistant', marks, cursorWin.getBounds());
});
ipcMain.handle('cursor:sample-screen', async event => {
  if (!WINDOWS || !cursorWin || event.sender !== cursorWin.webContents || event.senderFrame !== event.sender.mainFrame) return null;
  const bounds = cursorWin.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const point = screen.getCursorScreenPoint();
  try {
    return {
      image: (await displayThumbnail(display, 384))?.toDataURL(),
      point: {x:point.x - bounds.x, y:point.y - bounds.y},
    };
  } catch { return null; }
});
function resizeCursor(size = cursorSize) {
  if (cursorReady && cursorWin && !cursorWin.isDestroyed()) cursorWin.webContents.send('cursor:event', { op: 'size', size });
  if (secondaryPointerWin && !secondaryPointerWin.isDestroyed() && !secondaryPointerWin.webContents.isLoadingMainFrame()) {
    secondaryPointerWin.webContents.send('cursor:event', { op: 'size', size });
  }
}
let cursorRaisedAt = 0;
let cursorActivity = '';

function raiseCursorOverlay(target, force = false) {
  const now = performance.now();
  if (!target.isVisible()) {
    target.showInactive();
    force = true;
  }
  if (force && (now - cursorRaisedAt >= 800 || !cursorRaisedAt)) {
    // Topmost windows share a Windows z-order. Raise ours without activating it.
    target.moveTop();
    cursorRaisedAt = now;
  }
}

function createCursorWindow(bounds) {
  const window = new BrowserWindow({
    ...bounds, show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
    alwaysOnTop: true, focusable: false, enableLargerThanScreen: true,
    webPreferences: { preload: path.join(import.meta.dirname, 'cursor-preload.cjs'), sandbox: true, backgroundThrottling: false },
  });
  window.setAlwaysOnTop(true, 'screen-saver');
  window.setIgnoreMouseEvents(true);
  try { window.setContentProtection(true); } catch { /* older Windows */ }
  window.webContents.on('did-finish-load', () => window.webContents.send('cursor:event', { op: 'size', size: cursorSize }));
  return window;
}
function ensureCursorWindow() {
  if (cursorWin && !cursorWin.isDestroyed()) return cursorWin;
  cursorWin = createCursorWindow(screen.getPrimaryDisplay().bounds);
  cursorWin.on('closed', () => {
    cursorWin = undefined; cursorReady = false;
    reportOverlayMarks('assistant', [], {});
  });
  cursorWin.webContents.on('did-finish-load', () => {
    cursorReady = true;
  });
  cursorWin.loadFile(path.join(import.meta.dirname, 'cursor.html'));
  return cursorWin;
}
function showCursorEvent(event) {
  if (!WINDOWS) return;
  const pointer = ['point', 'pulse', 'follow'].includes(event.op);
  if (event.op === 'activity') {
    cursorActivity = event.text;
    if (secondaryPointerWin && !secondaryPointerWin.isDestroyed() && !secondaryPointerWin.webContents.isLoadingMainFrame()) {
      secondaryPointerWin.webContents.send('cursor:event', event);
    }
  }
  const clicked = event.op === 'clickEffect';
  const position = (pointer || clicked) && event.screenPixels
    ? screen.screenToDipPoint({ x: Math.round(event.x), y: Math.round(event.y) }) : undefined;
  if (position) lastDesktopPoint = position;
  if ((pointer && !cursorEnabled) || (clicked && !clickEffect)) return;
  if (['hide', 'hidePointer', 'clearOverlay'].includes(event.op)) {
    pointerRevision++;
    if (secondaryPointerWin && !secondaryPointerWin.isDestroyed()) secondaryPointerWin.hide();
  }
  if (!cursorWin && ['clearOverlay','hide','hidePointer','removeMarks','clearGuides'].includes(event.op)) return;
  const revision = pointer ? ++pointerRevision : pointerRevision;
  let target;
  if (position) {
    const display = screen.getDisplayNearestPoint(position);
    if (display.id === screen.getPrimaryDisplay().id) {
      if (secondaryPointerWin && !secondaryPointerWin.isDestroyed() && secondaryPointerWin.isVisible()) secondaryPointerWin.hide();
      target = ensureCursorWindow();
    } else {
      if (cursorReady) cursorWin.webContents.send('cursor:event', { op: 'hidePointer' });
      if (!secondaryPointerWin || secondaryPointerWin.isDestroyed()) {
        secondaryPointerWin = createCursorWindow(display.bounds);
        secondaryPointerWin.loadFile(path.join(import.meta.dirname, 'cursor.html'));
      } else {
        const current = secondaryPointerWin.getBounds();
        if (Object.keys(current).some(key => current[key] !== display.bounds[key])) secondaryPointerWin.setBounds(display.bounds);
      }
      target = secondaryPointerWin;
    }
    const bounds = target.getBounds();
    event = { ...event, x: position.x - bounds.x, y: position.y - bounds.y };
  } else {
    target = ensureCursorWindow();
    // Only OpenSky's annotate events carry physical desktop coordinates.
    // Locally composed scenes and the manual picker already use CSS pixels.
    if (event.op === 'annotate' && event.geom) {
      const geom = { ...event.geom };
      const bounds = target.getBounds();
      for (const [x, y] of [['x','y'], ['x2','y2']]) {
        if (!Number.isFinite(geom[x]) || !Number.isFinite(geom[y])) continue;
        const point = screen.screenToDipPoint({ x: Math.round(geom[x]), y: Math.round(geom[y]) });
        geom[x] = point.x - bounds.x;
        geom[y] = point.y - bounds.y;
      }
      const { scaleFactor } = screen.getPrimaryDisplay();
      for (const key of ['w','h']) if (Number.isFinite(geom[key])) geom[key] /= scaleFactor;
      event = { ...event, geom };
    }
  }
  const send = () => {
    if (target.isDestroyed() || (pointer && (!cursorEnabled || revision !== pointerRevision)) || (clicked && !clickEffect)) return;
    // A pulse also moves the pointer. Apply the current setting when the overlay is ready.
    target.webContents.send('cursor:event', pointer ? { ...event, activity: cursorActivity, clickEffect } : event);
    if (!['hide','hidePointer','clearOverlay','style','removeMarks','clearGuides'].includes(event.op)) {
      raiseCursorOverlay(target, event.op === 'point' || event.op === 'pulse');
    }
  };
  if (target === cursorWin ? cursorReady : !target.webContents.isLoadingMainFrame()) send();
  else target.webContents.once('did-finish-load', send);
}
function startCursorEvents() {
  if (!WINDOWS) return;
  const reconnect = () => {
    cursorStream = undefined;
    if (quitting) return;
    if (cursorWin) {
      showCursorEvent({ op: 'activity', text: '' });
      showCursorEvent({ op: 'hidePointer' });
    }
    setTimeout(startCursorEvents, 1500);
  };
  const request = http.get(`${URL}desktop-stream`, (response) => {
    response.setEncoding('utf8');
    let buffer = '';
    response.on('data', (chunk) => {
      buffer += chunk;
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const line = block.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        try {
          const payload = JSON.parse(line.slice(5).trim());
          if (payload?.cursor) {
            if (payload.cursor.op === 'hidePointer') lastDesktopPoint = undefined;
            if (payload.cursor.op === 'removeMarks' && Array.isArray(payload.cursor.ids)) desktopControls?.remove(payload.cursor.ids);
            if (payload.cursor.op === 'clearOverlay') desktopControls?.clear(false);
            showCursorEvent(payload.cursor);
          }
        } catch { /* keep-alive or malformed */ }
      }
    });
    response.on('end', reconnect);
  });
  request.on('error', reconnect);
  cursorStream = request;
}

// Treat missing samples as unknown. Require a quiet interval before reopening any voice path.
let audioMeter = null;
let audioMeterRestart = null;
let pcAudioPlaying = true;
let pcAudioQuietSince = 0;
let pcAudioWritten = 0;
function startAudioMeter() {
  if (!WINDOWS || audioMeter) return;
  const file = path.join(BOB_HOME, 'pc-audio.json');
  const invalidate = () => {
    pcAudioPlaying = true;
    pcAudioQuietSince = pcAudioWritten = 0;
    try { fs.rmSync(file, {force:true}); } catch { /* stale samples expire on the server */ }
    if (win && !win.isDestroyed()) win.webContents.send('island:playback-start');
  };
  invalidate();
  try {
    const script = path.join(import.meta.dirname, 'audio-meter.ps1');
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    audioMeter = child;
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      const peak = line.trim() === '' ? -1 : Number(line.trim());
      if (audioMeter !== child) return;
      const now = Date.now();
      if (pcAudioWritten && (now < pcAudioWritten || now - pcAudioWritten >= 1500)) invalidate();
      let playing = pcAudioPlaying;
      if (!Number.isFinite(peak) || peak < 0 || peak >= 0.001) {
        playing = true;
        pcAudioQuietSince = 0;
      } else if (playing) {
        if (!pcAudioQuietSince) pcAudioQuietSince = now;
        if (now - pcAudioQuietSince >= 1800) playing = false;
      }
      if (playing !== pcAudioPlaying || now - pcAudioWritten > 400) {
        const changed = playing !== pcAudioPlaying;
        pcAudioPlaying = playing;
        pcAudioWritten = now;
        try {
          fs.mkdirSync(BOB_HOME, { recursive: true });
          fs.writeFileSync(`${file}.tmp`, JSON.stringify({ playing, peak, at: now, quietSince: pcAudioQuietSince }));
          fs.renameSync(`${file}.tmp`, file);
        } catch { invalidate(); return; }
        if (changed && playing && win && !win.isDestroyed()) win.webContents.send('island:playback-start');
      }
    });
    const restart = () => {
      if (audioMeter !== child) return;
      audioMeter = null;
      if (quitting || audioMeterRestart) return;
      invalidate();
      audioMeterRestart = setTimeout(() => { audioMeterRestart = null; startAudioMeter(); }, 1500);
    };
    child.on('exit', restart);
    child.on('error', restart);
  } catch { /* ignore */ }
}

let quitting = false;
let userHidden = false;
const validPoint = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
const clamp = (value, low, high) => Math.min(Math.max(low, value), high);
let win, tray, dragged, point, placement, placementRepaint;
const desktopControls = WINDOWS ? windowsDesktop(() => win, () => showCursorEvent({ op: 'clearOverlay' }), reportOverlayMarks,
  point => showCursorEvent({ op: 'clickEffect', ...point, screenPixels: true })) : undefined;

function place() {
  if (!win || win.isDestroyed()) return;
  if (LINUX) return;
  const primary = screen.getPrimaryDisplay();
  const saved = point ?? prefs.islandPosition;
  const target = WINDOWS && validPoint(saved) ? screen.getDisplayNearestPoint(saved) : primary;
  const area = WINDOWS ? target.workArea : target.bounds;
  const width = Math.min(area.width, WIN.width);
  const center = WINDOWS && validPoint(saved)
    ? clamp(saved.x, area.x + Math.min(60, area.width / 2), area.x + area.width - Math.min(60, area.width / 2))
    : area.x + area.width / 2;
  const y = WINDOWS && validPoint(saved) ? clamp(saved.y, area.y + 6, area.y + Math.max(6, area.height - 38)) : area.y + 6;
  const x = Math.round(clamp(center - width / 2, area.x, area.x + area.width - width));
  const bounds = { x, y: area.y, width, height: WINDOWS ? area.height : Math.min(area.height, WIN.height) };
  const previous = win.getBounds();
  if (Object.keys(bounds).some((key) => bounds[key] !== previous[key])) win.setBounds(bounds);
  // Force a full repaint of the transparent window whenever the island is placed/moved. Otherwise a moved
  // or resized island can leave the old shape painted underneath it on Windows (the split two-box look).
  // Repaint now and once more just after the renderer has applied the new anchor, so the old pixels are cleared.
  if (WINDOWS && win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.invalidate();
    clearTimeout(placementRepaint);
    placementRepaint = setTimeout(() => {
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.invalidate();
    }, 90);
    placementRepaint.unref?.();
  }
  if (WINDOWS) {
    const next = { x: Math.round(center - x), y: Math.round(y - area.y), above: y - area.y >= area.height / 2 };
    if (placement?.x !== next.x || placement.y !== next.y || placement.above !== next.above) {
      placement = next;
      win.webContents.send('island:placement', placement);
    }
  }
  return { x: Math.round(center), y: Math.round(y) };
}

function createWindow() {
  win = new BrowserWindow({
    ...WIN, x: 0, y: 0,
    icon: windowIconPath(),
    frame: LINUX, transparent: !LINUX, backgroundColor: LINUX ? '#17181b' : '#00000000', hasShadow: LINUX,
    resizable: false, movable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
    alwaysOnTop: true, show: false, enableLargerThanScreen: true, // may sit over the menu bar
    acceptFirstMouse: true, // one click on the island should act, not just focus this window
    ...(LINUX ? { title: 'Shy', height: 390, skipTaskbar: false, movable: true, alwaysOnTop: false } : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      ...(WINDOWS ? { autoplayPolicy: 'no-user-gesture-required' } : {}),
    },
  });
  if (WINDOWS) {
    applyWindowIcon(win);
    win.setContentProtection(true);
  }
  if (MAC) {
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  if (!LINUX) win.setIgnoreMouseEvents(true, { forward: true });
  place();
  screen.on('display-metrics-changed', place);
  screen.on('display-added', place);
  screen.on('display-removed', place);
  win.webContents.on('context-menu', () => openMenu((m) => m.popup({ window: win })));
  win.webContents.on('did-finish-load', () => {
    applyMotion();
    dragged = point = undefined;
    place();
    if (!LINUX) win.setIgnoreMouseEvents(true, { forward: true });
    if (placement) win.webContents.send('island:placement', placement);
    applyPrefs();
    if (!userHidden && !win.isVisible()) win.showInactive();
    setTimeout(tellUpdate, 5000);
  });
  // Never let a renderer/GPU hiccup make the island vanish: reload it and bring it back.
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('[bob] island renderer stopped:', details?.reason);
    if (win && !win.isDestroyed()) {
      win.reload();
      win.showInactive();
    }
  });
  win.on('unresponsive', () => {
    console.error('[bob] island unresponsive; reloading');
    try { if (win && !win.isDestroyed()) { win.webContents.reload(); win.showInactive(); } } catch { /* ignore */ }
  });
  // Alt+F4 or any other close request must not quit Shy: keep the island alive and visible.
  win.on('close', (event) => {
    if (quitting || LINUX) return;
    event.preventDefault();
    if (win && !win.isDestroyed()) win.showInactive();
  });
  // The server may still be starting (npm run dev launches both); retry until it answers.
  win.webContents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
    if (code === -3 || !mainFrame) return;
    setTimeout(() => { if (win && !win.isDestroyed() && !quitting) void win.loadURL(URL).catch(() => {}); }, 1000);
  });
  win.once('ready-to-show', () => win.showInactive());
  void win.loadURL(URL).catch(() => {});
}

function applyMotion() {
  if (!win || win.isDestroyed()) return;
  const motion = JSON.stringify(motionSettings(prefs.motion));
  win.webContents.executeJavaScript(`window.shyFace?.set(${motion})`).catch(() => {});
}

function applyPrefs() {
  // The page loads the model asynchronously; bob.shell() runs once it's ready.
  if (!win || win.isDestroyed()) return;
  const background = ISLAND_BACKGROUNDS.includes(prefs.islandBackground) ? prefs.islandBackground : 'solid';
  win.webContents.executeJavaScript(
    `(document.documentElement.dataset.islandBackground = ${JSON.stringify(background)}, window.__shySetTalkShortcut?.(${JSON.stringify(talkShortcut)}), window.bobShell = ${JSON.stringify({ muted: prefs.muted, speak: prefs.speak, sessions: prefs.sessions })}, window.bob?.shell?.())`,
  ).catch(() => {});
}
/** The server's half of the ticks (it may still be starting, so retry a few times). */
function sendSettings(tries = 20) {
  post('settings', { ...Object.fromEntries(SERVER_PREFS.map((k) => [k, prefs[k]])), sessions: prefs.sessions })
    .catch(() => { if (tries > 0) setTimeout(() => sendSettings(tries - 1), 1000); });
}

/** Tray › Thinks with: tell the server (it may still be starting, so retry a few times). */
function sendProvider(tries = 20) {
  const provider = prefs.provider;
  return post('model', { provider, fallback: prefs.fallbackProvider ?? 'none' }, AbortSignal.timeout(2500))
    .then(async response => {
      if (!response.ok) throw new Error('Model service unavailable.');
      return (await response.json()).provider === provider;
    })
    .catch(() => {
      if (tries > 0) setTimeout(() => sendProvider(tries - 1), 1000);
      return false;
    });
}
function toggle(key) { prefs[key] = !prefs[key]; save(); applyPrefs(); if (key === 'sessions' || SERVER_PREFS.includes(key)) sendSettings(); }
async function chooseProvider(id) {
  if (id === 'custom' && !readCustomProvider(BOB_HOME)) return openSettings();
  if (id === 'acp' && !readAcpProfile(BOB_HOME)) return openSettings();
  if (id === 'dive' && !vision.state().installed) return openSettings();
  if (id === 'local' && local.state().installed) {
    try { await local.start(); }
    catch { return openSettings(); }
  }
  prefs.provider = id;
  if (prefs.fallbackProvider === id) prefs.fallbackProvider = 'none';
  save();
  return sendProvider();
}

/** ⇧⌘Space: hands-free listening on/off (web/main.ts). Tray: the same, or type instead. */
let talkShortcut = prefs.talkShortcut || 'CommandOrControl+Shift+Space';
function setTalkShortcut(value) {
  if (typeof value !== 'string' || !/^(?:(?:CommandOrControl|Alt|Shift)\+)+(?:[A-Z0-9]|Space|F(?:[1-9]|1[0-2]))$/.test(value)
      || new Set(value.split('+')).size !== value.split('+').length) return { error: 'Use Ctrl or Alt with a letter, number, function key, or Space.' };
  if (!/^(?:CommandOrControl|Alt)\+/.test(value)) return { error: 'Include Ctrl or Alt in the shortcut.' };
  if (value === talkShortcut && globalShortcut.isRegistered(value)) return { shortcut: value };
  const previous = talkShortcut;
  try {
    if (!globalShortcut.register(value, () => talk())) return { error: 'That shortcut is already in use.' };
    prefs.talkShortcut = value;
    save();
  } catch {
    if (value !== previous) globalShortcut.unregister(value);
    prefs.talkShortcut = previous;
    return { error: 'Could not register or save that shortcut.' };
  }
  if (value !== previous) globalShortcut.unregister(previous);
  talkShortcut = value;
  applyPrefs();
  return { shortcut: value };
}
function talk(how = 'talkKey') {
  if (how === 'talkKey') {
    userHidden = false;
    if (!win.isVisible()) win.showInactive();
    return void win.webContents.executeJavaScript('window.bob?.talkKey?.()').catch(() => {});
  }
  userHidden = false;
  win.show();
  app.focus({ steal: true });   // no Dock icon, so macOS won't hand us focus otherwise
  win.focus();
  win.webContents.executeJavaScript(`window.bob?.${how}?.()`).catch(() => {});
}

// ⌥⇧M: mutes the Mac's microphone for every app (input volume 0), and gives the old level back after.
const osa = (script) => new Promise((resolve) => execFile('osascript', ['-e', script], (err, out) => resolve(err ? '' : out.trim())));
/** The mic's input level, 0 to 100; NaN when this mic has none macOS can set (AirPods, many USB mics). */
const inputVolume = async () => { const out = MAC ? await osa('input volume of (get volume settings)') : ''; return /^\d+$/.test(out) ? Number(out) : NaN; };
async function toggleMic() {
  const now = await inputVolume();
  if (Number.isNaN(now)) return void post('notice', { bubble: "can't mute this mic" }).catch(() => {});
  if (now > 0) { prefs.micLevel = now; save(); await osa('set volume input volume 0'); }
  else await osa(`set volume input volume ${prefs.micLevel || 75}`);
  post('notice', { bubble: now > 0 ? 'mic muted' : 'mic on' }).catch(() => {});
}

function permissions() {
  if (!MAC) return {};
  const media = (kind) => systemPreferences.getMediaAccessStatus(kind) === 'granted';
  return { microphone: media('microphone'), accessibility: systemPreferences.isTrustedAccessibilityClient(false), screen: media('screen'), camera: media('camera') };
}
const PANES = { microphone: 'Privacy_Microphone', accessibility: 'Privacy_Accessibility', screen: 'Privacy_ScreenCapture', camera: 'Privacy_Camera' };
async function allow(kind) {
  if (WINDOWS) return shell.openExternal('ms-settings:privacy-microphone');
  // Never asked: macOS's own prompt. Asked and refused: only System Settings can change it.
  if ((kind === 'microphone' || kind === 'camera') && systemPreferences.getMediaAccessStatus(kind) === 'not-determined') return void systemPreferences.askForMediaAccess(kind);
  shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${PANES[kind]}`);
}

// Updates: no auto-install without a Developer ID. Shy tells you himself (a bubble once per version and an
// update tile until you install it), with the release's headline, and the tile downloads the DMG directly.
const RELEASES = 'https://api.github.com/repos/rayanraxay/shy/releases/latest';
let update = null;   // { version, url, dmg, headline } when GitHub has a newer release
const newer = (a, b) => {   // is version a newer than b? ("v0.1.0" vs "0.0.1")
  const n = (v) => String(v).replace(/^v/, '').split('.').map((x) => parseInt(x) || 0);
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};
/** The release notes' first real line, as plain text: "Shy can now watch Codex and Cursor". */
const headline = (body = '') => (body.split('\n').map((l) => l.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^[\s#>*-]+|[*_`]/g, '').trim())
  .find((l) => l && !/^(what'?s (new|changed)|changes|changelog|release notes)\b:?$/i.test(l)) ?? '').split(/(?<=[.!?])\s/)[0].slice(0, 90);
async function checkUpdate() {
  try {
    const r = await (await fetch(RELEASES, { headers: { Accept: 'application/vnd.github+json' } })).json();
    if (r.tag_name && newer(r.tag_name, app.getVersion())) {
      update = { version: r.tag_name.replace(/^v/, ''), url: r.html_url, dmg: r.html_url, headline: headline(r.body) };
      tellUpdate();
    }
  } catch {}   // offline: try again tomorrow
}

let sleepBlocker;
async function syncAwake() {
  const active = await fetch(`${URL}now`, { signal: AbortSignal.timeout(1000) })
    .then((r) => r.json()).then((now) => now.stayAwake === true).catch(() => false);
  if (active && sleepBlocker === undefined) sleepBlocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!active && sleepBlocker !== undefined) {
    powerSaveBlocker.stop(sleepBlocker);
    sleepBlocker = undefined;
  }
}

function changeHooks(command) {
  execFile(process.execPath, [path.join(app.getAppPath(), 'scripts/cli.ts'), command],
    { env: nodeEnv, windowsHide: true, timeout: 10_000 }, (error, stdout, stderr) => {
      dialog.showMessageBox(win, {
        type: error ? 'error' : 'info', title: 'Claude Code hooks',
        message: error ? 'Could not update Claude Code hooks' : 'Claude Code hooks',
        detail: (error ? stderr || error.message : stdout).trim(),
      });
    });
}
/** Hand the news to the server: the tile always, the bubble only the first time a page actually heard it. */
async function tellUpdate(tries = 20) {
  if (!update) return;
  const say = prefs.updateSaid !== update.version;
  try {
    const r = await (await fetch(`${URL}update`, { method: 'POST', body: JSON.stringify({ ...update, url: update.dmg, say }) })).json();
    if (say && r.heard) { prefs.updateSaid = update.version; save(); }
  } catch { if (tries > 0) setTimeout(() => tellUpdate(tries - 1), 3000); }   // the server is still starting
}

const ACTIONS = {
  update: () => shell.openExternal(update.dmg),
  listen: () => talk(),
  type: () => talk('openChat'),
  ask: (text) => { talk('openChat'); post('chat', { text }).catch(() => {}); },
  music: (cmd) => post('music', { cmd }).catch(() => {}),
  mic: toggleMic,
  focus: (on) => post('pomodoro', { on }).catch(() => {}),
  toggle,
  brain: chooseProvider,
  settings: openSettings,
  desktopHelp: () => desktopControls?.help(),
  clearOverlay: () => desktopControls?.clear(),
  speechRuntime: () => shell.openExternal('https://aka.ms/vc14/vc_redist.x64.exe'),
  resetPosition: () => { dragged = point = undefined; delete prefs.islandPosition; save(); place(); },
  keys: () => { const env = path.join(BOB_HOME, '.env'); fs.mkdirSync(BOB_HOME, { recursive: true }); if (!fs.existsSync(env)) fs.writeFileSync(env, '# Paste your key after the = of the brain you use. Shy reads it on your next message.\nANTHROPIC_API_KEY=\nGEMINI_API_KEY=\n'); shell.openPath(env); },
  allow,
  hooks: changeHooks,
  dance: () => post('event', { hook_event_name: 'BobDance' }).catch(() => {}),
  open: (url) => shell.openExternal(url),
  report: () => shell.openExternal(`https://github.com/rayanraxay/shy/issues/new?${new URLSearchParams({
    template: 'bug_report.yml', version: app.getVersion(),
    macos: `${WINDOWS ? 'Windows' : MAC ? 'macOS' : 'Linux'} ${process.getSystemVersion()}`,
  })}`),
  log: () => shell.openPath(path.join(BOB_HOME, 'app.log')),
  lab: () => shell.openExternal(`${URL}?lab`),
  hide: () => { if (win && !win.isDestroyed() && win.isVisible()) { userHidden = true; win.hide(); } else { userHidden = false; win?.showInactive(); } },
};
/** Tray click and right-click: read what's live (listening, the song, the timer, permissions), then show the menu. */
async function openMenu(show) {
  // Each lookup gets 400 ms: a slow page, osascript or server never keeps the menu (and Quit) from opening.
  const within = (p, fallback) => Promise.race([p.catch(() => fallback), new Promise((r) => setTimeout(() => r(fallback), 400))]);
  const [listening, mic, now] = await Promise.all([
    within(win.webContents.executeJavaScript('window.bob?.handsFree === true'), false),
    within(inputVolume(), NaN),
    within(fetch(`${URL}now`).then((r) => r.json()), {}),
  ]);
  show(Menu.buildFromTemplate(menuItems({
    version: app.getVersion(), update, listening, micMuted: mic === 0, micFixed: Number.isNaN(mic), visible: win.isVisible(),
    track: now.track ?? null, focusEnds: now.focusEnds ?? 0, prefs, perms: permissions(), windows: WINDOWS, linux: LINUX, talkShortcut,
    customProvider: readCustomProvider(BOB_HOME)?.name,
    acpAgent: readAcpProfile(BOB_HOME)?.name,
    diveVisionInstalled: vision.state().installed,
  }, ACTIONS)));
}
const trayMenu = () => openMenu((m) => tray.popUpContextMenu(m));

// Click-through everywhere but the island: the page says when the pointer is over it.
const islandEvent = (e) => win?.webContents === e.sender && e.senderFrame === e.sender.mainFrame && e.senderFrame?.url === URL;
ipcMain.on('hover', (event, over) => {
  if (!LINUX && islandEvent(event) && !dragged) win.setIgnoreMouseEvents(!over, { forward: true });
});
ipcMain.on('focus', (event) => { if (islandEvent(event)) { app.focus({ steal: true }); win.focus(); } });
ipcMain.on('island:settings', (event) => { if (islandEvent(event)) openSettings(); });
ipcMain.handle('island:desktop-command', (event, text) => {
  if (!islandEvent(event) || typeof text !== 'string' || text.length > 4000) return null;
  return desktopControls?.handle(text) ?? null;
});
ipcMain.on('island:drag', (event, phase, visible) => {
  if (!WINDOWS || !islandEvent(event)) return;
  const cursor = screen.getCursorScreenPoint();
  if (phase === 'start') {
    const bounds = win.getBounds();
    const anchor = validPoint(visible) ? {x:bounds.x + visible.x, y:bounds.y + visible.y} : place();
    dragged = { x: cursor.x - anchor.x, y: cursor.y - anchor.y };
    win.setIgnoreMouseEvents(false);
  } else if (dragged && (phase === 'move' || phase === 'end')) {
    point = { x: cursor.x - dragged.x, y: cursor.y - dragged.y };
    const anchor = place();
    if (phase === 'end') {
      prefs.islandPosition = anchor;
      dragged = point = undefined;
      save();
    }
  }
});
ipcMain.on('keys', (event, on) => {
  if (!islandEvent(event)) return;
  for (const k of ['Return', 'Escape']) {
    if (on && !globalShortcut.isRegistered(k)) globalShortcut.register(k, () => win.webContents.send('key', k));
    if (!on) globalShortcut.unregister(k);
  }
});

// One Shy per port: a second launch (npm run dev twice, say) just shows the one already running.
if (!primary) app.quit();
app.on('second-instance', () => { userHidden = false; win?.showInactive(); });

// Installed as Shy the Notchling.app: start the server ourselves, on Electron's own Node, logging to
// app.log in the data folder. (`npm run dev` starts it the other way round.)
if (primary && app.isPackaged) {
  const home = BOB_HOME;
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(engineHome, { recursive: true });
  const oldConfig = path.join(legacyEngineHome, 'config.json');
  const newConfig = path.join(engineHome, 'config.json');
  if (fs.existsSync(oldConfig) && !fs.existsSync(newConfig)) fs.copyFileSync(oldConfig, newConfig, fs.constants.COPYFILE_EXCL);
  if (!fs.existsSync(stateFile)) save();
  const log = fs.openSync(path.join(home, 'app.log'), 'a');
  try {
    server = spawn(process.execPath, [path.join(app.getAppPath(), 'server/index.ts')], {
      cwd: app.getAppPath(), stdio: ['ignore', log, log, 'ipc'], windowsHide: true,
      env: { ...nodeEnv, BOB_WEB_ROOT: path.join(app.getAppPath(), 'island'), BOB_SHOW_SESSIONS: prefs.sessions ? '1' : '0',
        SHY_INITIAL_PROVIDER: prefs.provider, SHY_INITIAL_FALLBACK: prefs.fallbackProvider ?? 'none' },
    });
    const child = server;
    if (!WINDOWS) connectDesktop(child, () => win, displayThumbnail);
    child.on('message', message => {
      if (message?.kind === 'shy-speech-ready') sendSpeechProvider();
      if (message?.kind === 'shy-cleanup-screenshot' && typeof message.id === 'string') void sendCleanupScreenshot(child, message.id, message.purpose);
      if (message?.kind === 'shy-dive-vision' && typeof message.id === 'string') {
        void vision.start().then(endpoint => ({ endpoint }), error => ({ error: error.message })).then(result => {
          if (child.connected) child.send({ kind: message.kind, id: message.id, ...result }, () => {});
        });
      }
    });
    server.on('error', (error) => dialog.showErrorBox('Shy could not start', error.message));
  } finally { fs.closeSync(log); }
}
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  local.close();
  vision.close();
  quitting = true;
  try { clearTimeout(audioMeterRestart); } catch { /* ignore */ }
  try { audioMeter?.kill(); } catch { /* ignore */ }
  try { cursorStream?.destroy(); } catch { /* ignore */ }
  try { if (cursorWin && !cursorWin.isDestroyed()) cursorWin.destroy(); } catch { /* ignore */ }
  try { if (secondaryPointerWin && !secondaryPointerWin.isDestroyed()) secondaryPointerWin.destroy(); } catch { /* ignore */ }
  server?.kill();
});

app.whenReady().then(() => {
  app.dock?.hide(); // lives in the island, not the Dock
  tray = new Tray(trayIconImage());
  tray.setToolTip('Shy');
  tray.on('click', trayMenu);
  tray.on('right-click', trayMenu);
  updateShyShortcutIcon();
  let lastDark = usesDarkTaskbar();
  const refreshThemeIcons = () => {
    const dark = usesDarkTaskbar();
    if (dark === lastDark) return;
    lastDark = dark;
    try { tray?.setImage(trayIconImage(dark)); } catch { /* ignore */ }
    try { if (win && !win.isDestroyed()) applyWindowIcon(win); } catch { /* ignore */ }
    updateShyShortcutIcon();
  };
  nativeTheme.on('updated', refreshThemeIcons);
  if (WINDOWS) screen.on('display-metrics-changed', (_event, _display, changes) => {
    if (changes.includes('scaleFactor') || changes.includes('bounds')) tray?.setImage(trayIconImage(lastDark));
    if (cursorWin && !cursorWin.isDestroyed()) cursorWin.setBounds(screen.getPrimaryDisplay().bounds);
  });
  if (WINDOWS) setInterval(refreshThemeIcons, 15_000).unref();
  createWindow();
  if (process.argv.includes('--settings')) openSettings();
  if (!WINDOWS) {
    globalShortcut.register('CommandOrControl+Alt+S', () => openSettings());
    globalShortcut.register('CommandOrControl+Alt+Space', () => talk('openChat'));
  }
  startCursorEvents();
  startAudioMeter();
  if (prefs.provider === 'local' && local.state().installed) void local.start().catch(() => {});
  sendProvider();
  sendSettings();
  if (MAC) {
    if (!globalShortcut.register('Alt+Shift+M', toggleMic)) console.warn('[bob] ⌥⇧M is taken by another app');
    checkUpdate();
    setInterval(checkUpdate, 24 * 60 * 60 * 1000).unref();
  }
  if (WINDOWS) {
    const timer = setInterval(syncAwake, 5000);
    app.once('will-quit', () => clearInterval(timer));
    // Keep the island where it belongs: if Windows/another window pushed it behind or hid it, bring it back.
    const keeper = setInterval(() => {
      if (quitting || userHidden || !win || win.isDestroyed()) return;
      if (!win.isVisible()) win.showInactive();
      try { if (!win.isAlwaysOnTop()) win.setAlwaysOnTop(true); } catch { /* ignore */ }
    }, 4000);
    app.once('will-quit', () => clearInterval(keeper));
  }
  // Another app may own ⇧⌘Space already; macOS then refuses it without an error, so say so.
  if (!globalShortcut.register(talkShortcut, () => talk())) console.warn(`[bob] ${talkShortcut} is taken by another app; use the tray's Talk to me or click the island`);
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
