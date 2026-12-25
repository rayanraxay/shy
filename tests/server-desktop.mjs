import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

test('packaged /chat routes to the desktop child channel, including stop during approval', {timeout:20000},async t=>{
  const app = fileURLToPath(new URL('../app/',import.meta.url));
  const home = await fs.mkdtemp(path.join(os.tmpdir(),'shy-fixture-'));
  const child = fork(fileURLToPath(new URL('./fixtures/server.mjs',import.meta.url)),[],{
    cwd:app, silent:true,env:{...process.env,BOB_HOME:home,OPENSKY_HOME:home,BOB_PORT:'0',BOB_WEB_ROOT:path.join(app,'island')},
  });
  t.after(async()=>{
    if(child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}
    await fs.rm(home,{recursive:true,force:true});
  });
  child.stderr.pipe(process.stderr);
  const signal=AbortSignal.timeout(14000);
  const receive=()=>once(child,'message',{signal}).then(([msg])=>msg);
  let msg=await receive();
  while (!msg.port) msg=await receive();
  const base=`http://127.0.0.1:${msg.port}`;
  const post=async (route,text)=>fetch(base+route,{method:'POST',body:JSON.stringify({text}),signal});
  const stream = await fetch(base + '/stream', { signal });
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => { void reader.cancel().catch(() => {}); });
  const session = 'background-coding-session';
  await fetch(base + '/event', { method: 'POST', signal, body: JSON.stringify({
    hook_event_name: 'UserPromptSubmit', session_id: session, prompt: 'Background work',
  }) });
  const first=receive();
  assert.equal((await post('/chat','Open my Downloads folder')).status,202);
  const open=await first;
  assert.deepEqual(open.request,{op:'folder',name:'downloads'});
  child.send({kind:'desktop-result',id:open.id,result:'Opened downloads.'});
  let events = '';
  while (!events.includes('"done":true')) {
    const { value, done } = await reader.read();
    assert.equal(done, false);
    events += value;
  }
  assert.ok(!events.includes(session));
  assert.match(events, /"session":"hands","work":\{/);
  assert.match(events, /Opened downloads\./);
  const second=receive();
  await post('/chat','Create a folder called Notes in Documents');
  const approval=await second;
  assert.equal(approval.request.op,'approve');
  const cancel=receive();
  await post('/stop');
  assert.deepEqual(await cancel,{kind:'desktop-cancel',id:approval.id});
});
