import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const island = fs.readFileSync(new URL('../app/island/index.html', import.meta.url), 'utf8');
const asset = /src="(\/assets\/index-[\w-]+\.js)"/.exec(island)[1];
const script = fs.readFileSync(new URL(`../app/island${asset}`, import.meta.url), 'utf8');
const voiceLoop = script.slice(script.indexOf('const waitForVoice='), script.indexOf("Vl.querySelector('.mic').addEventListener"));

test('the second talk shortcut press submits speech, while cancel discards it', async () => {
  const calls = [];
  let settle;
  const classList = { add() {}, remove() {}, toggle() {} };
  const style = { setProperty() {} };
  const context = vm.createContext({
    calls, performance, setTimeout, Wl: {}, jl: false, uu: null, du: 0, hu: 0, su: false,
    cu: undefined, ou: { style, addEventListener() {} }, Vl: { classList, style, hidden: false },
    qc: { hidden: true }, Kc: { hidden: true }, Kl: { busy: false, stop() {} },
    Fl: { show() {} }, document: { body: { classList } }, fetch: async () => {},
    window: { __bobClearHeard() {}, __shyPlaybackUI() {} }, Zl() {}, Al() {},
    playbackPausesMic: () => false, endsVoiceSession: () => false, mu: /^$/,
    Cc() {
      const done = new Promise(resolve => { settle = resolve; });
      return {
        done, mode: 'quiet',
        stop() { calls.push('stop'); settle('synthetic audio'); },
        interrupt() { calls.push('cancel'); settle(null); },
      };
    },
    async nu(blob) {
      calls.push(blob);
      return { text: 'Hello Shy', recordedAt: 123 };
    },
    async iu(...args) { calls.push(...args); return true; },
  });
  vm.runInContext(`${voiceLoop}\nvu(); vu();`, context);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['stop', 'synthetic audio', 'Hello Shy', true, 123, 'quiet']);
  assert.equal(context.su, false);
  vm.runInContext('vu(); _u(false);', context);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.at(-1), 'cancel');
  assert.equal(calls.filter(call => call === 'synthetic audio').length, 1);
});
