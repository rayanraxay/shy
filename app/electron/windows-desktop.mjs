import { BrowserWindow, dialog, ipcMain, screen } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { windowsScript } from '../server/windows.ts';
import { desktopCommand, DESKTOP_HELP } from './desktop-command.mjs';
import { approvalMode } from '../server/shy-actions.ts';

const overlayPath = path.join(import.meta.dirname, 'desktop-overlay.html');
const overlayURL = pathToFileURL(overlayPath).href;
const inputSource = path.join(import.meta.dirname, 'desktop-input.cs');
const inputHelper = path.join(import.meta.dirname, 'desktop-input.exe');
const execute = promisify(execFile);
const inputScript = `
  Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
  $refs = @([System.Windows.Automation.AutomationElement].Assembly.Location,
    [System.Windows.Automation.ControlType].Assembly.Location, [Windows.Rect].Assembly.Location)
  Add-Type -Path $env:BOB_INPUT_SOURCE -ReferencedAssemblies $refs -IgnoreWarnings
  [BobDesktopInput]::Run($env:BOB_INPUT_OP, [int]$env:BOB_INPUT_X, [int]$env:BOB_INPUT_Y,
    [int]$env:BOB_INPUT_X2, [int]$env:BOB_INPUT_Y2, [int]$env:BOB_INPUT_AMOUNT,
    $env:BOB_INPUT_OPTION, $env:BOB_INPUT_TEXT, [uint32]$env:BOB_INPUT_PID)
`;
const contains = (bounds, point) => point.x >= bounds.x && point.y >= bounds.y
  && point.x < bounds.x + bounds.width && point.y < bounds.y + bounds.height;
const descriptions = {
  click: 'click', move: 'move the pointer', scroll: 'scroll', drag: 'drag', hold: 'hold the mouse button', type: 'type into another app',
};
const prompts = {
  click: 'Pick where Shy should click', move: 'Pick where Shy should move the pointer',
  scroll: 'Pick the area to scroll', drag: 'Pick the drag start', hold: 'Pick where to hold the left button',
  type: 'Pick the text field to click and type into', draw: 'Pick the first point of the shape', write: 'Pick where to place the text',
};

