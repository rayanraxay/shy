// Installed ACP agents: discovery, saved selection, and a small Agent Client Protocol client.
//
// ACP is JSON-RPC 2.0 over stdio (newline-delimited messages). Shy uses it to talk to coding
// agents that are already installed on this PC, such as `opencode acp` and `command-code acp`.
// Nothing here touches credentials: each agent uses its own sign-in, and we only surface a hint
// when an agent says it needs authentication.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type AcpAgent = {
  id: string;
  name: string;
  command: string;
  args: string[];
  description: string;
  authHint?: string;
  alternatives?: string[];
};

export type AcpProfile = { agentId: string; name: string; model: string; executable?: string };
export type AcpModelOption = { value: string; name: string };
export type AcpImage = { mimeType: string; data: string };

export type AcpUpdate = {
  kind: 'message' | 'thought' | 'tool' | 'plan' | 'usage' | 'config' | 'other';
  text?: string;
  title?: string;
  toolKind?: string;
  status?: string;
  toolCallId?: string;
};

export type AcpPermissionInfo = {
  sessionId: string;
  title: string;
  toolKind: string;
  toolCallId: string;
  options: { optionId: string; name?: string; kind?: string }[];
  raw: unknown;
};

export class AcpError extends Error {}

// Same agents Orca IDE knows how to launch, minus anything Shy cannot start directly.
export const ACP_AGENTS: AcpAgent[] = [
  {
    id: 'opencode', name: 'OpenCode', command: 'opencode', args: ['acp'],
    description: 'Open-source coding agent',
    authHint: 'Open a terminal and run "opencode auth login" if OpenCode asks for sign-in.',
  },
  {
    id: 'command-code', name: 'Command Code', command: 'command-code', args: ['acp'],
    alternatives: ['cmdc'],
    description: 'Command Code CLI agent',
    authHint: 'Open a terminal and run "command-code" to sign in if it asks.',
  },
  {
    id: 'qwen-code', name: 'Qwen Code', command: 'qwen', args: ['--acp'],
    description: 'Qwen Code agent',
    authHint: 'Open a terminal and run "qwen" to sign in if it asks.',
  },
  {
    id: 'gemini', name: 'Gemini CLI', command: 'gemini', args: ['--acp', '--approval-mode', 'default'],
    description: 'Google Gemini CLI',
  },
  {
    id: 'claude', name: 'Claude Agent', command: 'claude-code-acp', args: [],
    alternatives: ['claude-agent-acp'],
    description: 'Claude Agent ACP adapter',
  },
  {
    id: 'codex', name: 'Codex', command: 'codex-acp', args: [],
    description: 'Codex ACP adapter',
  },
  {
    id: 'copilot', name: 'GitHub Copilot', command: 'copilot', args: ['--acp'],
    description: 'GitHub Copilot CLI',
  },
  {
    id: 'cursor', name: 'Cursor Agent', command: 'cursor-agent', args: ['--disable-auto-update', 'acp'],
    description: 'Cursor CLI agent',
  },
  {
    id: 'kimi', name: 'Kimi', command: 'kimi', args: ['acp'],
    description: 'Kimi CLI',
  },
  {
    id: 'hermes', name: 'Hermes', command: 'hermes', args: ['acp'],
    description: 'Hermes agent',
  },
  {
    id: 'goose', name: 'Goose', command: 'goose', args: ['acp'],
    description: 'Goose agent',
  },
  {
    id: 'auggie', name: 'Augment', command: 'auggie', args: ['--acp'],
    description: 'Augment agent',
  },
  {
    id: 'kilo', name: 'Kilo', command: 'kilo', args: ['acp'],
    description: 'Kilo agent',
  },
  {
    id: 'mimo-code', name: 'Mimo Code', command: 'mimo', args: ['acp'],
    description: 'Mimo agent',
  },
  {
    id: 'droid', name: 'Droid', command: 'droid', args: ['exec', '--output-format', 'acp'],
    description: 'Factory Droid',
  },
  {
    id: 'cline', name: 'Cline', command: 'cline', args: ['--acp'],
    description: 'Cline agent',
  },
  {
    id: 'devin', name: 'Devin', command: 'devin', args: ['acp', '--process-model', 'in-process'],
    description: 'Devin CLI',
  },
  {
    id: 'codebuddy', name: 'CodeBuddy', command: 'codebuddy', args: ['--acp'],
    description: 'CodeBuddy agent',
  },
  {
    id: 'qoder-cn', name: 'Qoder', command: 'qoderclicn', args: ['--acp'],
    description: 'Qoder CLI',
  },
  {
    id: 'omp', name: 'OMP', command: 'omp', args: ['acp'],
    description: 'OMP agent',
  },
];

