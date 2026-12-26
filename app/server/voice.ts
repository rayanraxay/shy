// Speech recognition uses local Whisper by default, or Groq when enabled in Settings.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { HOME } from './brain.ts';
import { act } from './hands.ts';
import { windowsSpeech } from './windows.ts';
import { EMPTY_PROMPTS, transcribeWithGroq, type GroqSpeech, type VoicePrompts } from './groq-speech.ts';

const MODELS = path.join(HOME, 'models');
const BUNDLED = fileURLToPath(new URL('../whisper/ggml-tiny-q5_1.bin', import.meta.url));
const WHISPER_EXE = fileURLToPath(new URL('../whisper/whisper-cli.exe', import.meta.url));
const WINDOWS = process.platform === 'win32';

/** BOB_WHISPER_MODEL, the model picked in Settings, the first user model, then the packaged Windows model. */
export function modelPath(): string | undefined {
  if (process.env.BOB_WHISPER_MODEL) return process.env.BOB_WHISPER_MODEL;
  let preferred = '';
  try { preferred = fs.readFileSync(path.join(HOME, 'whisper-model.txt'), 'utf8').trim(); } catch { /* not chosen yet */ }
  if (preferred === 'bundled' && WINDOWS) return fs.existsSync(BUNDLED) ? BUNDLED : undefined;
  if (preferred && /^ggml-.*\.bin$/.test(preferred) && fs.existsSync(path.join(MODELS, preferred))) return path.join(MODELS, preferred);
  let userModel: string | undefined;
  try { userModel = fs.readdirSync(MODELS).filter((f) => /^ggml-.*\.bin$/.test(f)).sort()[0]; } catch { /* no user models */ }
  return userModel ? path.join(MODELS, userModel) : WINDOWS && fs.existsSync(BUNDLED) ? BUNDLED : undefined;
}

/** Strip recognizer noise tags while preserving spoken words and punctuation. */
export function cleanTranscript(out: string): string {
  return out.toWellFormed()
    .replace(/\[(?:blank_audio|silence|music|applause|inaudible|no speech)\]|\((?:wind|silence|music|applause|inaudible|no speech)\)/gi, ' ')
    .replace(/\s+/g, ' ').trim();
}

/** Words Whisper's small models invent on silence / breathing / background noise. */
const HALLUCINATION = /^(?:[^\p{L}\p{N}]*|(?:thank(?:s| you)(?: (?:very|so) much| a lot)?(?: for watching)?|(?:thanks| thank you) for watching(?:[,!.]? *(?:please|and)? *(?:like and)? subscribe)?|please (?:like and )?subscribe(?: to my channel)?|like and subscribe|subscribe|you|ya|bye(?: bye)?|goodbye|see you(?: (?:soon|later|next time))?|music|applause|silence|blank audio|no speech|hmm+|uh+|um+|ah+|oh+|(?:subtitles?|captions?) by .*|[^\p{L}\p{N}]*vocabulary\b.*)[^\p{L}\p{N}]*)$/iu;
export function isHallucination(text: string): boolean {
  return HALLUCINATION.test(String(text ?? '').trim());
}

export class VoiceError extends Error {}

let speech = { groq: null as GroqSpeech | null, prompts: EMPTY_PROMPTS, changedAt: 0, controller: new AbortController() };
export const speechProvider = () => speech;
export function setSpeechProvider(groq: GroqSpeech | null, prompts: VoicePrompts) {
  if (JSON.stringify(speech.groq) === JSON.stringify(groq) && speech.prompts.vocabulary === prompts.vocabulary) return;
  speech.controller.abort();
  speech = { groq, prompts, changedAt: Date.now(), controller: new AbortController() };
}

// Whisper spells names it was told about: your apps and words go here ("vocabulary" in config.json adds yours).
// "language" in config.json (e.g. "en") stops it guessing the language on every short clip.
const settings: { language?: string; vocabulary?: string[] } = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
const VOCAB = ['Shy', 'rayanraxay', 'Chrome', 'Edge', 'Firefox', 'browser tab', 'web search', 'OpenSky', 'Google',
  'GitHub', 'YouTube', 'overlay', 'arrow', 'circle', ...(settings.vocabulary ?? [])];
export const hint = () => `Vocabulary: ${VOCAB.join(', ')}.`;

