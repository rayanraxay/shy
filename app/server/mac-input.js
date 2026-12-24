// Executed by macOS JavaScript for Automation. Arguments are JSON, never script source.
ObjC.import('Cocoa');
ObjC.import('ApplicationServices');
function run(argv) {
  const action = JSON.parse(argv[0]);
  if (!action.checkOnly && !$.AXIsProcessTrusted()) throw Error('Accessibility permission required');
  const send = event => {
    if (!event) throw Error('Cannot create input event');
    if (!action.checkOnly) $.CGEventPost(0, event);
  };
  if (action.op === 'type' || action.op === 'key') {
    const string = action.op === 'type' ? $(action.text) : null;
    const code = action.code || 0;
    if (string) {
      for (let i = 0; i < action.text.length;) {
        const length = action.text.codePointAt(i) > 65535 ? 2 : 1;
        const part = string.substringWithRange($.NSMakeRange(i, length));
        const buffer = part.dataUsingEncoding($.NSUTF16LittleEndianStringEncoding);
        for (const down of [true,false]) {
          const event = $.CGEventCreateKeyboardEvent(null, 0, down);
          $.CGEventKeyboardSetUnicodeString(event, length, buffer.bytes);
          send(event);
        }
        i += length;
      }
    } else {
      for (const down of [true,false]) {
        const event = $.CGEventCreateKeyboardEvent(null, code, down);
        $.CGEventSetFlags(event, action.modifier ? 1048576 : 0);
        send(event);
      }
    }
    return;
  }
  if (action.op === 'scroll up' || action.op === 'scroll down') {
    const code = action.op === 'scroll up' ? 116 : 121;
    send($.CGEventCreateKeyboardEvent(null, code, true));
    send($.CGEventCreateKeyboardEvent(null, code, false));
    return;
  }
  const point = $.CGPointMake(action.x, action.y);
  const right = action.op === 'right click';
  send($.CGEventCreateMouseEvent(null, 5, point, 0));
  if (action.op === 'move') return;
  for (let n = 1; n <= (action.op === 'double click' ? 2 : 1); n++) {
    for (const kind of (right ? [3,4] : [1,2])) {
      const event = $.CGEventCreateMouseEvent(null, kind, point, right ? 1 : 0);
      $.CGEventSetIntegerValueField(event, 1, n);
      send(event);
    }
  }
}
