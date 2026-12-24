import assert from 'node:assert/strict';
import test from 'node:test';
import { desktopTask, parseAction, nativeCommand } from '../app/server/desktop-tasks.mjs';
import { menuItems } from '../app/electron/menu.mjs';

const bounds = {width:1920, height:1080};
function scenario(options={}) {
  const events = [], inputs = [], controller = new AbortController();
  const settings = {
    platform:'linux', configured:false, mode:'risky', wayland:false,
    wait:async()=>{}, run:async(file,args)=>inputs.push([file,args]),
    model:async()=>{throw Error('Unexpected model request');},
    request:async event=>{
      events.push(event.op);
      if (event.op==='bounds') return bounds;
      if (event.op==='capture') return {width:960,height:540,bounds,image:'fake'};
      if (event.op==='approve') return true;
      return event;
    }, ...options,
  };
  const task = text => desktopTask(text,controller.signal,()=>{},'',settings);
  return {task,events,inputs,controller};
}
test('direct commands need no model; every-action mode still asks', async()=>{
  const s = scenario({mode:'every'});
  assert.deepEqual(await s.task('Please open my Downloads folder.'),{op:'folder',name:'downloads'});
  assert.deepEqual(await s.task('Create a folder named Notes in Documents'),{op:'mkdir',name:'documents',leaf:'Notes'});
  assert.deepEqual(await s.task('Open github.com/Shy'),{op:'url',url:'https://github.com/Shy'});
  assert.deepEqual(s.events,['approve','folder','approve','mkdir','approve','url']);
  assert.deepEqual(s.inputs,[]);
});
test('app launches are restricted to known apps on both platforms', async()=>{
  const mac=scenario({platform:'darwin'}), linux=scenario();
  await mac.task('Launch Calculator');
  await linux.task('Open Calculator');
  assert.deepEqual(mac.inputs,[['/usr/bin/open',['-a','Calculator']]]);
  assert.deepEqual(linux.events,['launch']);
  for (const text of ['Open file:///tmp/a','open https://me:secret@example.com','open terminal; ls',
    'open Calculator && something','create folder ../Photos in Documents','open __proto__']) {
    assert.equal(parseAction(text), undefined);
  }
});
test('reject invalid model input, keys, coordinates and multiline typing',()=>{
  for (const step of [{op:'click',x:1920,y:0},{op:'move',x:-1,y:200},{op:'right click',x:0.1,y:1},
    {op:'exec'},{op:'key',key:'super+r'},{op:'type',text:'test\n'},{op:'type',text:'a\u202eb'}]) {
    assert.throws(()=>nativeCommand('linux',step,bounds));
  }
  const text='--example $HOME; "hello"';
  assert.deepEqual(nativeCommand('linux',{op:'type',text},bounds)[1].slice(-2),['--',text]);
  assert.equal(JSON.parse(nativeCommand('darwin',{op:'type',text},bounds)[1].at(-1)).text,text);
});
test('declining consent stops screenshots, model commands and typing even in auto mode',async()=>{
  const events=[];
  const s=scenario({configured:true,mode:'auto',model:async()=>({text:'{"command":"open downloads"}'}),
    request:async event=>{events.push(event.op);return false;}});
  for (const request of ['Use my screen to find Notes','Type test','Please show downloaded files']) {
    assert.match(await s.task(request),/Cancelled/);
  }
  assert.deepEqual(events,['approve','approve','approve']);
  assert.deepEqual(s.inputs,[]);
});
test('visual actions scale coordinates, confirm input and check the next screenshot',async()=>{
  const replies=['{"op":"click","x":85,"y":92}','{"op":"done","text":"The folder is visible."}'];
  const s=scenario({configured:true,model:async req=>{
    assert.equal(req.messages[0].content[1].image_url.url,'data:image/jpeg;base64,fake');
    return {text:replies.shift()};
  }});
  assert.equal(await s.task('Use my screen to open Notes'),'The folder is visible.');
  assert.deepEqual(s.events,['approve','capture','approve','hide','restore','capture']);
  assert.deepEqual(s.inputs,[['/usr/bin/xdotool',['mousemove','170','184','click','--repeat','1','1']]]);
});
test('interrupting an approved input restores Shy and sends no keystrokes',async()=>{
  const s=scenario({wait:async()=>s.controller.abort()});
  await assert.rejects(s.task('press enter'),{name:'AbortError'});
  assert.deepEqual(s.events,['approve','hide','restore']);
  assert.deepEqual(s.inputs,[]);
});
test('Wayland can use folders but cannot send X11 input or capture',async()=>{
  const s=scenario({wayland:true,configured:true});
  assert.equal((await s.task('Open Downloads')).name,'downloads');
  await assert.rejects(s.task('scroll up'),/X11/);
  assert.match(await s.task('Use my screen to find the button'),/X11/);
  assert.deepEqual(s.events,['folder']);
});
test('Linux menu has Settings and no Mac-only controls',()=>{
  const items=menuItems({linux:true,perms:{},prefs:{}},{});
  assert.ok(items.some(item=>item.label==='Settings…'));
  assert.doesNotMatch(JSON.stringify(items),/Mac|hold fn|Windows/i);
});
