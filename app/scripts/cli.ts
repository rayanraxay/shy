#!/usr/bin/env node
// npx bob install|uninstall [--project]   Hooks Bob into Claude Code settings (user-level by default).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addHooks, removeHooks, type Settings } from './hooks.ts';

const [cmd, ...flags] = process.argv.slice(2);
if (cmd !== 'install' && cmd !== 'uninstall') {
  console.error('usage: npx bob install|uninstall [--project]');
  process.exit(1);
}
const file = flags.includes('--project')
  ? path.join(process.cwd(), '.claude', 'settings.json')
  : path.join(os.homedir(), '.claude', 'settings.json');

const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
let settings: Settings;
try {
  settings = before.trim() ? JSON.parse(before) : {};
} catch {
  console.error(`${file} isn't valid JSON; not touching it.`);
  process.exit(1);
}

const next = cmd === 'install' ? addHooks(settings, process.env.BOB_PORT ?? 4848) : removeHooks(settings);
const text = JSON.stringify(next, null, 2) + '\n';
if (text === before || (!before && cmd === 'uninstall')) {
  console.log(`${file}: nothing to change`);
  process.exit(0);
}
if (before) {
  const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  fs.copyFileSync(file, backup);
  console.log(`backup: ${backup}`);
}
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, text, { mode: 0o600 });
console.log(`${cmd === 'install' ? 'installed into' : 'removed from'} ${file}`);
