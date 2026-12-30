import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {desktopCommand} from '../app/electron/desktop-command.mjs';

const read = file => fs.readFileSync(new URL(`../app/electron/${file}`, import.meta.url), 'utf8');
test('engine annotations use overlay pixels for both endpoints and dimensions', () => {
  const main = read('main.mjs');
  for (const scaleFactor of [1,1.25,1.5,1.75,2]) {
    const bounds = {x:0,y:0,width:1280,height:720};
    let sent;
    const target = {getBounds:()=>bounds,isDestroyed:()=>false,webContents:{send:(_,event)=>{sent=event;}}};
    const ctx = vm.createContext({WINDOWS:true, cursorReady:true, cursorWin:target, pointerRevision:0,
      screen:{getPrimaryDisplay:()=>({bounds,scaleFactor}),screenToDipPoint:({x,y})=>({x:x/scaleFactor,y:y/scaleFactor})},
      ensureCursorWindow:()=>target,raiseCursorOverlay(){}});
    vm.runInContext(main.slice(main.indexOf('function showCursorEvent('),main.indexOf('function startCursorEvents('))
      .replace('import.meta.dirname','""'),ctx);
    const expected = {x:1000,y:600,x2:40,y2:80,w:120,h:64};
    const geom = Object.fromEntries(Object.entries(expected).map(([k,v])=>[k,v*scaleFactor]));
    ctx.showCursorEvent({op:'annotate',geom,shape:'arrow'});
    assert.deepEqual({...sent.geom},expected,`scale ${scaleFactor}`);
  }
});

test('explicit typing coordinates are never inserted as text', () => {
  assert.deepEqual(desktopCommand('type at -120, 55: Hello!'),{op:'type',from:{x:-120,y:55},text:'Hello!'});
  assert.equal(desktopCommand('type "Hello!" into the search field'),undefined);
  assert.equal(desktopCommand('type Hello!').text,'Hello!');
  assert.equal(desktopCommand('type at 40,20: Hello!').text,'Hello!');
});

test('literal overlay requests stay local and preserve punctuation', async () => {
  process.env.BOB_HOME = fileURLToPath(new URL('./fixtures/',import.meta.url));
  const {canvasDrawingRequest, drawingRequest, prefersCurrentCanvas} = await import('../app/server/drawing.ts');
  for (const [request, app] of [
    ['Draw a blue rectangle in MS Paint', 'paint'],
    ['In MS Paint, draw one dark line on the blank canvas', 'paint'],
    ['Draw a line in MS Paint. Do not save it.', 'paint'],
    ['Draw one line in the middle of the blank MS Paint canvas in the currently open test document.', 'paint'],
    ['Draw a house in exclai drw', 'excalidraw'],
    ['Open Excalidraw and draw a flowchart', 'excalidraw'],
    ['Sketch a flowchart in the current app', 'canvas'],
    ['Draw a box on the canvas in Paint', 'paint'],
    ['Paint mein ek circle bana do', 'paint'],
  ]) {
    assert.equal(canvasDrawingRequest(request), app, request);
    assert.equal(drawingRequest(request), null, request);
  }
  assert.equal(canvasDrawingRequest('What did you draw in Paint?'), undefined);
  assert.equal(canvasDrawingRequest("Don't draw anything in Paint."), undefined);
  assert.equal(canvasDrawingRequest('Draw a blue arrow on the overlay next to Paint'), undefined);
  assert.equal(prefersCurrentCanvas('Draw a duck'), true);
  assert.equal(prefersCurrentCanvas('Draw the Mona Lisa on the overlay'), false);
  for (const [input,area,text] of [
    ['write on the overlay: Look at this!', 'auto','Look at this!'],
    ['write “Open file: 3” on the top right of the screen','top-right','Open file: 3'],
    ['write "Next step" on the overlay','auto','Next step'],
    ['write on the screen: Meet at 5:30','auto','Meet at 5:30'],
    ['write on the overlay in the bottom left: مرحبا','bottom-left','مرحبا'],
    ['write Hello world on the overlay','auto','Hello world'],
    ['write on the overlay Hello world','auto','Hello world'],
  ]) {
    const request=drawingRequest(input);
    assert.equal(request?.marks?.[0].text,text,input);
    assert.equal(request.placement.area,area);
  }
  assert.equal(drawingRequest('draw a blue arrow on the top right of the screen')?.marks?.[0].shape,'arrow');
  assert.equal(drawingRequest('draw an arrow next to the Save button'),null);
  assert.equal(drawingRequest('write "hello" in my document'),null);
  assert.equal(drawingRequest('write a story about space on the overlay')?.marks,undefined);
  for (const shape of ['heart','star','triangle','check mark']) {
    const mark = drawingRequest(`draw a red ${shape} on the left`)?.marks?.[0];
    assert.ok(mark?.points.length >= 3,shape);
    assert.equal(mark.color,'red');
  }
});

