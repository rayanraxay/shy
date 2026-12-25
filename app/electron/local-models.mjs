import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { findExecutable } from '../server/acp-agent.ts';

export const model = 'qwen3-vl:2b';
export const address = '127.0.0.1:11435';
const minimumRam = 8_000_000_000;
const minimumDisk = 3_000_000_000;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export function localModels(home) {
  const folder = path.join(home, 'local-models');
  let processHandle;
  let installing = false;
  let starting;
  let error = '';
  let progress = '';
  const marker = path.join(home, 'local-provider.json');
  const runtime = () => findExecutable('ollama') ?? (process.platform === 'win32'
    ? findExecutable(path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'Programs', 'Ollama', 'ollama.exe')) : undefined);

  const request = (route, options = {}) => fetch(`http://${address}/api/${route}`, {
    ...options, redirect: 'error', signal: options.signal ?? AbortSignal.timeout(3000),
  });
  function start() {
    if (starting) return starting;
    const executable = runtime();
    if (!executable) return Promise.reject(new Error('Install Ollama 0.12.7 or later, then reopen Shy.'));
    starting = (async () => {
      if (!processHandle) {
        if (await request('version').catch(() => undefined)) throw new Error('Port 11435 is already in use. Close the other local model service first.');
        fs.mkdirSync(folder, { recursive: true });
        const child = spawn(executable, ['serve'], {
          env: { ...process.env, OLLAMA_HOST: address, OLLAMA_MODELS: folder, OLLAMA_NO_CLOUD: '1' },
          stdio: 'ignore', windowsHide: true,
        });
        processHandle = child;
        const stopped = () => { if (processHandle === child) processHandle = undefined; };
        child.on('error', stopped);
        child.on('exit', stopped);
      }
      for (let attempt = 0; attempt < 30 && processHandle; attempt++) {
        if ((await request('version').catch(() => undefined))?.ok) return;
        await pause(200);
      }
      throw new Error('Shy couldn’t start its local Ollama server.');
    })().finally(() => { starting = undefined; });
    return starting;
  }

  function state() {
    let disk = 0;
    try {
      const volume = fs.statfsSync(fs.existsSync(home) ? home : path.dirname(home));
      disk = volume.bavail * volume.bsize;
    } catch { /* file system not available */ }
    return {
      model, folder, disk, ram: os.totalmem(), freeRam: os.freemem(), minimumRam, minimumDisk,
      runtime: Boolean(runtime()), installed: fs.existsSync(marker), installing, error, progress,
    };
  }

  async function install() {
    if (installing) return;
    installing = true;
    error = '';
    progress = 'Starting local Ollama…';
    try {
      const capacity = state();
      if (capacity.ram < minimumRam) throw new Error('Qwen3-VL 2B requires at least 8 GB of RAM in Shy.');
      if (!capacity.installed && capacity.disk < minimumDisk) throw new Error('Choose a Shy data folder on a drive with at least 3 GB free.');
      await start();
      const response = await request('pull', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model }), signal: AbortSignal.timeout(45 * 60_000),
      });
      if (!response.ok || !response.body) throw new Error(`Ollama could not download the model (HTTP ${response.status}).`);
      let pending = '';
      let success = false;
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        pending += chunk;
        const lines = pending.split('\n');
        pending = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line);
          if (event.error) throw new Error('Ollama could not download or verify Qwen3-VL 2B.');
          progress = event.total > 0 ? `Downloading model files · ${Math.floor((event.completed ?? 0) / event.total * 100)}%` : String(event.status ?? '');
          if (event.status === 'success') success = true;
        }
      }
      if (!success) throw new Error('The download ended before Ollama verified the model.');
      fs.writeFileSync(marker, JSON.stringify({ model }), { mode: 0o600 });
      progress = 'Model installed.';
    } catch (failure) {
      error = failure instanceof Error ? failure.message : 'Could not install this model.';
    } finally { installing = false; }
  }

  return { start, state, install, close: () => processHandle?.kill() };
}
