// ~/.bob/.env holds the API keys. It's read again whenever it changes, so a key added while Bob runs
// works on the next message, without a restart. Variables set in the real environment still win.
import Anthropic from '@anthropic-ai/sdk';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';

export const HOME = process.env.SHY_HOME ?? process.env.BOB_HOME ?? path.join(os.homedir(), '.shy');
export const ENV_FILE = path.join(HOME, '.env');

const fromShell = new Set(Object.keys(process.env));
let fromFile: string[] = [];
let seen: number | undefined;

export function agentEnvironment() {
  const result = { ...process.env };
  for (const key of fromFile) delete result[key];
  // The server runs under Electron in Node mode; installed agents use their own runtimes.
  delete result.ELECTRON_RUN_AS_NODE;
  return result;
}

/** Re-reads ~/.bob/.env if it changed since the last call. Cheap: one stat when nothing changed. */
export function loadEnv(file = ENV_FILE) {
  let mtime = 0;
  try { mtime = fs.statSync(file).mtimeMs; } catch { /* no file yet */ }
  if (mtime === seen) return;
  seen = mtime;
  let vars: Record<string, string> = {};
  try { vars = parseEnv(fs.readFileSync(file, 'utf8')) as Record<string, string>; } catch { /* no file: chat says it needs a key */ }
  for (const k of fromFile) delete process.env[k];   // a line removed from the file is gone too
  fromFile = Object.keys(vars).filter((k) => !fromShell.has(k));
  for (const k of fromFile) process.env[k] = vars[k];
}

/** The value of a variable, or undefined when it's missing or blank (`ANTHROPIC_API_KEY=` in a fresh file). */
export const env = (name: string) => process.env[name]?.trim() || undefined;

let client: Anthropic | undefined;
/** One Anthropic client, made again when the key in ~/.bob/.env changes. */
export function anthropic(): Anthropic {
  loadEnv();
  if (!client || client.apiKey !== (env('ANTHROPIC_API_KEY') ?? null)) client = new Anthropic();
  return client;
}

loadEnv();
