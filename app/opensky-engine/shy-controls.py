from contextvars import ContextVar
import ctypes
import json
import math
import os
from pathlib import Path
import re
import time
from PIL import ImageChops, ImageDraw

from opensky import actions, agent, commands, config as opensky_config, safety, tools


# These models can emit 0–1000 coordinates even when asked for pixels.
# Advertise the relative tools in auto mode so the schema and output agree.
opensky_config.RELATIVE_MODELS = re.compile(
    r"(?:%s)|qwen[-_.]?(?:\d+(?:\.\d+)?[-_.]?)?omni|\bgemini-3(?:[.-]|$)" % opensky_config.RELATIVE_MODELS.pattern,
    re.IGNORECASE,
)


# The island owns microphone capture, transcription and speech. Skip loading
# a second audio stack before the desktop worker can acknowledge readiness.
if os.environ.get("SHY_DESKTOP_ONLY") == "1":
    from opensky import engine, speech

    def desktop_only(worker):
        worker.muted = True

    engine._wire_voice = desktop_only
    speech.make_speaker = lambda cfg: None
    original_emitter = engine._stdout_emitter

    def desktop_emitter():
        emit = original_emitter()

        def notify(op, x, y):
            # Share the worker's existing locked event pipe. No HTTP round trip
            # while holding a mouse button or returning the physical pointer.
            emit({"type": "overlay", "op": op, "args": {"x": x, "y": y}})

        actions._bob_notify = notify
        return emit

    engine._stdout_emitter = desktop_emitter


original_call = tools.ToolBox.call
original_schemas = tools.ToolBox.schemas
original_review = safety.needs_review
original_record = agent.Agent._record
original_run = agent.Agent.run
original_steer = agent.Agent.steer
original_run_call = agent.Agent._run_call
original_parse = commands.parse
original_command = commands.run
original_type = actions.Executor.type_text
current_task = ContextVar("shy_current_task", default=None)
approval_file = Path(os.environ.get("OPENSKY_HOME") or Path.home() / ".opensky") / "config.json"
risky_request = re.compile(
    r"\b(?:send|delete|erase|discard|pay|buy|purchase|checkout|submit|publish|transfer|uninstall|reset|sign out|log out|close)\b"
    r"|حذف|بھیج|مٹا|خرید|ادائیگی|भेज|मिटा|हटा|खरीद|भुगतान",
    re.IGNORECASE,
)
coordinate = {"type": "number", "description": "Coordinate in screenshot pixels."}
point = {"x": coordinate, "y": coordinate}
min_hold_seconds, max_hold_seconds = 0.15, 3
square = {"type": "string", "pattern": "^[a-h][1-8]$"}
control_id = {"type": "integer", "minimum": 1, "description": "Control number in the newest list."}
new_tools = [
    tools._fn("drag_controls", "Drag between centers of two visible controls. Use drag for a precise insertion point or handle.",
              {"element": control_id, "destination": control_id, "sensitive": {"type": "boolean"}},
              ["element", "destination"]),
    tools._fn("mark_control", "Outline a listed control on the overlay using its exact live bounds.",
              {"element": control_id, "shape": {"type": "string", "enum": ["box", "circle", "highlight"]},
               "color": {"type": "string"}}, ["element", "shape"]),
    tools._fn("hover", "Move the real pointer to the target briefly to reveal a hover state.", point, ["x", "y"]),
    tools._fn("draw_strokes", "Draw outlines with the selected pencil or pen. Supply paths, ellipses, or both. Repeat a path's first point at the end for a closed fillable outline. Use drag coordinate units.",
              {"paths": {"type": "array", "maxItems": 12,
                         "items": {"type": "array", "minItems": 2, "maxItems": 48,
                                   "items": {"type": "array", "minItems": 2, "maxItems": 2,
                                             "items": {"type": "number"}}}},
               "ellipses": {"type": "array", "maxItems": 12, "items": {"type": "object",
                           "properties": dict.fromkeys(("cx", "cy", "rx", "ry"), coordinate),
                           "required": ["cx", "cy", "rx", "ry"]}}}, []),
    tools._fn("fill_regions", "In MS Paint, after selecting the Fill bucket and visible color swatch, fill the listed centers of closed flat-color regions. Give the visible canvas bounds in drag coordinate units. Leave a margin around each fill point.",
              {**dict.fromkeys(("left", "top", "right", "bottom"), coordinate),
               "points": {"type": "array", "minItems": 1, "maxItems": 8,
                          "items": {"type": "array", "minItems": 2, "maxItems": 2, "items": {"type": "number"}}}},
              ["left", "top", "right", "bottom", "points"]),
    tools._fn("click_hold", "Hold the left button briefly, then always release it. Use drag for a hold-and-move.",
              {**point, "seconds": {"type": "number", "minimum": min_hold_seconds, "maximum": max_hold_seconds}}, ["x", "y", "seconds"]),
    tools._fn("chess_move", "Move a chess piece between square centers. Give the exact playable board edges, board orientation, and verified legal squares. Use clicks first, or drag only if the board requires it.",
              {**dict.fromkeys(("left", "top", "right", "bottom"), coordinate),
               "bottom_side": {"type": "string", "enum": ["white", "black"]},
               "source": square, "destination": square,
               "method": {"type": "string", "enum": ["click", "drag"]}},
              ["left", "top", "right", "bottom", "bottom_side", "source", "destination"]),
]
tools.SCHEMAS.extend(new_tools)
tools.RELATIVE_SCHEMAS.extend(tools._relative(new_tools))
canvas_tools = {"draw_strokes", "fill_regions"}
control_names = {"hover", "click_hold", "chess_move", "drag_controls", *canvas_tools}
pointer_actions = {"click", "double_click", "right_click", "drag", "scroll", "hover", "click_hold"}
safety.ACTION_TOOLS = {*safety.ACTION_TOOLS, *control_names}


