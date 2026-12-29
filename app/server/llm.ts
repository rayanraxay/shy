// Which model thinks for Bob: Claude (default), Gemini, or a local model (Ollama, LM Studio, llama.cpp…).
// Claude goes through its own SDK in each caller; Gemini and local models both speak the OpenAI chat format,
// so this one small adapter covers them. With a local model nothing he hears or sees leaves this Mac.
import fs from 'node:fs';
import path from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { env, HOME, loadEnv } from './env.ts';   // first, so BOB_PROVIDER in ~/.bob/.env counts
import { customEndpoint, readCustomProvider, type CustomProvider } from './custom-provider.ts';
import { readAcpProfile } from './acp-agent.ts';
import { geminiLiveReply, isGeminiLive } from './gemini-live.ts';
import { requestDiveVision } from './dive-vision.ts';

export type Provider = 'claude' | 'gemini' | 'local' | 'custom' | 'acp' | 'dive';
export function installedLocalEndpoint(home = HOME): CustomProvider | undefined {
  if (!fs.existsSync(path.join(home, 'local-provider.json'))) return;
  return { name: 'Qwen3-VL 2B', url: 'http://127.0.0.1:11435/v1', model: 'qwen3-vl:2b', apiKey: '' };
}
interface Brain { provider?: Provider; gemini?: { fast?: string; strong?: string }; local?: { url?: string; fast?: string; strong?: string } }

const cfg = (JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8')) as { brain?: Brain }).brain ?? {};
export function localTextModel() {
  if (current === 'local' && installedLocalEndpoint()) return installedLocalEndpoint();
  const base = process.env.BOB_LOCAL_URL ?? cfg.local?.url ?? 'http://localhost:11434/v1/';
  const selected = current === 'custom' ? readCustomProvider(HOME) : undefined;
  const isLocal = (url: string) => ['localhost', '127.0.0.1', '[::1]'].includes(URL.parse(url)?.hostname ?? '');
  if (selected && isLocal(selected.url)) return selected;
  if (isLocal(base)) return { url: base, model: cfg.local?.fast ?? 'qwen3-vl:8b-instruct', apiKey: env('LOCAL_API_KEY') ?? '' };
}
let current: Provider = (process.env.BOB_PROVIDER as Provider) || cfg.provider || 'claude';

export const provider = () => current;
let fallback: 'none' | 'custom' | 'acp' | 'dive' = 'none';
export const fallbackProvider = () => fallback;
export function setFallback(value: unknown) {
  if (value === 'none' || value === 'custom' || value === 'acp' || (value === 'dive' && process.platform === 'win32')) fallback = value;
}
/** The tray's Thinks with menu (POST /model). */
export function setProvider(p: string) {
  if (p === 'claude' || p === 'gemini' || p === 'local' || p === 'custom' || (p === 'acp' && readAcpProfile(HOME))) current = p;
  if (p === 'dive' && process.platform === 'win32') current = p;
  return current;
}

/** fast: chat, dictation, the risk check and his hands' first try. strong: his hands when the fast one stalls. */
export function models(): { fast: string; strong: string } {
  if (current === 'dive') return { fast: 'dive-vision-0.8b', strong: 'dive-vision-0.8b' };
  if (current === 'local' && installedLocalEndpoint()) return { fast: 'qwen3-vl:2b', strong: 'qwen3-vl:2b' };
  if (current === 'custom' || current === 'acp') {
    const model = readCustomProvider(HOME)?.model;
    if (!model) throw new LLMError('Set up your custom endpoint in Settings first.');
    return { fast: model, strong: model };
  }
  if (current === 'gemini') return { fast: cfg.gemini?.fast ?? 'gemini-flash-latest', strong: cfg.gemini?.strong ?? 'gemini-pro-latest' };
  // Local: the instruct build answers directly; the plain qwen3-vl thinks first (20–80 s for a sentence).
  if (current === 'local') { const m = cfg.local?.fast ?? 'qwen3-vl:8b-instruct'; return { fast: m, strong: cfg.local?.strong ?? m }; }
  return { fast: process.env.BOB_HANDS_MODEL ?? 'claude-haiku-5-5', strong: 'claude-sonnet-5-5' };
}

export const NAME: Record<Provider, string> = { claude: 'Claude', gemini: 'Gemini', local: 'your local model', custom: 'your custom endpoint', acp: 'your installed agent', dive: 'Dive Vision' };

/** A failure worth saying out loud, in one sentence for the bubble. */
export class LLMError extends Error {}

type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export type Msg =
  | { role: 'system' | 'user'; content: string | Part[] }
  | { role: 'assistant'; content: string | null; tool_calls?: Call[] }
  | { role: 'tool'; tool_call_id: string; content: string };
interface Call { id: string; type: 'function'; function: { name: string; arguments: string } }
export interface Tool { type: 'function'; function: { name: string; description: string; parameters: object } }
export interface Reply { text: string; calls: { id: string; name: string; input: Record<string, unknown> }[]; message: Msg }

/** Claude's tool definitions as plain function tools. Gemini's older schema reader rejects additionalProperties. */
const loose = (s: unknown): unknown => (Array.isArray(s) ? s.map(loose) : s && typeof s === 'object'
  ? Object.fromEntries(Object.entries(s).filter(([k]) => k !== 'additionalProperties').map(([k, v]) => [k, loose(v)])) : s);
export const asTools = (tools: Anthropic.Tool[]): Tool[] =>
  tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description ?? '', parameters: loose(t.input_schema) as object } }));

