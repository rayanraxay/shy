import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { AcpSession } from '../app/server/acp-agent.ts';

test('ACP selects a model, approves once, and cancels without mixing replies', { timeout: 10_000 }, async t => {
  const fixture = fileURLToPath(new URL('./fixtures/acp.mjs', import.meta.url));
  const session = new AcpSession({
    id: 'fixture', name: 'Fixture', command: process.execPath, args: [fixture], description: 'ACP test fixture',
  }, { cwd: path.dirname(fixture), model: 'fixture' });
  t.after(() => session.close());
  await session.start();
  assert.equal(session.currentModel, 'fixture');
  const approved = await session.prompt('Ask for permission', { onPermission: () => true });
  assert.equal(approved.text, 'Allowed: once');
  const controller = new AbortController();
  const cancelled = session.prompt('Ask for permission', { signal: controller.signal, onPermission: () => {
    controller.abort();
    return false;
  } });
  await assert.rejects(cancelled, /Stopped/);
  assert.equal((await session.prompt('Check model')).text, 'Model: fixture');
});