export function windowsDesktop(parent, clearAssistant, reportMarks = () => {}, showClick = () => {}) {
  const overlays = new Map();
  let nextMark = 0;
  let annotations = [], active, busy = false;

  function setOverlays() {
    for (const overlay of overlays.values()) {
      if (!overlay.ready || overlay.window.isDestroyed()) continue;
      const { window, bounds } = overlay;
      window.setIgnoreMouseEvents(!active);
      window.webContents.send('desktop-overlay:update', {
        origin: { x: bounds.x, y: bounds.y }, annotations,
        first: active?.points[0], prompt: active?.points.length ? active.second : active?.first,
      });
      if (active || annotations.length) {
        if (!window.isVisible()) window.showInactive();
      } else window.hide();
    }
  }

  const endPick = (points) => {
    if (!active) return;
    const pending = active;
    active = undefined;
    clearTimeout(pending.timeout);
    setOverlays();
    pending.finish(points);
  };

  const senderOverlay = (event) => {
    if (event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== overlayURL) return;
    return [...overlays.values()].find((o) => o.window.webContents === event.sender);
  };
  ipcMain.on('desktop-overlay:point', (event, point) => {
    const overlay = senderOverlay(event);
    if (!active || !overlay || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return;
    const bounds = overlay.bounds;
    const next = { x: bounds.x + Math.floor(point.x), y: bounds.y + Math.floor(point.y) };
    if (!contains(bounds, next)) return;
    active.points.push(next);
    if (active.points.length === active.count) endPick(active.points);
    else setOverlays();
  });
  ipcMain.on('desktop-overlay:cancel', (event) => { if (senderOverlay(event)) endPick(); });
  ipcMain.on('desktop-overlay:marks', (event, marks) => {
    const overlay = senderOverlay(event);
    if (overlay && Array.isArray(marks)) reportMarks(`manual-${overlay.id}`, marks, overlay.bounds);
  });

  async function showDisplays() {
    const displays = screen.getAllDisplays();
    for (const [id, overlay] of overlays) {
      if (!displays.some((display) => display.id === id)) {
        overlays.delete(id);
        overlay.window.destroy();
      }
    }
    await Promise.all(displays.map(async ({ id, bounds }) => {
      const prior = overlays.get(id);
      if (prior) {
        prior.bounds = bounds;
        prior.window.setBounds(bounds);
        return;
      }
      const window = new BrowserWindow({
        ...bounds, show: false, frame: false, transparent: true, skipTaskbar: true, hasShadow: false,
        resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
        webPreferences: { preload: path.join(import.meta.dirname, 'desktop-overlay.cjs'), sandbox: true },
      });
      const overlay = { id, window, bounds, ready: false };
      overlays.set(id, overlay);
      window.setAlwaysOnTop(true, 'screen-saver');
      window.setContentProtection(true);
      window.setIgnoreMouseEvents(true);
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      window.webContents.on('will-navigate', (event) => event.preventDefault());
      window.on('closed', () => {
        overlays.delete(id);
        reportMarks(`manual-${id}`, [], bounds);
        endPick();
      });
      try {
        await window.loadFile(overlayPath);
        overlay.ready = true;
      } catch (error) {
        if (!window.isDestroyed()) window.destroy();
        throw error;
      }
    }));
  }

  async function pick(command, count) {
    await showDisplays();
    return new Promise((finish) => {
      active = {
        count, finish, points: [], first: prompts[command.op],
        second: command.op === 'drag' ? 'Pick the drag destination' : 'Pick the second point of the shape',
        timeout: setTimeout(() => endPick(), 45_000),
      };
      setOverlays();
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      overlays.get(display.id)?.window.focus();
    });
  }

  async function approve(command, from) {
    const mode = approvalMode();
    if (mode === 'auto' || (mode === 'risky' && ['move','scroll'].includes(command.op))) return true;
    const text = command.op === 'type' ? `Shy will enter this text ${from ? `at ${from.x}, ${from.y}` : 'in the field you pick'}:\n\n${command.text}`
      : from ? `Point: ${from.x}, ${from.y}${command.to ? ` → ${command.to.x}, ${command.to.y}` : ''}`
        : 'Choose the target on your screen after confirming.';
    const { response } = await dialog.showMessageBox(parent(), {
      type: 'question', title: 'Shy desktop controls', message: `Allow Shy to ${descriptions[command.op]}?`, detail: text,
      buttons: ['Cancel', from ? 'Allow' : 'Choose target'], defaultId: 0, cancelId: 0, noLink: true,
    });
    return response === 1;
  }

  async function run(command, from, to) {
    const point = screen.dipToScreenPoint(from), end = to ? screen.dipToScreenPoint(to) : point;
    const island = parent(), visible = island?.isVisible();
    if (visible) island.hide();
    for (const { window } of overlays.values()) window.hide();
    try {
      const values = {
        BOB_INPUT_SOURCE: inputSource, BOB_INPUT_OP: command.op,
        BOB_INPUT_X: String(point.x), BOB_INPUT_Y: String(point.y),
        BOB_INPUT_X2: String(end.x), BOB_INPUT_Y2: String(end.y),
        BOB_INPUT_AMOUNT: String(command.ms ?? command.steps ?? 0),
        BOB_INPUT_OPTION: command.button ?? command.direction ?? '',
        BOB_INPUT_TEXT: command.text ?? '', BOB_INPUT_PID: String(process.pid),
      };
      // Select the implementation before dispatch. Never replay a failed input.
      if (fs.existsSync(inputHelper)) {
        await execute(inputHelper, ['--input'], {env:{...process.env,...values}, windowsHide:true, timeout:45_000});
      } else await windowsScript(inputScript, values, 45_000);
      if (['click', 'hold', 'type'].includes(command.op)) showClick(point);
    } finally {
      if (island && !island.isDestroyed() && visible) {
        island.setIgnoreMouseEvents(true, { forward: true });
        island.showInactive();
      }
      setOverlays();
    }
  }

  function clear(alsoAssistant = true) {
    annotations = [];
    setOverlays();
    if (alsoAssistant) clearAssistant();
  }

  function remove(ids) {
    const next = annotations.filter(mark => !ids.includes(`manual-${mark.id}`));
    if (next.length === annotations.length) return;
    annotations = next;
    setOverlays();
  }

  async function handle(input) {
    const command = desktopCommand(input);
    if (!command) return null;
    if (command.op === 'help') return DESKTOP_HELP;
    if (busy) return 'Finish or cancel the current desktop action first.';
    if (command.op === 'clear') { clear(); return 'Overlay cleared.'; }
    busy = true;
    try {
      const annotate = command.op === 'draw' || command.op === 'write';
      let { from, to } = command;
      if (!annotate && !await approve(command, from)) return 'Cancelled.';
      if (!from) {
        const selection = await pick(command, command.op === 'drag' || command.op === 'draw' ? 2 : 1);
        if (!selection) return 'Cancelled.';
        [from, to] = selection;
      }
      const displays = screen.getAllDisplays();
      const visible = (p) => displays.some((display) => contains(display.bounds, p));
      if (!visible(from) || (to && !visible(to))) return 'Choose a point inside one of your displays.';
      if (annotate) {
        await showDisplays();
        annotations = [...annotations.slice(-49), { id: ++nextMark, from, to, shape: command.shape ?? 'text', text: command.text, color: command.color }];
        setOverlays();
        return 'Added to the screen overlay.';
      }
      await run(command, from, to);
      return 'Done.';
    } catch (error) {
      console.warn('[bob] desktop action failed:', error instanceof Error ? error.message.split('\n')[0] : 'unknown error');
      return command.op === 'type' ? 'I couldn’t confirm typing in that field. Check the text before trying again.'
        : 'Windows could not complete that action. Choose a regular app window and try again.';
    } finally {
      busy = false;
    }
  }

  return { handle, clear, remove, help: () => dialog.showMessageBox(parent(), { title: 'Windows desktop controls', message: 'Type a desktop command into Shy', detail: DESKTOP_HELP }) };
}
