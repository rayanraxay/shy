// Shy Settings window: model providers, voice transcription models (Whisper, like Handy), voice & microphone,
// and OpenSky behaviour.
import { BrowserWindow, dialog, ipcMain, nativeImage, nativeTheme, safeStorage, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { readCustomProvider, saveCustomProvider } from '../server/custom-provider.ts';
import { acpListModels, acpTestPrompt, discoverAcpAgents, readAcpProfile, saveAcpProfile } from '../server/acp-agent.ts';
import { geminiLiveModels, geminiLiveReply, isGeminiLive } from '../server/gemini-live.ts';
import { readVoiceSettings, INPUT_LANGUAGES, REPLY_LANGUAGES, saveVoiceSettings, SPEAKING_VOICES, speechPlan, voiceCatalog } from '../server/voice-settings.ts';
import { EMPTY_PROMPTS, DEFAULT_CLEANUP_PROMPT, DEFAULT_CONTEXT_PROMPT, GROQ_SPEECH_MODELS, GROQ_CLEANUP_MODEL, GROQ_CLEANUP_MODELS, GROQ_VISION_MODEL, OPENAI_TRANSCRIPTION_MODEL, OPENAI_TRANSCRIPTION_URL, listGroqModels, listTranscriptionModels, voiceEndpoint } from '../server/groq-speech.ts';

const speechFile = home => path.join(home, 'speech-provider.json');
export const DEFAULT_CURSOR_SIZE = 25;
export const ISLAND_BACKGROUNDS = ['solid', 'glass', 'clear-glass', 'frosted-glass', 'graphite', 'midnight'];

export function motionSettings(value) {
  const v = value ?? {};
  const interval = (n, min, step, fallback) => Number.isFinite(n) && n >= min && n <= 15 && n % step === 0 ? n : fallback;
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : null,
    blink: v.blink !== false,
    blinkEvery: interval(v.blinkEvery, 1, .5, 3.5),
    blinkMs: [120, 200, 320].includes(v.blinkMs) ? v.blinkMs : 200,
    idle: v.idle !== false,
    idleEvery: interval(v.idleEvery, 3, 1, 5),
    tilt: v.tilt !== false, nod: v.nod !== false, bounce: v.bounce !== false, glance: v.glance !== false,
  };
}
const cursorSize = value => Number.isFinite(value) ? Math.min(36, Math.max(16, Math.round(value))) : DEFAULT_CURSOR_SIZE;
const cursorFile = home => path.join(home, 'cursor-settings.json');

function storedCursorSettings(home) {
  try { return JSON.parse(fs.readFileSync(cursorFile(home), 'utf8')) ?? {}; }
  catch (error) { if (error.code !== 'ENOENT') throw error; return {}; }
}

export function readCursorSettings(home) {
  try {
    const stored = storedCursorSettings(home);
    return { enabled: stored.enabled !== false, size: cursorSize(stored.size), clickEffect: stored.clickEffect === true };
  } catch { return { enabled: true, size: DEFAULT_CURSOR_SIZE, clickEffect: false }; }
}
const textField = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const readEndpoint = endpoint => ({
  url: textField(endpoint?.url, 2048), model: textField(endpoint?.model, 256),
  encryptedKey: textField(endpoint?.encryptedKey, 8192),
});
const SPEECH_PRESETS = {
  groq: { name: 'Groq', url: 'https://api.groq.com/openai/v1', model: GROQ_SPEECH_MODELS[0].id, requiresKey: true },
  openai: { name: 'OpenAI', url: OPENAI_TRANSCRIPTION_URL, model: OPENAI_TRANSCRIPTION_MODEL, requiresKey: true },
  mistral: { name: 'Mistral · Voxtral', url: 'https://api.mistral.ai/v1', model: 'voxtral-mini-transcribe-v2', requiresKey: true },
  together: { name: 'Together AI', url: 'https://api.together.ai/v1', model: 'openai/whisper-large-v3', requiresKey: true },
  fasterWhisper: { name: 'Faster Whisper · local API', url: 'http://localhost:8000/v1', model: 'Systran/faster-whisper-large-v3', requiresKey: false },
  custom: { name: 'Custom speech API', url: '', model: '', requiresKey: false },
};
const hasSpeechPreset = provider => Object.hasOwn(SPEECH_PRESETS, provider);
const readPrompts = values => ({
  vocabulary: textField(values?.vocabulary, 2000), outputLanguage: textField(values?.outputLanguage, 80),
  cleanupPrompt: textField(values?.cleanupPrompt, 4000), contextPrompt: textField(values?.contextPrompt, 4000),
});