export const ACP_AGENT_IDS = ACP_AGENTS.map((agent) => agent.id);
export function acpAgent(id: string) {
  return ACP_AGENTS.find((agent) => agent.id === id);
}

const isWindows = process.platform === 'win32';
const PROFILE_FILE = 'acp-provider.json';

function pathDirectories(): string[] {
    const dirs = (process.env.PATH || '').split(path.delimiter).filter(dir => path.isAbsolute(dir));
  const add = (dir: string | undefined) => { if (dir && !dirs.includes(dir)) dirs.push(dir); };
  const home = os.homedir();
  if (isWindows) {
    add(path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm'));
    add(path.join(home, '.local', 'bin'));
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    add(path.join(local, 'Programs', 'opencode'));
    add(path.join(local, 'qwen-code', 'bin'));
    add(path.join(local, 'Programs', 'claude'));
  } else {
    for (const dir of [path.join(home, '.local', 'bin'), path.join(home, '.npm-global', 'bin'), '/usr/local/bin', '/opt/homebrew/bin']) add(dir);
  }
  return dirs;
}

/** Find an executable on PATH (including the usual npm and local bin folders). */
export function findExecutable(command: string): string | undefined {
  if (!command || /[\\/]/.test(command)) {
    try { if (command && fs.statSync(command).isFile()) return path.resolve(command); } catch { /* missing */ }
    return undefined;
  }
  if (isWindows) {
    const extensions = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').map((ext) => ext.trim().toLowerCase()).filter(Boolean);
    for (const ext of ['.exe', '.cmd', '.bat', '.com']) if (!extensions.includes(ext)) extensions.push(ext);
    for (const dir of pathDirectories()) {
      for (const ext of extensions) {
        const candidate = path.join(dir, command + ext);
        try { if (fs.statSync(candidate).isFile()) return candidate; } catch { /* next */ }
      }
    }
    return undefined;
  }
  for (const dir of pathDirectories()) {
    const candidate = path.join(dir, command);
    try {
      if (!fs.statSync(candidate).isFile()) continue;
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch { /* next */ }
  }
  return undefined;
}

export function resolveAgentCommand(agent: AcpAgent): { name: string; path: string } | undefined {
  for (const name of [agent.command, ...(agent.alternatives ?? [])]) {
    const found = findExecutable(name);
    if (found) return { name, path: found };
  }
  return undefined;
}

export function configuredAcpAgent(id: string, executable?: string) {
  const agent = acpAgent(id);
  if (!agent || !executable) return agent;
  if (!path.isAbsolute(executable) || /[%"\r\n]/.test(executable) ||
      (isWindows && !/\.(?:exe|cmd|bat)$/i.test(executable))) {
    throw new AcpError('Choose a valid local agent executable.');
  }
  return { ...agent, command: executable, alternatives: [] };
}

export type DiscoveredAcpAgent = AcpAgent & {
  installed: boolean;
  path: string;
  available: boolean | null;
  version?: string;
  error?: string;
};

function quoteCommandArg(value: string) {
  return /[\s"&|<>^()]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

function launchEnvironment(source: NodeJS.ProcessEnv) {
  return Object.fromEntries(Object.entries(source).filter(([name]) =>
    !/^(?:ELECTRON_RUN_AS_NODE$|BOB_|OPENSKY_|ANTHROPIC_AUTH_TOKEN$|(?:ANTHROPIC|GEMINI|GOOGLE|OPENAI|GROQ|LOCAL)_API_KEY$)/i.test(name)));
}

/** How to launch a command on this platform. `.cmd`/`.bat` shims go through cmd.exe on Windows. */
export function spawnCommand(commandPath: string, args: string[]) {
  if (isWindows && /\.(?:cmd|bat)$/i.test(commandPath)) {
    const line = `"${commandPath}"${args.length ? ` ${args.map(quoteCommandArg).join(' ')}` : ''}`;
    return {
      file: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', `"${line}"`],
      verbatim: true,
    };
  }
  return { file: commandPath, args, verbatim: false };
}

export function terminateProcess(child: ChildProcessWithoutNullStreams | null | undefined) {
  if (!child || child.exitCode !== null) return;
  try {
    if (isWindows && child.pid) spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    else child.kill('SIGTERM');
  } catch { /* already gone */ }
}

const probeCache = new Map<string, { at: number; available: boolean; version?: string; error?: string }>();

function cleanLine(text: string, limit = 140) {
  return text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}

/** Run `<agent> --version` with a short deadline. Never throws. */
export function probeAcpAgent(agent: AcpAgent, force = false): Promise<{ available: boolean; version?: string; error?: string; path: string }> {
  const found = resolveAgentCommand(agent);
  if (!found) return Promise.resolve({ available: false, error: 'Not installed', path: '' });
  const cached = probeCache.get(found.path);
  if (!force && cached && Date.now() - cached.at < 60_000) return Promise.resolve({ ...cached, path: found.path });
  return new Promise((resolve) => {
    let output = '';
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (available: boolean, version?: string, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const result = { at: Date.now(), available, version, error };
      probeCache.set(found.path, result);
      resolve({ ...result, path: found.path });
    };
    let child: ChildProcessWithoutNullStreams;
    const launch = spawnCommand(found.path, ['--version']);
    try {
      child = spawn(launch.file, launch.args, {
        windowsHide: true, windowsVerbatimArguments: launch.verbatim,
        env: launchEnvironment(process.env),
        stdio: ['ignore', 'pipe', 'pipe'],
      }) as ChildProcessWithoutNullStreams;
    } catch (error) {
      return finish(false, undefined, cleanLine(error instanceof Error ? error.message : String(error)));
    }
    timer = setTimeout(() => {
      terminateProcess(child);
      // A command that hangs on --version still exists; let the user test it.
      if (/\bnot recognized\b|\bnot found\b|\bENOENT\b/i.test(output)) finish(false, undefined, cleanLine(output));
      else finish(true, undefined, undefined);
    }, 4000);
    timer.unref?.();
    const collect = (chunk: Buffer) => { if (output.length < 8000) output += chunk.toString('utf8'); };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    child.on('error', (error) => finish(false, undefined, cleanLine(error.message)));
    child.on('close', (code) => {
      const text = cleanLine(output, 400);
      const broken = /is not recognized as an internal or external command|not recognized as the name of a cmdlet|GitHub Copilot CLI was not found|ENOENT|not found on PATH|cannot find module/i.test(output);
      if (broken || (code !== 0 && !text)) return finish(false, undefined, 'Could not start');
      const version = /\b(\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)\b/.exec(output)?.[1];
      if (code !== 0 && !version) return finish(false, undefined, text || `Exited with code ${code}`);
      finish(true, version, undefined);
    });
  });
}

export async function discoverAcpAgents(probe = false): Promise<DiscoveredAcpAgent[]> {
  return Promise.all(ACP_AGENTS.map(async (agent) => {
    const found = resolveAgentCommand(agent);
    const base: DiscoveredAcpAgent = { ...agent, installed: Boolean(found), path: found?.path ?? '', available: Boolean(found) };
    if (!found) return { ...base, available: false, error: 'Not installed' };
    if (!probe) return base;
    const probed = await probeAcpAgent(agent);
    return { ...base, available: probed.available, version: probed.version, error: probed.error };
  }));
}

// ---- saved selection ----

export function acpProfileFile(home: string) {
  return path.join(home, PROFILE_FILE);
}

export function readAcpProfile(home: string): AcpProfile | undefined {
  try {
    const stored = JSON.parse(fs.readFileSync(acpProfileFile(home), 'utf8'));
    const agent = acpAgent(String(stored?.agentId ?? ''));
    if (!agent) return;
    const model = typeof stored.model === 'string' ? stored.model.trim().slice(0, 256) : '';
    const executable = typeof stored.executable === 'string' ? stored.executable : undefined;
    if (executable) configuredAcpAgent(agent.id, executable);
    return { agentId: agent.id, name: agent.name, model, ...(executable ? { executable } : {}) };
  } catch { /* not chosen yet */ }
}

export function saveAcpProfile(home: string, input: { agentId?: string; model?: string; executable?: string }): AcpProfile {
  const executable = typeof input?.executable === 'string' && input.executable ? input.executable : undefined;
  const agent = configuredAcpAgent(String(input?.agentId ?? ''), executable);
  if (!agent) throw new Error('Choose an installed agent.');
  if (!resolveAgentCommand(agent)) throw new Error(`${agent.name} isn't installed or can't be found on PATH.`);
  const model = typeof input.model === 'string' ? input.model.trim().slice(0, 256) : '';
  if (/[\r\n]/.test(model)) throw new Error('Choose a model from the list.');
  const profile: AcpProfile = { agentId: agent.id, name: agent.name, model, ...(executable ? { executable } : {}) };
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const temporary = path.join(home, `.acp-provider-${randomUUID()}.json`);
  try {
    fs.writeFileSync(temporary, JSON.stringify({ agentId: profile.agentId, model, executable }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, acpProfileFile(home));
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  return profile;
}

export function acpWorkspace(home: string): string {
  const dir = process.env.SHY_ACP_CWD ? path.resolve(process.env.SHY_ACP_CWD) : path.join(home, 'workspace');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// ---- ACP session ----

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void; method: string; timer?: NodeJS.Timeout };
type ActivePrompt = {
  id: number;
  chunks: string[];
  stopReason?: string;
  usage?: unknown;
  onUpdate?: (update: AcpUpdate) => void;
  onPermission?: (info: AcpPermissionInfo) => Promise<boolean> | boolean;
  resolve: (value: AcpPromptResult) => void;
  reject: (error: Error) => void;
  abort?: () => void;
  cancelTimer?: NodeJS.Timeout;
};

export type AcpPromptResult = { text: string; stopReason: string; usage?: unknown };
export type AcpPromptOptions = {
  signal?: AbortSignal;
  images?: AcpImage[];
  onUpdate?: (update: AcpUpdate) => void;
  onPermission?: (info: AcpPermissionInfo) => Promise<boolean> | boolean;
  timeoutMs?: number;
};

function authMessage(agent: AcpAgent) {
  return `${agent.name} needs you to sign in first. ${agent.authHint ?? 'Open a terminal and sign in to it, then try again.'}`;
}

function looksLikeAuth(detail: string) {
  return /\b(?:auth(?:entication|orization)?|log ?in|sign ?in|unauthori[sz]ed|not authenticated|api key|credential|token required|401|403|please login)\b/i.test(detail);
}

function modelOptionsFromResult(result: any): { models: AcpModelOption[]; current: string } {
  const models: AcpModelOption[] = [];
  let current = '';
  const seen = new Set<string>();
  const add = (value: unknown, name?: unknown) => {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!id || seen.has(id)) return;
    seen.add(id);
    models.push({ value: id, name: typeof name === 'string' && name.trim() ? `${name.trim()} (${id})` : id });
  };
  for (const option of Array.isArray(result?.configOptions) ? result.configOptions : []) {
    if ((option?.id === 'model' || option?.category === 'model') && Array.isArray(option?.options)) {
      for (const entry of option.options.flatMap((entry: any) => Array.isArray(entry?.options) ? entry.options : [entry])) {
        add(entry?.value ?? entry?.id, entry?.name ?? entry?.label);
      }
      if (typeof option.currentValue === 'string') current = option.currentValue;
    }
  }
  const available = result?.models?.availableModels;
  if (Array.isArray(available)) for (const entry of available) add(entry?.modelId ?? entry?.id ?? entry?.value, entry?.name);
  if (!current && typeof result?.models?.currentModelId === 'string') current = result.models.currentModelId;
  return { models, current };
}

function normalizeImage(image: AcpImage): AcpImage | undefined {
  const mimeType = /^image\/[\w.+-]+$/i.test(String(image?.mimeType ?? '')) ? image.mimeType : 'image/jpeg';
  const data = String(image?.data ?? '').replace(/\s+/g, '');
  if (!data || !/^[A-Za-z0-9+/=]+$/.test(data) || data.length > 20 * 1024 * 1024) return undefined;
  return { mimeType, data };
}

export function imageBlocksFromDataUrl(url: string): AcpImage | undefined {
  const match = /^data:(image\/[\w.+-]+);base64,([\s\S]+)$/i.exec(url);
  if (!match) return undefined;
  return normalizeImage({ mimeType: match[1], data: match[2] });
}

export class AcpSession {
  readonly agent: AcpAgent;
  readonly model: string;
  readonly cwd: string;
  private onPermission?: (info: AcpPermissionInfo) => Promise<boolean> | boolean;
  private env: NodeJS.ProcessEnv;
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private started: Promise<void> | null = null;
  private sessionId = '';
  private closed = false;
  private activePrompt: ActivePrompt | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  agentInfo: { name?: string; version?: string } = {};
  authMethods: { id?: string; name?: string; description?: string }[] = [];
  configOptions: any[] = [];
  models: AcpModelOption[] = [];
  currentModel = '';
  promptCapabilities: Record<string, unknown> = {};
  loadSession = false;

  constructor(agent: AcpAgent, options: { model?: string; cwd: string; env?: NodeJS.ProcessEnv; onPermission?: (info: AcpPermissionInfo) => Promise<boolean> | boolean }) {
    this.agent = agent;
    this.model = String(options.model ?? '').trim();
    this.cwd = options.cwd;
    this.onPermission = options.onPermission;
    this.env = launchEnvironment(options.env ?? process.env);
  }

  get id() { return this.sessionId; }
  get alive() { return Boolean(this.child && this.child.exitCode === null && !this.closed); }

  private send(message: Record<string, unknown>) {
    const stdin = this.child?.stdin;
    if (!stdin?.writable) throw new AcpError(`${this.agent.name} is not running.`);
    stdin.write(JSON.stringify(message) + '\n');
  }

  private request(method: string, params: Record<string, unknown>, timeoutMs = 30_000): Promise<any> {
    if (this.closed) return Promise.reject(new AcpError(`${this.agent.name} is no longer running.`));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const entry: Pending = { resolve, reject, method };
      if (timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          if (this.pending.get(id) !== entry) return;
          this.pending.delete(id);
          reject(new AcpError(`${this.agent.name} did not answer ${method} in time.`));
        }, timeoutMs);
        entry.timer.unref?.();
      }
      this.pending.set(id, entry);
      try {
        this.send({ jsonrpc: '2.0', id, method, params });
      } catch (error) {
        this.pending.delete(id);
        if (entry.timer) clearTimeout(entry.timer);
        reject(error as Error);
      }
    });
  }

  private notify(method: string, params: Record<string, unknown>) {
    try { this.send({ jsonrpc: '2.0', method, params }); } catch { /* process already gone */ }
  }

  private respond(id: unknown, result: Record<string, unknown>) {
    try { this.send({ jsonrpc: '2.0', id, result }); } catch { /* process already gone */ }
  }

  private respondError(id: unknown, code: number, message: string) {
    try { this.send({ jsonrpc: '2.0', id, error: { code, message } }); } catch { /* process already gone */ }
  }

  private handleChunk(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length) {
      const head = this.buffer.subarray(0, Math.min(this.buffer.length, 32)).toString('latin1');
      if (this.buffer.length > 8 * 1024 * 1024) {
        this.close();
        return;
      }
      if (/^Content-Length:/i.test(head)) {
        const headerEnd = this.buffer.indexOf('\r\n\r\n');
        if (headerEnd < 0) return;
        const header = this.buffer.subarray(0, headerEnd).toString('latin1');
        const length = Number(/Content-Length:\s*(\d+)/i.exec(header)?.[1]);
        if (!Number.isFinite(length) || length < 0 || length > 8 * 1024 * 1024) {
          this.buffer = this.buffer.subarray(headerEnd + 4);
          continue;
        }
        if (this.buffer.length < headerEnd + 4 + length) return;
        const body = this.buffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString('utf8');
        this.buffer = this.buffer.subarray(headerEnd + 4 + length);
        this.handleLine(body);
        continue;
      }
      const newline = this.buffer.indexOf(0x0a);
      if (newline < 0) {
        return;
      }
      const line = this.buffer.subarray(0, newline).toString('utf8').trim();
      this.buffer = this.buffer.subarray(newline + 1);
      if (line) this.handleLine(line);
    }
  }

  private handleLine(line: string) {
    let message: any;
    try { message = JSON.parse(line); } catch { return; }
    if (!message || typeof message !== 'object') return;
    if (message.method && message.id !== undefined) {
      void this.handleAgentRequest(message);
      return;
    }
    if (message.method) {
      this.handleNotification(message.method, message.params ?? {});
      return;
    }
    if (message.id !== undefined) {
      const waiting = this.pending.get(Number(message.id));
      if (!waiting) return;
      this.pending.delete(Number(message.id));
      if (waiting.timer) clearTimeout(waiting.timer);
      if (message.error) {
        const detail = String(message.error.message ?? '');
        const error = new AcpError(looksLikeAuth(detail) || message.error.code === -32000
          ? authMessage(this.agent)
          : /quota|available credits|billing|rate limit/i.test(detail)
            ? `${this.agent.name} reported a model quota or credit limit; try a different model.`
            : `${this.agent.name} could not complete ${waiting.method}.`);
        waiting.reject(error);
      } else {
        waiting.resolve(message.result);
      }
    }
  }

  private async handleAgentRequest(message: any) {
    const { id, method, params } = message;
    if (method === 'session/request_permission') {
      const options = (Array.isArray(params?.options) ? params.options : []).map((option: any) => ({
        optionId: String(option?.optionId ?? ''), name: typeof option?.name === 'string' ? option.name : undefined,
        kind: typeof option?.kind === 'string' ? option.kind : undefined,
      })).filter((option: any) => option.optionId);
      const toolCall = params?.toolCall ?? {};
      const title = cleanLine(String(toolCall.title ?? toolCall.kind ?? 'run a tool'), 120);
      const info: AcpPermissionInfo = {
        sessionId: String(params?.sessionId ?? this.sessionId),
        title, toolKind: String(toolCall.kind ?? ''), toolCallId: String(toolCall.toolCallId ?? ''),
        options, raw: params,
      };
      const prompt = this.activePrompt;
      if (!prompt || info.sessionId !== this.sessionId) {
        this.respond(id, { outcome: { outcome: 'cancelled' } });
        return;
      }
      let allow = false;
      const decide = prompt.onPermission ?? this.onPermission;
      try { allow = decide ? Boolean(await decide(info)) : false; } catch { allow = false; }
      const kind = allow ? 'allow_once' : 'reject_once';
      const chosen = this.activePrompt === prompt && options.find((option: any) => option.kind === kind);
      if (chosen) this.respond(id, { outcome: { outcome: 'selected', optionId: chosen.optionId } });
      else this.respond(id, { outcome: { outcome: 'cancelled' } });
      return;
    }
    // Shy declared no filesystem or terminal client capabilities.
    this.respondError(id, -32601, 'Shy does not provide filesystem or terminal access over ACP.');
  }

  private handleNotification(method: string, params: any) {
    if (method !== 'session/update') return;
    if (params?.sessionId && this.sessionId && params.sessionId !== this.sessionId) return;
    const update = params?.update ?? {};
    const kind = String(update.sessionUpdate ?? '');
    const prompt = this.activePrompt;
    const emit = (value: AcpUpdate) => {
      try { prompt?.onUpdate?.(value); } catch { /* listener errors are not protocol errors */ }
    };
    if (kind === 'agent_message_chunk') {
      const content = update.content;
      let text = '';
      if (typeof content?.text === 'string') text = content.text;
      else if (Array.isArray(content)) text = content.flatMap((part: any) => typeof part?.text === 'string' ? [part.text] : []).join('');
      if (text && prompt) {
        prompt.chunks.push(text);
        emit({ kind: 'message', text });
      }
      return;
    }
    if (kind === 'agent_thought_chunk') {
      const content = update.content;
      const text = typeof content?.text === 'string' ? content.text : '';
      if (text) emit({ kind: 'thought', text });
      return;
    }
    if (kind === 'tool_call' || kind === 'tool_call_update') {
      emit({ kind: 'tool', title: typeof update.title === 'string' ? update.title : undefined,
        toolKind: typeof update.kind === 'string' ? update.kind : undefined,
        status: typeof update.status === 'string' ? update.status : undefined,
        toolCallId: typeof update.toolCallId === 'string' ? update.toolCallId : undefined });
      return;
    }
    if (kind === 'plan') {
      emit({ kind: 'plan' });
      return;
    }
    if (kind === 'usage_update') {
      if (prompt) prompt.usage = update;
      emit({ kind: 'usage' });
      return;
    }
    if (kind === 'config_option_update') {
      if (Array.isArray(update.configOptions)) {
        this.configOptions = update.configOptions;
        const parsed = modelOptionsFromResult({ configOptions: update.configOptions });
        if (parsed.models.length) this.models = parsed.models;
        if (parsed.current) this.currentModel = parsed.current;
      }
      emit({ kind: 'config' });
    }
  }

  private failAll(error: Error) {
    for (const [id, waiting] of this.pending) {
      this.pending.delete(id);
      if (waiting.timer) clearTimeout(waiting.timer);
      waiting.reject(error);
    }
    if (this.activePrompt) {
      const prompt = this.activePrompt;
      this.activePrompt = null;
      if (prompt.cancelTimer) clearTimeout(prompt.cancelTimer);
      prompt.reject(error);
    }
  }

  private spawnProcess() {
    const found = resolveAgentCommand(this.agent);
    if (!found) throw new AcpError(`${this.agent.name} isn't installed or can't be found on PATH.`);
    const launch = spawnCommand(found.path, this.agent.args);
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(launch.file, launch.args, {
        cwd: this.cwd, windowsHide: true, windowsVerbatimArguments: launch.verbatim,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...this.env, ...(this.agent.id === 'gemini' ? { NO_BROWSER: 'true' } : {}) },
      }) as ChildProcessWithoutNullStreams;
    } catch (error) {
      throw new AcpError(`${this.agent.name} could not start: ${cleanLine(error instanceof Error ? error.message : String(error))}`);
    }
    this.child = child;
    child.stdout.on('data', (chunk: Buffer) => this.handleChunk(chunk));
    child.stderr.resume();
    child.on('error', (error) => {
      const friendly = new AcpError(`${this.agent.name} could not start: ${cleanLine(error.message)}`);
      if (this.child === child) { this.closed = true; this.child = null; }
      this.failAll(friendly);
    });
    child.on('exit', (code, signal) => {
      if (this.child === child) { this.child = null; this.closed = true; }
      const error = new AcpError(`${this.agent.name} stopped unexpectedly (${signal ?? code ?? 'closed'}).`);
      this.failAll(error);
    });
    child.stdin.on('error', () => { /* reported through exit */ });
  }

  private async startSession() {
    if (this.sessionId) return;
    if (this.closed) throw new AcpError(`${this.agent.name} is no longer running.`);
    if (!this.child || this.child.exitCode !== null) this.spawnProcess();
    let init: any;
    try {
      init = await this.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'Shy', version: '0.0.1' },
      }, 30_000);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new AcpError(`${this.agent.name} could not start: ${cleanLine(detail, 200)}`);
    }
    if (Number(init?.protocolVersion) !== 1) {
      throw new AcpError(`${this.agent.name} uses an unsupported ACP version (${String(init?.protocolVersion ?? 'none')}).`);
    }
    this.agentInfo = { name: typeof init.agentInfo?.name === 'string' ? init.agentInfo.name : this.agent.name,
      version: typeof init.agentInfo?.version === 'string' ? init.agentInfo.version : undefined };
    this.authMethods = Array.isArray(init.authMethods) ? init.authMethods : [];
    this.loadSession = init.agentCapabilities?.loadSession === true;
    this.promptCapabilities = init.agentCapabilities?.promptCapabilities ?? {};
    let session: any;
    try {
      session = await this.request('session/new', { cwd: this.cwd, mcpServers: [] }, 45_000);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new AcpError(`${this.agent.name} could not open a session: ${cleanLine(detail, 200)}`);
    }
    if (!session || typeof session.sessionId !== 'string' || !session.sessionId) {
      throw new AcpError(`${this.agent.name} did not return a session.`);
    }
    this.sessionId = session.sessionId;
    this.configOptions = Array.isArray(session.configOptions) ? session.configOptions : [];
    const parsed = modelOptionsFromResult(session);
    this.models = parsed.models;
    this.currentModel = parsed.current;
    if (this.model && this.model !== this.currentModel) await this.applyModel(this.model);
  }

  private async applyModel(model: string) {
    const select = this.configOptions.find(option => (option?.id === 'model' || option?.category === 'model') && option?.type === 'select');
    let lastError: unknown;
    if (select || !this.models.length) {
      try {
        const result = await this.request('session/set_config_option', {
          sessionId: this.sessionId, configId: select?.id ?? 'model', value: model,
        }, 20_000);
        if (Array.isArray(result?.configOptions)) {
          this.configOptions = result.configOptions;
          const parsed = modelOptionsFromResult(result);
          if (parsed.models.length) this.models = parsed.models;
          if (parsed.current) this.currentModel = parsed.current;
        }
        this.currentModel = model;
        return;
      } catch (error) { lastError = error; }
    }
    try {
      const result = await this.request('session/set_model', { sessionId: this.sessionId, modelId: model }, 20_000);
      if (result?.models) {
        const parsed = modelOptionsFromResult({ models: result.models });
        if (parsed.models.length) this.models = parsed.models;
        if (parsed.current) this.currentModel = parsed.current;
      }
      this.currentModel = model;
      return;
    } catch (error) { lastError = error; }
    const detail = lastError instanceof Error ? lastError.message : String(lastError ?? 'unknown error');
    throw new AcpError(`${this.agent.name} could not select model "${model}": ${cleanLine(detail, 160)}`);
  }

  /** Start the process, initialize ACP, and open a session. Safe to call more than once. */
  start(): Promise<void> {
    if (this.closed) return Promise.reject(new AcpError(`${this.agent.name} is no longer running.`));
    if (this.started) return this.started;
    this.started = this.startSession().catch((error) => {
      this.close();
      throw error;
    });
    return this.started;
  }

  /** Send one prompt. Prompts on the same session are queued so replies never interleave. */
  prompt(text: string, options: AcpPromptOptions = {}): Promise<AcpPromptResult> {
    const task = this.queue.catch(() => undefined).then(() => this.runPrompt(text, options));
    this.queue = task.catch(() => undefined);
    return task;
  }

  private async runPrompt(text: string, options: AcpPromptOptions): Promise<AcpPromptResult> {
    if (options.signal?.aborted) throw new AcpError('Stopped.');
    const stopStartup = () => this.close();
    options.signal?.addEventListener('abort', stopStartup, { once: true });
    try { await this.start(); }
    finally { options.signal?.removeEventListener('abort', stopStartup); }
    if (this.closed) throw new AcpError(`${this.agent.name} is no longer running.`);
    const blocks: Record<string, unknown>[] = [{ type: 'text', text: String(text ?? '') }];
    for (const image of options.images ?? []) {
      const normalized = normalizeImage(image);
      if (normalized) blocks.push({ type: 'image', mimeType: normalized.mimeType, data: normalized.data });
    }
    const id = this.nextId++;
    return new Promise<AcpPromptResult>((resolve, reject) => {
      const entry: ActivePrompt = {
        id, chunks: [], onUpdate: options.onUpdate, onPermission: options.onPermission, resolve, reject,
      };
      const abort = () => {
        this.cancel();
        entry.cancelTimer = setTimeout(() => this.close(), 4000);
        entry.cancelTimer.unref();
      };
      if (options.signal) {
        entry.abort = abort;
        if (options.signal.aborted) return reject(new AcpError('Stopped.'));
        options.signal.addEventListener('abort', abort, { once: true });
      }
      this.activePrompt = entry;
      const cleanup = () => {
        if (this.activePrompt === entry) this.activePrompt = null;
        clearTimeout(entry.cancelTimer);
        clearTimeout(pending.timer);
        options.signal?.removeEventListener('abort', abort);
      };
      const pending: Pending = {
        resolve: (result: any) => {
          cleanup();
          if (options.signal?.aborted) return reject(new AcpError('Stopped.'));
          resolve({ text: entry.chunks.join('').trim(), stopReason: String(result?.stopReason ?? 'end_turn'), usage: result?.usage });
        },
        reject: (error: Error) => {
          cleanup();
          reject(options.signal?.aborted ? new AcpError('Stopped.') : error);
        },
        method: 'session/prompt',
      };
      if (options.timeoutMs && options.timeoutMs > 0) {
        pending.timer = setTimeout(() => {
          if (this.pending.get(id) !== pending) return;
          this.pending.delete(id);
          pending.reject(new AcpError(`${this.agent.name} took too long to reply.`));
          this.notify('session/cancel', { sessionId: this.sessionId });
          this.close();
        }, options.timeoutMs);
        pending.timer.unref();
      }
      this.pending.set(id, pending);
      try {
        this.send({ jsonrpc: '2.0', id, method: 'session/prompt', params: { sessionId: this.sessionId, prompt: blocks } });
      } catch (error) {
        this.pending.delete(id);
        pending.reject(error as Error);
      }
    });
  }

  cancel() {
    if (this.sessionId && this.activePrompt) this.notify('session/cancel', { sessionId: this.sessionId });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    const child = this.child;
    this.child = null;
    const error = new AcpError(`${this.agent.name} was closed.`);
    this.failAll(error);
    if (child) {
      try { child.stdin.end(); } catch { /* ignore */ }
      terminateProcess(child);
    }
  }
}