test('repeated notes use free space outside a crowded neighborhood', async () => {
  const ctx = vm.createContext({window:{},innerWidth:1000,innerHeight:720,
    matchMedia:()=>({matches:true}),document:{createElement:()=>({getContext:()=>({measureText:s=>({width:s.length*9})})})}});
  for(const file of ['ink.js','ink-layout.js']) vm.runInContext(read(file),ctx);
  const occupied = {x:200,y:100,w:510,h:450};
  const svg = {querySelectorAll:()=>[{dataset:{kind:'text',bounds:JSON.stringify(occupied)}}]};
  const note = await ctx.window.shyInkLayout.alignAnnotation(svg,{shape:'text',geom:{x:350,y:250},text:'Visible label'});
  const {x,y,w,h} = ctx.window.shyInk.bounds(note,note.layout);
  assert.ok(x+w<=200 || x>=710 || y+h<=100 || y>=550);
});
test('a red overlay box can be removed by name when the engine returned a hex color', async () => {
  const { syncOverlay, overlayRemoval, forgetOverlayMarks } = await import('../app/server/overlay-memory.ts');
  const bounds = { x: 0, y: 0, w: 100, h: 100 };
  syncOverlay('assistant', [
    { id: 'assistant-1', shape: 'box', color: '#ff3b6b', bounds, position: bounds },
    { id: 'assistant-2', shape: 'box', color: '#ff933b', bounds, position: bounds },
  ]);
  try {
    assert.deepEqual(overlayRemoval('Remove the red box from the overlay.'), { ids: ['assistant-1'] });
  } finally {
    forgetOverlayMarks();
  }
});

test('removing the last drawing removes all its parts and leaves other marks', async () => {
  const { syncOverlay, overlayRemoval, overlayRecall, forgetOverlayMarks } = await import('../app/server/overlay-memory.ts');
  const bounds = { x: 0, y: 0, w: 100, h: 100 };
  const item = (id, shape, drawing, fields = {}) => ({ id, shape, drawing, bounds, position: bounds, ...fields });
  syncOverlay('assistant', [
    item('assistant-1', 'text', 'note', { text: 'Keep this note' }),
    item('assistant-2', 'box', 'flowchart', { color: '#2196ff' }),
    item('assistant-3', 'label', 'flowchart', { text: 'Start' }),
    item('assistant-4', 'arrow', 'guide', { temporary: true }),
  ]);
  syncOverlay('manual-1', [item('manual-1', 'box', '')]);
  try {
    assert.deepEqual(overlayRemoval('Remove what you just drew.'), { ids: ['assistant-2', 'assistant-3'] });
    assert.deepEqual(overlayRemoval('Remove the blue box.'), { ids: ['assistant-2'] });
    assert.deepEqual(overlayRemoval('Remove the last note.'), { ids: ['assistant-1'] });
    forgetOverlayMarks(['assistant-2', 'assistant-3']);
    assert.match(overlayRecall('What did you just write?'), /Keep this note/);
    assert.deepEqual(overlayRemoval('Remove everything you drew.'), { ids: ['assistant-1'] });
  } finally {
    forgetOverlayMarks();
  }
});

test('drawing confirmation waits for the renderer and respects cancellation', async () => {
  const { syncOverlay, waitForOverlayDrawing, forgetOverlayMarks } = await import('../app/server/overlay-memory.ts');
  const bounds = { x: 0, y: 0, w: 100, h: 100 };
  const controller = new AbortController();
  const cancelled = new AbortController();
  const pending = waitForOverlayDrawing('test-drawing', controller.signal);
  const stopped = waitForOverlayDrawing('cancelled-drawing', cancelled.signal);
  cancelled.abort();
  assert.equal(await stopped, false);
  syncOverlay('assistant', [{ id: 'assistant-1', drawing: 'test-drawing', shape: 'box', bounds, position: bounds }]);
  try { assert.equal(await pending, true); }
  finally { forgetOverlayMarks(); }
});
