import assert from 'node:assert/strict';
import test from 'node:test';
import { geminiLiveModels, geminiLiveReply } from '../app/server/gemini-live.ts';

test('each Gemini Live preset streams text while the turn is still open', async t => {
  let socket;
  class FixtureSocket {
    static CLOSING = 2;
    readyState = 1;
    sent = [];
    constructor() { socket = this; }
    send(text) { this.sent.push(JSON.parse(text)); }
    close() { this.readyState = FixtureSocket.CLOSING; }
    message(data) { this.onmessage({ data: JSON.stringify(data) }); }
  }
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
  t.after(() => Object.defineProperty(globalThis, 'WebSocket', descriptor));
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: FixtureSocket });

  for (const model of geminiLiveModels) {
    const chunks = [];
    const reply = geminiLiveReply('fixture', `models/${model}`, 'Be brief.', 'Say hello.',
      undefined, undefined, chunk => chunks.push(chunk));
    socket.onopen();
    assert.equal(socket.sent[0].setup.model, `models/${model}`);
    socket.message({ setupComplete: {} });
    assert.deepEqual(socket.sent[1], { realtimeInput: { text: 'Say hello.' } });
    socket.message({ serverContent: { outputTranscription: { text: ' Hello' } } });
    assert.deepEqual(chunks, ['Hello']);
    socket.message({ serverContent: { turnComplete: true, interactionStatus: 'IN_PROGRESS' } });
    assert.equal(socket.readyState, 1);
    socket.message({ serverContent: { outputTranscription: { text: ' there.' }, turnComplete: true } });
    assert.equal(await reply, 'Hello there.');
    assert.deepEqual(chunks, ['Hello', ' there.']);
  }
});
