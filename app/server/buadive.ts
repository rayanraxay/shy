import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export function namedScreenControl(request: string) {
  const text = request.trim();
  const match = /^(?:please\s+)?(?:where (?:is|can i find) (?:the )?|(?:show me|point (?:to|at)) (?:the )?)(.{1,80}?)\s+(?:button|control|field|menu|tab|icon)(?: on (?:my|the) screen)?[?.!]*$/iu.exec(text)
    ?? /^(.{1,80}?)\s+(?:button|control|field|menu|tab|icon|بٹن|مینو|آئیکن)\s+(?:kahan|kidhar|کہاں)(?:\s+(?:hai|he|ہے))?[?.!؟]*$/iu.exec(text);
  return match?.[1]?.trim().replace(/^["“](.+)["”]$/u, '$1');
}

export function observedControl(snapshot: string, label: string) {
  if (!snapshot.startsWith('WIN: "') || /\[EXCLUDED PRIVACY APP\]/.test(snapshot)) return;
  const matches = snapshot.split(/\r?\n/).flatMap(line => {
    const control = /^(?:\[(?:menu|popover|sheet|dialog)\] )?\w+ (?:btn|link|tab|menu|chk|rad|edit|combo|item) "([^"]+)" (.*)@\((-?\d+),(-?\d+)\)(?: \[.*\])?$/u.exec(line);
    if (!control || control[1].toLowerCase() !== label.toLowerCase() || control[2].includes('[PROTECTED]')) return [];
    return [{ x: Number(control[3]), y: Number(control[4]), label: control[1] }];
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export async function locateWithBuaDive(label: string, signal: AbortSignal) {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return;
  const executable = path.join(process.env.LOCALAPPDATA, 'Programs', 'BUA Dive', 'buadive.exe');
  if (!existsSync(executable)) return;
  signal.throwIfAborted();
  const result = await new Promise<string>((resolve, reject) => {
    const child = execFile(executable, ['mcp'], {
      signal, timeout: 5000, windowsHide: true, maxBuffer: 256 * 1024,
    }, (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin?.on('error', reject);
    child.stdin?.end([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {
        protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'Shy', version: '0.0.1' },
      } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: {
        name: 'desktop_observe', arguments: { max_nodes: 120 },
      } },
    ].map(message => JSON.stringify(message)).join('\n') + '\n');
  });
  signal.throwIfAborted();
  for (const line of result.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    const reply = JSON.parse(line);
    const content = reply.id === 2 && !reply.result?.isError ? reply.result?.content?.[0] : undefined;
    if (content?.type === 'text' && typeof content.text === 'string') return observedControl(content.text, label);
  }
}
