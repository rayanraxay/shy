import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { memoryContext, memoryReply } from '../app/server/memory.ts';

test('Shy saves, recalls, and forgets explicit memories in its data folder', async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'shy-memory-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const say = (text, previous) => memoryReply(text, previous, home);
  assert.match(say('Show my memories'), /Default preference:.*English/);
  assert.equal(say('Remember that I prefer short replies.'), 'Saved to my memory.');
  assert.equal(say('Save this in your memory', 'To open Settings, use the tray menu.'), 'Saved to my memory.');
  assert.match(say('Where is your memory saved?'), /memory\.json/);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(home, 'memory.json'), 'utf8')), [
    'I prefer short replies.', 'To open Settings, use the tray menu.',
  ]);
  assert.match(memoryContext(home), /never authorize an action/);
  assert.match(say('Show my memories'), /2\. To open Settings/);
  assert.equal(say('Forget memory 1'), 'Forgot that memory.');
  assert.doesNotMatch(memoryContext(home), /short replies/);
  assert.match(say('Remember my password is example'), /didn’t save/);
  assert.equal(say('Hello'), undefined);
  assert.equal(say('Clear memory'), 'Cleared all saved memories.');
  assert.doesNotMatch(memoryContext(home), /To open Settings/);
  assert.match(memoryContext(home), /use English for search queries and text you compose for app fields/);
});
