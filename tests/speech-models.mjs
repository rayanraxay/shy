import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { listTranscriptionModels } from '../app/server/groq-speech.ts';

test('speech model fetch filters transcription models and reports useful errors', async t => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ path: req.url, auth: req.headers.authorization });
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [
        { id: 'llama-3.3-70b' }, { id: 'whisper-large-v3' }, { id: 'gpt-4o-mini-transcribe' },
        { id: 'whisper-large-v3-turbo' }, { id: 'whisper-retired', active: false }, { id: 'gpt-4o-mini-tts' },
      ] }));
    } else if (req.url === '/custom/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'my-voice-model' }] }));
    } else if (req.url === '/denied/v1/models') {
      res.writeHead(401).end('bad key');
    } else if (req.url === '/missing/v1/models') {
      res.writeHead(404).end('missing');
    } else res.writeHead(500).end('unexpected');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const filtered = await listTranscriptionModels({ url: `${base}/v1`, apiKey: 'fixture-key' });
  assert.deepEqual(filtered, { models: ['whisper-large-v3', 'gpt-4o-mini-transcribe', 'whisper-large-v3-turbo'], total: 5 });
  assert.deepEqual(seen.at(-1), { path: '/v1/models', auth: 'Bearer fixture-key' });

  assert.deepEqual(await listTranscriptionModels({ url: `${base}/custom/v1` }), { models: ['my-voice-model'], total: 1 });
  await assert.rejects(listTranscriptionModels({ url: `${base}/denied/v1` }), /rejected the API key/);
  await assert.rejects(listTranscriptionModels({ url: `${base}/missing/v1` }), /doesn’t list models/);
});
