// Keeps the Mac awake while an AI coding session works (tray › Keep Mac awake while AI works), with macOS's
// own caffeinate: -i stops idle sleep, -w ends it with this server. Lets it sleep again once all are quiet.
import { spawn, type ChildProcess } from 'node:child_process';
import type { State } from './events.ts';

const WORKING: ReadonlySet<State | undefined> = new Set(['working']);
export const QUIET_AFTER = 10 * 60_000;   // a session with no news this long counts as stopped (a hook that never said "done")

/** Who is working right now: session -> when it last reported work. Done, idle or failed take it out. */
export class Work {
  private readonly at = new Map<string, number>();
  note(session: string, state: State | undefined, now = Date.now()) {
    if (WORKING.has(state)) this.at.set(session, now);
    else if (state) this.at.delete(session);
  }
  busy(now = Date.now()) {
    for (const [id, t] of this.at) if (now - t > QUIET_AFTER) this.at.delete(id);
    return this.at.size > 0;
  }
}

let caffeinate: ChildProcess | undefined;
/** Holds the Mac awake while `on`; safe to call every tick. */
export function stayAwake(on: boolean) {
  if (process.platform !== 'darwin') return;
  if (on && !caffeinate) {
    caffeinate = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
    caffeinate.on('exit', () => { caffeinate = undefined; }).on('error', () => { caffeinate = undefined; });
  } else if (!on && caffeinate) caffeinate.kill();
}
