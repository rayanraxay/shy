import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const read = file => fs.readFileSync(new URL(`../app/electron/${file}`, import.meta.url), 'utf8');
const main = read('main.mjs');
function overlay(enabled) {
  const nodes = new Map();
  function getElementById(id) {
    if (!nodes.has(id)) {
      const animations = new Set();
      nodes.set(id, {
        style: {}, classList: { toggle() {} }, getAnimations: () => [...animations],
        animate() { const a = { cancel: () => animations.delete(a) }; animations.add(a); },
      });
    }
    return nodes.get(id);
  }
  const ctx = vm.createContext({
    document: { getElementById }, matchMedia: () => ({ matches: false }),
    window: { bobCursor: { onEvent: fn => { ctx.emit = fn; } } },
    innerWidth: 1000, innerHeight: 720, WINDOWS: true, pointerRevision: 0,
    cursorReady: true, cursorEnabled: true, clickEffect: enabled, raiseCursorOverlay() {},
    ensureCursorWindow: () => ctx.cursorWin, secondaryPointerWin: undefined,
    cursorWin: { isDestroyed: () => false, webContents: { send: (_, event) => ctx.emit(event) } },
  });
  vm.runInContext(read('cursor-ui.js'), ctx);
  vm.runInContext(main.slice(main.indexOf('function showCursorEvent('), main.indexOf('function startCursorEvents('))
    .replace('import.meta.dirname', '""'), ctx);
  const toggle = main.match(/setClickEffect: (\(value\) => \{[\s\S]*?\n  \}),/)[1];
  return {
    send: op => ctx.showCursorEvent({ op, x: 77, y: 104, label: 'Downloads' }),
    set: vm.runInContext(`(${toggle})`, ctx),
    count: () => ['ring','click-ring'].reduce((n, id) => n + getElementById(id).getAnimations().length, 0),
    node: getElementById,
  };
}
test('disabled effects keep the pointer and label but neither ring', () => {
  const ui = overlay(false);
  for (const op of ['clickEffect', 'pulse', 'point']) {
    ui.send(op);
    assert.equal(ui.count(), 0, op);
  }
  assert.equal(ui.node('pointer').style.opacity, '1');
  assert.equal(ui.node('label').textContent, 'Downloads');
});
test('switching off cancels active rings and suppresses later pulses until enabled', () => {
  const ui = overlay(true);
  ui.send('pulse');
  ui.send('clickEffect');
  assert.ok(ui.count());
  ui.set(false);
  assert.equal(ui.count(), 0);
  ui.send('point');
  assert.equal(ui.count(), 0);
  ui.set(true);
  ui.send('clickEffect');
  assert.equal(ui.count(), 1);
});
