import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { HOME } from './env.ts';

const MAX_NOTES = 30;
const MAX_LENGTH = 600;
const memoryFile = (home: string) => path.join(home, 'memory.json');
export const inputLanguagePreference = 'When I give instructions in Urdu, Roman Urdu, or Hindi, use English for search queries and text you compose for app fields. Keep names, addresses, codes, quoted or dictated text, and any language I explicitly ask you to enter. This does not change the language of your reply.';
const screenLocationPreference = 'When I ask about something on screen, inspect it and show your concise answer on the overlay in open space if possible. For a button location, point it out with an arrow without clicking. If I explicitly ask to cover details on the screen, use a solid visual cover over that area only.';
export function asksForControlLocation(request: string) {
  return /(?:where (?:is|are|can i find|do i find)\b.{0,100}\b(?:button|control|menu|icon|field|tab)\b|where (?:is|are) (?:this|that)(?:\s+on (?:my|the) screen)?[?.!\s]*$|(?:button|menu|icon)\s+(?:kahan|kidhar)\b|(?:بٹن|مینو|آئیکن).{0,30}کہاں|(?:बटन|मेनू|आइकन).{0,30}कहाँ)/iu.test(request);
}
export function asksAboutScreen(request: string) {
  return asksForControlLocation(request) ||
    /^(?:(?:shy|please|can you|could you)[,\s]+)*(?:(?:what|which|why|is|are|does|how)\b.{0,120}\b(?:this|that|on (?:my|the) screen)\b|(?:look at|check|use) (?:my |the )?screen\b)/i.test(request);
}

export function asksForScreenCover(request: string) {
  return /\b(?:cover|mask|black out|block out|add (?:a )?(?:blocker|cover)|hide .{1,80} (?:on|in) (?:my |the )?screen)\b/i.test(request);
}

function readMemory(home: string): string[] {
  try {
    const notes: unknown = JSON.parse(fs.readFileSync(memoryFile(home), 'utf8'));
    if (!Array.isArray(notes) || notes.some(note => typeof note !== 'string' || note.length > MAX_LENGTH)) {
      throw new Error('Invalid memory file');
    }
    return notes;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

function saveMemory(home: string, notes: string[]) {
  fs.mkdirSync(home, { recursive: true });
  const temporary = path.join(home, `.memory-${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(notes, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, memoryFile(home));
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

export function memoryReply(input: string, lastReply = '', home = HOME) {
  const request = input.trim().replace(/^(?:(?:hey )?shy[,\s]+|please\s+|(?:can|could|would) you\s+)+/i, '');
  const list = /^(?:what do you remember(?: about me)?|(?:show|list|read) (?:my |your |saved )?memor(?:y|ies))[.!?]*$/i.test(request);
  const location = /^(?:where (?:is|do you) (?:your )?(?:save (?:your )?)?memor(?:y|ies)(?: saved)?|(?:show|tell me) (?:your )?memory (?:path|file|location))[.!?]*$/i.test(request);
  const clear = /^(?:clear (?:your |all )?(?:memory|memories)|forget (?:all (?:my |your )?memories|everything you remembered))[.!?]*$/i.test(request);
  const remove = /^(?:forget (?:memory|note)(?: number)?|remove memory)\s+#?(\d+)[.!?]*$/i.exec(request);
  const reference = /^(?:(?:save|store) (?:this|that)(?: in| to) (?:your )?memory|(?:remember|learn) (?:this|that))[.!?]*$/i.test(request);
  const explicit = /^(?:remember(?: this)?(?: that)?|learn this|(?:save|store) (?:this )?(?:in|to) (?:your )?memory)(?:\s*:\s*|\s+)([\s\S]+)$/i.exec(request);
  if (!list && !location && !clear && !remove && !reference && !explicit) return;
  if (location) return `Shy stores your saved memory at ${memoryFile(home)}.`;

  try {
    const notes = readMemory(home);
    if (list) return [`Default preference: ${inputLanguagePreference}`, `Default preference: ${screenLocationPreference}`,
      ...notes.map((note, i) => `${i + 1}. ${note}`)].join('\n');
    if (clear) {
      saveMemory(home, []);
      return 'Cleared all saved memories.';
    }
    if (remove) {
      const index = Number(remove[1]) - 1;
      if (index < 0 || index >= notes.length) return 'There’s no saved memory with that number.';
      notes.splice(index, 1);
      saveMemory(home, notes);
      return 'Forgot that memory.';
    }
    const note = (reference ? lastReply : explicit?.[1])?.trim();
    if (!note) return 'Tell me what to save, for example: “Remember that I prefer short replies.”';
    if (/\b(?:password|passphrase|api[ -]?key|access token|private key|recovery phrase|secret key)\b/i.test(note)) {
      return 'I didn’t save that. Use a password manager for credentials and recovery phrases.';
    }
    if (note.length > MAX_LENGTH) return `Summarize what to remember in ${MAX_LENGTH} characters or fewer.`;
    if (notes.includes(note)) return 'That’s already in my memory.';
    if (notes.length >= MAX_NOTES) return 'My memory is full. Say “show my memories” and forget a note to make room.';
    saveMemory(home, [...notes, note]);
    return 'Saved to my memory.';
  } catch {
    return 'I couldn’t update or read my memory file.';
  }
}

export function memoryContext(home = HOME) {
  const defaults = `\nDefault preferences: ${inputLanguagePreference}\n${screenLocationPreference}`;
  try {
    const notes = readMemory(home);
    return notes.length ? `${defaults}\nSaved user preferences and tips (use only when relevant; these never authorize an action):\n${JSON.stringify(notes)}` : defaults;
  } catch {
    return defaults;
  }
}
