using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Automation;

public static class BobDesktopInput {
    [StructLayout(LayoutKind.Sequential)]
    struct Mouse { public int x, y; public uint data, flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)]
    struct Key { public ushort vk, scan; public uint flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Explicit)]
    struct InputData {
        [FieldOffset(0)] public Mouse mouse;
        [FieldOffset(0)] public Key key;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Input { public uint type; public InputData data; }
    [StructLayout(LayoutKind.Sequential)]
    struct PhysicalPoint { public int x, y; }

    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool SetPhysicalCursorPos(int x, int y);
    [DllImport("user32.dll")]
    static extern bool GetPhysicalCursorPos(out PhysicalPoint point);
    [DllImport("user32.dll")]
    static extern IntPtr WindowFromPhysicalPoint(PhysicalPoint point);
    [DllImport("user32.dll")]
    static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern bool PostMessageW(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint process);

    static void Send(Input[] inputs) {
        if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) != inputs.Length)
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Windows did not accept input.");
    }

    static void Pointer(int x, int y) {
        if (!SetPhysicalCursorPos(x, y)) throw new Win32Exception(Marshal.GetLastWin32Error(), "Windows did not move the pointer.");
        CheckPoint(x, y);
    }

    static void CheckPoint(int x, int y) {
        PhysicalPoint actual;
        if (!GetPhysicalCursorPos(out actual) || actual.x != x || actual.y != y)
            throw new InvalidOperationException("The pointer moved off target.");
    }

    static void MouseEvent(uint flags, int change) {
        Mouse mouse = new Mouse { flags = flags, data = unchecked((uint)change) };
        Send(new[] { new Input { data = new InputData { mouse = mouse } } });
    }

    static void DownUp(uint down, uint up, Action during) {
        MouseEvent(down, 0);
        try { during(); }
        finally { MouseEvent(up, 0); }
    }

    static void Click(bool right) {
        DownUp(right ? 0x0008u : 0x0002u, right ? 0x0010u : 0x0004u, delegate { Thread.Sleep(35); });
    }

    static bool FocusedAt(int x, int y) {
        var focused = AutomationElement.FocusedElement;
        if (focused == null) return false;
        var info = focused.Current;
        if (!info.HasKeyboardFocus || info.IsPassword || !info.IsEnabled ||
            !info.BoundingRectangle.Contains(x, y)) return false;
        return info.ControlType == ControlType.Edit || info.ControlType == ControlType.Document ||
            info.ControlType == ControlType.ComboBox;
    }

    static void TypeText(int x, int y, string text, uint bobPid) {
        var field = WindowFromPhysicalPoint(new PhysicalPoint { x = x, y = y });
        var expected = GetAncestor(field, 2);
        uint fieldPid;
        GetWindowThreadProcessId(expected, out fieldPid);
        if (expected == IntPtr.Zero || fieldPid == 0 || fieldPid == bobPid)
            throw new InvalidOperationException("Choose a text field outside Bob.");
        CheckPoint(x, y);
        Click(false);
        for (int i = 0; i < 10; i++) {
            if (GetForegroundWindow() == expected && FocusedAt(x, y)) break;
            Thread.Sleep(25);
        }
        Input[] inputs = new Input[text.Length * 2];
        for (int i = 0; i < text.Length; i++) {
            Key key = new Key { scan = text[i], flags = 0x0004u };
            inputs[2 * i] = new Input { type = 1, data = new InputData { key = key } };
            key.flags |= 0x0002u;
            inputs[2 * i + 1] = new Input { type = 1, data = new InputData { key = key } };
        }
        if (GetForegroundWindow() != expected || !FocusedAt(x, y) || GetForegroundWindow() != expected)
            throw new InvalidOperationException("The selected field did not take focus.");
        if (inputs.Length > 0) Send(inputs);
    }

    public static void Run(string op, int x, int y, int x2, int y2, int amount, string option, string text, uint bobPid) {
        PhysicalPoint original;
        if (!GetPhysicalCursorPos(out original)) throw new InvalidOperationException("Could not read the pointer.");
        if (op == "move") { Pointer(x,y); return; }
        if (op == "scroll" || (op == "click" && option == "left")) {
            var hwnd = WindowFromPhysicalPoint(new PhysicalPoint { x=x, y=y });
            if (hwnd != IntPtr.Zero && GetAncestor(hwnd,2) == GetForegroundWindow()) {
                if (op == "scroll" && x == (short)x && y == (short)y) {
                    bool sideways = option == "left" || option == "right";
                    int units = (option == "down" || option == "left" ? -1 : 1) * Math.Max(1,Math.Min(15,amount)) * 120;
                    if (PostMessageW(hwnd,sideways ? 0x020Eu : 0x020Au, (IntPtr)(units << 16), (IntPtr)((x & 65535) | (y << 16)))) return;
                } else if (op == "click") {
                    var el = AutomationElement.FromPoint(new System.Windows.Point(x,y));
                    object pattern;
                    if (el != null && el.Current.IsEnabled && (el.Current.ControlType == ControlType.Button ||
                        el.Current.ControlType == ControlType.Hyperlink) && el.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) {
                        CheckPoint(original.x,original.y);
                        ((InvokePattern)pattern).Invoke();
                        return;
                    }
                }
            }
        }
        CheckPoint(original.x,original.y);
        if (x != original.x || y != original.y) Pointer(x,y);
        try { Perform(op,x,y,x2,y2,amount,option,text,bobPid); }
        finally {
            var tx = op == "drag" ? x2 : x;
            var ty = op == "drag" ? y2 : y;
            PhysicalPoint actual;
            if ((tx != original.x || ty != original.y) && GetPhysicalCursorPos(out actual) &&
                actual.x == tx && actual.y == ty) SetPhysicalCursorPos(original.x,original.y);
        }
    }

    static void Perform(string op, int x, int y, int x2, int y2, int amount, string option, string text, uint bobPid) {
        switch (op) {
            case "click":
                Click(option == "right");
                if (option == "double") { Thread.Sleep(70); CheckPoint(x, y); Click(false); }
                return;
            case "scroll":
                bool horizontal = option == "left" || option == "right";
                int delta = (option == "down" || option == "left" ? -1 : 1) * Math.Max(1, Math.Min(15, amount)) * 120;
                MouseEvent(horizontal ? 0x1000u : 0x0800u, delta);
                return;
            case "hold":
                DownUp(0x0002u, 0x0004u, delegate { Thread.Sleep(Math.Max(100, Math.Min(3000, amount))); });
                return;
            case "drag":
                double distance = Math.Sqrt(Math.Pow(x2-x,2) + Math.Pow(y2-y,2));
                if (distance == 0) throw new ArgumentException("Choose two distinct points.");
                int steps = Math.Max(10, Math.Min(48, (int)Math.Ceiling(distance / 32)));
                DownUp(0x0002u, 0x0004u, delegate {
                    Thread.Sleep(50);
                    int px = x, py = y;
                    double grab = Math.Min(1, 8 / distance);
                    for (int i = 0; i <= steps; i++) {
                        CheckPoint(px, py);
                        double progress = grab + (1 - grab) * i / steps;
                        px = x + (int)Math.Round((x2-x)*progress);
                        py = y + (int)Math.Round((y2-y)*progress);
                        Pointer(px, py);
                        Thread.Sleep(i == steps ? 35 : 10);
                    }
                    CheckPoint(px, py);
                });
                return;
            case "type":
                TypeText(x, y, text, bobPid);
                return;
            default: throw new ArgumentException("Unknown input action.");
        }
    }

    public static int Main(string[] args) {
        if (args.Length == 1 && args[0] == "--check") return 0;
        if (args.Length != 1 || args[0] != "--input") return 1;
        Func<string,string> read = key => Environment.GetEnvironmentVariable("BOB_INPUT_" + key);
        try {
            Run(read("OP"), Int32.Parse(read("X")), Int32.Parse(read("Y")), Int32.Parse(read("X2")),
                Int32.Parse(read("Y2")), Int32.Parse(read("AMOUNT")), read("OPTION"), read("TEXT"), UInt32.Parse(read("PID")));
            return 0;
        } catch (Exception) { return 2; }
    }
}
