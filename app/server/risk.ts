// The risk check: every action his hands take passes through here before it runs, so asking first never
// depends on the model remembering to. Rules first (instant, no model); a quick yes/no from Haiku only for
// the one case rules can't judge: pressing Return, which sends a chat message but only confirms a search.
// ponytail: an unnamed button clicked by pixel passes; naming it needs the screenshot, i.e. a vision call.
import type Anthropic from '@anthropic-ai/sdk';
import { complete, models, provider } from './llm.ts';

/** What an action lands on: from the element list, a hit test at a click, or the focused element. */
export interface Target { role?: string; subrole?: string; name?: string; value?: string }
export type Verdict = { allow: true } | { ask: string } | { refuse: string } | { decide: string };

const RISKY = new RegExp('\\b(' + [
  'send', 'post', 'publish', 'tweet', 'reply', 'forward', 'delete', 'remove', 'erase', 'trash', 'discard', 'empty',
  'pay', 'buy', 'purchase', 'order', 'checkout', 'check out', 'donate', 'subscribe', 'unsubscribe', 'transfer',
  'withdraw', 'submit', 'sign in', 'sign up', 'log ?in', 'accept', 'agree', 'allow', 'approve', 'grant', 'install',
  'uninstall', 'share', 'invite', 'book', 'reserve', 'merge', 'deploy', 'overwrite', 'replace', 'reset', 'revoke',
].join('|') + ')\\b', 'i');
const SECRET = /pass(word|code|phrase)|\bpin\b|cvv|cvc|card ?number|security code|one[- ]time|\botp\b|2fa|verification code|api key|secret/i;
const DANGER_KEYS: Record<string, string> = {
  'cmd+q': 'quits the app', 'cmd+delete': 'moves it to the Trash', 'cmd+shift+delete': 'empties the Trash',
  'cmd+alt+delete': 'deletes it right away',
};

/** "super+BackSpace" → "cmd+delete": one spelling per key, modifiers in a fixed order. */
export function normKey(combo: string): string {
  const alias: Record<string, string> = {
    super: 'cmd', command: 'cmd', meta: 'cmd', win: 'cmd', control: 'ctrl', option: 'alt',
    backspace: 'delete', forwarddelete: 'delete', kpenter: 'return', enter: 'return',   // underscores are gone by lookup: KP_Enter → kpenter
  };
  const order = ['cmd', 'ctrl', 'alt', 'shift'];
  const parts = combo.toLowerCase().replace(/_/g, '').split('+').map((p) => alias[p] ?? p);
  const mods = order.filter((m) => parts.includes(m));
  return [...mods, ...parts.filter((p) => !order.includes(p))].join('+');
}

const what = (t?: Target) => (t?.name ? `"${t.name}"` : 'that');
const secret = (t?: Target) => t?.subrole === 'AXSecureTextField' || SECRET.test(t?.name ?? '');
// Return in a search or address field only finds things: no need for the 1–2 s quick check.
const search = (t?: Target) => t?.subrole === 'AXSearchField' || /^(search|find|filter|address|url)\b|\bsearch\b/i.test(t?.name ?? '');

/** The instant part: allow, ask you, refuse, or hand a description to decide(). */
export function check(name: string, input: Record<string, any>, target?: Target): Verdict {
  switch (name) {
    case 'type':
    case 'type_into':
      if (secret(target)) return { refuse: 'That looks like a password or code field, so you need to type that yourself.' };
      if (/[\r\n]/.test(input.text ?? '')) return { decide: `type ${JSON.stringify(input.text)} (which presses Return) into ${what(target)}` };
      return { allow: true };
    case 'key':
    case 'hold_key': {
      const k = normKey(String(input.text ?? ''));
      if (DANGER_KEYS[k]) return { ask: `Press ${input.text}? It ${DANGER_KEYS[k]}.` };
      if (/(^|\+)return$/.test(k) && k !== 'shift+return' && !(k === 'return' && search(target))) {
        return { decide: `press ${input.text} in ${what(target)}` };
      }
      return { allow: true };
    }
    case 'left_click':
    case 'double_click':
    case 'triple_click':
    case 'press_element':
      if (target?.name && RISKY.test(target.name)) return { ask: `Click ${what(target)}?` };
      return { allow: true };
    default:   // looking, scrolling, moving, waiting, opening, right-click menus
      return { allow: true };
  }
}

const DECIDE_SYSTEM = `You check one action an assistant is about to take on the user's Mac, before it happens.
consequential: true when it would send, post, submit, delete, buy, pay, book, accept terms or change settings, i.e. something hard to undo or that other people would see. Searching, filtering, navigating, opening, or confirming a field that only finds things is not.
question: when consequential, one short line asking the user to allow it, such as "Send the message to Ana?"; otherwise "".`;

/** The quick yes/no: text only (no screenshot), small and fast. Any failure counts as "ask". */
export async function decide(client: () => Anthropic, action: string, context: string, signal: AbortSignal):
  Promise<{ consequential: boolean; question: string }> {
  const fallback = { consequential: true, question: `Go ahead and ${action}?` };
  try {
    if (provider() !== 'claude') {   // Gemini or the local model: a JSON object, checked here
      const r = await complete({ system: `${DECIDE_SYSTEM}\nReply with only a JSON object: {"consequential": true|false, "question": "..."}`,
        messages: [{ role: 'user', content: `Action: ${action}\n\n${context}` }], json: true, maxTokens: 300, signal });
      const out = JSON.parse(r.text.replace(/^```(?:json)?|```$/g, '').trim());
      if (out.consequential === false) return { consequential: false, question: '' };
      return { consequential: true, question: typeof out.question === 'string' && out.question ? out.question : fallback.question };
    }
    const r = await client().messages.create({
      model: models().fast, max_tokens: 200, system: DECIDE_SYSTEM,
      output_config: {
        effort: 'low',
        format: {
          type: 'json_schema',
          schema: {
            type: 'object', additionalProperties: false, required: ['consequential', 'question'],
            properties: { consequential: { type: 'boolean' }, question: { type: 'string' } },
          },
        },
      },
      messages: [{ role: 'user', content: `Action: ${action}\n\n${context}` }],
    }, { signal });
    const text = r.content.find((b) => b.type === 'text');
    const out = JSON.parse(text?.type === 'text' ? text.text : '');
    return out.consequential ? { consequential: true, question: out.question || fallback.question } : out;
  } catch (e) {
    if (signal.aborted) throw e;
    return fallback;
  }
}