/** Claude-style text and image blocks as chat-format parts. */
export const asParts = (blocks: Anthropic.ContentBlockParam[]): Part[] => blocks.flatMap((b): Part[] => {
  if (b.type === 'text') return [{ type: 'text', text: b.text }];
  if (b.type === 'image' && b.source.type === 'base64') return [{ type: 'image_url', image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } }];
  return [];
});

/** One chat completion from Gemini or the local model. json: reply as a JSON object. */
export async function complete(req: { model?: string; system: string; messages: Msg[]; tools?: Tool[]; json?: boolean; maxTokens?: number; signal?: AbortSignal; endpoint?: CustomProvider }): Promise<Reply> {
  loadEnv();
  const gemini = current === 'gemini';
  const useCustom = Boolean(req.endpoint) || current === 'custom' || current === 'acp';
  const custom = req.endpoint ?? (current === 'dive' ? await requestDiveVision(req.signal ?? AbortSignal.timeout(35_000))
    : useCustom ? readCustomProvider(HOME) : current === 'local' ? installedLocalEndpoint() : undefined);
  if (useCustom && !custom) throw new LLMError('Choose an API provider in Settings → Models for this task.');
  const base = gemini ? 'https://generativelanguage.googleapis.com/v1beta/openai/' : (process.env.BOB_LOCAL_URL ?? cfg.local?.url ?? 'http://localhost:11434/v1/');
  const key = custom ? custom.apiKey : gemini ? env('GEMINI_API_KEY') ?? env('GOOGLE_API_KEY') : env('LOCAL_API_KEY') ?? 'local';
  if (!custom && gemini && !key) throw new LLMError('Add GEMINI_API_KEY using Shy’s tray menu → Add an API key.');
  const model = req.model ?? custom?.model ?? models().fast;
  if (custom && isGeminiLive(custom.url, model)) {
    if (req.tools?.length || req.json || req.messages.some(message => typeof message.content !== 'string' && message.content !== null)) {
      throw new LLMError('Gemini Live is available for conversation. Choose a vision model for this task.');
    }
    const text = await geminiLiveReply(key, model, req.system,
      req.messages.map(message => message.content).filter(Boolean).join('\n'), req.signal);
    return { text, calls: [], message: { role: 'assistant', content: text } };
  }
  let res: Response;
  try {
    res = await fetch(custom ? customEndpoint(custom.url) : new URL('chat/completions', base), {
      method: 'POST', signal: req.signal,
      ...(custom ? { redirect: 'error' } : {}),
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({
        model,
        max_tokens: req.maxTokens ?? 2000,
        messages: [{ role: 'system', content: req.system }, ...req.messages],
        ...(req.tools?.length ? { tools: req.tools } : {}),
        ...(req.json ? { response_format: { type: 'json_object' } } : {}),
        ...(custom ? { stream: false } : gemini ? {} : { reasoning_effort: 'none' }),
      }),
    });
  } catch (e) {
    if (req.signal?.aborted) throw e;
    if (custom) throw new LLMError("I couldn't reach your custom endpoint. Check the URL in Settings.");
    throw new LLMError(gemini ? "I can't reach Gemini right now." : `I can't reach your local model at ${base}. Is Ollama (or LM Studio) running?`);
  }
  if (!res.ok) {
    if (custom) {
      await res.body?.cancel();
      if (res.status === 401 || res.status === 403) throw new LLMError('The custom endpoint rejected the API key. Check it in Settings.');
      if (res.status === 404) throw new LLMError('The custom endpoint could not find that URL or model. Check both in Settings.');
    } else {
      const detail = (await res.text()).slice(0, 300);
      console.error(`[bob] ${current} said ${res.status}: ${detail}`);
      if (res.status === 401 || res.status === 403) throw new LLMError('My Gemini key was rejected. Check GEMINI_API_KEY.');
      if (res.status === 404 && !gemini) throw new LLMError(`Your local model doesn't have ${model}. Run: ollama pull ${model}`);
    }
    if (res.status === 429) throw new LLMError("I'm rate-limited. Try me again in a minute.");
    throw new LLMError(`Something broke on ${NAME[current]}'s side (${res.status}).`);
  }
  const data = await res.json().catch(() => undefined) as { choices?: { message?: { content: string | null; tool_calls?: Call[] } }[] } | undefined;
  const message = data?.choices?.[0]?.message;
  if (!message) throw new LLMError(`The reply from ${NAME[current]} did not use the chat completions format.`);
  const calls = (message.tool_calls ?? []).map((c, i) => {
    let input: Record<string, unknown> = {};
    try { input = JSON.parse(c.function.arguments || '{}'); } catch { /* a broken call: perform() reports it */ }
    return { id: c.id || `call${i}`, name: c.function.name, input };
  });
  return { text: (message.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(), calls, message: { role: 'assistant', content: message.content, tool_calls: message.tool_calls } };
}
