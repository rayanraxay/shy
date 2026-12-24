import { app, dialog, screen, shell, systemPreferences } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const folders = new Set(['desktop','documents','downloads','music','pictures','videos','home']);
const applications = new Set(['gnome-calculator','kcalc','galculator','mate-calc','gnome-text-editor',
  'gedit','kate','mousepad','xed','pluma','firefox','google-chrome','chromium','chromium-browser',
  'gnome-calendar','korganizer','gnome-control-center','systemsettings','code','codium']);

// Only the app's own server child can request these operations. There is no renderer IPC endpoint.
export function connectDesktop(child, getWindow, thumbnail) {
  const prompts = new Map();
  let hidden, fallback;
  function restore() {
    clearTimeout(fallback);
    if (hidden && !hidden.isDestroyed()) hidden.showInactive();
    hidden = null;
  }
  function hide() {
    const win = getWindow();
    if (win?.isVisible()) {
      hidden = win;
      win.hide();
      fallback = setTimeout(restore, 18000);
    }
  }
  function bounds() {
    const primary = screen.getPrimaryDisplay();
    const scale = process.platform === 'linux' ? primary.scaleFactor : 1;
    if (primary.bounds.x || primary.bounds.y) throw Error('Set the main display as the top-left monitor first.');
    return {width:Math.round(primary.size.width*scale),height:Math.round(primary.size.height*scale)};
  }
  async function perform(id, action) {
    switch (action.op) {
      case 'approve': {
        const controller = new AbortController();
        prompts.set(id,controller);
        try {
          const answer = await dialog.showMessageBox({
            type:'question', title:'Shy', message:'Allow Shy to continue?', detail:action.detail,
            buttons:['Cancel','Allow'],defaultId:0,cancelId:0,signal:controller.signal,
          });
          return answer.response===1 && !controller.signal.aborted;
        } finally { prompts.delete(id); }
      }
      case 'folder':
      case 'mkdir': {
        if (!folders.has(action.name)) throw Error('Unknown folder.');
        const dir = app.getPath(action.name);
        if (action.op==='mkdir') {
          if (!/^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,79}$/u.test(action.leaf)) throw Error('Invalid folder name.');
          await fs.mkdir(path.join(dir,action.leaf),{mode:0o700});
          return `Created “${action.leaf}” in ${action.name}.`;
        }
        if (await shell.openPath(dir)) throw Error(`Could not open ${action.name}.`);
        return `Opened ${action.name}.`;
      }
      case 'url': {
        const url = new URL(action.url);
        if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw Error('Use an HTTP or HTTPS website.');
        await shell.openExternal(url.href);
        return `Sent ${url.hostname} to your browser.`;
      }
      case 'launch':
        for (const name of action.candidates) {
          if (!applications.has(name)) continue;
          for (const base of ['/usr/bin','/snap/bin']) {
            const file = path.join(base,name);
            if (!await fs.access(file,fs.constants.X_OK).then(()=>true,()=>false)) continue;
            const launched = await new Promise(resolve=>{
              const env = {...process.env};
              delete env.ELECTRON_RUN_AS_NODE;
              const proc = spawn(file,[],{stdio:'ignore',detached:true,env});
              proc.once('error',()=>resolve(false));
              proc.once('spawn',()=>{proc.unref();resolve(true);});
            });
            if (launched) return true;
          }
        }
        return false;
      case 'bounds': return bounds();
      case 'hide': hide(); return true;
      case 'restore': restore(); return true;
      case 'capture': {
        if (process.platform==='darwin' && systemPreferences.getMediaAccessStatus('screen')==='denied') {
          throw Error('Allow Screen Recording for Shy in macOS Privacy & Security, then reopen Shy.');
        }
        hide();
        try {
          await delay(300);
          const image = await thumbnail(screen.getPrimaryDisplay(),1400);
          if (!image || (process.platform==='darwin' && systemPreferences.getMediaAccessStatus('screen')!=='granted')) {
            throw Error('Could not capture the main display. Check screen recording permission.');
          }
          return {...image.getSize(),bounds:bounds(),image:image.toJPEG(80).toString('base64')};
        } finally { restore(); }
      }
      default: throw Error('Unknown desktop request.');
    }
  }
  child.on('message',async message=>{
    const {kind,id,request}=message || {};
    if (kind==='desktop-cancel') { prompts.get(id)?.abort(); return; }
    if (kind!=='desktop-request' || !request || typeof id!=='string') return;
    const reply = {kind:'desktop-result',id};
    try { reply.result=await perform(id,request); }
    catch (error) { reply.error=error.code==='EEXIST' ? 'That name already exists. Nothing was overwritten.' : error.message; }
    if (child.connected) child.send(reply,()=>{});
  });
  child.once('exit',()=>{
    for (const prompt of prompts.values()) prompt.abort();
    restore();
  });
}
