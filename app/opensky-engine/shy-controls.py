from contextvars import ContextVar
import json
import math
import os
from pathlib import Path
import re
import time

from opensky import actions, agent, safety, tools


original_call = tools.ToolBox.call
original_review = safety.needs_review
original_record = agent.Agent._record
original_run = agent.Agent.run
original_steer = agent.Agent.steer
original_run_call = agent.Agent._run_call
original_click = actions._BobMouse.click
current_task = ContextVar("shy_current_task", default=None)
approval_file = Path(os.environ.get("OPENSKY_HOME") or Path.home() / ".opensky") / "config.json"
risky_request = re.compile(
    r"\b(?:send|delete|erase|discard|pay|buy|purchase|checkout|submit|publish|transfer|uninstall|reset|sign out|log out|close)\b"
    r"|حذف|بھیج|مٹا|خرید|ادائیگی|भेज|मिटा|हटा|खरीद|भुगतान",
    re.IGNORECASE,
)
coordinate = {"type": "number", "description": "Coordinate in screenshot pixels."}
point = {"x": coordinate, "y": coordinate}
square = {"type": "string", "pattern": "^[a-h][1-8]$"}
new_tools = [
    tools._fn("hover", "Move the real pointer to the target briefly to reveal a hover state.", point, ["x", "y"]),
    tools._fn("click_hold", "Hold the left button briefly, then always release it. Use drag for a hold-and-move.",
              {**point, "seconds": {"type": "number", "minimum": 0.15, "maximum": 1}}, ["x", "y", "seconds"]),
    tools._fn("chess_move", "Move a chess piece between square centers. Give the exact playable board edges, board orientation, and verified legal squares. Use clicks first, or drag only if the board requires it.",
              {**dict.fromkeys(("left", "top", "right", "bottom"), coordinate),
               "bottom_side": {"type": "string", "enum": ["white", "black"]},
               "source": square, "destination": square,
               "method": {"type": "string", "enum": ["click", "drag"]}},
              ["left", "top", "right", "bottom", "bottom_side", "source", "destination"]),
]
tools.SCHEMAS.extend(new_tools)
tools.RELATIVE_SCHEMAS.extend(tools._relative(new_tools))
control_names = {"hover", "click_hold", "chess_move"}
pointer_actions = {"click", "double_click", "right_click", "drag", "scroll", "hover", "click_hold"}
safety.ACTION_TOOLS = {*safety.ACTION_TOOLS, *control_names}


def review(name, args, confirm_all, control=None):
    if name not in safety.ACTION_TOOLS:
        return False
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
    checked_name = "click" if name == "click_hold" else name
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
    if not still_at(point):
        raise RuntimeError("You moved the mouse, so Shy released it.")


def click(mouse, *args, **kwargs):
    result = original_click(mouse, *args, **kwargs)
    actions._bob_notify("click", mouse._x, mouse._y)
    return result


def drag_to(mouse, x=None, y=None, duration=0.0, button="left", **kwargs):
    if x is None or y is None:
        return
    start = mouse._x, mouse._y
    target = int(x), int(y)
    previous = actions._bob_get_pos()
    down, up = actions._BUTTONS.get(str(button).lower(), (actions._LEFTDOWN, actions._LEFTUP))
    duration = max(0.08, float(duration or 0.2))
    steps = max(4, math.ceil(duration / 0.02))
    point = start
    actions._bob_notify("pulse", *start)
    actions._bob_set_pos(*start)
    actions._bob_mouse(down)
    try:
        for index in range(1, steps + 1):
            check_pointer_owner(point)
            point = tuple(round(a + (b - a) * index / steps) for a, b in zip(start, target))
            actions._bob_set_pos(*point)
            if index == steps or index % 4 == 0:
                actions._bob_notify("move", *point)
            time.sleep(duration / steps)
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
    old, new = (shot.image.crop(box).convert("RGB").resize((12, 12)).getdata() for shot in (before, after))
    delta = sum(abs(a - b) for p, q in zip(old, new) for a, b in zip(p, q))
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
    return None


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


def call(toolbox, name, args):
    if getattr(toolbox, "shy_target_stale", False) and name in safety.ACTION_TOOLS:
        return failed("Input skipped because an earlier target changed. Inspect the new screenshot first.")
    if name in pointer_actions:
        not_ready = check_pointer_target(toolbox, name, args)
        if not_ready is not None:
            return not_ready
    if name not in control_names:
        return original_call(toolbox, name, args)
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
    if not 0.15 <= seconds <= 1:
        return failed("The hold time must be between 0.15 and 1 second.")
    previous = actions._bob_get_pos()
    gui.moveTo(x, y)
    actions._bob_set_pos(x, y)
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
    task.shy_risky_request = bool(risky_request.search(user_text))
    return original_run(task, user_text, *args, **kwargs)


def steer(task, text):
    task.shy_risky_request = getattr(task, "shy_risky_request", False) or bool(risky_request.search(text))
    return original_steer(task, text)


def run_call(task, tool_call):
    token = current_task.set(task)
    try:
        return original_run_call(task, tool_call)
    finally:
        current_task.reset(token)


tools.ToolBox.call = call
safety.needs_review = review
agent.Agent._record = record
agent.Agent.run = run
agent.Agent.steer = steer
agent.Agent._run_call = run_call
actions._BobMouse.dragTo = drag_to
actions._BobMouse.click = click
