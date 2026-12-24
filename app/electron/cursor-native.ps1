# Resident helper: hides the real Windows cursor while Bob works (so only Bob's own overlay cursor is seen)
# and puts the user's cursor back at its original position when he stops. Reads commands on stdin:
#   hide | show | quit
$ErrorActionPreference = 'SilentlyContinue'
$stateFile = Join-Path $env:TEMP 'bob-real-cursor.json'
$blankCur = Join-Path $PSScriptRoot 'blank.cur'

Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class BobCursorNative {
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr LoadCursorFromFile(string lpFileName);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetSystemCursor(IntPtr hcur, uint id);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, IntPtr pvParam, uint fWinIni);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetCursorPos(out POINT p);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetCursorPos(int X, int Y);

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    public static bool HideAll(string curPath) {
        uint[] ids = { 32512, 32513, 32514, 32515, 32516, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651 };
        bool any = false;
        foreach (uint id in ids) {
            IntPtr h = LoadCursorFromFile(curPath);
            if (h != IntPtr.Zero && SetSystemCursor(h, id)) any = true;
        }
        return any;
    }

    public static bool RestoreAll() {
        return SystemParametersInfo(0x0057, 0, IntPtr.Zero, 0);
    }
}
"@

$hidden = $false

function Hide-RealCursor {
    if ($script:hidden) { return }
    try {
        $pt = [BobCursorNative+POINT]::new()
        if ([BobCursorNative]::GetCursorPos([ref]$pt)) {
            [IO.File]::WriteAllText($stateFile, ('{"x":' + $pt.X + ',"y":' + $pt.Y + '}'))
        }
        [void][BobCursorNative]::HideAll($blankCur)
        $script:hidden = $true
    } catch { }
}

function Show-RealCursor {
    if (-not $script:hidden) { return }
    try {
        [void][BobCursorNative]::RestoreAll()
        if (Test-Path $stateFile) {
            try {
                $s = [IO.File]::ReadAllText($stateFile) | ConvertFrom-Json
                [void][BobCursorNative]::SetCursorPos([int]$s.x, [int]$s.y)
            } catch { }
            Remove-Item $stateFile -ErrorAction SilentlyContinue
        }
    } catch { }
    $script:hidden = $false
}

try {
    [Console]::Out.WriteLine('ready')
    [Console]::Out.Flush()
    while ($true) {
        $line = [Console]::In.ReadLine()
        if ($null -eq $line) { break }
        $cmd = $line.Trim().ToLowerInvariant()
        if ($cmd -eq 'hide') { Hide-RealCursor }
        elseif ($cmd -eq 'show') { Show-RealCursor }
        elseif ($cmd -eq 'quit') { Show-RealCursor; break }
        [Console]::Out.WriteLine('ok')
        [Console]::Out.Flush()
    }
} finally {
    Show-RealCursor
}
