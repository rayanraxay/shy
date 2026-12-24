// AI coding agents that have no hooks into Bob (Codex, Cursor's agent, OpenCode, Copilot CLI): found by a process
// scan every few seconds. Each becomes a session tile named after the agent, under its project folder; working
// while it uses the CPU, done when it goes quiet or exits. Claude Code reports itself through its hooks instead.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type { BuddyEvent } from './events.ts';
import { windowsScript } from './windows.ts';

const run = promisify(execFile);
const AGENTS: [string, RegExp][] = [
  ['Codex', /(?:^|\/)codex(?:\s|$)/],
  ['Cursor', /(?:^|\/)cursor-agent(?:\s|$)/],
  ['OpenCode', /(?:^|\/)opencode(?:\s|$)/],
  ['Copilot', /(?:^|\/)copilot(?:\s|$)/],
];
export const STILL_BUSY = 3 * 60_000;   // well inside awake.ts's QUIET_AFTER
const BUSY_CPU = 2;   // % of a core: above it, it's thinking or running something

/** `ps -axo pid=,pcpu=,args=` -> the agent processes in it. Apps (.app bundles) and editors' helpers don't count. */
export function findAgents(ps: string) {
  const out: { agent: string; pid: number; cpu: number }[] = [];
  for (const line of ps.split('\n')) {
    const m = /^\s*(\d+)\s+([\d.]+)\s+(.+)$/.exec(line);
    if (!m || m[3].includes('.app/')) continue;
    const cmd = m[3].split(/\s+--?\w/)[0];   // the command and its path, before any flags
    const hit = AGENTS.find(([, re]) => re.test(cmd));
    if (hit) out.push({ agent: hit[0], pid: Number(m[1]), cpu: Number(m[2]) });
  }
  return out;
}

/** `lsof -Fn -d cwd` -> pid -> working folder. */
export function cwds(lsof: string) {
  const map = new Map<number, string>();
  let pid = 0;
  for (const line of lsof.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && pid) map.set(pid, line.slice(1));
  }
  return map;
}

const WINDOWS_NAMES = new Map([
  ['codex', 'Codex'], ['cursor-agent', 'Cursor'], ['agent', 'Cursor'],
  ['opencode', 'OpenCode'], ['copilot', 'Copilot'],
]);
interface WindowsProcess { Id: number; ProcessName: string; CPU: number | null; Started: number }
const WINDOWS_SCAN = `
  $desktop = (Get-Process -Id $PID).SessionId
  $processes = @(Get-Process -Name 'codex','cursor-agent','agent','opencode','copilot' -ErrorAction SilentlyContinue |
    Where-Object { $_.SessionId -eq $desktop -and ($_.ProcessName -ne 'agent' -or $_.Path -like '*cursor*') } |
    Select-Object Id, ProcessName, CPU, @{Name='Started'; Expression={$_.StartTime.ToFileTimeUtc()}})
  ConvertTo-Json -InputObject $processes -Compress
`;

export function watchAgents(send: (ev: BuddyEvent) => void, every = 5000) {
  const windows = process.platform === 'win32';
  if (process.platform !== 'darwin' && !windows) return;
  const last = new Map<string, BuddyEvent['state']>();   // session -> state last sent, so only changes go out
  const sentAt = new Map<string, number>();              // a busy agent says so again every few minutes (keep-awake forgets after 10)
  let previous = new Map<string, number>(), scannedAt = 0;
  async function windowsScan() {
    const procs: WindowsProcess[] = JSON.parse(await windowsScript(WINDOWS_SCAN));
    const now = new Map<string, { agent: string; dir?: string; cpu: number }>();
    const samples = new Map<string, number>();
    const at = performance.now();
    for (const p of procs) {
      const agent = WINDOWS_NAMES.get(p.ProcessName.toLowerCase());
      if (!agent) continue;
      const id = `agent:${agent}:${p.Id}:${p.Started}`;
      const before = previous.get(id);
      const cpu = p.CPU !== null && before !== undefined && at > scannedAt
        ? (p.CPU - before) * 100_000 / (at - scannedAt) : 0;
      if (p.CPU !== null) samples.set(id, p.CPU);
      now.set(id, { agent, cpu });
    }
    previous = samples;
    scannedAt = at;
    return now;
  }
  async function macScan() {
    const procs = findAgents((await run('ps', ['-axo', 'pid=,pcpu=,args=']).catch(() => ({ stdout: '' }))).stdout);
    const dirs = procs.length ? cwds((await run('lsof', ['-a', '-d', 'cwd', '-Fn', '-p', procs.map((p) => p.pid).join(',')]).catch(() => ({ stdout: '' }))).stdout) : new Map();
    const now = new Map<string, { agent: string; dir?: string; cpu: number }>();
    for (const p of procs) {   // one tile per agent per folder, however many processes it runs as
      const dir = dirs.get(p.pid);
      if (!dir || dir === '/') continue;
      const id = `agent:${p.agent}:${dir}`, cur = now.get(id);
      now.set(id, { agent: p.agent, dir, cpu: (cur?.cpu ?? 0) + p.cpu });
    }
    return now;
  }
  async function scan() {
    const now = await (windows ? windowsScan() : macScan());
    for (const [id, a] of now) {
      const state = a.cpu > BUSY_CPU ? 'working' : 'idle';
      if (last.get(id) !== state || (state === 'working' && Date.now() - (sentAt.get(id) ?? 0) > STILL_BUSY)) {
        send({ session: id, state, title: a.agent, project: a.dir ? path.basename(a.dir) : a.agent });
        sentAt.set(id, Date.now());
      }
      last.set(id, state);
    }
    for (const id of [...last.keys()]) if (!now.has(id)) { last.delete(id); sentAt.delete(id); send({ session: id, state: 'done' }); }
  }
  const tick = () => scan().catch(() => {}).finally(() => setTimeout(tick, every).unref());
  tick();
}
