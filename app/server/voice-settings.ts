import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const voiceCatalog: { id: string; locale: string; gender: string }[] =
  JSON.parse(fs.readFileSync(new URL('./voice-catalog.json', import.meta.url), 'utf8'));
export const voiceLocales = [...new Set(voiceCatalog.map(voice => voice.locale))];
export const REPLY_LANGUAGES = ['auto', 'english', 'roman-urdu', 'urdu', 'hindi', ...voiceLocales];
export const INPUT_LANGUAGES = ['', 'ur', 'en', 'hi'];
export const SPEAKING_VOICES = ['auto', ...voiceCatalog.map(voice => voice.id)];
type ReplyLanguage = string;
type SpeakingVoice = string;

const femaleVoices = new Set(voiceCatalog.filter(voice => voice.gender === 'Female').map(voice => voice.id));
const genderInstruction = (voice: SpeakingVoice) => femaleVoices.has(voice) ? ' Use feminine grammar for yourself.' : ' Use masculine grammar for yourself.';

export function replyLanguageInstruction(language: ReplyLanguage, voice: SpeakingVoice = 'auto') {
  if (language === 'auto') return 'Reply in the language and script the user is using or explicitly requests. Use English when their preference is unclear. Preserve Roman Urdu as Roman Urdu.' + genderInstruction(voice);
  if (language === 'roman-urdu') return 'Write assistant replies in natural Pakistani Roman Urdu using Latin letters only, not Devanagari or Urdu script.' + genderInstruction(voice);
  if (language === 'urdu') return 'Write assistant replies in Pakistani Urdu using Urdu script, not Hindi or Devanagari.' + genderInstruction(voice);
  if (language === 'hindi') return 'Write assistant replies in Hindi using Devanagari.' + genderInstruction(voice);
  if (voiceLocales.includes(language)) return `Write assistant replies in ${new Intl.DisplayNames(['en'], { type: 'language' }).of(language)}.` + genderInstruction(voice);
  return 'Write assistant replies in English, even when the user speaks Urdu, Roman Urdu, or Hindi.';
}

export function looksLikeRomanUrdu(text: string) {
  if (/\p{Script=Arabic}|\p{Script=Devanagari}/u.test(text)) return false;
  if (/\b(?:assalam(?:u alaikum)?|shukriya|aap (?:ka|ki|ko|kaise|kaisi|chahein)|theek hai|kya hai|kar sakt[ai] (?:h[aoe]i?n?|hoon))\b/i.test(text)) return true;
  const markers = text.toLowerCase().match(/\b(?:nahi+n?|nahin|maine|mein|aap|taake|lekin|aur|wala|wali|waale|kiya|kijiye|sakte|sak(te|ti)|hain|hoon|hai|mujhe|aapko|yeh|isko|dekhein|dekhen)\b/g) ?? [];
  return new Set(markers).size >= 3;
}

export function speechPlan(language: ReplyLanguage, voice: SpeakingVoice, text: string, detected?: string) {
  const hasUrduScript = /\p{Script=Arabic}/u.test(text);
  const hasHindiScript = /\p{Script=Devanagari}/u.test(text);
  const romanUrdu = looksLikeRomanUrdu(text);
  const fixed = voiceCatalog.find(entry => entry.id === voice);
  const locale = fixed?.locale ?? (language === 'auto' && romanUrdu ? 'ur-PK' : undefined)
    ?? (voiceLocales.includes(language) ? language : undefined)
    ?? (voiceLocales.includes(detected ?? '') ? detected : undefined)
    ?? (language === 'hindi' || hasHindiScript ? 'hi-IN'
      : ['urdu','roman-urdu'].includes(language) || hasUrduScript || romanUrdu ? 'ur-PK' : 'en-US');
  const female = femaleVoices.has(voice);
  const regional = voiceCatalog.filter(entry => entry.locale === locale);
  const selected = fixed?.id ?? (locale === 'hi-IN' ? (female ? 'hi-IN-SwaraNeural' : 'hi-IN-MadhurNeural')
    : locale === 'ur-PK' ? (female ? 'ur-PK-UzmaNeural' : 'ur-PK-AsadNeural')
    : locale === 'en-US' ? (female ? 'en-US-AriaNeural' : 'en-US-GuyNeural')
    : (regional.find(entry => entry.gender === 'Male') ?? regional[0])?.id ?? 'en-US-GuyNeural');
  const pronunciationScript = locale === 'hi-IN' && !hasHindiScript ? 'Devanagari'
    : locale === 'ur-PK' && !hasUrduScript ? 'Urdu script' : undefined;
  return { voice: selected, locale, pronunciationScript };
}

