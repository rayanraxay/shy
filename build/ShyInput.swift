import ApplicationServices
import Foundation

struct Action: Decodable {
    let op: String
    let x, y: Int?
    let text, modifier: String?
    let code: UInt16?
}

let check = CommandLine.arguments.count == 3 && CommandLine.arguments[1] == "--check"
guard (check || CommandLine.arguments.count == 2),
      let data = CommandLine.arguments.last?.data(using: .utf8),
      let action = try? JSONDecoder().decode(Action.self, from: data) else { exit(2) }
guard check || AXIsProcessTrusted() else { exit(3) }

func send(_ event: CGEvent?) {
    guard let event else { exit(4) }
    if !check { event.post(tap: .cghidEventTap) }
}

switch action.op {
case "type":
    guard let text = action.text, !text.isEmpty, text.utf16.count <= 1000 else { exit(2) }
    for scalar in text.unicodeScalars {
        let units = Array(String(scalar).utf16)
        for down in [true,false] {
            let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down)
            event?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
            send(event)
        }
    }
case "key":
    guard let code = action.code else { exit(2) }
    for down in [true,false] {
        let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)
        event?.flags = action.modifier == "cmd" ? .maskCommand : []
        send(event)
    }
case "scroll up", "scroll down":
    send(CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1,
                 wheel1: action.op == "scroll up" ? 4 : -4, wheel2: 0, wheel3: 0))
case "move", "click", "double click", "right click":
    guard let x = action.x, let y = action.y else { exit(2) }
    let point = CGPoint(x: x, y: y)
    guard CGDisplayBounds(CGMainDisplayID()).contains(point) else { exit(2) }
    let right = action.op == "right click"
    send(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left))
    if action.op == "move" { exit(0) }
    let kinds: [CGEventType] = right ? [.rightMouseDown,.rightMouseUp] : [.leftMouseDown,.leftMouseUp]
    for n in 1...(action.op == "double click" ? 2 : 1) {
        for kind in kinds {
            let event = CGEvent(mouseEventSource: nil, mouseType: kind, mouseCursorPosition: point,
                                mouseButton: right ? .right : .left)
            event?.setIntegerValueField(.mouseEventClickState, value: Int64(n))
            send(event)
        }
    }
default: exit(2)
}
