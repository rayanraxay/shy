import fs from 'node:fs';
import { mkdir, mkdtemp, open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { diveVisionModel, diveVisionName, diveVisionPreference } from '../server/dive-vision.ts';

const modelSource = 'https://huggingface.co/alisharjeell/dive-vision-0.8b-gguf/resolve/0356c51e59634c91aa792ef7d08908efd0d90226';
const weights = {
  name: 'dive-vision-0.8b-Q4_K_M.gguf', bytes: 534_707_392,
  sha256: '611a2180fdbaa3159064e646dae84a4fd08340d4d6acc02d22dea663e78769f7',
};
const projector = {
  name: 'dive-vision-0.8b.mmproj-Q8_0.gguf', bytes: 115_923_136,
  sha256: 'f1d6ceca3b686467071107762003623c2df972adce71f37953eb8f93126006f5',
};
const runtime = {
  name: 'runtime-b13805.zip', bytes: 27_822_940,
  url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13805/llama-b13805-bin-win-cpu-x64.zip',
  sha256: 'af28a189f4e95251f042aae6cca8a7574164f8bab1f3884db5403ef808d5a1fd',
};
const files = [weights, projector, runtime];
const runtimeFolder = 'llama-b13805';
const sha256 = () => createHash('sha256');
const run = promisify(execFile);
const loopback = '127.0.0.1';

function verify(file, spec) {
  return fs.promises.stat(file).then(async stat => {
    if (!stat.isFile() || stat.size !== spec.bytes) return false;
    const digest = sha256();
    for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
    return digest.digest('hex') === spec.sha256;
  }).catch(() => false);
}

async function download(folder, spec, update) {
  const file = path.join(folder, spec.name);
  if (await verify(file, spec)) return;
  const partial = `${file}.${randomUUID()}.partial`;
  const blockSize = 8 * 1024 * 1024;
  const blocks = Math.ceil(spec.bytes / blockSize);
  const progress = new Array(blocks).fill(0);
  const deadline = AbortSignal.timeout(30 * 60_000);
  const failed = new AbortController();
  const signal = AbortSignal.any([deadline, failed.signal]);
  let next = 0;
  const url = spec.url ?? `${modelSource}/${spec.name}`;
  async function fetchBlock(index) {
    const start = index * blockSize;
    const length = Math.min(blockSize, spec.bytes - start);
    const end = start + length - 1;
    for (let attempt = 0; attempt < 3; attempt++) {
      progress[index] = 0;
      const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
      try {
        const response = await fetch(url, { headers: { Range: `bytes=${start}-${end}` }, signal: requestSignal });
        if (response.status !== 206 || !response.body || new URL(response.url).protocol !== 'https:'
            || response.headers.get('content-range') !== `bytes ${start}-${end}/${spec.bytes}`) {
          await response.body?.cancel();
          throw new Error(`The download server returned the wrong range for ${spec.name}.`);
        }
        const count = new Transform({
          transform(chunk, _, done) {
            progress[index] += chunk.length;
            if (progress[index] > length) return done(new Error(`Unexpected size for ${spec.name}.`));
            const total = progress.reduce((sum, bytes) => sum + bytes, 0);
            update(`Downloading ${spec.name} · ${Math.floor(total / spec.bytes * 100)}%`);
            done(null, chunk);
          },
        });
        await pipeline(Readable.fromWeb(response.body), count, fs.createWriteStream(partial, { flags: 'r+', start }), { signal: requestSignal });
        if (progress[index] !== length) throw new Error(`The download of ${spec.name} was incomplete.`);
        return;
      } catch (error) {
        if (attempt === 2 || signal.aborted) throw error;
        await delay(500, undefined, { signal });
      }
    }
  }
  try {
    const handle = await open(partial, 'wx');
    await handle.close();
    const workers = Array.from({ length: Math.min(6, blocks) }, async () => {
      try {
        while (next < blocks) await fetchBlock(next++);
      } catch (error) {
        if (!failed.signal.aborted) failed.abort(error);
        throw error;
      }
    });
    await Promise.allSettled(workers);
    if (failed.signal.aborted) throw failed.signal.reason;
    if (!await verify(partial, spec)) throw new Error(`Checksum mismatch for ${spec.name}.`);
    await rename(partial, file);
  } finally {
    await rm(partial, { force: true });
  }
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const socket = createServer();
    socket.once('error', reject);
    socket.listen(0, loopback, () => {
      const { port } = socket.address();
      socket.close(error => error ? reject(error) : resolve(port));
    });
  });
}