export function requestedVoice(input: string, current: ReplyLanguage) {
  const text = input.trim().toLowerCase().replace(/[.!?۔؟]+$/u,'');
  const named = /\b(?:uzma|asad|usman|osman|madhur|swara|guy|aria|sonia)\b|(?:عظمیٰ|عظمی|اسد|عثمان)/iu.exec(text)?.[0];
  const female = /\b(?:female|woman|girl|ladki|larki)\b|(?:لڑکی|عورت|लड़की|महिला)/iu.test(text);
  const male = /\b(?:male|man|boy|ladka|larka)\b|(?:لڑکا|مرد|लड़का|पुरुष)/iu.test(text);
  const language: ReplyLanguage | undefined = /\broman urdu\b/i.test(text) ? 'roman-urdu'
    : /\b(?:urdu)\b|اردو/iu.test(text) ? 'urdu' : /\bhindi\b|हिंदी|हिन्दी|ہندی/iu.test(text) ? 'hindi'
    : /\benglish\b|انگریزی/iu.test(text) ? 'english' : undefined;
  if (/\b(?:don't|do not|never|mat|nahi|nahin)\b|(?:مت|نہیں)/iu.test(text)) return;
  if (!named && !female && !male) {
    if (/^(?:please\s+)?(?:use|switch to|reset to) (?:your |the )?(?:default|automatic|auto) voice$/i.test(text)) return { voice:'auto' as const };
    return;
  }
  const voiceContext = /\b(?:voice|awaaz|awaz)\b|آواز|आवाज़|आवाज/iu.test(text)
    || /^(?:please\s+)?(?:switch to|use|speak as|talk as|talk like)\b/i.test(text)
    || /^(?:i want to talk (?:with|to) (?:a |the )?(?:girl|boy|woman|man)|(?:you(?:'re| are)?|be) (?:a )?(?:girl|boy|woman|man))(?:\s|$)/i.test(text)
    || /^(?:mujhe|main)\b.*\b(?:baat|bolo)\b/i.test(text);
  if (!voiceContext || (female && male && !named)) return;
  const voices: Record<string,SpeakingVoice> = {
    uzma:'ur-PK-UzmaNeural', 'عظمیٰ':'ur-PK-UzmaNeural', عظمی:'ur-PK-UzmaNeural',
    asad:'ur-PK-AsadNeural', usman:'ur-PK-AsadNeural', osman:'ur-PK-AsadNeural', اسد:'ur-PK-AsadNeural', عثمان:'ur-PK-AsadNeural',
    swara:'hi-IN-SwaraNeural', madhur:'hi-IN-MadhurNeural', aria:'en-US-AriaNeural', guy:'en-US-GuyNeural', sonia:'en-GB-SoniaNeural',
  };
  const target = language ?? current;
  const voice: SpeakingVoice = named ? voices[named] : target === 'hindi' ? (female ? 'hi-IN-SwaraNeural' : 'hi-IN-MadhurNeural')
    : ['english','auto'].includes(target) ? (female ? 'en-US-AriaNeural' : 'en-US-GuyNeural')
    : (female ? 'ur-PK-UzmaNeural' : 'ur-PK-AsadNeural');
  if (!voice) return;
  return { voice, language };
}

export function readVoiceSettings(home: string) {
  const config = {
    enabled: true, waitMs: 1600, micLabel: '', allowPlaybackCommands: false,
    inputLanguage: '', replyLanguage: 'auto' as ReplyLanguage, speakingVoice: 'auto' as SpeakingVoice, requireWakeWord: false,
  };
  try {
    const stored = JSON.parse(fs.readFileSync(path.join(home, 'voice-settings.json'), 'utf8'));
    if (typeof stored.enabled === 'boolean') config.enabled = stored.enabled;
    if (Number.isFinite(Number(stored.waitMs))) config.waitMs = Math.min(6000, Math.max(400, Math.round(Number(stored.waitMs))));
    if (typeof stored.micLabel === 'string') config.micLabel = stored.micLabel.slice(0, 300);
    config.allowPlaybackCommands = stored.allowPlaybackCommands === true;
    config.requireWakeWord = stored.requireWakeWord === true;
    if (INPUT_LANGUAGES.includes(stored.inputLanguage)) config.inputLanguage = stored.inputLanguage;
    if (REPLY_LANGUAGES.includes(stored.replyLanguage)) config.replyLanguage = stored.replyLanguage;
    if (SPEAKING_VOICES.includes(stored.speakingVoice)) config.speakingVoice = stored.speakingVoice;
  } catch { /* defaults */ }
  return config;
}

export function saveVoiceSettings(home: string, config: ReturnType<typeof readVoiceSettings>) {
  const file = path.join(home, 'voice-settings.json');
  const temporary = `${file}.${randomUUID()}.tmp`;
  fs.mkdirSync(home, { recursive: true });
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force:true });
  }
}
