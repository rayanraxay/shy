import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isDiveVisionQuestion } from '../app/server/dive-vision.ts';

test('local vision recognizes screen questions without taking over desktop action requests', () => {
  assert.equal(isDiveVisionQuestion('What is on my screen?'), true);
  assert.equal(isDiveVisionQuestion('Meri screen par kya hai?'), true);
  assert.equal(isDiveVisionQuestion('میری اسکرین پر کیا ہے؟'), true);
  assert.equal(isDiveVisionQuestion('What is on my screen? Then click Allow.'), false);
  assert.equal(isDiveVisionQuestion('Where is the Allow button?'), false);
  assert.equal(isDiveVisionQuestion('Cover the name on my screen.'), false);
});

test('Dive Vision asks once, captures only after approval, and uses the local model', { timeout: 15_000 }, async t => {
  const app = fileURLToPath(new URL('../app/', import.meta.url));
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'shy-dive-vision-'));
  await fs.writeFile(path.join(home, 'dive-vision.json'), JSON.stringify({ folder: home, enabled: true }));
  const requests = [];
  const model = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, auth: req.headers.authorization, ...JSON.parse(body) });
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      choices: [{ message: { role: 'assistant', content: 'There is a blue rectangle.' } }],
    }));
  }).listen(0, '127.0.0.1');
  await once(model, 'listening');
  const child = fork(fileURLToPath(new URL('./fixtures/server.mjs', import.meta.url)), [], {
    cwd: app, silent: true,
    env: { ...process.env, BOB_HOME: home, SHY_HOME: home, OPENSKY_HOME: home,
      BOB_WEB_ROOT: path.join(app, 'island'), SHY_FIXTURE_PLATFORM: 'win32' },
  });
  t.after(async () => {
    if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; }
    model.close();
    await fs.rm(home, { recursive: true, force: true });
  });
  const signal = AbortSignal.timeout(11_000);
  const ipc = [];
  child.on('message', message => {
    if (message.kind === 'shy-dive-vision') {
      ipc.push(message.kind);
      child.send({ ...message, endpoint: {
        name: 'Dive-Vision 0.8B', model: 'dive-vision-0.8b', url: `http://127.0.0.1:${model.address().port}/v1`, apiKey: 'fixture-key',
      } });
    }
    if (message.kind === 'shy-cleanup-screenshot') {
      ipc.push(message.kind);
      assert.equal(message.purpose, 'screen-question');
      child.send({ ...message, image: 'Zml4dHVyZQ==' });
    }
  });
  let message;
  do { [message] = await once(child, 'message', { signal }); } while (!message.port);
  const base = `http://127.0.0.1:${message.port}`;
  const stream = await fetch(`${base}/stream`, { signal });
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => { void reader.cancel().catch(() => {}); });
  let events = '';
  async function readUntil(match) {
    while (!match.test(events)) {
      const { value, done } = await reader.read();
      assert.equal(done, false);
      events += value;
    }
    return events;
  }
  const post = (route, body) => fetch(`${base}/${route}`, { method: 'POST', body: JSON.stringify(body), signal });
  const selected = await post('model', { provider: 'dive', fallback: 'none' });
  assert.equal((await selected.json()).provider, 'dive');
  assert.equal((await post('chat', { text: 'Are you Gemini from Google?' })).status, 202);
  await readUntil(/"done":true/);
  assert.match(events, /I am Shy, made by rayanraxay/);
  assert.deepEqual(ipc, []);
  assert.deepEqual(requests, []);
  for (const approved of [false, true]) {
    events = '';
    assert.equal((await post('chat', { text: 'What is on my screen?' })).status, 202);
    await readUntil(/"confirm":"[^"]+"/);
    assert.match(events, /one screenshot on this PC/);
    assert.deepEqual(ipc, []);
    assert.deepEqual(requests, []);
    const id = /"confirm":"([^"]+)"/.exec(events)[1];
    assert.equal((await post('confirm', { id, approved })).status, 200);
    await readUntil(/"done":true/);
    assert.match(events, approved ? /There is a blue rectangle/ : /No screenshot was taken/);
  }
  assert.deepEqual(ipc, ['shy-dive-vision', 'shy-cleanup-screenshot']);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/v1/chat/completions');
  assert.equal(requests[0].auth, 'Bearer fixture-key');
  assert.equal(requests[0].model, 'dive-vision-0.8b');
  assert.match(requests[0].messages[0].content, /^You are Shy/);
  assert.equal(requests[0].messages[1].content[0].image_url.url, 'data:image/jpeg;base64,Zml4dHVyZQ==');
  events = '';
  assert.equal((await post('chat', { text: 'Say hello.' })).status, 202);
  await readUntil(/"done":true/);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].messages[1].content, 'Say hello.');
  assert.equal(ipc.filter(kind => kind === 'shy-cleanup-screenshot').length, 1);
});