export function diveVision(home) {
  const supported = process.platform === 'win32' && process.arch === 'x64';
  const preferenceFile = path.join(home, 'dive-vision.json');
  let preference = diveVisionPreference(home);
  let child;
  let endpoint;
  let starting;
  let installing = false;
  let status = '';
  let error = '';
  const executable = folder => path.join(folder, runtimeFolder, 'llama-server.exe');
  const marker = folder => path.join(folder, '.shy-dive-vision-b13805');
  const downloadSize = files.reduce((bytes, spec) => bytes + spec.bytes, 0);

  function state() {
    const { folder, enabled } = preference;
    let installed = false;
    let free;
    try {
      if (folder) {
        const volume = fs.statfsSync(fs.existsSync(folder) ? folder : path.dirname(folder));
        free = volume.bavail * volume.bsize;
        installed = fs.existsSync(marker(folder)) && fs.existsSync(executable(folder))
          && [weights, projector].every(spec => fs.statSync(path.join(folder, spec.name), { throwIfNoEntry: false })?.size === spec.bytes);
      }
    } catch { /* the storage drive may be disconnected */ }
    return { supported, folder, enabled, installed, free, downloadSize, installing, status, error };
  }

  function save(next) {
    fs.mkdirSync(home, { recursive: true });
    const temporary = `${preferenceFile}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, preferenceFile);
      preference = next;
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }

  function close() {
    endpoint = undefined;
    child?.kill();
    child = undefined;
  }

  function choose(parent) {
    if (!supported || installing || starting) throw new Error('Wait for Dive Vision to finish its current operation.');
    const folder = path.join(parent, diveVisionModel);
    if (folder === preference.folder) return;
    save({ folder, enabled: false });
    close();
    status = error = '';
  }

  function enable(enabled) {
    if (enabled && !state().installed) throw new Error('Install Dive Vision first.');
    save({ ...preference, enabled });
    if (!enabled) close();
  }

  async function install() {
    if (installing || !supported) return;
    const { folder, free } = state();
    if (!folder) { error = 'Choose a model storage folder first.'; return; }
    if (!(free >= 900_000_000)) { error = 'Choose a drive with at least 900 MB free.'; return; }
    installing = true;
    error = '';
    status = 'Verifying existing model files…';
    try {
      await mkdir(folder, { recursive: true });
      for (const spec of files) await download(folder, spec, text => { status = text; });
      const destination = path.join(folder, runtimeFolder);
      if (!fs.existsSync(marker(folder)) || !fs.existsSync(executable(folder))) {
        status = 'Preparing the verified llama.cpp runtime…';
        const staging = await mkdtemp(path.join(folder, '.llama-'));
        try {
          const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
          await run(tar, ['-xf', path.join(folder, runtime.name), '-C', staging], { windowsHide: true, timeout: 60_000 });
          const entries = await readdir(staging, { withFileTypes: true });
          const root = entries.length === 1 && entries[0].isDirectory() ? path.join(staging, entries[0].name) : staging;
          if (!fs.existsSync(path.join(root, 'llama-server.exe'))) throw new Error('The runtime archive layout was unexpected.');
          await rename(root, destination);
        } finally {
          await rm(staging, { recursive: true, force: true });
        }
      }
      await writeFile(marker(folder), 'verified\n');
      status = 'Installed. Enable local screen answers to use it.';
    } catch (failure) {
      error = failure instanceof Error ? failure.message : 'Dive Vision could not be installed.';
      status = '';
    } finally {
      installing = false;
    }
  }

  function start() {
    const { folder, installed, enabled } = state();
    if (!supported || !installed || !enabled) return Promise.reject(new Error('Enable Dive Vision in Settings → Models.'));
    if (endpoint && child && child.exitCode === null && !child.killed) return Promise.resolve(endpoint);
    if (starting) return starting;
    starting = (async () => {
      const port = await availablePort();
      if (preference.folder !== folder || !preference.enabled) throw new Error('Dive Vision was disabled.');
      const apiKey = randomBytes(24).toString('hex');
      const proc = spawn(executable(folder), [
        '--host', loopback, '--port', String(port), '--api-key', apiKey, '--no-webui', '--offline',
        '--model', path.join(folder, weights.name), '--mmproj', path.join(folder, projector.name),
        '--alias', diveVisionModel, '--ctx-size', '4096', '--parallel', '1',
        '--n-gpu-layers', '0', '--no-mmproj-offload', '--image-max-tokens', '512',
        '--jinja', '--reasoning', 'off', '--temp', '0.2', '--cache-ram', '0', '--sleep-idle-seconds', '180',
      ], { cwd: path.dirname(executable(folder)), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      child = proc;
      let startupLog = '';
      proc.stderr.on('data', chunk => {
        if (!endpoint && child === proc) startupLog = (startupLog + String(chunk)).slice(-3000);
      });
      const stopped = () => { if (child === proc) { child = undefined; endpoint = undefined; } };
      proc.once('error', stopped);
      proc.once('exit', stopped);
      const url = `http://${loopback}:${port}/v1`;
      const deadline = Date.now() + 30_000;
      while (child === proc && Date.now() < deadline) {
        const ready = await fetch(`${url}/models`, {
          redirect: 'error', headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(1200),
        }).then(response => response.ok ? response.json() : undefined).catch(() => undefined);
        if (child === proc && ready?.data?.some(entry => entry.id === diveVisionModel)) {
          endpoint = { name: diveVisionName, url, model: diveVisionModel, apiKey };
          return endpoint;
        }
        await delay(250);
      }
      if (child === proc) close();
      if (startupLog) console.warn('[Dive Vision] Runtime startup:', startupLog.trim().split(/\r?\n/).slice(-4).join('\n'));
      throw new Error('Dive Vision couldn’t load the local model. Check the Windows runtime and model storage in Settings.');
    })().finally(() => { starting = undefined; });
    return starting;
  }

  return { state, choose, enable, install, start, close };
}
