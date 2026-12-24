using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Threading;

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
    static extern IntPtr WindowFromPhysicalPoint(PhysicalPoint point);
    [DllImport("user32.dll")]
    static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint process);

    static void Send(Input[] inputs) {
        if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) != inputs.Length)
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Windows did not accept input.");
    }

    static void Pointer(int x, int y) {
        if (!SetPhysicalCursorPos(x, y)) throw new Win32Exception(Marshal.GetLastWin32Error(), "Windows did not move the pointer.");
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

    static void TypeText(int x, int y, string text, uint bobPid) {
        var field = WindowFromPhysicalPoint(new PhysicalPoint { x = x, y = y });
        var expected = GetAncestor(field, 2);
        uint fieldPid;
        GetWindowThreadProcessId(expected, out fieldPid);
        if (expected == IntPtr.Zero || fieldPid == 0 || fieldPid == bobPid)
            throw new InvalidOperationException("Choose a text field outside Bob.");
        Click(false);
        Thread.Sleep(180);
        var target = GetForegroundWindow();
        if (target != expected)
            throw new InvalidOperationException("The selected target did not take focus.");
        Input[] inputs = new Input[text.Length * 2];
        for (int i = 0; i < text.Length; i++) {
            Key key = new Key { scan = text[i], flags = 0x0004u };
            inputs[2 * i] = new Input { type = 1, data = new InputData { key = key } };
            key.flags |= 0x0002u;
            inputs[2 * i + 1] = new Input { type = 1, data = new InputData { key = key } };
        }
        if (GetForegroundWindow() != target)
            throw new InvalidOperationException("The target window changed before typing.");
        if (inputs.Length > 0) Send(inputs);
    }

    public static void Run(string op, int x, int y, int x2, int y2, int amount, string option, string text, uint bobPid) {
        Pointer(x, y);
        switch (op) {
            case "move": return;
            case "click":
                Click(option == "right");
                if (option == "double") { Thread.Sleep(95); Click(false); }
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
                DownUp(0x0002u, 0x0004u, delegate {
                    Thread.Sleep(120);
                    for (int i = 1; i <= 20; i++) {
                        Pointer(x + (x2 - x) * i / 20, y + (y2 - y) * i / 20);
                        Thread.Sleep(18);
                    }
                });
                return;
            case "type":
                TypeText(x, y, text, bobPid);
                return;
            default: throw new ArgumentException("Unknown input action.");
        }
    }
}