export async function transcribe(wav: Buffer, provider = speech, allowed = () => true, voiceCommand = false, inputLanguage = ''): Promise<string> {
  const { signal } = provider.controller;
  const canTranscribe = () => !signal.aborted && allowed();
  const vocabulary = provider.prompts.vocabulary.split(/\r?\n/).map(term => term.trim()).filter(Boolean).join(', ');
  const cloudLanguage = inputLanguage || provider.groq?.language || '';
  const language = cloudLanguage || (WINDOWS ? 'auto' : settings.language || 'auto');
  const terms = vocabulary ? `${vocabulary.slice(0, 240)}, Shy, rayanraxay` : 'Shy, rayanraxay';
  const prompt = language === 'ur' ? `خاص نام: ${terms}۔` : language === 'en'
    ? (vocabulary ? `Vocabulary: ${terms}, ${VOCAB.join(', ')}.` : hint())
    : vocabulary ? terms : '';
  const verbatimPrompt = `Verbatim transcript in the original spoken language. Keep mixed-language words as spoken; do not translate or rewrite. ${prompt}`;
  if (provider.groq) {
    const cloud = { ...provider.groq, language: cloudLanguage };
    const attempts = cloud.customOnly ? [cloud.custom] : [cloud.primary, ...(cloud.custom ? [cloud.custom] : [])];
    for (const endpoint of attempts) {
      if (!canTranscribe()) return '';
      if (!endpoint && (cloud.customOnly || !cloud.apiKey)) continue;
      try {
        const text = cleanTranscript(await transcribeWithGroq(wav, cloud, verbatimPrompt.slice(0, 400), signal, endpoint, voiceCommand));
        return canTranscribe() && !isHallucination(text) ? text : '';
      } catch { /* try the next configured provider, then the selected local model */ }
    }
  }
  if (!canTranscribe()) return '';
  let model = modelPath();
  if (WINDOWS && language !== 'auto' && language !== 'en' && model && /\.en[.-]/i.test(model) && fs.existsSync(BUNDLED)) {
    model = BUNDLED;
  }
  const file = path.join(os.tmpdir(), `bob-${crypto.randomUUID()}.wav`);
  fs.writeFileSync(file, wav, {mode:0o600, flag:'wx'});
  if (!model) {
    try {
      if (WINDOWS) return cleanTranscript(await windowsSpeech(file, language === 'auto' ? '' : language));
      if (process.env.BOB_WEB_ROOT) throw new VoiceError('Choose a transcription provider in Settings, or install whisper-cli and select a local speech model.');
      return (await act<{ text: string }>('transcribe', { file })).text ?? '';
    } catch (e) {
      const msg = process.platform === 'win32' ? 'Windows speech recognition is unavailable. Install a speech language pack or set up whisper.cpp.'
        : e instanceof Error ? e.message.replace(/^My hands said: /, '') : String(e);
      throw new VoiceError(msg);
    }
    finally { fs.rm(file, () => {}); }
  }
  // English-only models (*.en.bin) can't auto-detect; the multilingual ones can.
  const lang = /\.en[.-]/.test(path.basename(model)) ? 'en' : language;
  const bundled = WINDOWS && fs.existsSync(WHISPER_EXE);
  const args = ['-m', model, '-f', file, '-nt', '-np', '-sns', '-l', lang];
  if (bundled) args.push('-ng', '-t', String(Math.min(4, os.availableParallelism())));
  if (prompt) args.push('--prompt', prompt.slice(0, 400));
  try {
    if (bundled) {
      const dllDirectories = [path.dirname(WHISPER_EXE), path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'),
        ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean)];
      const runtime = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'vcomp140.dll'];
      if (runtime.some((dll) => !dllDirectories.some((dir) => fs.existsSync(path.join(dir, dll))))) {
        throw new VoiceError('Whisper needs the Microsoft Visual C++ x64 runtime. Install it from Shy’s tray menu.');
      }
    }
    const out = await new Promise<string>((resolve, reject) =>
      // ponytail: silence can still come back as "you"; the page only sends audio once it heard speech.
      // whisper's --vad (needs a second model) is the fix if it shows up in practice.
      execFile(bundled ? WHISPER_EXE : 'whisper-cli', args, {
         timeout: provider.groq ? 30_000 : 60_000, signal, windowsHide: true, cwd: bundled ? path.dirname(WHISPER_EXE) : undefined,
      },
        (err, stdout) => (err ? reject(err) : resolve(stdout))));
    const text = cleanTranscript(out);
    return isHallucination(text) ? '' : text;   // on silence it can read the hint or "Thank you." back
  } catch (e) {
    if (signal.aborted) return '';
    if (e instanceof VoiceError) throw e;
    if (bundled) {
      const code = (e as { code?: number | string }).code;
      if (code === 3221225781 || code === -1073741515) {
        throw new VoiceError('Whisper needs the Microsoft Visual C++ x64 runtime. Install it from Shy’s tray menu.');
      }
      if ((e as { killed?: boolean }).killed) throw new VoiceError('Transcription timed out. Try a shorter recording.');
      throw new VoiceError('I couldn’t transcribe that clip. Try again or check the model in Settings → Transcription.');
    }
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new VoiceError(WINDOWS ? 'Add whisper-cli.exe to PATH and restart Shy.' : process.platform === 'darwin' ? 'whisper-cli not found: brew install whisper-cpp' : 'Install whisper-cli from whisper.cpp or select a transcription provider in Settings.');
    }
    throw e;
  } finally {
    fs.rm(file, () => {});
  }
}

