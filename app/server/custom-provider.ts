import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

type Fields = { name: string; url: string; model: string };
export type CustomProvider = Fields & { apiKey: string };

const field = (value: unknown, length: number) => typeof value === 'string' ? value.trim().slice(0, length) : '';

export function customEndpoint(value: string): URL {
  const url = URL.parse(value);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error('Enter an HTTP or HTTPS URL without embedded credentials or a fragment.');
  }
  const pathname = url.pathname.replace(/\/+$/, '');
  url.pathname = pathname.endsWith('/chat/completions') ? pathname : `${pathname}/chat/completions`;
  return url;
}

export function readCustomProvider(home: string): CustomProvider | undefined {
  try {
    const stored = JSON.parse(fs.readFileSync(path.join(home, 'custom-provider.json'), 'utf8'));
    const url = field(stored.url, 2048), model = field(stored.model, 256);
    if (!model) return;
    customEndpoint(url);
    return { name: field(stored.name, 80) || 'Custom endpoint', url, model, apiKey: field(stored.apiKey, 8192) };
  } catch { /* first run, or a broken profile */ }
}

export function saveCustomProvider(home: string, input: Partial<Fields> & { apiKey?: string; clearKey?: boolean }) {
  const url = field(input.url, 2048);
  const endpoint = customEndpoint(url);
  const model = field(input.model, 256);
  if (!model) throw new Error('Enter the model ID used by your provider.');
  const previous = readCustomProvider(home);
  const sameOrigin = previous && customEndpoint(previous.url).origin === endpoint.origin;
  const suppliedKey = field(input.apiKey, 8192);
  if (/[\r\n]/.test(suppliedKey)) throw new Error('Enter the API key on a single line.');
  const apiKey = input.clearKey ? '' : suppliedKey || (sameOrigin ? previous.apiKey : '');
  const profile = { name: field(input.name, 80) || 'Custom endpoint', url, model, apiKey };
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const temporary = path.join(home, `.custom-provider-${randomUUID()}.json`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(profile, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, path.join(home, 'custom-provider.json'));
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}
