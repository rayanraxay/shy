"""Run with Python 3.13, Pillow and PyInstaller against a trusted Shy engine.
Only synthetic images and simulated UI Automation and mouse endpoints are used.
"""
import runpy
import sys
import unittest
from pathlib import Path
from types import ModuleType, SimpleNamespace as NS
from unittest.mock import Mock, patch

from PIL import Image, ImageDraw
from PyInstaller.archive.readers import CArchiveReader

archive = CArchiveReader(sys.argv.pop(1))
bundle = archive.open_embedded_archive("PYZ.pyz")
sky = sys.modules["opensky"] = ModuleType("opensky")
for name in ("screen", "elements", "commands", "actions", "tools", "safety", "agent", "config"):
    key = "opensky." + name
    module = sys.modules[key] = ModuleType(key)
    setattr(sky, name, module)
    exec(bundle.extract(key), vars(module))

actions = sky.actions
mouse = actions._BobMouse
hook = Path(__file__).resolve().parents[1] / "app/opensky-engine/shy-controls.py"
runpy.run_path(str(hook))


class Precision(unittest.TestCase):
    def setUp(self):
        self.pos = (15, 19)
        self.events = []
        self.now = 0
        self.moves = []

        def move(x, y):
            self.pos = (x, y)
            self.moves.append(self.pos)

        def sleep(seconds):
            self.now += seconds

        self.enterContext(patch.multiple(actions, _bob_set_pos=move, _bob_get_pos=lambda: self.pos,
            _user32=Mock(), _bob_notify=Mock(), _bob_mouse=lambda flag: self.events.append((flag, self.pos, self.now))))
        self.enterContext(patch.object(sky.elements, "make_reader", return_value=None))
        self.enterContext(patch("time.sleep", sleep))
        self.pointer = NS(_x=110, _y=120)
        self.shot = sky.screen.fit(Image.new("RGB", (1600, 900)), 800, -1600, 10)
        self.ex = Mock()
        self.reader = Mock()
        self.box = sky.tools.ToolBox(self.ex, capture=lambda: self.shot, reader=self.reader,
                                    sleep=sleep, clock=lambda: self.now)
        self.box.last = self.shot

    def test_auto_coordinates_recognize_normalized_vision_models(self):
        Config = sky.config.Config
        # Provider bridges are outside this fixture; return the model configured on each instance.
        self.enterContext(patch.object(Config, "resolve", lambda config: (config.base_url, config.model, "")))
        for model in ("qwen/qwen3.5-omni-flash:free", "Qwen/Qwen3-Omni-30B", "qwen3-vl:8b-instruct", "models/gemini-3.5-flash-lite"):
            config = Config(provider="openrouter", base_url="https://example.test/v1", model=model, coordinates="auto")
            self.assertTrue(config.relative_coordinates(), model)
        for model in ("gpt-4.1", "deepseek-v4-flash"):
            config = Config(provider="openrouter", base_url="https://example.test/v1", model=model, coordinates="auto")
            self.assertFalse(config.relative_coordinates(), model)
        explicit = Config(provider="openrouter", base_url="https://example.test/v1", model="qwen3.5-omni-flash", coordinates="pixels")
        self.assertFalse(explicit.relative_coordinates())

    def test_draw_strokes_requires_canvas_mode_and_releases_on_takeover(self):
        paths = {"paths": [[[50, 50], [70, 50], [70, 70]]]}
        self.assertFalse(self.box.call("draw_strokes", paths).ok)
        self.box.shy_canvas = True
        namespace = sky.tools.ToolBox.call.__globals__
        with patch.dict(namespace, {"foreground_target": lambda x, y: 42}):
            self.assertFalse(self.box.call("draw_strokes", {"paths": [[[0, 0], [9000, 0]]]}).ok)
            self.assertEqual(self.events, [])
            self.assertTrue(self.box.call("draw_strokes", paths).ok)
            self.assertEqual([e[0] for e in self.events], [actions._LEFTDOWN, actions._LEFTUP])

            self.assertEqual(self.events[0][1], (-1500, 110))
            self.assertEqual(self.events[1][1], (-1460, 150))
            self.assertEqual(self.pos, (15, 19))
            self.events.clear()
            with patch("time.sleep", lambda _: setattr(self, "pos", (900, 900))):
                with self.assertRaises(RuntimeError):
                    self.box.call("draw_strokes", paths)
            self.assertEqual([e[0] for e in self.events], [actions._LEFTDOWN, actions._LEFTUP])

    def test_existing_canvas_cannot_open_a_different_tab(self):
        task = NS(toolbox=NS(shy_canvas=True, shy_existing_canvas=True))
        call = NS(function=NS(name="open"))
        result = sky.agent.Agent._run_call(task, call)
        self.assertFalse(result.ok)
        self.assertIn("already-open canvas", result.text)

    def test_ellipse_closes_and_fill_rejects_a_leaking_outline(self):
        self.box.shy_canvas = True
        namespace = sky.tools.ToolBox.call.__globals__
        with patch.dict(namespace, {"foreground_target": lambda x, y: 42}):
            self.assertTrue(self.box.call("draw_strokes", {
                "ellipses": [{"cx": 100, "cy": 100, "rx": 28, "ry": 14}]
            }).ok)
        self.assertEqual(self.events[0][1], self.events[-1][1])
        self.assertEqual([event[0] for event in self.events], [actions._LEFTDOWN, actions._LEFTUP])
        image = Image.new("RGB", (100, 100), "white")
        pen = ImageDraw.Draw(image)
        pen.ellipse((15, 20, 85, 80), outline="black", width=2)
        enclosed = namespace["enclosed_region"]
        self.assertTrue(enclosed(image, (50, 50)))
        self.assertFalse(enclosed(image, (5, 5)))
        pen.rectangle((44, 16, 55, 26), fill="white")
        self.assertFalse(enclosed(image, (50, 50)))

    def test_paint_fill_only_sends_input_for_checked_regions(self):
        self.box.shy_canvas = True
        self.box.last.image.paste("black", (40, 40, 160, 140))
        self.box.last.image.paste("white", (44, 44, 156, 136))
        api = actions._user32
        api.GetForegroundWindow.return_value = 42

        def title(_, text, size):
            text.value = "Untitled - Paint"
            return len(text.value)

        api.GetWindowTextW.side_effect = title
        with patch.dict(sky.tools.ToolBox.call.__globals__, {"foreground_target": lambda x, y: 42}):
            args = {"left": 20, "top": 20, "right": 190, "bottom": 170}
            self.assertFalse(self.box.call("fill_regions", {**args, "points": [[100, 90], [30, 30]]}).ok)
            self.ex.click.assert_not_called()
            self.assertTrue(self.box.call("fill_regions", {**args, "points": [[100, 90]]}).ok)
            self.ex.click.assert_called_once_with(-1400, 190)

    def test_screen_question_cannot_dispatch_a_click(self):
        call = NS(function=NS(name="click"))
        task = NS(shy_read_only=True, toolbox=self.box)
        result = sky.agent.Agent._run_call(task, call)
        self.assertFalse(result.ok)
        self.assertIn("without sending input", result.text)
        self.assertEqual(self.events, [])

    def test_click_holds_target_until_release_and_restores(self):
        mouse.click(self.pointer, 40, 60, clicks=2, interval=.06)
        self.assertEqual([e[1] for e in self.events], [(40,60)]*4)
        self.assertGreaterEqual(self.events[1][2] - self.events[0][2], .016)
        self.assertEqual(self.moves.count((15,19)), 1)
        self.assertEqual(self.pos, (15,19))

    def test_unreachable_click_and_drag_send_no_button_event(self):
        with patch.object(actions, "_bob_set_pos", lambda *_: None):
            for fn in (mouse.click, mouse.dragTo):
                with self.assertRaises(RuntimeError):
                    fn(self.pointer, 800, 400)
                self.assertEqual(self.events, [])

    def test_drag_grabs_before_moving_and_lands_before_release(self):
        mouse.dragTo(self.pointer, 1510, 720, duration=.3)
        self.assertEqual([e[1] for e in self.events], [(110,120),(1510,720)])
        self.assertLessEqual(abs(self.moves[1][0]-110), 10)
        self.assertGreaterEqual(self.events[1][2], .3)
        self.assertEqual(self.pos, (15,19))

    def test_drag_releases_on_takeover_without_warping_back(self):
        def takeover(*_):
            self.pos = (900,900)
        with patch("time.sleep", takeover), self.assertRaises(RuntimeError):
            mouse.dragTo(self.pointer, 650, 720)
        self.assertEqual([e[0] for e in self.events], [actions._LEFTDOWN,actions._LEFTUP])
        self.assertEqual(self.pos, (900,900))

    def test_normalized_drag_and_stale_destination(self):
        self.box.relative = True
        args = dict(x=125,y=200,x2=750,y2=800)
        self.assertTrue(self.box.call("drag", args).ok)
        self.ex.drag.assert_called_once_with(-1400,190,-400,730)
        self.shot = sky.screen.fit(Image.new("RGB", (1600,900)),800,-1600,10)
        self.shot.image.paste("white",(570,330,630,390))
        self.assertFalse(self.box.call("drag",args).ok)
        self.assertEqual(self.ex.drag.call_count,1)

    def test_unchanged_target_limits_near_duplicate_clicks(self):
        for i in range(12):
            self.box.call("click",dict(x=240+i%3,y=210))
            self.box.shy_target_stale = False  # next model turn
        self.assertLessEqual(self.ex.click.call_count,2)
        self.assertGreater(self.ex.click.call_count,0)

    def test_focus_did_not_move_to_named_field(self):
        self.box.elements = [NS(enabled=True,role="field",live=NS(CurrentHasKeyboardFocus=False))]
        result = self.box.call("type_text",dict(element=1,text="private draft"))
        self.ex.type_text.assert_not_called()
        self.assertFalse(result.ok)

    def test_focus_and_type_in_one_call(self):
        live = NS(CurrentHasKeyboardFocus=True,CurrentIsPassword=False,CurrentIsEnabled=True)
        self.box.elements = [NS(enabled=True,role="field",live=live)]
        self.assertTrue(self.box.call("type_text",dict(element=1,text="Hello!")).ok)
        self.reader.focus.assert_called_once()
        self.ex.type_text.assert_called_once_with("Hello!")

    def test_click_then_type_rejects_different_field(self):
        rect = NS(left=-1500,top=50,right=-1300,bottom=130)
        field = NS(CurrentHasKeyboardFocus=True,CurrentIsPassword=False,CurrentControlType=50004,
                   CurrentBoundingRectangle=rect,CurrentIsEnabled=True)
        self.reader._state.return_value = (NS(GetFocusedElement=lambda:field),None)
        self.box.call("click",dict(x=600,y=300))
        result = self.box.call("type_text",dict(text="Hello!"))
        self.ex.type_text.assert_not_called()
        self.assertFalse(result.ok)

    def test_quick_dictation_never_swallows_target_or_followup(self):
        for text in ('type "Hello!" in the search bar','type test into the name field',
                     'type Hello and press Enter','write hello on the overlay','type at 40,50: hello'):
            self.assertIsNone(sky.commands.parse(text),text)
        self.assertEqual(sky.commands.parse("type Hello!").steps,[("type","Hello!")])

    def test_unverified_quick_dictation_is_blocked(self):
        with self.assertRaises(RuntimeError):
            sky.commands.run(sky.commands.parse("type Hello!"), self.ex)
        self.ex.type_text.assert_not_called()

    def test_windows_single_line_text_uses_one_unicode_batch(self):
        from ctypes import sizeof
        ex = actions.Executor()
        text = "Shift! café اردو 🖊"
        units = text.encode("utf-16-le")
        def send(count, inputs, size):
            self.assertEqual(count,len(units))
            self.assertEqual(size,40)
            self.assertEqual(sizeof(inputs),size*count)
            for i in range(0,count,2):
                self.assertEqual(inputs[i].key.scan,int.from_bytes(units[i:i+2],"little"))
                self.assertEqual((inputs[i].key.flags,inputs[i+1].key.flags),(4,6))
            return count
        actions._user32.SendInput.side_effect = send
        with patch.object(actions.Executor,"_gui",return_value=Mock()), patch.dict(sys.modules,pyperclip=Mock()):
            ex.type_text(text)
        actions._user32.SendInput.assert_called_once()

    def controls(self):
        self.box.elements = [sky.elements.Element("row","Source",True,(-1490,55,-1430,85)),
                             sky.elements.Element("row","Target",True,(-420,390,-320,418))]

    def test_drag_between_accessible_controls_uses_physical_centers(self):
        self.controls()
        self.box.relative = True
        self.assertTrue(self.box.call("drag_controls",dict(element=1,destination=2)).ok)
        self.ex.drag.assert_called_once_with(-1460,70,-370,404)
        self.assertEqual(self.reader.check.call_count,2)
        self.assertIn("drag_controls",sky.safety.ACTION_TOOLS)

    def test_stale_accessible_destination_never_drags(self):
        self.controls()
        self.reader.check.side_effect = [None,sky.elements.Stale()]
        self.assertFalse(self.box.call("drag_controls",dict(element=1,destination=2)).ok)
        self.ex.drag.assert_not_called()

    def test_mark_control_uses_live_bounds(self):
        self.controls()
        self.box.overlay = Mock()
        self.assertTrue(self.box.call("mark_control",dict(element=2,shape="box")).ok)
        geom = self.box.overlay.annotate.call_args.args[1]
        self.assertEqual((geom["x"]+geom["w"]/2,geom["y"]+geom["h"]/2),(-370,404))
        self.assertGreaterEqual(geom["w"],100)

    def test_declined_drag_skips_followup_actions(self):
        self.controls()
        task = sky.agent.Agent(None,"test",self.box,confirm=lambda _:False,confirm_all=True)
        command = NS(function=NS(name="drag_controls",arguments='{"element":1,"destination":2}'))
        config = Mock()
        config.read_text.return_value = '{"confirm_all_actions":true}'
        with patch.dict(sky.safety.needs_review.__globals__, approval_file=config):
            self.assertFalse(task._run_call(command).ok)
        self.assertFalse(self.box.call("click",dict(x=5,y=7)).ok)
        self.ex.drag.assert_not_called()
        self.ex.click.assert_not_called()

    def test_repeated_accessibility_presses_stop_too(self):
        self.controls()
        for _ in range(12):
            self.box.call("press",dict(element=1))
            self.box.shy_target_stale = False
        self.assertEqual(self.reader.press.call_count,2)

    def test_no_control_tools_without_a_reader(self):
        self.box.reader = None
        self.assertFalse({"drag_controls","mark_control"} & {s["function"]["name"] for s in self.box.schemas()})

    def test_click_effect_sent_after_restoring_physical_pointer(self):
        positions = []
        actions._bob_notify.side_effect = lambda *_: positions.append(self.pos)
        mouse.click(self.pointer, 500, 600)
        self.assertTrue(positions)
        self.assertTrue(all(p==(15,19) for p in positions))

    def test_single_visible_button_uses_invoke_without_moving_mouse(self):
        self.box.elements = [sky.elements.Element("button","Options",True,(-1420,60,-1380,100))]
        actions._user32.WindowFromPhysicalPoint.return_value = 9
        actions._user32.GetAncestor.return_value = 7
        actions._user32.GetForegroundWindow.return_value = 7
        self.reader.press.return_value = "invoke"
        result = self.box.call("click",dict(x=100,y=35))
        self.assertTrue(result.ok)
        self.reader.check.assert_called_once()
        self.reader.press.assert_called_once()
        self.ex.click.assert_not_called()
        self.assertFalse(self.moves)

    def test_scroll_over_foreground_window_leaves_mouse_alone(self):
        actions._user32.WindowFromPhysicalPoint.return_value = 9
        actions._user32.GetAncestor.return_value = 7
        actions._user32.GetForegroundWindow.return_value = 7
        actions._user32.PostMessageW.return_value = 1
        mouse.scroll(self.pointer,-2,400,500)
        self.assertEqual(self.moves,[])
        self.assertEqual(actions._user32.PostMessageW.call_args.args[1],0x020A)

    def test_user_motion_before_press_cancels_automation(self):
        actions._bob_notify.side_effect = lambda *_: setattr(self,"pos",(505,120))
        with self.assertRaises(RuntimeError):
            mouse.click(self.pointer, 100, 400)
        self.assertFalse(self.events)
        self.assertEqual(self.pos,(505,120))


if __name__ == "__main__":
    unittest.main()