// Speaking in your own cloned voice, locally (server/tts.py: Chatterbox Turbo on the GPU). Opt-in with
// "voiceClone": "<path to a 10–30 s recording of you>" in config.json, and the Python env in ~/.bob/tts.
// Loading takes ~40 s at startup; until it's ready, or if it dies, /speak says no and the page uses the system voice.
const config: { speak?: boolean; voiceClone?: string } = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
const PYTHON = path.join(HOME, 'tts', 'bin', 'python');
let worker: ReturnType<typeof spawn> | undefined, ready = false, nextId = 0;
const jobs = new Map<number, { resolve: (wav: Buffer) => void; reject: (e: Error) => void }>();

export function startCloneVoice() {
  if (config.speak === false) return;   // text-only replies: don't load the voice model (~2 GB, CPU/GPU)
  const sample = config.voiceClone?.replace(/^~(?=\/)/, os.homedir());
  if (!sample) return;
  if (!fs.existsSync(PYTHON) || !fs.existsSync(sample)) {
    console.warn(`[bob] voice clone off: needs ${PYTHON} and ${sample}`);
    return;
  }
  const started = Date.now();
  const tail: string[] = [];   // last lines of the model's chatter, for when it dies
  worker = spawn(PYTHON, [fileURLToPath(new URL('./tts.py', import.meta.url)), sample], {
    env: { ...process.env, HF_HUB_OFFLINE: '1' }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  worker.stderr!.on('data', (c: Buffer) => { tail.push(...c.toString().split('\n').filter(Boolean)); tail.splice(0, tail.length - 10); });
  readline.createInterface({ input: worker.stdout! }).on('line', (line) => {
    let msg: { ready?: boolean; id?: number; path?: string; error?: string };
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.ready) { ready = true; console.log(`[bob] your voice is ready (${Math.round((Date.now() - started) / 1000)} s)`); return; }
    const job = jobs.get(msg.id!);
    jobs.delete(msg.id!);
    if (!job) return;
    if (!msg.path) return job.reject(new Error(msg.error ?? 'no audio'));
    fs.readFile(msg.path, (err, wav) => { fs.rm(msg.path!, () => {}); err ? job.reject(err) : job.resolve(wav); });
  });
  worker.on('exit', (code) => {
    if (code) console.error(`[bob] voice clone stopped (exit ${code}):\n${tail.join('\n')}`);
    ready = false;
    worker = undefined;
    for (const job of jobs.values()) job.reject(new Error('voice clone stopped'));
    jobs.clear();
  });
}

export const cloneReady = () => ready;

/** One sentence in your voice, as WAV bytes. Sentences are made one at a time, in the order asked. */
export function speakClone(text: string): Promise<Buffer> {
  if (!ready || !worker) return Promise.reject(new VoiceError('voice clone not ready'));
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    jobs.set(id, { resolve, reject });
    worker!.stdin!.write(JSON.stringify({ id, text }) + '\n');
  });
}
