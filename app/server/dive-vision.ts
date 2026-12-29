import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { CustomProvider } from './custom-provider.ts';
import { asksAboutScreen, asksForControlLocation, asksForScreenCover } from './memory.ts';

export const diveVisionModel = 'dive-vision-0.8b';
export const diveVisionName = 'Dive-Vision 0.8B';

export function isDiveVisionQuestion(request: string) {
  if (asksForControlLocation(request) || asksForScreenCover(request)) return false;
  if (/\b(?:and|then|also|phir|aur)\s+(?:click|tap|press|type|open|close|move|send|save|delete|change|select|scroll)\b/i.test(request)) return false;
  if (/^(?:meri\s+|is\s+)?screen\s+(?:par|pe)\s+(?:kya|kaunsa|kaunsi)\b/i.test(request)
      || /^(?:میری\s+|اس\s+)?(?:اسکرین|سکرین)\s+پر\s+(?:کیا|کون\s+سا|کون\s+سی)(?:\s|$)/u.test(request)) return true;
  return asksAboutScreen(request)
    && /^(?:(?:shy|please|can you|could you)[,\s]+)*(?:what|which|why|is|are|does|how|look at|check)\b/i.test(request);
}

export function diveVisionPreference(home: string): { folder?: string; enabled: boolean } {
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(home, 'dive-vision.json'), 'utf8'));
    if (typeof saved.folder === 'string' && path.isAbsolute(saved.folder)) {
      return { folder: saved.folder, enabled: saved.enabled === true };
    }
  } catch { /* first run */ }
  return { enabled: false };
}

export function requestDiveVision(signal: AbortSignal) {
  return new Promise<CustomProvider>((resolve, reject) => {
    if (!process.send || !process.connected) return reject(new Error('Dive Vision needs the Shy desktop app.'));
    const id = randomUUID();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(35_000)]);
    function cleanup() {
      process.off('message', receive);
      deadline.removeEventListener('abort', abort);
    }
    function abort() {
      cleanup();
      reject(new Error('Dive Vision could not start in time.'));
    }
    function receive(message: { kind?: string; id?: string; endpoint?: CustomProvider; error?: string }) {
      if (message?.kind !== 'shy-dive-vision' || message.id !== id) return;
      cleanup();
      if (message.endpoint) resolve(message.endpoint);
      else reject(new Error(message.error || 'Dive Vision could not start.'));
    }
    if (deadline.aborted) return abort();
    process.on('message', receive);
    deadline.addEventListener('abort', abort, { once: true });
    process.send({ kind: 'shy-dive-vision', id }, error => { if (error) abort(); });
  });
}
