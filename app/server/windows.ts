import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

/** Run a fixed script. Values go through the environment so they can't become PowerShell code. */
export async function windowsScript(script: string, values: Record<string, string> = {}, timeout = 5000) {
  const command = "[Console]::OutputEncoding = [Text.UTF8Encoding]::new(); $ErrorActionPreference = 'Stop'; " + script;
  const { stdout } = await exec(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {
    env: { ...process.env, ...values }, windowsHide: true, timeout,
  });
  return stdout.trim();
}

export const windowsOpen = (url: string) => windowsScript('Start-Process -FilePath $env:BOB_LINK', { BOB_LINK: url });

export async function foregroundDrawingApp() {
  const name = await windowsScript(`
    Add-Type 'using System; using System.Runtime.InteropServices; public static class ShyCanvasWindow {
      [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
      [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
    }'
    $window = [ShyCanvasWindow]::GetForegroundWindow()
    if ($window -eq [IntPtr]::Zero) { return }
    [uint32]$processId = 0
    [void][ShyCanvasWindow]::GetWindowThreadProcessId($window, [ref]$processId)
    $app = Get-Process -Id $processId -ErrorAction SilentlyContinue
    if ($app.ProcessName -eq 'mspaint') { 'paint' }
    elseif ($app.MainWindowTitle -match '\\bExcalidraw\\b') { 'excalidraw' }
    elseif ($app.ProcessName -in @('krita','inkscape','blender','photoshop') -or
        $app.MainWindowTitle -match '\\b(?:Figma|Miro|diagrams\\.net|draw\\.io)\\b') { 'canvas' }
  `);
  if (name === 'paint' || name === 'excalidraw' || name === 'canvas') return name;
}

export async function visibleWindowsApp(request: string) {
  const name = /^(?:please\s+)?(?:open|launch|start)\s+(?:the\s+)?(calculator|notepad|paint)(?:\s+app)?[.!?]*$/i.exec(request.trim())?.[1]?.toLowerCase();
  if (!name) return;
  const apps: Record<string, { title: string; process: string; pattern: string }> = {
    calculator: { title: 'Calculator', process: 'CalculatorApp,ApplicationFrameHost', pattern: '^Calculator$' },
    notepad: { title: 'Notepad', process: 'notepad', pattern: '(?:^| - )Notepad$' },
    paint: { title: 'Paint', process: 'mspaint', pattern: '(?:^| - )Paint$' },
  };
  const app = apps[name];
  const visible = await windowsScript(`
    $match = Get-Process -Name ($env:SHY_APP_PROCESSES -split ',') -ErrorAction SilentlyContinue |
      Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -match $env:SHY_APP_TITLE } |
      Select-Object -First 1
    if ($match) { 'visible' }
  `, { SHY_APP_PROCESSES: app.process, SHY_APP_TITLE: app.pattern });
  return visible === 'visible' ? app.title : undefined;
}

export function windowsSpeech(file: string, language: string) {
  return windowsScript(`
    Add-Type -AssemblyName System.Speech
    $recognizers = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
    $wanted = $env:BOB_SPEECH_LANGUAGE
    $recognizer = $recognizers | Where-Object { $_.Culture.Name -eq $wanted } | Select-Object -First 1
    if (-not $recognizer) {
      $recognizer = $recognizers | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq $wanted } | Select-Object -First 1
    }
    if (-not $recognizer -and -not $wanted) {
      $recognizer = $recognizers | Where-Object { $_.Culture.Name -eq [Globalization.CultureInfo]::CurrentUICulture.Name } | Select-Object -First 1
      if (-not $recognizer) { $recognizer = $recognizers | Select-Object -First 1 }
    }
    if (-not $recognizer) { throw 'No compatible Windows speech recognizer is installed.' }
    $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($recognizer)
    try {
      $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
      $engine.SetInputToWaveFile($env:BOB_SPEECH_WAV)
      while ($result = $engine.Recognize()) { $result.Text }
    } finally { $engine.Dispose() }
  `, { BOB_SPEECH_WAV: file, BOB_SPEECH_LANGUAGE: language === 'auto' ? '' : language }, 45_000);
}
