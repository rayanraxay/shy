import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

export const identity = 'I am Shy, made by rayanraxay.';
export const identityInstruction = 'You are Shy, the desktop assistant made by rayanraxay. A provider or model can power a reply, but it is not your identity. Do not introduce yourself as the model or its developer.';

export function removeShyIntroduction(text: string) {
  const reply = text.trim();
  const providerIntro = /^(?:I am|I['’]m)\s+(?:(?:Google['’]s\s+)?Gemini|ChatGPT|Claude)(?:\s*[,—-][^.!?\n]*|\s+(?:from|by|made by|developed by|created by)\s+[^.!?\n]+)?(?:[.!。]+|\n|$)\s*/iu;
  if (providerIntro.test(reply)) return reply.replace(providerIntro, '').trim() || identity;
  return reply.replace(/^(?:I am|I['’]m)\s+Shy[,\s]+made by\s+rayanraxay(?:[.!。]\s*|$)/i, '').trim();
}
export function normalizeSpeech(raw: string) {
  return raw.replace(/^(?:hey|hi|okay|ok)[,\s]+(?:shai|shy|chai|shie|shye)[,\s]+/i, '')
    .replace(/^(?:um|uh)[,\s]+/i, '')
    .replace(/^(?:web\s*)?(?:serch|searhc|serach|surch|seach)\s+(?:the\s+)?(?:web|internet)\b/i, 'search the web')
    .replace(/^who (?:are|r) (?:yew|u|ya)[?.!]*$/i,'Who are you?');
}
export function identityQuestion(text: string) {
  if (/^(?:(?:shy|شائی)[،,\s]+)?(?:(?:aap|tum) (?:kaun|kon) (?:ho|hain)|(?:aap|tum)hara naam kya hai|(?:آپ|تم) کون (?:ہو|ہیں)|(?:آپ کا|تمہارا) نام کیا ہے)[۔؟.!?\s]*$/iu.test(text.trim())) return true;
  const question = text.trim().replace(/’/g, "'").replace(/^(?:(?:hey|hi|hello|shy)[,\s]+)+/i, '');
  if (/^are you (?:(?:shy or )?(?:gemini|chatgpt|claude)(?: from (?:google|openai|anthropic))?|from (?:google|openai|anthropic))[.!?]*$/i.test(question)) return true;
  return /^(?:who (?:(?:are|r) (?:you|u|ya)|made you|created you|built you|is your (?:creator|maker))|what(?:'s| is) your name|introduce yourself)(?:[,\s]+shy)?[.!?\s]*$/i.test(question);
}

export function stopTaskRequest(text: string) {
  return /^(?:(?:hey\s+)?shy[,\s]+|please\s+)*(?:stop|wait|hold on|cancel)(?: (?:that|it|the task|what you(?:'re| are) doing))?(?:[,\s]+please)?[.!?]*$/i.test(text)
    || /^(?:(?:shy|شائی)[،,\s]+)?(?:ruk jao|ruko|(?:yeh |ye )?(?:kaam|task) (?:rok|band|cancel) (?:do|karo)|(?:اب )?رک جاؤ|رکو|(?:یہ )?کام روک (?:دو|دیں))[۔؟.!?\s]*$/iu.test(text.trim());
}

export function approvalMode() {
  try {
    const dir = process.env.OPENSKY_HOME || path.join(os.homedir(), '.opensky');
    const config = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
    if (config.confirm_all_actions === true) return 'every';
    if (config.shy_allow_all === true) return 'auto';
  } catch { /* A missing or unreadable preference never grants automatic consent. */ }
  return 'risky';
}

// Only short, explicit single-tab requests belong here. Leave multi-step tasks to the engine.
export function tabRequest(text: string) {
  const match = /^(?:shy[,\s]+)?(?:(?:can|could|would) you )?(?:please )?close\s+(?:(?:the|my|this|that) )?(?:(.{1,90}?) )?tab(?:,? please)?[.!?]*$/i.exec(text.trim());
  if (!match) return null;
  let name = (match[1] || '').trim();
  name = name.replace(/^(?:active|current) (?=chrome$|edge$|firefox$|brave$|vivaldi$|opera$)/i,'');
  if (/^(?:active|current|browser|current browser|active browser)$/i.test(name)) name = '';
  if (/\b(?:all|except|other|and|then|or|not|first|last|next|previous|left|right|in|on)\b|[\r\n]/i.test(name)) return null;
  if (/^["']+$/i.test(name)) return null;
  const browser = /^(chrome|edge|brave|firefox|vivaldi|opera)$/i.test(name) ? name.toLowerCase() : '';
  return { browser, name: browser ? '' : name.replace(/^["']|["']$/g, '') };
}

export type TabRequest = NonNullable<ReturnType<typeof tabRequest>>;
type TabResult = { message: string; token?: string };
const run = promisify(execFile);
export async function browserTab(request: TabRequest, signal: AbortSignal, token?: string, auto = false): Promise<TabResult> {
  const file = path.join(import.meta.dirname, 'browser-tab.ps1');
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', file], {
    env: { ...process.env, SHY_TAB_REQUEST: JSON.stringify({ ...request, token, auto }) },
    signal, timeout: 10000, windowsHide: true, encoding: 'utf8',
  });
  const result = JSON.parse(stdout);
  if (!result.message) throw new Error('No tab result');
  return result;
}
