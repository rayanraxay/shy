import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('Windows startup waits for readiness, never sends cancelled work, and shows Shy errors', async t => {
  const cwd = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'shy-start-'));
  process.chdir(dir);
  const env = {BOB_HOME:dir, OPENSKY_HOME:dir, OPENSKY_ENGINE:process.execPath};
  const previous = Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  Object.assign(process.env,env);
  t.after(()=>{
    for(const [key,value] of Object.entries(previous)) {
      if(value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    process.chdir(cwd);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:8,retryDelay:75});
  });
  const {opensky,completionReply,completionOutcome,unverifiedReply,isGenericFailure,applyDesktopIdentity} = await import('../app/server/opensky.ts');
  assert.equal(unverifiedReply('Please open Downloads.'),'I couldn’t open Downloads.');
  assert.equal(unverifiedReply('Can you type "my secret" into the password field?'),'I couldn’t type into the password field.');
  assert.doesNotMatch(unverifiedReply('type "my secret"'),/my secret/);
  assert.equal(unverifiedReply('what is the capital of France?'),'I couldn’t answer “what is the capital of France”.');
  assert.equal(unverifiedReply('do the thing'),'I couldn’t do the thing.');
  assert.equal(unverifiedReply('explain gravity'),'I couldn’t explain gravity.');
  assert.equal(unverifiedReply(''),'I couldn’t do that.');
  assert.ok(unverifiedReply('open '+'a very long request '.repeat(12)).length<100);
  for (const generic of ['I couldn’t verify that the action took effect.','I couldn\'t confirm the result.','I could not check the action.']) assert.equal(isGenericFailure(generic),true,generic);
  for (const specific of ['I couldn’t find the Save button.','I couldn’t verify the Save button.']) assert.equal(isGenericFailure(specific),false,specific);
  const unverified = completionOutcome('SHY_RESULT: verified\nOpened Downloads.',false,true,undefined,'open Downloads');
  assert.deepEqual(unverified,{text:'I couldn’t open Downloads.',verify:true});
  assert.equal(completionReply('SHY_RESULT: unverified\nI couldn’t verify that the action took effect.',false,true,undefined,'search for weather'),'I couldn’t search for weather.');
  assert.equal(completionReply('SHY_RESULT: unverified\nI couldn’t find the Save button.',false,true,undefined,'save the note'),'I couldn’t find the Save button.');
  assert.equal(completionReply('Done.',false,true,undefined,'open Notepad'),'I couldn’t open Notepad.');
  assert.equal(completionReply('SHY_RESULT: answer\nWhich folder?',false,true,undefined,'delete the file'),'Which folder?');
  for (const content of ['You are OpenSky, an assistant.', [{type:'text',text:'You are OpenSky, an assistant.'}]]) {
    const system = {content};
    assert.equal(applyDesktopIdentity(system,'Check the result.'),true);
    assert.doesNotMatch(JSON.stringify(system),/OpenSky/i);
    assert.match(JSON.stringify(system),/You are Shy/);
    assert.match(JSON.stringify(system),/Check the result/);
  }
  t.after(()=>opensky.dispose());
  fs.writeFileSync('custom-provider.json',JSON.stringify({model:'fixture',url:'http://127.0.0.1:1/v1'}));
  fs.writeFileSync('engine',`
    const fs = require('node:fs');
    fs.writeFileSync('startup',process.env.SHY_DESKTOP_ONLY || 'missing');
    const lines = require('node:readline').createInterface({input:process.stdin});
    lines.on('line',line => {
      const msg = JSON.parse(line);
      if(msg.type === 'task.run'){
        fs.appendFileSync('runs',msg.text+'\\n');
        console.log(JSON.stringify({type:'finished',answer:'SHY_RESULT: answer\\nHello'}));
        lines.close();
        process.exit(0);
      }
    });
    setTimeout(()=>console.log('{"type":"ready"}'),80);
  `);
  const controller = new AbortController();
  const pending = opensky.runTask('discard',controller.signal);
  controller.abort();
  await pending;
  assert.equal(fs.existsSync('runs'),false);
  const closed = new Promise(resolve=>opensky.on(e=>{ if(e.type==='engine-exit') resolve(); }));
  await opensky.runTask('one task');
  await closed;
  assert.equal(fs.readFileSync('runs','utf8'),'one task\n');
  assert.equal(fs.readFileSync('startup','utf8'),'1');
  fs.writeFileSync('engine','process.exit(2)');
  await assert.rejects(opensky.runTask('failed'),e=> /Shy/.test(e.message) && !/opensky/i.test(e.message));
  assert.doesNotMatch(completionReply('Something went wrong: OpenSky backend exception',false),/opensky/i);
  fs.writeFileSync('engine','process.stdin.resume()');
  const schedule = globalThis.setTimeout;
  const events = [];
  opensky.on(e=>events.push(e.type));
  const timer = t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>
    schedule(fn,ms===8000 ? 5 : ms===90000 ? 25 : ms,...args));
  await assert.rejects(opensky.runTask('timeout'),e=>/Shy.*in time/.test(e.message) && !/opensky/i.test(e.message));
  timer.mock.restore();
  assert.deepEqual(events,['desktop-starting']);
  assert.equal(fs.readFileSync('runs','utf8'),'one task\n');
});
