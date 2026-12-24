// Quick Mac commands that need no model: "lock the screen", "dark mode", "what's on port 3000", "kill port 3000",
// "pause the music". Anything that can't be undone (emptying the trash, killing a process) asks first.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { act } from './hands.ts';
import type { MusicCmd } from './ambient.ts';

const run = promisify(execFile);
const osa = (script: string) => run('osascript', ['-e', script]);

export type MacCommand =
  | { cmd: 'lock' | 'screen_text' | 'screen_qr' | 'sleep_display' | 'empty_trash' | 'eject' | 'dark' | 'light' | 'toggle_dark' | 'hide_icons' | 'show_icons' }
  | { cmd: 'music'; arg: MusicCmd }
  | { cmd: 'port' | 'kill_port'; port: number };

const RULES: [RegExp, (m: RegExpExecArray) => MacCommand][] = [
  [/^lock (?:the |my )?(?:screen|mac|computer)$/, () => ({ cmd: 'lock' })],
  [/^(?:copy|grab) (?:the |all the |all )?text (?:on|from) (?:the |my )?screen$/, () => ({ cmd: 'screen_text' })],
  [/^(?:read|scan) (?:the |this )?(?:qr(?: code)?|barcode)(?: on (?:the |my )?screen)?$/, () => ({ cmd: 'screen_qr' })],
  [/^(?:sleep|turn off) (?:the |my )?(?:display|screen)$/, () => ({ cmd: 'sleep_display' })],
  [/^empty (?:the |my )?(?:trash|bin)$/, () => ({ cmd: 'empty_trash' })],
  [/^eject (?:all|everything|all (?:the )?(?:disks|drives))$/, () => ({ cmd: 'eject' })],
  [/^(?:turn on |switch to |use )?dark mode(?: on)?$/, () => ({ cmd: 'dark' })],
  [/^(?:turn on |switch to |use )?light mode(?: on)?$|^turn off dark mode$/, () => ({ cmd: 'light' })],
  [/^toggle dark mode$/, () => ({ cmd: 'toggle_dark' })],
  [/^(?:hide|clean up) (?:the |my )?desktop(?: icons)?$/, () => ({ cmd: 'hide_icons' })],
  [/^show (?:the |my )?desktop icons$/, () => ({ cmd: 'show_icons' })],
  // "stop" alone is left to Bob (it may mean him); "stop the music" pauses.
  [/^(?:pause(?: the)?(?: music| song| spotify)?|stop(?: the)? (?:music|song|spotify))$/, () => ({ cmd: 'music', arg: 'pause' })],
  [/^(?:play|resume)(?: the)?(?: music| song| spotify)?$/, () => ({ cmd: 'music', arg: 'play' })],
  [/^(?:next|skip)(?: (?:song|track))?$|^skip (?:this )?(?:song|track)$/, () => ({ cmd: 'music', arg: 'next' })],
  [/^previous(?: (?:song|track))?$|^(?:go )?back a (?:song|track)$/, () => ({ cmd: 'music', arg: 'previous' })],
  [/^(?:what'?s|what is|who'?s) (?:running )?on port (\d{1,5})$/, (m) => ({ cmd: 'port', port: Number(m[1]) })],
  [/^(?:kill|stop|free) (?:whatever'?s on |the process on )?port (\d{1,5})$/, (m) => ({ cmd: 'kill_port', port: Number(m[1]) })],
];

export function macCommand(text: string): MacCommand | undefined {
  const t = text.trim().toLowerCase().replace(/^(?:hey bob,?\s*|please\s+|can you\s+|bob,?\s*)+/, '').replace(/[.!?]+$/, '').replace(/\s+please$/, '');
  for (const [re, make] of RULES) { const m = re.exec(t); if (m) { const c = make(m); return 'port' in c && (c.port < 1 || c.port > 65535) ? undefined : c; } }
}

/** `lsof -F pcuL` output -> the listening processes: [{pid, name, user}]. */
export function listeners(out: string) {
  const list: { pid: number; name: string; user: string }[] = [];
  for (const line of out.split('\n')) {
    if (line[0] === 'p') list.push({ pid: Number(line.slice(1)), name: '', user: '' });
    else if (line[0] === 'c' && list.length) list.at(-1)!.name = line.slice(1);
    else if (line[0] === 'L' && list.length) list.at(-1)!.user = line.slice(1);
  }
  return list;
}
const onPort = async (port: number) => listeners((await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-FpcL']).catch(() => ({ stdout: '' }))).stdout);

/** The screen, read on this Mac by Apple's Vision (his hands helper): its text and any QR codes. */
async function readScreen() {
  const file = path.join(os.tmpdir(), `bob-read-${process.pid}.png`);
  try {
    await run('screencapture', ['-x', '-t', 'png', '-m', file]);
    return await act<{ text: string; codes: string[] }>('read', { file });
  } finally { fs.rmSync(file, { force: true }); }
}
const copy = (text: string) => new Promise<void>((resolve) => { const p = spawn('pbcopy'); p.on('close', () => resolve()); p.stdin.end(text); });

export interface MacDeps { ask(question: string): Promise<boolean>; music(arg: MusicCmd): Promise<{ name: string; playing: boolean } | null> }

/** Runs it and says what happened, in a line. */
export async function runMac(c: MacCommand, deps: MacDeps): Promise<string> {
  switch (c.cmd) {
    case 'lock':
      await act('key', { text: 'ctrl+cmd+q' });   // his hands helper holds Accessibility; osascript would need its own
      return 'Locked.';
    case 'screen_text': {
      const { text } = await readScreen();
      if (!text.trim()) return "I couldn't find any text on your screen.";
      await copy(text);
      return `Copied ${text.split('\n').length} lines from your screen.`;
    }
    case 'screen_qr': {
      const { codes } = await readScreen();
      if (!codes.length) return "I don't see a QR code on your screen.";
      await copy(codes[0]);
      return `Copied: ${codes[0].slice(0, 200)}${codes.length > 1 ? ` (and ${codes.length - 1} more)` : ''}`;
    }
    case 'sleep_display': await run('pmset', ['displaysleepnow']); return 'Display off.';
    case 'empty_trash':
      if (!(await deps.ask('Empty the trash? This can’t be undone.'))) return 'Left the trash alone.';
      await osa('tell application "Finder" to empty trash');
      return 'Trash emptied.';
    case 'eject': {
      const { stdout } = await osa('tell application "Finder" to set d to every disk whose ejectable is true\nset n to count of d\ntell application "Finder" to eject d\nreturn n');
      return Number(stdout) ? `Ejected ${Number(stdout)} disk${Number(stdout) > 1 ? 's' : ''}.` : 'Nothing to eject.';
    }
    case 'dark': case 'light': case 'toggle_dark': {
      const to = c.cmd === 'toggle_dark' ? 'not dark mode' : String(c.cmd === 'dark');
      await osa(`tell application "System Events" to tell appearance preferences to set dark mode to ${to}`);
      return c.cmd === 'light' ? 'Light mode.' : c.cmd === 'dark' ? 'Dark mode.' : 'Switched.';
    }
    case 'hide_icons': case 'show_icons':
      await run('defaults', ['write', 'com.apple.finder', 'CreateDesktop', '-bool', String(c.cmd === 'show_icons')]);
      await run('killall', ['Finder']).catch(() => {});
      return c.cmd === 'hide_icons' ? 'Desktop icons hidden. Say "show desktop icons" to bring them back.' : 'Desktop icons are back.';
    case 'music': {
      const t = await deps.music(c.arg);
      return t ? (c.arg === 'play' || c.arg === 'pause' || c.arg === 'playpause' ? `${t.playing ? 'Playing' : 'Paused'} ${t.name}.` : `Now: ${t.name}.`) : 'Nothing is playing in Spotify or Music.';
    }
    case 'port': {
      const l = await onPort(c.port);
      return l.length ? l.map((p) => `${p.name} (pid ${p.pid}) is on port ${c.port}`).join('; ') + '.' : `Nothing is listening on port ${c.port}.`;
    }
    case 'kill_port': {
      const me = os.userInfo().username, l = await onPort(c.port);
      if (!l.length) return `Nothing is listening on port ${c.port}.`;
      const mine = l.filter((p) => p.user === me && p.pid !== process.pid);   // never another user's process, never Bob
      if (!mine.length) return `${l[0].name} on port ${c.port} isn't yours to stop.`;
      if (!(await deps.ask(`Stop ${mine.map((p) => p.name).join(', ')} on port ${c.port}?`))) return 'Left it running.';
      for (const p of mine) { try { process.kill(p.pid); } catch { /* already gone */ } }
      return `Stopped ${mine.map((p) => p.name).join(', ')}. Port ${c.port} is free.`;
    }
  }
}
