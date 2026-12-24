// Adds/removes Bob's hooks in a Claude Code settings object, leaving everything else alone.
//
// Async command hooks, not HTTP ones: an unreachable HTTP hook shows a "hook error" notice in
// the transcript, while an async command runs in the background, gets the event JSON on stdin
// and its exit is hidden. curl gives up after 1 s and the command always exits 0.

export const EVENTS = [
  'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Notification',
  'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop',
];
const MARK = '#bob'; // a shell comment that tags our entries, so uninstall removes only these

interface Hook { type: string; command?: string; [k: string]: unknown }
interface Group { matcher?: string; hooks: Hook[]; [k: string]: unknown }
export type Settings = { hooks?: Record<string, Group[]>; [k: string]: unknown };

// X-Bob-App: the macOS app this session runs in (Terminal, iTerm, VS Code, ...), so clicking him can focus it.
export function hookCommand(port: number | string, platform = process.platform) {
  if (!/^\d{1,5}$/.test(String(port)) || Number(port) < 1 || Number(port) > 65535) throw new Error('BOB_PORT must be between 1 and 65535.');
  const options = `-H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:${port}/event || true ${MARK}`;
  return platform === 'win32'
    ? `curl.exe -s -m 1 -o NUL ${options}`
    : `curl -s -m 1 -o /dev/null -H "X-Bob-App: $__CFBundleIdentifier" ${options}`;
}

const ours = (h: Hook) => typeof h.command === 'string' && h.command.endsWith(MARK);

export function removeHooks(settings: Settings): Settings {
  const out: Settings = structuredClone(settings);
  if (!out.hooks) return out;
  for (const [event, groups] of Object.entries(out.hooks)) {
    const kept = groups
      .map((g) => ({ ...g, hooks: g.hooks.filter((h) => !ours(h)) }))
      .filter((g, i) => g.hooks.length || !groups[i].hooks.some(ours)); // drop groups that were only ours
    if (kept.length) out.hooks[event] = kept; else delete out.hooks[event];
  }
  if (!Object.keys(out.hooks).length) delete out.hooks;
  return out;
}

/** Idempotent: strips any earlier Bob entries first, so installing twice adds nothing twice. */
export function addHooks(settings: Settings, port: number | string = 4848): Settings {
  const out = removeHooks(settings);
  out.hooks ??= {};
  for (const event of EVENTS) {
    const group: Group = { hooks: [{ type: 'command', command: hookCommand(port), async: true }] };
    if (event === 'PreToolUse') group.matcher = '*';
    if (event === 'PostToolUse') group.matcher = 'Bash';   // only for PRs opened and test runs: keep the rest quiet
    (out.hooks[event] ??= []).push(group);
  }
  return out;
}