def schemas(toolbox):
    available = original_schemas(toolbox)
    hidden = set() if toolbox.reader else {"drag_controls", "mark_control"}
    if not getattr(toolbox, "shy_canvas", False):
        hidden.update(canvas_tools)
    return [s for s in available if s["function"]["name"] not in hidden]


def review(name, args, confirm_all, control=None):
    if name not in safety.ACTION_TOOLS:
        return False
    if name in canvas_tools:
        return True
    try:
        config = json.loads(approval_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        config = {"confirm_all_actions": confirm_all}
    if not isinstance(config, dict):
        config = {"confirm_all_actions": confirm_all}
    if config.get("confirm_all_actions") is True:
        return True
    if config.get("shy_allow_all") is True:
        return False

    task = current_task.get()
    if name == "drag_controls":
        if not task or getattr(task, "shy_risky_request", False):
            return True
        destination = task.toolbox.element({"element": args.get("destination")})
        if not destination or not control or safety.risky_control(control) or safety.risky_control(tools.uia.describe(destination)):
            return True
    if not control and task and name in {"click", "double_click", "right_click", "click_hold", "drag"}:
        try:
            x, y = task.toolbox._pt(args)
            candidates = []
            for element in task.toolbox.elements:
                left, top, right, bottom = element.rect
                if element.enabled and element.name and left <= x < right and top <= y < bottom:
                    candidates.append(((right - left) * (bottom - top), element))
            if candidates:
                control = tools.uia.describe(min(candidates, key=lambda candidate: candidate[0])[1])
        except (KeyError, TypeError, ValueError):
            pass
    checked_name = {"click_hold": "click", "drag_controls": "drag"}.get(name, name)
    if checked_name in {"click", "double_click", "right_click"} and control and safety.risky_control(control):
        return True
    if original_review(checked_name, args, False, control):
        return True
    if task and getattr(task, "shy_risky_request", False):
        if name in {"click", "double_click", "right_click", "click_hold", "drag", "press"}:
            return not control or bool(risky_request.search(control))
        if name == "press_keys":
            return any(str(key).lower() in {"enter", "return", "delete", "backspace"} for key in args.get("keys", []))
    return False


def failed(message, screenshot=None):
    return tools.ToolResult(f"Error: {message}", screenshot=screenshot, ok=False)


def still_at(point):
    actual = actions._bob_get_pos()
    return all(abs(a - b) <= 2 for a, b in zip(actual, point))


def check_pointer_owner(point):
    task = current_task.get()
    if task and task.stop_event.is_set():
        raise agent.Stopped()
    if not still_at(point):
        raise RuntimeError("You moved the mouse, so Shy released it.")


def land(point):
    actions._bob_set_pos(*point)
    if tuple(actions._bob_get_pos()) != point:
        raise RuntimeError("The pointer did not reach the target. No button was pressed.")


def foreground_target(x, y):
    # Never direct input to a background, covered or unrelated window.
    api = actions._user32
    api.WindowFromPhysicalPoint.restype = ctypes.c_void_p
    api.GetAncestor.restype = api.GetForegroundWindow.restype = ctypes.c_void_p
    window = api.WindowFromPhysicalPoint(actions._BobPoint(x, y))
    if window and api.GetAncestor(ctypes.c_void_p(window), 2) == api.GetForegroundWindow():
        return window


def invoke_at(toolbox, args):
    if not toolbox.reader or not toolbox.elements:
        return None
    x, y = toolbox._pt(args)
    choices = []
    for el in toolbox.elements:
        l, t, r, b = el.rect
        if el.enabled and el.role in {"button", "link", "checkbox", "radio", "tab"} and l <= x < r and t <= y < b:
            choices.append(el)
    if len(choices) != 1 or not foreground_target(x, y):
        return None
    el = choices[0]
    try:
        toolbox.reader.check(el)
    except tools.uia.Stale:
        return failed("The control changed before the click. Check the current screen.", toolbox.look())
    if not toolbox.reader.press(el):
        return None  # no supported pattern; the reader did not send input
    toolbox.overlay.pulse(x, y)
    actions._bob_notify("click", x, y)
    return tools.ToolResult("Activated the visible control.", acted=True)


def scroll(mouse, clicks, x=None, y=None, **kwargs):
    if x is not None and y is not None:
        mouse._x, mouse._y = int(x), int(y)
    point = mouse._x, mouse._y
    delta = int(clicks) * 120
    window = foreground_target(*point)
    if window and -32768 <= delta <= 32767 and all(-32768 <= p <= 32767 for p in point):
        coords = (point[0] & 65535) | ((point[1] & 65535) << 16)
        if actions._user32.PostMessageW(ctypes.c_void_p(window), 0x020A,
                                       ctypes.c_size_t((delta & 65535) << 16), ctypes.c_ssize_t(coords)):
            return
    previous = actions._bob_get_pos()
    land(point)
    try:
        check_pointer_owner(point)
        actions._bob_mouse(actions._WHEEL, delta)
    finally:
        if still_at(point):
            actions._bob_set_pos(*previous)


def click(mouse, x=None, y=None, clicks=1, interval=0, button="left", duration=0, **kwargs):
    point = (int(x), int(y)) if x is not None and y is not None else (mouse._x, mouse._y)
    down, up = actions._BUTTONS[str(button).lower()]
    previous = actions._bob_get_pos()
    actions._bob_notify("pulse", *point)
    check_pointer_owner(previous)
    land(point)
    mouse._x, mouse._y = point
    try:
        for index in range(max(1, int(clicks))):
            if index:
                time.sleep(max(.045, float(interval)))
            check_pointer_owner(point)
            actions._bob_mouse(down)
            try:
                time.sleep(.022)
            finally:
                actions._bob_mouse(up)
            check_pointer_owner(point)
    finally:
        if still_at(point):
            actions._bob_set_pos(*previous)
    actions._bob_notify("click", *point)


def drag_to(mouse, x=None, y=None, duration=0.0, button="left", **kwargs):
    if x is None or y is None:
        return
    start = mouse._x, mouse._y
    target = int(x), int(y)
    previous = actions._bob_get_pos()
    down, up = actions._BUTTONS.get(str(button).lower(), (actions._LEFTDOWN, actions._LEFTUP))
    distance = math.dist(start, target)
    if distance == 0:
        raise ValueError("Drag needs two distinct points.")
    duration = max(.14, float(duration or .2))
    steps = max(5, min(64, math.ceil(max(duration / .014, distance / 35))))
    point = start
    actions._bob_notify("pulse", *start)
    check_pointer_owner(previous)
    land(start)
    actions._bob_mouse(down)
    try:
        # Give the app a chance to capture the mouse; cross the drag threshold locally.
        time.sleep(.045)
        check_pointer_owner(start)
        grab = tuple(round(a + (b - a) * min(1, 8 / distance)) for a, b in zip(start, target))
        point = grab
        actions._bob_set_pos(*point)
        time.sleep(.016)
        for index in range(1, steps + 1):
            check_pointer_owner(point)
            point = tuple(round(a + (b - a) * index / steps) for a, b in zip(grab, target))
            actions._bob_set_pos(*point)
            if index == steps or index % 4 == 0:
                actions._bob_notify("move", *point)
            time.sleep((duration - .06) / steps)
        time.sleep(.025)
        check_pointer_owner(point)
    finally:
        actions._bob_mouse(up)
        if still_at(point):
            actions._bob_set_pos(*previous)
        mouse._x, mouse._y = point


def position(box, label, side):
    file = ord(label[0]) - ord("a")
    rank = int(label[1]) - 1
    column, row = (file, 7 - rank) if side == "white" else (7 - file, rank)
    left, top, width, height = box
    return left + (column + 0.5) * width / 8, top + (row + 0.5) * height / 8


def square_change(before, after, center, cell):
    x, y = center
    radius_x, radius_y = (size * 0.36 for size in cell)
    box = tuple(round(v) for v in (x - radius_x, y - radius_y, x + radius_x, y + radius_y))
    images = [shot.image.crop(box).convert("L").resize((24, 24)) for shot in (before, after)]
    old, new = (image.load() for image in images)
    # Gradients discount a flat selection tint and emphasize the piece's outline.
    difference = 0
    for y in range(1, 24):
        for x in range(1, 24):
            difference += abs((old[x, y] - old[x - 1, y]) - (new[x, y] - new[x - 1, y]))
            difference += abs((old[x, y] - old[x, y - 1]) - (new[x, y] - new[x, y - 1]))
    return difference / (2 * 23 * 23)


def same_view(a, b):
    return (a.width, a.height, a.left, a.top, a.scale) == (b.width, b.height, b.left, b.top, b.scale)


def target_changed(before, after, x, y):
    radius = 24
    box = (max(0, round(x) - radius), max(0, round(y) - radius),
           min(before.width, round(x) + radius), min(before.height, round(y) + radius))
    old, new = (shot.image.crop(box).convert("RGB").resize((12, 12)).tobytes() for shot in (before, after))
    delta = sum(abs(a - b) for a, b in zip(old, new))
    return delta / (12 * 12 * 3) > 12


def check_pointer_target(toolbox, name, args):
    if name == "scroll" and "x" not in args and "y" not in args:
        return None
    before = toolbox.last or toolbox.look()
    width, height = (1000, 1000) if toolbox.relative else (before.width, before.height)
    keys = [("x", "y"), ("x2", "y2")] if name == "drag" else [("x", "y")]
    points = [(float(args.get(kx, math.nan)), float(args.get(ky, math.nan))) for kx, ky in keys]
    if not all(0 <= x < width and 0 <= y < height for x, y in points):
        toolbox.shy_target_stale = True
        return failed("The pointer target is outside the current screenshot. Locate it again.", before)
    if toolbox.relative:
        points = [(x * before.width / 1000, y * before.height / 1000) for x, y in points]
    fresh = toolbox._capture()
    if not same_view(before, fresh) or any(target_changed(before, fresh, x, y) for x, y in points):
        toolbox.last = fresh
        toolbox.shy_target_stale = True
        return failed("The target changed before input. No input was sent. Locate it in the new screenshot.", fresh)
    if name in {"click", "right_click", "double_click", "drag"}:
        return guard_attempt(toolbox, fresh, points)
    return None


def guard_attempt(toolbox, fresh, points):
    last = getattr(toolbox, "shy_attempt", None)
    count = 1
    if last:
        previous, old_points, old_count = last
        if (same_view(previous, fresh) and len(points) == len(old_points)
                and all(math.dist(p, q) <= 10 for p, q in zip(points, old_points))
                and not any(target_changed(previous, fresh, *p) for p in old_points)
                and tools.changed_share(previous.image, fresh.image) < tools.BIG_CHANGE):
            count = old_count + 1
    if count > 2:
        toolbox.shy_target_stale = True
        return failed("Two attempts at this target made no visible progress. Stop and ask for the target.", fresh)
    toolbox.shy_attempt = (fresh, points, count)
    return None


def draw_strokes(toolbox, args):
    if not getattr(toolbox, "shy_canvas", False) or toolbox.last is None:
        return failed("Inspect the drawing app before drawing a stroke.")
    paths, ellipses = args.get("paths", []), args.get("ellipses", [])
    if not isinstance(paths, list) or not isinstance(ellipses, list) or not 1 <= len(paths) + len(ellipses) <= 12:
        return failed("Supply between one and twelve outlines.")
    shot = toolbox.last
    width, height = (1000, 1000) if toolbox.relative else (shot.width, shot.height)
    paths = list(paths)
    for entry in ellipses:
        values = [entry.get(key) for key in ("cx", "cy", "rx", "ry")] if isinstance(entry, dict) else []
        if len(values) != 4 or any(type(v) not in (int, float) or not math.isfinite(v) for v in values):
            return failed("An ellipse needs a center and two positive radii.")
        cx, cy, rx, ry = values
        if rx <= 0 or ry <= 0 or not (0 <= cx-rx < cx+rx < width and 0 <= cy-ry < cy+ry < height):
            return failed("An ellipse falls outside the current screenshot.")
        points = [[cx + rx * math.cos(i * math.tau / 40), cy + ry * math.sin(i * math.tau / 40)] for i in range(40)]
        paths.append(points + [points[0]])
    screen_paths = []
    for path in paths:
        if not isinstance(path, list) or not 2 <= len(path) <= 48:
            return failed("Each path needs between two and forty-eight points.")
        pixels = []
        for point in path:
            if (not isinstance(point, list) or len(point) != 2
                    or any(type(v) not in (int, float) for v in point)
                    or not (0 <= point[0] < width and 0 <= point[1] < height)):
                return failed("A stroke point is outside the current screenshot.")
            pixels.append((point[0] * shot.width / width, point[1] * shot.height / height))
        if all(point == pixels[0] for point in pixels):
            return failed("The stroke needs at least two distinct points.")
        screen_paths.append(pixels)
    fresh = toolbox._capture()
    if not same_view(shot, fresh) or any(target_changed(shot, fresh, *point) for path in screen_paths for point in path):
        toolbox.last = fresh
        return failed("The canvas changed before painting. No stroke was sent.", fresh)
    physical_paths = []
    for path in screen_paths:
        points = [(round(shot.left + x * shot.scale), round(shot.top + y * shot.scale)) for x, y in path]
        samples = [points[0]]
        for start, end in zip(points, points[1:]):
            n = max(1, math.ceil(math.dist(start, end) / 14))
            if len(samples) + n > 240:
                return failed("The stroke is too long. Draw it in smaller sections.")
            samples.extend(tuple(round(a + (b - a) * i / n) for a, b in zip(start, end)) for i in range(1, n + 1))
        physical_paths.append(samples)
    target = foreground_target(*physical_paths[0][0])
    if not target or sum(map(len, physical_paths)) > 680 or any(foreground_target(*point) != target for path in physical_paths for point in path):
        return failed("The drawing must fit inside one visible canvas window.")
    previous = current = actions._bob_get_pos()
    try:
        for path in physical_paths:
            check_pointer_owner(current)
            if foreground_target(*path[0]) != target:
                raise RuntimeError("The canvas is no longer in front.")
            current = path[0]
            land(current)
            actions._bob_mouse(actions._LEFTDOWN)
            try:
                time.sleep(.035)
                for point in path[1:]:
                    check_pointer_owner(current)
                    if foreground_target(*point) != target:
                        raise RuntimeError("The canvas is no longer in front.")
                    current = point
                    land(current)
                    time.sleep(.012)
                actions._bob_notify("move", *current)
            finally:
                actions._bob_mouse(actions._LEFTUP)
    finally:
        if still_at(current):
            actions._bob_set_pos(*previous)
    return tools.ToolResult("Stroke input sent. Check the resulting canvas.", acted=True, screenshot=toolbox.look())


def enclosed_region(image, point):
    x, y = point
    if not (2 <= x < image.width - 2 and 2 <= y < image.height - 2):
        return False
    rgb = image.convert("RGB")
    # Expand through small anti-aliasing differences, but never through the dark outline.
    filled = rgb.copy()
    sentinel = tuple(255 if channel < 128 else 0 for channel in rgb.getpixel(point))
    ImageDraw.floodfill(filled, point, sentinel, thresh=28)
    mask = ImageChops.difference(rgb, filled)
    bounds = mask.getbbox()
    return bool(bounds and bounds[0] > 0 and bounds[1] > 0 and bounds[2] < image.width and bounds[3] < image.height
                and bounds[2] - bounds[0] >= 4 and bounds[3] - bounds[1] >= 4)


def fill_regions(toolbox, args):
    if not getattr(toolbox, "shy_canvas", False) or toolbox.last is None:
        return failed("Inspect the Paint canvas before filling regions.")
    api = actions._user32
    api.GetForegroundWindow.restype = ctypes.c_void_p
    window = api.GetForegroundWindow()
    title = ctypes.create_unicode_buffer(256)
    if not window or not api.GetWindowTextW(ctypes.c_void_p(window), title, len(title)) or not re.search(r"(?:^| - )Paint$", title.value, re.I):
        return failed("The Fill tool requires the foreground Microsoft Paint window.")
    shot = toolbox.last
    units = (1000, 1000) if toolbox.relative else (shot.width, shot.height)
    corners = [args.get(key) for key in ("left", "top", "right", "bottom")]
    points = args.get("points")
    if any(type(n) not in (int, float) or not math.isfinite(n) for n in corners) or not isinstance(points, list) or not 1 <= len(points) <= 8:
        return failed("Give valid canvas bounds and up to eight fill points.")
    l, t, r, b = corners
    if not (0 <= l < r <= units[0] and 0 <= t < b <= units[1]):
        return failed("Canvas bounds are outside the screenshot.")
    def pixel(x, y):
        return round(x * shot.width / units[0]), round(y * shot.height / units[1])
    l, t = pixel(l, t)
    r, b = pixel(r, b)
    before = toolbox._capture()
    if not same_view(shot, before):
        return failed("The canvas moved before filling.")
    for point in points:
        if not isinstance(point, list) or len(point) != 2 or any(type(n) not in (int, float) or not math.isfinite(n) for n in point):
            return failed("A fill point was invalid.")
        x, y = pixel(*point)
        if not (l < x < r and t < y < b) or target_changed(shot, before, x, y) or not enclosed_region(before.image.crop((l, t, r, b)), (x-l, y-t)):
            return failed("A fill point is not inside an intact closed region. Inspect and close the outline first.")
    for point in points:
        x, y = pixel(*point)
        px, py = round(shot.left + x * shot.scale), round(shot.top + y * shot.scale)
        if api.GetForegroundWindow() != window or not foreground_target(px, py):
            return failed("Paint lost foreground focus. Stopped filling.")
        toolbox.executor.click(px, py)
    return tools.ToolResult("Fill input sent to the enclosed regions. Check the new colors.", acted=True, screenshot=toolbox.look())


def focused_field(reader, element, point):
    if element is not None:
        live = element.live
    else:
        automation, _ = reader._state()
        live = automation.GetFocusedElement()
        if live.CurrentControlType not in (50004, 50003, 50030):  # Edit, ComboBox, Document
            return False
    shell = os.environ.get("OPENSKY_SHELL_PID")
    if shell and live.CurrentProcessId == int(shell):
        return False
    if not live.CurrentHasKeyboardFocus or live.CurrentIsPassword or not live.CurrentIsEnabled:
        return False
    if point:
        r = live.CurrentBoundingRectangle
        return r.left <= point[0] < r.right and r.top <= point[1] < r.bottom
    return True


def parse_command(text):
    if text.startswith("[Shy read-only screen task]\n"):
        return None
    command = original_parse(text)
    if command and any(op == "type" for op, _ in command.steps):
        # A target or next action belongs to the request, never to the inserted text.
        if re.search(r'\b(?:into|then|and (?:press|click|send|submit)|at -?\d+\s*,)'
                     r'|["”]\s+(?:in|on|at)\s|\b(?:in|on)\s+(?:the |my |this )?'
                     r'[^,\n]{0,70}\b(?:field|box|bar|editor|document|window|app|input|notepad|screen|overlay)\b',
                     text, re.I):
            return None
    return command


def quick_command(command, executor):
    if any(op == "type" for op, _ in command.steps):
        reader = tools.uia.make_reader()
        if not reader or not focused_field(reader, None, None):
            raise RuntimeError("No verified text field has focus. Select the field first.")
    return original_command(command, executor)


class Key(ctypes.Structure):
    _fields_ = [("vk", ctypes.c_ushort), ("scan", ctypes.c_ushort), ("flags", ctypes.c_uint),
                ("time", ctypes.c_uint), ("extra", ctypes.c_size_t)]


class Input(ctypes.Structure):
    # Win32 INPUT's union must have room for MOUSEINPUT, even for keyboard events.
    _fields_ = [("kind", ctypes.c_uint), ("key", Key), ("padding", ctypes.c_byte * 8)]


def type_text(executor, text):
    if not text:
        return
    if any(c in text for c in "\r\n\t") or len(text) > 4000:
        return original_type(executor, text)
    units = text.encode("utf-16-le")
    inputs = (Input * len(units))()
    for index in range(0, len(units), 2):
        scan = units[index] | (units[index+1] << 8)
        inputs[index].kind = inputs[index+1].kind = 1
        inputs[index].key = Key(0, scan, 4)
        inputs[index+1].key = Key(0, scan, 6)
    with executor._lock:
        task = current_task.get()
        if task and task.stop_event.is_set():
            raise agent.Stopped()
        executor._mark(extra=.5)
        sent = actions._user32.SendInput(len(inputs), inputs, ctypes.sizeof(Input))
        executor._mark()
        if sent != len(inputs):
            raise RuntimeError("Windows did not accept all text. Check the field before continuing.")


def type_in_field(toolbox, args):
    element = toolbox.element(args)
    point = None if element else getattr(toolbox, "shy_click", None)
    if not toolbox.reader or ("element" in args and not element):
        return failed("Cannot verify the field. Ask the user to pick it with the desktop type command.")
    try:
        if element:
            if not element.enabled or element.role not in tools.uia.FIELDS:
                return failed("Choose an enabled text field from the current list.")
            toolbox.reader.check(element)
            toolbox.reader.focus(element)
        for delay in (0, .02, .04, .08, .12):
            if delay:
                toolbox.sleep(delay)
            if focused_field(toolbox.reader, element, point):
                break
        else:
            return failed("The intended field does not have keyboard focus. No text was sent.")
        if element:
            toolbox.reader.check(element)
    except Exception:
        return failed("Could not verify the current field. Refresh the controls before typing.")
    task = current_task.get()
    if task and task.stop_event.is_set():
        raise agent.Stopped()
    text = str(args["text"])
    toolbox.executor.type_text(text)
    return tools.ToolResult(f"Typed {len(text)} characters.", acted=True)


def chess_move(toolbox, args):
    before = toolbox.last or toolbox.look()
    left, top, right, bottom = (float(args[key]) for key in ("left", "top", "right", "bottom"))
    if toolbox.relative:
        left, right = (value * before.width / 1000 for value in (left, right))
        top, bottom = (value * before.height / 1000 for value in (top, bottom))
    width, height = right - left, bottom - top
    if not (0 <= left < right <= before.width and 0 <= top < bottom <= before.height
            and min(width, height) >= 96 and 0.9 <= width / height <= 1.1):
        return failed("The full square chessboard must be visible. Recheck its outer edges.")
    source, destination, side = (args[key] for key in ("source", "destination", "bottom_side"))
    method = args.get("method", "click")
    if (not all(isinstance(square, str) and re.fullmatch("[a-h][1-8]", square) for square in (source, destination))
            or source == destination or side not in ("white", "black") or method not in ("click", "drag")):
        return failed("The chess squares, orientation or move method are invalid.")
    centers = [position((left, top, width, height), square, side) for square in (source, destination)]
    cell = width / 8, height / 8
    fresh = toolbox.look()
    if not same_view(before, fresh) or any(square_change(before, fresh, center, cell) > 6 for center in centers):
        return failed("The board changed before the move. Read the new board and turn before trying again.", fresh)
    start, end = (fresh.to_screen(*center) for center in centers)
    if method == "drag":
        toolbox.executor.drag(*start, *end)
    else:
        toolbox.executor.click(*start)
        toolbox.sleep(0.15)
        toolbox.executor.click(*end)
    toolbox.sleep(0.45)
    after = toolbox.look()
    if not same_view(fresh, after) or any(square_change(fresh, after, center, cell) < 3 for center in centers):
        return failed(f"{source} to {destination} was not confirmed on both squares. Check the board; do not report a move yet.", after)
    return tools.ToolResult(
        f"Board changed on both {source} and {destination}. Verify the expected piece, move list, and turn on the new screen.",
        acted=True, screenshot=after)


def control_action(toolbox, name, args):
    ids = [args.get("element")]
    if name == "drag_controls":
        ids.append(args.get("destination"))
    if not toolbox.reader or not toolbox.last or any(type(i) is not int or i < 1 for i in ids):
        return failed("Use numbers from the latest control list.")
    controls = [toolbox.element({"element": i}) for i in ids]
    if any(not el or not el.enabled for el in controls):
        return failed("The selected control is unavailable.")
    try:
        for el in controls:
            toolbox.reader.check(el)
    except tools.uia.Stale:
        return failed("The control moved. Read the new list.", toolbox.look())
    if name == "mark_control":
        shape = args.get("shape")
        if shape not in {"box", "circle", "highlight"}:
            return failed("Choose a box, circle or highlight.")
        l, t, r, b = controls[0].rect
        geom = dict(x=l-3, y=t-3, w=r-l+6, h=b-t+6)
        toolbox.overlay.annotate(shape, geom, "", str(args.get("color", "")))
        return tools.ToolResult("Marked the control on the overlay.")
    start, end = (el.center for el in controls)
    if start == end:
        return failed("Choose two different drag targets.")
    # Check both image patches in screenshot units, then deliver exact physical centers.
    shot = toolbox.last
    coords = {}
    for (x, y), suffix in zip((start, end), ("", "2")):
        coords["x"+suffix] = (x-shot.left)/shot.scale * (1000/shot.width if toolbox.relative else 1)
        coords["y"+suffix] = (y-shot.top)/shot.scale * (1000/shot.height if toolbox.relative else 1)
    error = check_pointer_target(toolbox, "drag", coords)
    if error:
        return error
    toolbox.shy_click = None
    toolbox.executor.drag(*start, *end)
    return tools.ToolResult("Dragged between the selected controls.", acted=True)


def call(toolbox, name, args):
    if getattr(toolbox, "shy_target_stale", False) and name in safety.ACTION_TOOLS:
        return failed("Input skipped because an earlier target changed. Inspect the new screenshot first.")
    if name in {"drag_controls", "mark_control"}:
        return control_action(toolbox, name, args)
    if name == "draw_strokes":
        return draw_strokes(toolbox, args)
    if name == "fill_regions":
        return fill_regions(toolbox, args)
    if name in pointer_actions:
        not_ready = check_pointer_target(toolbox, name, args)
        if not_ready is not None:
            return not_ready
    if name == "type_text":
        result = type_in_field(toolbox, args)
        if not result.ok:
            toolbox.shy_target_stale = True
        return result
    if name in safety.ACTION_TOOLS:
        toolbox.shy_click = None
        if name == "press" and toolbox.last and (el := toolbox.element(args)):
            shot = toolbox.last
            x, y = el.center
            p = ((x-shot.left)/shot.scale, (y-shot.top)/shot.scale)
            if 0 <= p[0] < shot.width and 0 <= p[1] < shot.height:
                error = guard_attempt(toolbox, shot, [p])
                if error:
                    return error
        elif name not in pointer_actions:
            toolbox.shy_attempt = None
    if name not in control_names:
        result = invoke_at(toolbox, args) if name == "click" else None
        if result is None:
            result = original_call(toolbox, name, args)
        if name in {"click", "double_click"} and result.ok:
            toolbox.shy_click = toolbox._pt(args)
        if not result.ok and name in safety.ACTION_TOOLS:
            toolbox.shy_target_stale = True
        return result
    if name == "chess_move":
        return chess_move(toolbox, args)
    x, y = toolbox._pt(args)
    gui = toolbox.executor._gui()
    if name == "hover":
        # Shy's moveTo animates the overlay cursor; hover needs the real cursor at the target.
        real = getattr(gui, "_real", gui)
        previous = real.position()
        real.moveTo(x, y)
        try:
            toolbox.sleep(0.45)
            screenshot = toolbox.look()
        finally:
            if tuple(real.position()) == (x, y):
                real.moveTo(*previous)
        return tools.ToolResult("Hovered over the requested point.", screenshot=screenshot)
    seconds = float(args["seconds"])
    if not min_hold_seconds <= seconds <= max_hold_seconds:
        return failed(f"The hold time must be between {min_hold_seconds} and {max_hold_seconds} seconds.")
    previous = actions._bob_get_pos()
    gui.moveTo(x, y)
    check_pointer_owner(previous)
    land((x, y))
    actions._bob_mouse(actions._LEFTDOWN)
    try:
        actions._bob_notify("click", x, y)
        until = time.monotonic() + seconds
        while (remaining := until - time.monotonic()) > 0:
            check_pointer_owner((x, y))
            toolbox.sleep(min(0.02, remaining))
    finally:
        actions._bob_mouse(actions._LEFTUP)
        if still_at((x, y)):
            actions._bob_set_pos(*previous)
    return tools.ToolResult("Held and released the left button.", acted=True)


def record(task, turn, replies):
    task.toolbox.shy_target_stale = False
    if any(call.function.name in safety.ACTION_TOOLS for call in turn.calls):
        # A model can send an action and final text together, before the screen is observed.
        turn.done = False
        if re.match(r"\s*SHY_RESULT:", turn.content or "", re.IGNORECASE):
            turn.content = ""
    return original_record(task, turn, replies)


def run(task, user_text, *args, **kwargs):
    marker = "[Shy read-only screen task]\n"
    canvas_marker = "[Shy canvas task]\n"
    task.toolbox.shy_canvas = user_text.startswith(canvas_marker)
    user_text = user_text.removeprefix(canvas_marker)
    task.toolbox.shy_existing_canvas = task.toolbox.shy_canvas and bool(
        re.search(r"\b(?:currently open|already open|keep .* open|use the open)\b", user_text, re.IGNORECASE))
    task.shy_read_only = user_text.startswith(marker)
    if task.shy_read_only:
        user_text = user_text.removeprefix(marker)
    task.shy_risky_request = bool(risky_request.search(user_text))
    task.toolbox.shy_attempt = task.toolbox.shy_click = None
    task.toolbox.shy_target_stale = False
    try:
        return original_run(task, user_text, *args, **kwargs)
    finally:
        task.shy_read_only = False
        task.toolbox.shy_canvas = False
        task.toolbox.shy_existing_canvas = False
        task.toolbox.shy_attempt = task.toolbox.shy_click = None


def steer(task, text):
    task.shy_risky_request = getattr(task, "shy_risky_request", False) or bool(risky_request.search(text))
    return original_steer(task, text)


def run_call(task, tool_call):
    token = current_task.set(task)
    try:
        if getattr(task.toolbox, "shy_canvas", False) and tool_call.function.name in {"point", "annotate", "mark_control", "clear_annotations"}:
            return failed("Draw in the requested app using its canvas tools.")
        if getattr(task.toolbox, "shy_existing_canvas", False) and tool_call.function.name == "open":
            return failed("Use the already-open canvas. Do not navigate to a new window or tab.")
        if getattr(task, "shy_read_only", False) and tool_call.function.name not in {
            "look", "screenshot", "list_controls", "point", "annotate", "mark_control",
        }:
            return tools.ToolResult("This is a screen question. Inspect the screen or use the overlay without sending input.", ok=False)
        if getattr(task.toolbox, "shy_target_stale", False) and tool_call.function.name in safety.ACTION_TOOLS:
            return failed("Previous action was declined or failed. Check the screen before continuing.")
        if tool_call.function.name in canvas_tools and not getattr(task.toolbox, "shy_canvas", False):
            return failed("Stroke input is only available for an explicit canvas drawing request.")
        result = original_run_call(task, tool_call)
        if not result.ok and tool_call.function.name in safety.ACTION_TOOLS:
            task.toolbox.shy_target_stale = True
        return result
    finally:
        current_task.reset(token)


tools.ToolBox.call = call
tools.ToolBox.schemas = schemas
safety.needs_review = review
agent.Agent._record = record
agent.Agent.run = run
agent.Agent.steer = steer
agent.Agent._run_call = run_call
actions._BobMouse.dragTo = drag_to
actions._BobMouse.click = click
actions._BobMouse.scroll = scroll
actions.Executor.type_text = type_text
commands.parse = parse_command
commands.run = quick_command
