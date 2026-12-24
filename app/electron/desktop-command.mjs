const coord = '(-?\\d{1,6})\\s*,\\s*(-?\\d{1,6})';
const optionalPoint = `(?:\\s+at\\s+${coord})?`;
const optionalPair = `(?:\\s+from\\s+${coord}\\s+to\\s+${coord})?`;
const at = (match, index) => match[index] === undefined ? undefined : { x: Number(match[index]), y: Number(match[index + 1]) };
const rules = {
  click: new RegExp(`^(?:(right|double) )?click${optionalPoint}$`, 'i'),
  move: new RegExp(`^move (?:the )?(?:mouse|pointer)(?: to ${coord})?$`, 'i'),
  scroll: new RegExp(`^scroll (up|down|left|right)(?:\\s+(\\d{1,2}))?${optionalPoint}$`, 'i'),
  drag: new RegExp(`^drag${optionalPair}$`, 'i'),
  hold: new RegExp(`^hold(?: (?:the )?(?:left )?(?:mouse|button))?(?: for (\\d(?:\\.\\d)?)\\s*(?:s|seconds?))?${optionalPoint}$`, 'i'),
  draw: new RegExp(`^draw (?:an? )?(?:([a-z]+|#[a-f0-9]{3,8}) )?(line|arrow|circle|rectangle|box|highlight|ellipse)${optionalPair}$`, 'i'),
  write: new RegExp(`^(?:write on screen|annotate)(?:\\s+at\\s+${coord}:)?\\s+(.+)$`, 'is'),
  type: new RegExp(`^type\\s+at\\s+${coord}\\s*:\\s*(.+)$`, 'is'),
};

export const DESKTOP_HELP = 'Try “click”, “scroll down 3”, “drag” or “type Hello”. Shy will ask you to pick the target. For drawings, try “draw a red arrow”, “write on screen Look here” or “clear overlay”.';

export function desktopCommand(input) {
  if (typeof input !== 'string') return;
  const raw = input.trim();
  const explicitlyDesktop = /^desktop(?:\s|$)/i.test(raw);
  const command = raw.replace(/^desktop\s+/i, '');
  const geometry = command.replace(/[.!?]$/, '').trim();
  let hit;
  if (/^(desktop(?: help)?|mouse help|desktop controls)$/i.test(geometry) || (explicitlyDesktop && /^help$/i.test(geometry))) return { op: 'help' };
  if (/^clear (?:the )?(?:overlay|annotations)$/i.test(geometry)) return { op: 'clear' };
  if (!explicitlyDesktop && /^(?:draw|write on screen)\b/i.test(command) && !/\b(?:from|at)\s+-?\d+\s*,/i.test(command)) return;
  if ((hit = rules.click.exec(geometry))) return { op: 'click', button: hit[1]?.toLowerCase() ?? 'left', from: at(hit, 2) };
  if ((hit = rules.move.exec(geometry))) return { op: 'move', from: at(hit, 1) };
  if ((hit = rules.scroll.exec(geometry))) return { op: 'scroll', direction: hit[1].toLowerCase(), steps: Math.min(15, Math.max(1, Number(hit[2] ?? 3))), from: at(hit, 3) };
  if ((hit = rules.drag.exec(geometry))) return { op: 'drag', from: at(hit, 1), to: at(hit, 3) };
  if ((hit = rules.hold.exec(geometry))) return { op: 'hold', ms: Math.round(1000 * Math.max(.1, Math.min(3, Number(hit[1] ?? 1)))), from: at(hit, 2) };
  if ((hit = rules.draw.exec(geometry))) return { op: 'draw', color: hit[1], shape: hit[2].toLowerCase(), from: at(hit, 3), to: at(hit, 5) };
  if ((hit = rules.write.exec(command))) return { op: 'write', from: at(hit, 1), text: hit[3].slice(0, 2200) };
  const printable = value => value.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 1000);
  if ((hit = rules.type.exec(command))) return { op:'type', from:at(hit,1), text:printable(hit[3]) };
  if ((hit = /^type\s+(.+)$/is.exec(command))) {
    if (!explicitlyDesktop && /^(?:at\s+-?\d+\s*,|in(?:to)? (?:the|my|this) )|\s(?:into|in) (?:the |my |this )?.*?(?:field|box|bar|editor|document|window|app|input|notepad)\b|["”]\s+(?:in|into|on)\s|\s(?:and then|then|and press)\s/i.test(hit[1])) return;
    return { op:'type', text:printable(hit[1]) };
  }
  if (explicitlyDesktop) return { op: 'help' };
}