function readSpeechProvider(home) {
  let stored;
  try { stored = JSON.parse(fs.readFileSync(speechFile(home), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const cleanup = stored?.cleanup;
  return {
    provider: hasSpeechPreset(stored?.provider) ? stored.provider : 'local',
    model: GROQ_SPEECH_MODELS.find(model => model.id === stored?.model)?.id ?? GROQ_SPEECH_MODELS[0].id,
    language: /^[a-z]{2}$/.test(stored?.language) ? stored.language : '',
    encryptedKey: typeof stored?.encryptedKey === 'string' ? stored.encryptedKey : '',
    openaiKey: typeof stored?.openaiKey === 'string' ? stored.openaiKey : '',
    profiles: Object.fromEntries(Object.keys(SPEECH_PRESETS).filter(id => id !== 'custom' && stored?.profiles?.[id])
      .map(id => [id, readEndpoint(stored.profiles[id])])),
    customSpeech: readEndpoint(stored?.customSpeech),
    customCleanup: readEndpoint(stored?.customCleanup),
    prompts: readPrompts(stored?.prompts),
    cleanup: {
      enabled: cleanup?.enabled === true,
      provider: ['custom', 'local'].includes(cleanup?.provider) ? cleanup.provider : 'groq',
      model: GROQ_CLEANUP_MODELS.includes(cleanup?.model) ? cleanup.model : GROQ_CLEANUP_MODEL,
      fallback: cleanup?.fallback === '' || GROQ_CLEANUP_MODELS.includes(cleanup?.fallback) ? cleanup.fallback : GROQ_VISION_MODEL,
      vision: cleanup?.vision === '' ? '' : GROQ_VISION_MODEL,
      encryptedKey: typeof cleanup?.encryptedKey === 'string' ? cleanup.encryptedKey : '',
    },
  };
}

function selectedSpeechEndpoint(settings, provider) {
  if (provider === 'custom') return settings.customSpeech;
  return settings.profiles[provider] ?? {
    ...SPEECH_PRESETS[provider],
    model: provider === 'groq' ? settings.model : SPEECH_PRESETS[provider].model,
    encryptedKey: provider === 'groq' ? settings.encryptedKey : provider === 'openai' ? settings.openaiKey : '',
  };
}

function speechKey(encryptedKey) {
  if (!encryptedKey || !safeStorage.isEncryptionAvailable()) return '';
  try { return safeStorage.decryptString(Buffer.from(encryptedKey, 'base64')); }
  catch { return ''; }
}

function updateVoiceEndpoint(input, previous, route) {
  if (!input) return previous;
  const { url, model } = readEndpoint(input);
  if (Boolean(url) !== Boolean(model)) throw new Error('Enter both an API base URL and a model ID.');
  const apiKey = textField(input.apiKey, 8192);
  if (apiKey && (!url || !/^[\x21-\x7e]{1,8192}$/.test(apiKey))) throw new Error('Enter a valid key for the custom endpoint.');
  const endpoint = url ? voiceEndpoint(url, route) : '';
  const keepKey = endpoint && previous.url && voiceEndpoint(previous.url, route) === endpoint && !input.clearKey;
  let encryptedKey = keepKey ? previous.encryptedKey : '';
  if (apiKey) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure key storage is unavailable.');
    encryptedKey = safeStorage.encryptString(apiKey).toString('base64');
  }
  return { url, model, encryptedKey };
}

export function activeGroqProviders(home) {
  try {
    const settings = readSpeechProvider(home);
    const { provider, model, language, encryptedKey, cleanup, customSpeech, customCleanup, prompts } = settings;
    const apiKey = speechKey(encryptedKey);
    const endpoint = ({ url, model, encryptedKey }) => url && model ? { url, model, apiKey: speechKey(encryptedKey) } : undefined;
    return {
      groq: provider !== 'local' ? {
        model, language, apiKey: '', custom: endpoint(customSpeech),
        customOnly: provider === 'custom',
        primary: provider !== 'custom' ? endpoint(selectedSpeechEndpoint(settings, provider)) : undefined,
      } : null,
      cleanup: cleanup.enabled ? {
        model: cleanup.model, fallback: cleanup.fallback, vision: cleanup.vision, provider: cleanup.provider,
        apiKey: speechKey(cleanup.encryptedKey) || apiKey, custom: endpoint(customCleanup),
      } : null,
      prompts,
    };
  } catch { return { groq: null, cleanup: null, prompts: EMPTY_PROMPTS }; }
}

const WHISPER_DIR = path.join(import.meta.dirname, '..', 'whisper');
const WHISPER_CLI = process.platform === 'win32' ? path.join(WHISPER_DIR, 'whisper-cli.exe') :
  ['/opt/homebrew/bin','/usr/local/bin',...(process.env.PATH || '').split(path.delimiter)]
    .filter(dir=>path.isAbsolute(dir)).map(dir=>path.join(dir,'whisper-cli'))
    .find(file=>{try { fs.accessSync(file,fs.constants.X_OK); return true; } catch { return false; }}) || '';
const whisperMissing = process.platform === 'win32' ? 'whisper-cli.exe is missing from the Shy install.'
  : 'Install whisper-cli from whisper.cpp and reopen Shy, or choose a transcription provider.';
const BUNDLED_MODEL = path.join(WHISPER_DIR, 'ggml-tiny-q5_1.bin');
const SAMPLE_WAV = path.join(WHISPER_DIR, 'test-sample.wav');

const HF = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';
const ASR_MODELS = [
  { id: 'bundled', name: 'Tiny (bundled)', desc: 'Built into Shy - fastest, multilingual, no download needed', size: '32 MB', speed: 'Fastest', lang: 'Multilingual', badge: '', url: '' },
  { id: 'ggml-large-v3-turbo-q5_0.bin', name: 'Whisper Large v3 Turbo (q5_0)', desc: 'Best value - near-large accuracy, fast and only ~547 MB', size: '547 MB', speed: 'Fast', lang: 'Multilingual', badge: 'Recommended', url: `${HF}/ggml-large-v3-turbo-q5_0.bin` },
  { id: 'ggml-large-v3-turbo-q8_0.bin', name: 'Whisper Large v3 Turbo (q8_0)', desc: 'Excellent accuracy with faster speed and lower RAM', size: '834 MB', speed: 'Fast', lang: 'Multilingual', badge: 'Recommended', url: `${HF}/ggml-large-v3-turbo-q8_0.bin` },
  { id: 'ggml-large-v3-turbo.bin', name: 'Whisper Large v3 Turbo', desc: 'Best accuracy and speed, multilingual', size: '1.51 GB', speed: 'Medium', lang: 'Multilingual', badge: '', url: `${HF}/ggml-large-v3-turbo.bin` },
  { id: 'ggml-large-v3-q5_0.bin', name: 'Whisper Large v3 (q5_0)', desc: 'Best accuracy, smaller quantized file, slower', size: '1.01 GB', speed: 'Slow', lang: 'Multilingual', badge: '', url: `${HF}/ggml-large-v3-q5_0.bin` },
  { id: 'ggml-large-v3.bin', name: 'Whisper Large v3', desc: 'Best accuracy, multilingual, needs a strong PC', size: '2.88 GB', speed: 'Very slow', lang: 'Multilingual', badge: '', url: `${HF}/ggml-large-v3.bin` },
  { id: 'ggml-medium.en-q5_0.bin', name: 'Whisper Medium English (q5_0)', desc: 'High accuracy, English only, smaller download', size: '514 MB', speed: 'Medium', lang: 'English only', badge: '', url: `${HF}/ggml-medium.en-q5_0.bin` },
  { id: 'ggml-medium.en-q8_0.bin', name: 'Whisper Medium English (q8_0)', desc: 'High accuracy, English only, better quality', size: '785 MB', speed: 'Medium', lang: 'English only', badge: '', url: `${HF}/ggml-medium.en-q8_0.bin` },
  { id: 'ggml-medium.en.bin', name: 'Whisper Medium English', desc: 'High accuracy, English only, slow', size: '1.43 GB', speed: 'Slow', lang: 'English only', badge: '', url: `${HF}/ggml-medium.en.bin` },
  { id: 'ggml-small.en-q5_1.bin', name: 'Whisper Small English (q5_1)', desc: 'Good accuracy for dictation, fast, low RAM', size: '181 MB', speed: 'Fast', lang: 'English only', badge: '', url: `${HF}/ggml-small.en-q5_1.bin` },
  { id: 'ggml-small.en-q8_0.bin', name: 'Whisper Small English (q8_0)', desc: 'Good accuracy, fast, English only', size: '252 MB', speed: 'Fast', lang: 'English only', badge: '', url: `${HF}/ggml-small.en-q8_0.bin` },
  { id: 'ggml-small.en.bin', name: 'Whisper Small English', desc: 'Great accuracy for dictation, English only', size: '465 MB', speed: 'Medium', lang: 'English only', badge: '', url: `${HF}/ggml-small.en.bin` },
  { id: 'ggml-base.en-q5_1.bin', name: 'Whisper Base English (q5_1)', desc: 'Very fast, decent accuracy, tiny download', size: '57 MB', speed: 'Very fast', lang: 'English only', badge: '', url: `${HF}/ggml-base.en-q5_1.bin` },
  { id: 'ggml-base.en-q8_0.bin', name: 'Whisper Base English (q8_0)', desc: 'Fast, better accuracy, English only', size: '78 MB', speed: 'Fast', lang: 'English only', badge: '', url: `${HF}/ggml-base.en-q8_0.bin` },
  { id: 'ggml-base.en.bin', name: 'Whisper Base English', desc: 'Fast, better accuracy, English only', size: '141 MB', speed: 'Fast', lang: 'English only', badge: '', url: `${HF}/ggml-base.en.bin` },
  { id: 'ggml-tiny.en-q5_1.bin', name: 'Whisper Tiny English (q5_1)', desc: 'Fastest English-only model', size: '31 MB', speed: 'Fastest', lang: 'English only', badge: '', url: `${HF}/ggml-tiny.en-q5_1.bin` },
  { id: 'ggml-tiny.en-q8_0.bin', name: 'Whisper Tiny English (q8_0)', desc: 'Fastest English-only model, better quality', size: '42 MB', speed: 'Fastest', lang: 'English only', badge: '', url: `${HF}/ggml-tiny.en-q8_0.bin` },
  { id: 'ggml-tiny.en.bin', name: 'Whisper Tiny English', desc: 'Very fast, English only', size: '74 MB', speed: 'Fastest', lang: 'English only', badge: '', url: `${HF}/ggml-tiny.en.bin` },
  { id: 'ggml-small-q5_1.bin', name: 'Whisper Small (q5_1)', desc: 'Good accuracy, fast, many languages', size: '181 MB', speed: 'Fast', lang: 'Multilingual', badge: '', url: `${HF}/ggml-small-q5_1.bin` },
  { id: 'ggml-small-q8_0.bin', name: 'Whisper Small (q8_0)', desc: 'Good accuracy, many languages', size: '252 MB', speed: 'Fast', lang: 'Multilingual', badge: '', url: `${HF}/ggml-small-q8_0.bin` },
  { id: 'ggml-small.bin', name: 'Whisper Small', desc: 'Good accuracy, many languages', size: '465 MB', speed: 'Medium', lang: 'Multilingual', badge: '', url: `${HF}/ggml-small.bin` },
  { id: 'ggml-base-q5_1.bin', name: 'Whisper Base (q5_1)', desc: 'Fast, many languages, tiny download', size: '57 MB', speed: 'Very fast', lang: 'Multilingual', badge: '', url: `${HF}/ggml-base-q5_1.bin` },
  { id: 'ggml-base-q8_0.bin', name: 'Whisper Base (q8_0)', desc: 'Fast, many languages', size: '78 MB', speed: 'Fast', lang: 'Multilingual', badge: '', url: `${HF}/ggml-base-q8_0.bin` },
  { id: 'ggml-base.bin', name: 'Whisper Base', desc: 'Fast, many languages', size: '141 MB', speed: 'Fast', lang: 'Multilingual', badge: '', url: `${HF}/ggml-base.bin` },
  { id: 'ggml-tiny-q8_0.bin', name: 'Whisper Tiny (q8_0)', desc: 'Very fast, many languages', size: '42 MB', speed: 'Fastest', lang: 'Multilingual', badge: '', url: `${HF}/ggml-tiny-q8_0.bin` },
  { id: 'ggml-tiny.bin', name: 'Whisper Tiny', desc: 'Very fast, many languages', size: '74 MB', speed: 'Fastest', lang: 'Multilingual', badge: '', url: `${HF}/ggml-tiny.bin` },
  { id: 'ggml-medium-q5_0.bin', name: 'Whisper Medium (q5_0)', desc: 'High accuracy, many languages, smaller download', size: '514 MB', speed: 'Medium', lang: 'Multilingual', badge: '', url: `${HF}/ggml-medium-q5_0.bin` },
  { id: 'ggml-medium-q8_0.bin', name: 'Whisper Medium (q8_0)', desc: 'High accuracy, many languages', size: '785 MB', speed: 'Medium', lang: 'Multilingual', badge: '', url: `${HF}/ggml-medium-q8_0.bin` },
  { id: 'ggml-medium.bin', name: 'Whisper Medium', desc: 'High accuracy, slower, many languages', size: '1.43 GB', speed: 'Slow', lang: 'Multilingual', badge: '', url: `${HF}/ggml-medium.bin` },
  { id: 'ggml-large-v2-q5_0.bin', name: 'Whisper Large v2 (q5_0)', desc: 'Very high accuracy, quantized, slower', size: '1.01 GB', speed: 'Slow', lang: 'Multilingual', badge: '', url: `${HF}/ggml-large-v2-q5_0.bin` },
  { id: 'ggml-large-v2-q8_0.bin', name: 'Whisper Large v2 (q8_0)', desc: 'Very high accuracy, multilingual, slow', size: '1.54 GB', speed: 'Slow', lang: 'Multilingual', badge: '', url: `${HF}/ggml-large-v2-q8_0.bin` },
  { id: 'ggml-large-v2.bin', name: 'Whisper Large v2', desc: 'Very high accuracy, multilingual, very slow', size: '2.88 GB', speed: 'Very slow', lang: 'Multilingual', badge: '', url: `${HF}/ggml-large-v2.bin` },
  { id: 'ggml-large-v1.bin', name: 'Whisper Large v1', desc: 'Legacy large model, very slow', size: '2.88 GB', speed: 'Very slow', lang: 'Multilingual', badge: '', url: `${HF}/ggml-large-v1.bin` },
];

function endpoints(rawUrl) {
  const url = new URL(String(rawUrl || '').trim());
  if (!/^https?:$/.test(url.protocol)) throw new Error('URL must start with http:// or https://');
  let pathname = url.pathname.replace(/\/+$/, '');
  if (pathname.endsWith('/chat/completions')) pathname = pathname.slice(0, -'/chat/completions'.length);
  const base = `${url.origin}${pathname}`;
  return { base, chat: `${base}/chat/completions`, models: `${base}/models` };
}

function sameEndpoint(a, b) {
  try { return endpoints(a).base === endpoints(b).base; } catch { return false; }
}

function authHeaders(providerId, key) {
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  const id = String(providerId || '').toLowerCase();
  if (key && (id === 'anthropic' || id === 'claude')) {
    headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
  }
  return headers;
}

export function providerSettings(home, activate, hooks = {}) {
  const OPENSKY_HOME = process.env.OPENSKY_HOME || path.join(os.homedir(), '.opensky');
  const OPENSKY_CONFIG = path.join(OPENSKY_HOME, 'config.json');
  const html = path.join(import.meta.dirname, 'settings.html');
  const modelsDir = path.join(home, 'models');
  const prefFile = path.join(home, 'whisper-model.txt');
  const downloads = new Map();
  let window;
  const authorized = (event) => window?.webContents === event.sender
    && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === pathToFileURL(html).href;

  function publicSpeechProvider() {
    const saved = readSpeechProvider(home);
    const { cleanup, customSpeech, customCleanup, encryptedKey, provider, language, prompts } = saved;
    const { encryptedKey: editingKey, ...editing } = cleanup;
    const hasKey = Boolean(speechKey(encryptedKey));
    const publicEndpoint = ({ url, model, encryptedKey }) => ({ url, model, hasKey: Boolean(speechKey(encryptedKey)) });
    return {
      provider, language, prompts, hasKey, models: GROQ_SPEECH_MODELS,
      providers: Object.entries(SPEECH_PRESETS).map(([id, preset]) => ({
        id, name: preset.name, requiresKey: preset.requiresKey,
        ...publicEndpoint(selectedSpeechEndpoint(saved, id)),
      })),
      customSpeech: publicEndpoint(customSpeech), customCleanup: publicEndpoint(customCleanup),
      defaults: { cleanupPrompt: DEFAULT_CLEANUP_PROMPT, contextPrompt: DEFAULT_CONTEXT_PROMPT },
      cleanup: { ...editing, hasKey: Boolean(speechKey(editingKey)), canReuseKey: hasKey,
        models: GROQ_CLEANUP_MODELS, visionModel: GROQ_VISION_MODEL },
    };
  }

  ipcMain.handle('settings:speech-get', event => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    try { return publicSpeechProvider(); }
    catch { return { error: 'Could not read transcription settings.' }; }
  });
  ipcMain.handle('settings:speech-models', async (event, request) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    const provider = String(request?.providerId || '').trim();
    if (provider === 'local' || !hasSpeechPreset(provider)) return { error: 'Choose a cloud transcription provider first.' };
    try {
      const saved = readSpeechProvider(home);
      const stored = selectedSpeechEndpoint(saved, provider);
      const url = textField(request?.url, 2048) || stored.url;
      let apiKey = textField(request?.apiKey, 8192);
      if (!apiKey && stored.encryptedKey && stored.url) {
        try { if (voiceEndpoint(stored.url, 'models') === voiceEndpoint(url, 'models')) apiKey = speechKey(stored.encryptedKey); }
        catch { /* validation below reports an invalid URL */ }
      }
      return await listTranscriptionModels({ url, apiKey });
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Could not fetch speech models.' };
    }
  });
  let savingSpeech = false;
  ipcMain.handle('settings:speech-save', async (event, request) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    if (savingSpeech) return { error: 'A transcription change is already being saved.' };
    const { provider } = request ?? {};
    if (provider !== 'local' && !hasSpeechPreset(provider)) return { error: 'Choose a transcription provider.' };
    savingSpeech = true;
    const file = speechFile(home);
    try {
      const saved = readSpeechProvider(home);
      const { forgetKey } = request;
      if (provider === 'local' && hasSpeechPreset(forgetKey)) {
        if (forgetKey === 'groq') saved.encryptedKey = '';
        if (forgetKey === 'openai') saved.openaiKey = '';
        if (forgetKey === 'custom') saved.customSpeech.encryptedKey = '';
        else if (saved.profiles[forgetKey]) saved.profiles[forgetKey].encryptedKey = '';
        if (saved.provider === forgetKey && SPEECH_PRESETS[forgetKey].requiresKey) saved.provider = 'local';
        writeSpeechSettings(file, saved);
        return publicSpeechProvider();
      }
      if (provider !== 'local') {
        const language = String(request.language ?? '').trim().toLowerCase();
        if (language && !/^[a-z]{2}$/.test(language)) return { error: 'Use a two-letter language code, or leave it blank for automatic detection.' };
        const previous = selectedSpeechEndpoint(saved, provider);
        const endpoint = updateVoiceEndpoint({ ...request, url: request.url ?? previous.url, model: request.model ?? previous.model }, previous, 'audio/transcriptions');
        if (!endpoint.url || !endpoint.model) return { error: 'Enter both an API base URL and a model ID.' };
        const preset = SPEECH_PRESETS[provider];
        const atDefault = preset.url && voiceEndpoint(preset.url, 'audio/transcriptions') === voiceEndpoint(endpoint.url, 'audio/transcriptions');
        if (preset.requiresKey && atDefault && !speechKey(endpoint.encryptedKey)) return { error: `Enter an API key for ${preset.name}.` };
        if (provider === 'groq' && atDefault) saved.encryptedKey = endpoint.encryptedKey;
        if (provider === 'openai' && atDefault) saved.openaiKey = endpoint.encryptedKey;
        if (provider === 'custom') saved.customSpeech = endpoint;
        else saved.profiles[provider] = endpoint;
        saved.language = language;
      }
      writeSpeechSettings(file, { ...saved, provider });
      return publicSpeechProvider();
    } catch (error) {
      return { error: error.code ? 'Could not save transcription settings.' : error.message };
    } finally { savingSpeech = false; }
  });

  function writeSpeechSettings(file, settings) {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(settings));
    fs.renameSync(`${file}.tmp`, file);
    hooks.onSpeechChange?.();
  }

  ipcMain.handle('settings:cleanup-save', async (event, request) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    if (savingSpeech) return { error: 'Another transcription setting is being saved.' };
    const { model, fallback, vision, provider } = request ?? {};
    if (!['groq', 'custom', 'local'].includes(provider)) return { error: 'Choose a cleanup provider.' };
    if (!GROQ_CLEANUP_MODELS.includes(model) || (fallback !== '' && !GROQ_CLEANUP_MODELS.includes(fallback))
      || (vision !== '' && vision !== GROQ_VISION_MODEL)) return { error: 'Choose a supported Groq model.' };
    const enabled = request.enabled === true;
    const newKey = String(request.apiKey ?? '').trim();
    if (newKey && !/^[\x21-\x7e]{1,512}$/.test(newKey)) return { error: 'Enter a valid Groq API key.' };
    savingSpeech = true;
    try {
      const saved = readSpeechProvider(home);
      try { saved.customCleanup = updateVoiceEndpoint(request.customCleanup, saved.customCleanup, 'chat/completions'); }
      catch (error) { return { error: error.message }; }
      if (enabled && provider === 'custom' && !saved.customCleanup.url) return { error: 'Enter the custom cleanup API base URL and model ID.' };
      let encryptedKey = request.reuseSpeechKey === true ? '' : saved.cleanup.encryptedKey;
      let usableFallback = fallback;
      let usableVision = vision;
      const unavailable = [];
      if ((enabled && provider === 'groq') || newKey) {
        if (!safeStorage.isEncryptionAvailable()) return { error: 'Secure key storage is unavailable.' };
        const apiKey = newKey || speechKey(encryptedKey) || speechKey(saved.encryptedKey);
        let available;
        try {
          available = await listGroqModels(apiKey);
        } catch (error) { return { error: error.message }; }
        if (!available.has(model)) return { error: `Your Groq key does not have access to ${model}. Choose another model or check your Groq project permissions.` };
        if (fallback && !available.has(fallback)) {
          usableFallback = '';
          unavailable.push('fallback model');
        }
        if (vision && !available.has(vision)) {
          usableVision = '';
          unavailable.push('vision context model');
        }
        if (newKey) encryptedKey = safeStorage.encryptString(newKey).toString('base64');
      }
      writeSpeechSettings(speechFile(home), { ...saved, cleanup: {
        enabled, model, fallback: usableFallback, vision: usableVision, encryptedKey, provider,
      } });
      const { cleanup, customCleanup } = publicSpeechProvider();
      return { cleanup, customCleanup, unavailable };
    } catch { return { error: 'Could not save cleanup settings.' }; }
    finally { savingSpeech = false; }
  });

  ipcMain.handle('settings:speech-extras-save', (event, request) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    if (savingSpeech) return { error: 'Another transcription setting is being saved.' };
    try {
      const saved = readSpeechProvider(home);
      if (request?.prompts) saved.prompts = readPrompts(request.prompts);
      try { saved.customSpeech = updateVoiceEndpoint(request?.customSpeech, saved.customSpeech, 'audio/transcriptions'); }
      catch (error) { return { error: error.message }; }
      if (saved.provider === 'custom' && !saved.customSpeech.url) {
        return { error: 'Switch away from the custom speech provider before removing its endpoint.' };
      }
      writeSpeechSettings(speechFile(home), saved);
      return publicSpeechProvider();
    } catch {
      return { error: 'Could not save transcription settings.' };
    }
  });

  const savedProfile = () => readCustomProvider(home);

  // ---- voice transcription models (whisper.cpp ggml files, managed like Handy) ----
  function asrActiveId() {
    if (process.env.BOB_WHISPER_MODEL) return `env:${path.basename(process.env.BOB_WHISPER_MODEL)}`;
    let preferred = '';
    try { preferred = fs.readFileSync(prefFile, 'utf8').trim(); } catch { /* not chosen yet */ }
    if (preferred === 'bundled' && fs.existsSync(BUNDLED_MODEL)) return 'bundled';
    if (preferred && /^ggml-.*\.bin$/.test(preferred) && fs.existsSync(path.join(modelsDir, preferred))) return preferred;
    let first = '';
    try { first = fs.readdirSync(modelsDir).filter((f) => /^ggml-.*\.bin$/.test(f)).sort()[0] || ''; } catch { /* no folder */ }
    return first || (fs.existsSync(BUNDLED_MODEL) ? 'bundled' : '');
  }

  function asrState() {
    const active = asrActiveId();
    const models = ASR_MODELS.map((entry) => {
      const file = path.join(modelsDir, entry.id);
      let installed = entry.id === 'bundled' ? fs.existsSync(BUNDLED_MODEL) : fs.existsSync(file);
      let installedBytes = 0;
      if (installed) { try { installedBytes = fs.statSync(entry.id === 'bundled' ? BUNDLED_MODEL : file).size; } catch { /* ignore */ } }
      let partialBytes = 0;
      if (!installed && entry.url) { try { partialBytes = fs.statSync(`${file}.part`).size; } catch { /* no partial */ } }
      const dl = downloads.get(entry.id);
      return {
        id: entry.id, name: entry.name, desc: entry.desc, size: entry.size, url: entry.url,
        speed: entry.speed || '', lang: entry.lang || '', badge: entry.badge || '',
        installed, installedBytes, partialBytes,
        downloading: dl ? { received: dl.received, total: dl.total, speed: dl.speed } : null,
        active: active === entry.id, bundled: entry.id === 'bundled',
      };
    });
    try {
      for (const file of fs.readdirSync(modelsDir)) {
        if (!/^ggml-.*\.bin$/.test(file) || ASR_MODELS.some((m) => m.id === file)) continue;
        const stat = fs.statSync(path.join(modelsDir, file));
        models.push({
          id: file, name: file.replace(/^ggml-/, '').replace(/\.bin$/, ''),
          desc: 'Model file in Shy’s data folder', size: `${Math.round(stat.size / 1024 ** 2)} MB`, speed: 'Custom', lang: 'Custom', badge: '', url: '',
          installed: true, installedBytes: stat.size, partialBytes: 0, downloading: null,
          active: active === file, bundled: false,
        });
      }
    } catch { /* no models folder yet */ }
    return { active, models: models.filter(m=>!m.bundled || m.installed), cliReady: fs.existsSync(WHISPER_CLI), modelsDir };
  }

  async function downloadAsrModel(entry, onProgress) {
    fs.mkdirSync(modelsDir, { recursive: true });
    const target = path.join(modelsDir, entry.id);
    const part = `${target}.part`;
    let existing = 0;
    try { existing = (await fs.promises.stat(part)).size; } catch { /* fresh download */ }
    let response;
    if (existing > 0) {
      response = await fetch(entry.url, { redirect: 'follow', headers: { Range: `bytes=${existing}-` }, signal: AbortSignal.timeout(45 * 60 * 1000) });
      if (response.status === 416) { // stale/complete part; start over
        response = await fetch(entry.url, { redirect: 'follow', signal: AbortSignal.timeout(45 * 60 * 1000) });
        existing = 0;
      } else if (response.status !== 206) {
        existing = 0; // server ignored Range; this response is the whole file
      }
    } else {
      response = await fetch(entry.url, { redirect: 'follow', signal: AbortSignal.timeout(45 * 60 * 1000) });
    }
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status} while downloading ${entry.id}`);
    const length = Number(response.headers.get('content-length')) || 0;
    const total = existing > 0 && response.status === 206 ? existing + length : length;
    const handle = await fs.promises.open(part, existing > 0 && response.status === 206 ? 'a' : 'w');
    let received = existing > 0 && response.status === 206 ? existing : 0;
    let last = 0;
    onProgress({ received, total });
    try {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        await handle.write(value);
        received += value.length;
        const now = Date.now();
        if (now - last > 120) { last = now; onProgress({ received, total }); }
      }
    } catch (error) {
      await handle.close().catch(() => {});
      throw error; // keep the .part file so the next attempt resumes
    }
    await handle.close();
    await fs.promises.rename(part, target);
    onProgress({ received, total });
  }

  function runWhisper(modelPath, wavFile = SAMPLE_WAV, language = 'en') {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      execFile(WHISPER_CLI,
        ['-m', modelPath, '-f', wavFile, '-nt', '-np', '-sns', '-l', language, '-ng', '-t', '4'],
        { cwd: path.dirname(WHISPER_CLI), timeout: 120_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error) return reject(new Error(String(stderr || error.message).slice(-300).trim()));
          const text = String(stdout).replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
          resolve({ ok: true, text, ms: Date.now() - started });
        });
    });
  }

  ipcMain.handle('provider-settings:read', (event) => {
    if (!authorized(event)) return {};
    const profile = savedProfile();
    const prefs = hooks.getPrefs?.() ?? {};
    let opensky = {};
    try { opensky = JSON.parse(fs.readFileSync(OPENSKY_CONFIG, 'utf8')); } catch { /* first run */ }
    return {
      profile: profile ? { name: profile.name, url: profile.url, model: profile.model, hasKey: Boolean(profile.apiKey) } : null,
      agent: readAcpProfile(home) ?? null,
      provider: prefs.provider,
      fallbackProvider: prefs.fallbackProvider ?? 'none',
      localInstalled: hooks.localModels?.state().installed ?? false,
      diveVisionInstalled: hooks.diveVision?.state().installed ?? false,
      voice: { speak: prefs.speak === true, muted: prefs.muted === true },
      islandBackground: ISLAND_BACKGROUNDS.includes(prefs.islandBackground) ? prefs.islandBackground : 'solid',
      motion: motionSettings(prefs.motion),
      talkShortcut: hooks.getTalkShortcut?.() ?? 'CommandOrControl+Shift+Space',
      dataFolder: hooks.getDataFolder?.() ?? home,
      opensky: {
        max_steps: Number.isFinite(Number(opensky.max_steps)) ? Number(opensky.max_steps) : 30,
        mouse_speed: Number.isFinite(Number(opensky.mouse_speed)) ? Number(opensky.mouse_speed) : 0.15,
        settle_seconds: Number.isFinite(Number(opensky.settle_seconds)) ? Number(opensky.settle_seconds) : 1.5,
        approval: opensky.confirm_all_actions === true ? 'every' : opensky.shy_allow_all === true ? 'auto' : 'risky',
        mouse_interrupt: opensky.mouse_interrupt === true,
        grid: opensky.grid !== false,
      },
    };
  });
  ipcMain.handle('settings:talk-shortcut', (event, value) => authorized(event)
    ? hooks.setTalkShortcut?.(value) : { error: 'Settings are unavailable.' });
  ipcMain.handle('settings:data-folder', event => authorized(event)
    ? hooks.chooseDataFolder?.(window) : { error: 'Settings are unavailable.' });

  ipcMain.handle('settings:motion', (event, value) => {
    if (!authorized(event) || !value || typeof value !== 'object') return { error: 'Settings are unavailable.' };
    const motion = motionSettings(value);
    try {
      hooks.setMotion(motion);
      return { ok: true, motion };
    } catch {
      return { error: 'Could not save Shy’s animations.' };
    }
  });

  ipcMain.handle('settings:island-background', (event, value) => {
    if (!authorized(event) || !ISLAND_BACKGROUNDS.includes(value)) return { error: 'Choose an available island background.' };
    try {
      hooks.setPref?.('islandBackground', value);
      return { ok: true };
    } catch {
      return { error: 'Could not save the island background.' };
    }
  });

  ipcMain.handle('provider-settings:save', async (event, profile) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    try {
      saveCustomProvider(home, profile ?? {});
    } catch (error) {
      return { error: error.code ? 'Could not save to your Shy settings folder.' : error.message };
    }
    let activated = false;
    try { activated = profile?.desktopOnly === true || await activate('custom') !== false; } catch { /* profile is already saved */ }
    const stored = savedProfile();
    if (!activated) return { notice: 'Provider saved. Shy’s model service hasn’t picked it up yet.' };
    if (profile?.providerId === 'ollama' && stored) {
      const url = new URL(stored.url);
      if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
        try {
          const response = await fetch(endpoints(stored.url).models, { signal: AbortSignal.timeout(2500) });
          if (!response.ok) return { notice: `Provider saved. Ollama returned HTTP ${response.status} when listing models.` };
          const catalog = await response.json();
          if (Array.isArray(catalog?.data) && !catalog.data.some(entry => entry?.id === stored.model)) {
            return { notice: `Provider saved. Ollama doesn’t list ${stored.model}; choose an installed model.` };
          }
        } catch {
          return { notice: `Provider saved. Ollama isn’t responding at ${url.host}. Start Ollama to use it.` };
        }
      }
    }
    return {};
  });

  ipcMain.handle('settings:acp-agents', async (event, probe) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    const agents = await discoverAcpAgents(probe === true);
    return { agents: agents.filter(agent => agent.installed || ['opencode', 'command-code'].includes(agent.id) ||
      readAcpProfile(home)?.agentId === agent.id).map(({ id, name, available, version }) => ({ id, name, available, version })) };
  });
  ipcMain.handle('settings:acp-executable', async event => {
    if (!authorized(event)) return {};
    const result = await dialog.showOpenDialog(window, {
      title: 'Choose your ACP agent executable', properties: ['openFile'],
      ...(process.platform === 'win32' ? { filters: [{ name: 'Windows executables', extensions: ['exe', 'cmd', 'bat'] }] } : {}),
    });
    return { executable: result.canceled ? '' : result.filePaths[0] };
  });
  ipcMain.handle('settings:acp-models', async (event, request) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    try { return await acpListModels(home, request); }
    catch (error) { return { error: error.message }; }
  });
  ipcMain.handle('settings:acp-test', async (event, request) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    try {
      if (!request?.vision) return await acpTestPrompt(home, request);
      const colors = [['red', 0, 0, 255], ['green', 0, 255, 0], ['blue', 255, 0, 0]];
      const [expected, blue, green, red] = colors[Math.floor(Math.random() * colors.length)];
      const size = 128;
      const bytes = Buffer.alloc(size * size * 4).fill(Buffer.from([blue, green, red, 255]));
      const data = nativeImage.createFromBitmap(bytes, { width: size, height: size }).toPNG().toString('base64');
      return await acpTestPrompt(home, request, 90_000, { expected, image: { mimeType: 'image/png', data } });
    }
    catch (error) { return { error: error.message }; }
  });
  ipcMain.handle('settings:acp-save', async (event, request) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    try {
      const profile = saveAcpProfile(home, request);
      const active = request?.profileOnly !== true && await activate('acp') !== false;
      return { profile, active };
    } catch (error) {
      return { error: error.code ? 'Could not save the agent selection.' : error.message };
    }
  });

  ipcMain.handle('settings:brain-choices', async (event, input) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    const { primary, fallback } = input ?? {};
    const available = [hooks.getPrefs?.()?.provider];
    if (savedProfile()) available.push('custom');
    if (readAcpProfile(home)) available.push('acp');
    if (hooks.localModels?.state().installed) available.push('local');
    if (hooks.diveVision?.state().installed) available.push('dive');
    if (!available.includes(primary) || !['claude', 'gemini', 'local', 'custom', 'acp', 'dive'].includes(primary)
        || (primary === 'dive' && !hooks.diveVision?.state().installed)) return { error: 'Save or install the model before choosing it as your primary brain.' };
    if (fallback !== 'none' && (!['custom', 'acp', 'dive'].includes(fallback) || fallback === primary || !available.includes(fallback))) return { error: 'Choose a different saved brain as the fallback.' };
    try {
      return { active: await hooks.setBrainChoices(primary, fallback) };
    } catch {
      return { error: 'Could not save the brain choices.' };
    }
  });

  ipcMain.handle('settings:local-models', (event, install) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    if (install === true) void hooks.localModels.install();
    return hooks.localModels.state();
  });
  ipcMain.handle('settings:dive-vision', async (event, action) => {
    if (!authorized(event) || !hooks.diveVision) return { supported: false };
    const vision = hooks.diveVision;
    try {
      if (action === 'choose' && vision.state().supported) {
        const selected = await dialog.showOpenDialog(window, {
          title: 'Choose where Shy stores Dive Vision', properties: ['openDirectory', 'createDirectory'],
        });
        if (!selected.canceled) vision.choose(selected.filePaths[0]);
      }
      if (action === 'install') void vision.install();
      if (action === 'enable' || action === 'disable') vision.enable(action === 'enable');
      return vision.state();
    } catch (error) {
      return { ...vision.state(), error: error.message };
    }
  });

  ipcMain.handle('settings:models', async (event, request) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    try {
      const url = String(request?.url || '').trim();
      const providerId = String(request?.providerId || '').trim().toLowerCase();
      const saved = savedProfile();
      let key = String(request?.apiKey || '').trim();
      if (!key && saved?.apiKey && sameEndpoint(saved.url, url)) key = saved.apiKey;
      const ends = endpoints(url);
      if (providerId === 'gemini-live') return { models: geminiLiveModels };
      const headers = { Accept: 'application/json', ...authHeaders(providerId, key) };
      delete headers['Content-Type'];
      const res = await fetch(ends.models, { headers, signal: AbortSignal.timeout(20000) });
      const text = await res.text();
      if (!res.ok) return { error: `HTTP ${res.status}: ${text.slice(0, 200)}` };
      let data;
      try { data = JSON.parse(text); } catch { return { error: 'The endpoint did not return a JSON model list.' }; }
      const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
      const ids = list.map((m) => String(m.id || m.name || '')).filter(Boolean);
      return { models: [...new Set(ids)].slice(0, 400) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('settings:test-model', async (event, request) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    try {
      const url = String(request?.url || '').trim();
      const model = String(request?.model || '').trim();
      if (!model) return { error: 'Enter a model ID first.' };
      const providerId = String(request?.providerId || '').trim().toLowerCase();
      const saved = savedProfile();
      let key = String(request?.apiKey || '').trim();
      if (!key && saved?.apiKey && sameEndpoint(saved.url, url)) key = saved.apiKey;
      const ends = endpoints(url);
      const started = Date.now();
      if (isGeminiLive(url, model)) {
        const reply = await geminiLiveReply(key, model, 'Reply with one word only.', 'Say OK.');
        return { ok: true, ms: Date.now() - started, reply };
      }
      const res = await fetch(ends.chat, {
        method: 'POST',
        headers: authHeaders(providerId, key),
        body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply with the single word: OK' }], max_tokens: 32, stream: false }),
        signal: AbortSignal.timeout(45000),
      });
      const text = await res.text();
      if (!res.ok) return { error: `HTTP ${res.status}: ${text.slice(0, 220)}` };
      let data;
      try { data = JSON.parse(text); } catch { return { error: 'The endpoint did not return JSON.' }; }
      const message = data?.choices?.[0]?.message;
      let reply = typeof message?.content === 'string' ? message.content : '';
      if (Array.isArray(message?.content)) reply = message.content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join(' ');
      return { ok: true, ms: Date.now() - started, reply: reply.trim().slice(0, 200) || '(empty reply)' };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('settings:voice-set', (event, patch) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    if (patch && typeof patch === 'object') {
      if ('speak' in patch) hooks.setPref?.('speak', Boolean(patch.speak));
      if ('muted' in patch) hooks.setPref?.('muted', Boolean(patch.muted));
    }
    return { ok: true };
  });

  // Voice input settings shared with the island (enable/disable the mic, wait after you stop speaking).
  ipcMain.handle('settings:cursor-get', event => authorized(event)
    ? { ...readCursorSettings(home), defaultSize: DEFAULT_CURSOR_SIZE }
    : { error: 'Settings are unavailable.' });
  ipcMain.on('settings:cursor-preview', (event, size) => {
    if (authorized(event) && Number.isFinite(size)) hooks.previewCursorSize?.(cursorSize(size));
  });
  ipcMain.handle('settings:cursor-save', (event, patch) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    if (!patch || typeof patch !== 'object') return { error: 'No cursor setting to save.' };
    try {
      const stored = storedCursorSettings(home);
      const enabled = typeof patch.enabled === 'boolean' ? patch.enabled : stored.enabled !== false;
      const size = cursorSize(patch.size ?? stored.size);
      const clickEffect = typeof patch.clickEffect === 'boolean' ? patch.clickEffect : stored.clickEffect === true;
      const file = cursorFile(home);
      fs.mkdirSync(home, { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...stored, enabled, size, clickEffect }, null, 2), 'utf8');
      fs.renameSync(`${file}.tmp`, file);
      if (typeof patch.enabled === 'boolean') hooks.setCursorEnabled?.(enabled);
      if (typeof patch.clickEffect === 'boolean') hooks.setClickEffect?.(clickEffect);
      if (patch.size !== undefined) hooks.setCursorSize?.(size);
      return { ok: true, enabled, size };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('settings:voice-config-get', event => authorized(event) ? { ...readVoiceSettings(home), voices: voiceCatalog } : { error: 'Settings are unavailable.' });
  ipcMain.handle('settings:voice-config-save', (event, patch) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    try {
      const config = readVoiceSettings(home);
      if (patch && typeof patch === 'object') {
        if ('enabled' in patch) config.enabled = Boolean(patch.enabled);
        if (typeof patch.allowPlaybackCommands === 'boolean') config.allowPlaybackCommands = patch.allowPlaybackCommands;
        if (typeof patch.requireWakeWord === 'boolean') config.requireWakeWord = patch.requireWakeWord;
        if (INPUT_LANGUAGES.includes(patch.inputLanguage)) config.inputLanguage = patch.inputLanguage;
        if (REPLY_LANGUAGES.includes(patch.replyLanguage)) config.replyLanguage = patch.replyLanguage;
        if (SPEAKING_VOICES.includes(patch.speakingVoice)) config.speakingVoice = patch.speakingVoice;
        if (Number.isFinite(Number(patch.waitMs))) config.waitMs = Math.min(6000, Math.max(400, Math.round(Number(patch.waitMs))));
        if ('micLabel' in patch) config.micLabel = typeof patch.micLabel === 'string' ? patch.micLabel.slice(0, 300) : '';
      }
      saveVoiceSettings(home,config);
      return { ok: true, config };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle('settings:voice-test', async event => {
    if (!authorized(event)) return { error:'Settings are unavailable.' };
    const { replyLanguage, speakingVoice } = readVoiceSettings(home);
    const { locale } = speechPlan(replyLanguage,speakingVoice,'');
    const text = locale === 'ur-PK' ? 'السلام علیکم، میں شائی ہوں۔ بتائیں، کیا مدد چاہیے؟'
      : locale === 'hi-IN' ? 'नमस्ते, मैं शाई हूँ। बताइए, क्या मदद चाहिए?' : 'Hi, I’m Shy. How can I help?';
    try {
      const response = await fetch(`http://127.0.0.1:${process.env.BOB_PORT ?? '4848'}/speak`, {
        method:'POST', body:JSON.stringify({text,preview:true}), signal:AbortSignal.timeout(24000),
      });
      if (response.ok) return { audio: new Uint8Array(await response.arrayBuffer()), type:response.headers.get('content-type'), text, locale };
    } catch { /* offer the installed voice */ }
    return { text, locale };
  });

  ipcMain.handle('settings:opensky-save', (event, patch) => {
    if (!authorized(event)) return { error: 'Settings are unavailable.' };
    try {
      let config = {};
      if (fs.existsSync(OPENSKY_CONFIG)) config = JSON.parse(fs.readFileSync(OPENSKY_CONFIG, 'utf8'));
      if (patch && typeof patch === 'object') {
        if (Number.isFinite(Number(patch.max_steps))) config.max_steps = Math.min(60, Math.max(1, Math.round(Number(patch.max_steps))));
        if (Number.isFinite(Number(patch.mouse_speed))) config.mouse_speed = Math.min(2, Math.max(0, Number(patch.mouse_speed)));
        if (Number.isFinite(Number(patch.settle_seconds))) config.settle_seconds = Math.min(10, Math.max(0.2, Number(patch.settle_seconds)));
        if (!['every', 'risky', 'auto'].includes(patch.approval)) return { error: 'Choose when Shy should ask first.' };
        config.confirm_all_actions = patch.approval === 'every';
        config.shy_allow_all = patch.approval === 'auto';
        for (const key of ['mouse_interrupt', 'grid']) {
          if (key in patch) config[key] = Boolean(patch[key]);
        }
      }
      fs.mkdirSync(OPENSKY_HOME, { recursive: true });
      const temporary = `${OPENSKY_CONFIG}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
        fs.renameSync(temporary, OPENSKY_CONFIG);
      } finally { fs.rmSync(temporary, { force: true }); }
      return { ok: true };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });

  // ---- voice transcription (Whisper) model IPC ----
  ipcMain.handle('settings:asr-state', (event) => (authorized(event) ? asrState() : { models: [] }));
  ipcMain.handle('settings:asr-download', async (event, request) => {
    if (!authorized(event)) return { ok: false, error: 'Settings are unavailable.' };
    const id = String(request?.id || '').trim();
    const entry = ASR_MODELS.find((m) => m.id === id && m.url);
    if (!entry) return { ok: false, error: 'That model cannot be downloaded.' };
    if (downloads.has(id)) return { ok: false, error: 'That model is already downloading.' };
    const dl = { received: 0, total: 0, speed: 0, lastAt: Date.now(), lastRec: 0 };
    downloads.set(id, dl);
    try {
      let lastSent = 0;
      await downloadAsrModel(entry, (progress) => {
        const now = Date.now();
        const dt = (now - dl.lastAt) / 1000;
        if (dt >= 0.12) {
          const inst = Math.max(0, (progress.received - dl.lastRec) / dt);
          dl.speed = dl.speed ? dl.speed * 0.6 + inst * 0.4 : inst;
          dl.lastAt = now;
          dl.lastRec = progress.received;
        }
        dl.received = progress.received;
        dl.total = progress.total;
        if (now - lastSent > 140 || (progress.total > 0 && progress.received >= progress.total)) {
          lastSent = now;
          if (!event.sender.isDestroyed()) event.sender.send('settings:asr-progress', { id, received: progress.received, total: progress.total, speed: dl.speed });
        }
      });
      return { ok: true, state: asrState() };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      downloads.delete(id);
    }
  });
  ipcMain.handle('settings:asr-use', (event, request) => {
    if (!authorized(event)) return { ok: false, error: 'Settings are unavailable.' };
    const id = String(request?.id || '').trim();
    if (id !== 'bundled' && !/^ggml-.*\.bin$/.test(id)) return { ok: false, error: 'Unknown model.' };
    if (id !== 'bundled' && !fs.existsSync(path.join(modelsDir, id))) return { ok: false, error: 'Download that model first.' };
    try {
      fs.mkdirSync(home, { recursive: true });
      fs.writeFileSync(prefFile, `${id}\n`, 'utf8');
      return { ok: true, state: asrState() };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle('settings:asr-remove', (event, request) => {
    if (!authorized(event)) return { ok: false, error: 'Settings are unavailable.' };
    const id = String(request?.id || '').trim();
    if (id === 'bundled' || !/^ggml-.*\.bin$/.test(id)) return { ok: false, error: 'The built-in model cannot be removed.' };
    try {
      fs.rmSync(path.join(modelsDir, id), { force: true });
      let preferred = '';
      try { preferred = fs.readFileSync(prefFile, 'utf8').trim(); } catch { /* none */ }
      if (preferred === id) fs.rmSync(prefFile, { force: true });
      return { ok: true, state: asrState() };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle('settings:asr-test', async (event, request) => {
    if (!authorized(event)) return { ok: false, error: 'Settings are unavailable.' };
    const id = String(request?.id || '').trim();
    const modelPath = id === 'bundled' ? BUNDLED_MODEL : path.join(modelsDir, id);
    if (!fs.existsSync(WHISPER_CLI)) return { ok: false, error: whisperMissing };
    if (!fs.existsSync(modelPath)) return { ok: false, error: 'Download that model first.' };
    if (!fs.existsSync(SAMPLE_WAV)) return { ok: false, error: 'The test audio sample is missing.' };
    try { return await runWhisper(modelPath); } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  });
  // "Test transcription by speaking": the settings page records a short WAV clip in the microphone and sends
  // it here; the active Whisper model transcribes it and the transcript comes back to the page.
  ipcMain.handle('settings:asr-transcribe', async (event, request) => {
    if (!authorized(event)) return { ok: false, error: 'Settings are unavailable.' };
    try {
      const raw = request?.wav;
      if (!raw) return { ok: false, error: 'No audio was recorded.' };
      const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
      if (bytes.length < 100 || bytes.length > 12 * 1024 * 1024) return { ok: false, error: 'The recording was empty or too long.' };
      const requested = String(request?.id || '').trim();
      const chosen = requested === 'bundled' || (requested && /^ggml-.*\.bin$/.test(requested) && fs.existsSync(path.join(modelsDir, requested)))
        ? requested : asrActiveId();
      const id = chosen;
      const modelPath = id === 'bundled' ? BUNDLED_MODEL : path.join(modelsDir, id);
      if (!fs.existsSync(modelPath)) return { ok: false, error: 'Download the active transcription model first.' };
      if (!fs.existsSync(WHISPER_CLI)) return { ok: false, error: whisperMissing };
      const tmp = path.join(os.tmpdir(), `bob-whisper-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`);
      fs.writeFileSync(tmp, bytes,{mode:0o600,flag:'wx'});
      const language = /\.en[.-]/.test(path.basename(modelPath)) || id === 'bundled' ? 'en' : 'auto';
      try {
        const result = await runWhisper(modelPath, tmp, language);
        return { ...result, model: id };
      } finally { fs.rmSync(tmp, { force: true }); }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle('settings:open-url', (event, url) => {
    if (!authorized(event)) return;
    if (url === 'https://console.groq.com/keys') return shell.openExternal(url);
    if (/^https:\/\/(ollama\.com|aistudio\.google\.com|platform\.openai\.com|openrouter\.ai)\b/i.test(String(url || ''))) shell.openExternal(url);
  });

  const windowTheme = () => nativeTheme.shouldUseDarkColors
    ? { color: '#131315', symbolColor: '#f4f3f0', height: 36 }
    : { color: '#f3f3f1', symbolColor: '#232326', height: 36 };
  const windowIcon = () => hooks.windowIcon?.()
    ?? path.join(import.meta.dirname, '..', 'assets', 'icon', `shy-${nativeTheme.shouldUseDarkColors ? 'dark' : 'light'}.ico`);
  const refreshIcon = () => {
    if (hooks.applyWindowIcon) hooks.applyWindowIcon(window);
    else window.setIcon(windowIcon());
  };
  nativeTheme.on('updated', () => {
    if (!window || window.isDestroyed() || process.platform !== 'win32') return;
    window.setTitleBarOverlay(windowTheme());
    refreshIcon();
  });
  return () => {
    if (window) { if (process.platform === 'win32') refreshIcon(); window.show(); window.focus(); return; }
    window = new BrowserWindow({
      width: 900, height: 690, minWidth: 760, minHeight: 540, title: 'Shy Settings', show: false,
      icon: windowIcon(),
      backgroundColor: windowTheme().color, autoHideMenuBar: true,
      ...(process.platform === 'win32' ? {
        titleBarStyle: 'hidden',
        titleBarOverlay: windowTheme(),
      } : {}),
      webPreferences: { preload: path.join(import.meta.dirname, 'settings-preload.cjs'), sandbox: true },
    });
    if (process.platform === 'win32') refreshIcon();
    window.once('ready-to-show', () => window?.show());
    window.on('closed', () => { window = undefined; hooks.previewCursorSize?.(); });
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.loadFile(html);
  };
}