/** Start a session only long enough to list the models the agent offers. */
export async function acpListModels(home: string, input: { agentId?: string; executable?: string }): Promise<{
  agentId: string; name: string; version?: string; models: AcpModelOption[]; current: string;
  authMethods: { id?: string; name?: string; description?: string }[];
}> {
  const agent = configuredAcpAgent(String(input?.agentId ?? ''), typeof input?.executable === 'string' ? input.executable : undefined);
  if (!agent) throw new AcpError('Choose an installed agent.');
  const session = new AcpSession(agent, { cwd: acpWorkspace(home) });
  try {
    await session.start();
    return {
      agentId: agent.id, name: session.agentInfo.name || agent.name, version: session.agentInfo.version,
      models: session.models, current: session.currentModel || session.models[0]?.value || '',
      authMethods: session.authMethods,
    };
  } finally {
    session.close();
  }
}

/** One harmless prompt in a fresh session, used by the Test button in Settings. */
export async function acpTestPrompt(home: string, input: { agentId?: string; model?: string; executable?: string }, timeoutMs = 90_000,
  vision?: { image: AcpImage; expected: string }): Promise<{
  ok: true; ms: number; reply: string; agent: string; version?: string; model: string;
}> {
  const agent = configuredAcpAgent(String(input?.agentId ?? ''), typeof input?.executable === 'string' ? input.executable : undefined);
  if (!agent) throw new AcpError('Choose an installed agent.');
  const model = typeof input?.model === 'string' ? input.model.trim() : '';
  const started = Date.now();
  const session = new AcpSession(agent, { model, cwd: acpWorkspace(home), onPermission: () => false });
  const timer = AbortSignal.timeout(timeoutMs);
  try {
    await session.start();
    if (vision && session.promptCapabilities.image !== true) throw new AcpError(`${agent.name} does not accept screenshots over ACP.`);
    const result = await session.prompt(vision ? 'What color fills this image? Reply with one color word only.' : 'Reply with the single word: OK',
      { signal: timer, timeoutMs, images: vision ? [vision.image] : [] });
    if (!result.text) throw new AcpError(`${agent.name} replied without any text.`);
    if (vision && result.text.trim().replace(/[^a-z]/gi, '').toLowerCase() !== vision.expected) {
      throw new AcpError('This model did not identify the test image. Try another vision model or set a vision API fallback.');
    }
    return { ok: true, ms: Date.now() - started, reply: result.text.slice(0, 400), agent: session.agentInfo.name || agent.name,
      version: session.agentInfo.version, model: session.currentModel || model };
  } catch (error) {
    if (error instanceof AcpError) throw error;
    if (timer.aborted) throw new AcpError(`${agent.name} did not reply in time.`);
    throw new AcpError(`${agent.name} could not reply: ${cleanLine(error instanceof Error ? error.message : String(error), 200)}`);
  } finally {
    session.close();
  }
}

export function acpRpcErrorMessage(error: unknown) {
  if (error instanceof AcpError) return error.message;
  if (error instanceof Error) return error.message || 'The installed agent could not reply.';
  return 'The installed agent could not reply.';
}
