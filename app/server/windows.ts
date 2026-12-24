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
