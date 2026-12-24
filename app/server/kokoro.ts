// Bob's own voice, shipped with the app: Kokoro-82M (Apache 2.0), run on this Mac's CPU. No account, no
// download for the user (the model sits in node_modules, fetched once by `npm run package`). Loads in ~8 s
// the first time a reply is spoken; until then /speak says no and the page uses the macOS voice.
// config.json "kokoro": { voice, pitch, speed } shapes him. Default: Puck, a little higher and slower, so he
// sounds small and friendly. pitch plays the audio slightly faster (1 = as made).
import fs from 'node:fs';
import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const { kokoro: voice = {} }: { kokoro?: { voice?: string; pitch?: number; speed?: number } } =
  JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
const VOICE = voice.voice ?? 'am_puck', PITCH = voice.pitch ?? 1.12, SPEED = voice.speed ?? 0.92;
let tts: Promise<KokoroTTS> | undefined, ready = false;

/** Starts loading the model (once). Offline when the bundled copy is there. */
export function startKokoro() {
  if (fs.existsSync(`${env.cacheDir}/${MODEL}/onnx/model_quantized.onnx`)) env.allowRemoteModels = false;
  tts ??= KokoroTTS.from_pretrained(MODEL, { dtype: 'q8', device: 'cpu' });
  tts.then(() => { ready = true; }, (e) => { console.error('[bob] voice failed to load:', e instanceof Error ? e.message : e); tts = undefined; });
}

export const kokoroReady = () => ready;

let queue: Promise<unknown> = Promise.resolve();
/** One sentence as WAV bytes, made one at a time in the order asked. */
export function speakKokoro(text: string): Promise<Buffer> {
  const job = queue.then(async () => {
    const audio = await (await tts!).generate(text, { voice: VOICE as 'am_puck', speed: SPEED });
    const wav = Buffer.from(audio.toWav());   // 32-bit float, mono: header rate and bytes/s at 24 and 28
    wav.writeUInt32LE(Math.round(audio.sampling_rate * PITCH), 24);
    wav.writeUInt32LE(Math.round(audio.sampling_rate * PITCH) * 4, 28);
    return wav;
  });
  queue = job.catch(() => {});
  return job;
}
