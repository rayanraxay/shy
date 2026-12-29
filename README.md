<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/shy-dark.png">
    <img src="docs/assets/shy-light.png" width="144" alt="Shy app icon">
  </picture>
</p>

<h1 align="center">Shy</h1>
<p align="center"><strong>You talk. Shy does.</strong></p>
<p align="center">An open-source Skydive alternative for voice-controlled desktop tasks on Windows, macOS and Linux.</p>
<p align="center"><a href="https://rayanraxay.github.io/shy/">Website</a> · <a href="https://github.com/rayanraxay/shy/releases/latest">Download Shy</a> · <a href="https://github.com/rayanraxay/shy/issues">Report a problem</a></p>

https://github.com/user-attachments/assets/acb2d156-72a7-4195-8b23-a56a37343de5

## A small island for hands-free work

On Windows, press **Ctrl + Shift + Space** and ask Shy to do something, like “Open Downloads.” Watch it work from the compact floating island. You can change the shortcut, choose when desktop actions require approval, and change where Shy stores its settings.

Shy lets you choose a reasoning model and configure transcription separately. You can also choose the language Shy replies in and the voice it speaks with.

## Screenshots

| Voice & mic | Desktop controls |
| --- | --- |
| [![Shy Settings with the searchable speaking voice picker open](docs/assets/screenshots/voice-settings.png)](docs/assets/screenshots/voice-settings.png) | [![Shy Settings with the hands-free shortcut, approval policy, and cursor controls](docs/assets/screenshots/desktop-controls.png)](docs/assets/screenshots/desktop-controls.png) |
| Search speaking voices and configure your mic. | Change your shortcut, approval settings, and cursor. |

Screenshots show Shy’s Windows interface with demo settings.

## Download

| Platform | Installer | What’s available |
| --- | --- | --- |
| Windows x64 | [Shy Setup (.exe)](https://github.com/rayanraxay/shy/releases/download/v0.0.1/Shy-Setup-0.0.1-x64.exe) | Desktop control, chat and voice. Unsigned installer. |
| Mac with Apple Silicon | [Disk image (.dmg)](https://github.com/rayanraxay/shy/releases/download/v0.0.1/Shy-0.0.1-mac-arm64.dmg) | macOS 13 or newer. Ad-hoc signed, not notarized. |
| Intel Mac | [Disk image (.dmg)](https://github.com/rayanraxay/shy/releases/download/v0.0.1/Shy-0.0.1-mac-x64.dmg) | macOS 13 or newer. Ad-hoc signed, not notarized. |
| Debian / Ubuntu x64 | [Debian package (.deb)](https://github.com/rayanraxay/shy/releases/download/v0.0.1/shy_0.0.1_amd64.deb) | Use X11 for mouse, keyboard and visual tasks. |

## Mac and Linux setup

Quit any earlier copy of Shy Preview. On Mac, drag Shy from the disk image into Applications. Gatekeeper may block launch because the app is not notarized. On Linux, run `sudo apt install ./shy_0.0.1_amd64.deb` from your download directory.

Open chat with **Cmd + Option + Space** on Mac or **Ctrl + Alt + Space** on Linux. Try **Open Downloads**, **Open Calculator**, **Open github.com** or **Create a folder named Notes in Documents**. These commands work without a model key, including on Wayland. Type **Desktop help** for more examples.

For voice input, choose a transcription service or install `whisper-cli` from whisper.cpp and download a speech model in Settings. Press **Cmd + Shift + Space** on Mac or **Ctrl + Shift + Space** on Linux to talk.

For visual requests, choose an image-capable model and start with **Use my screen to…**. Shy asks before sending up to 12 main-display images to that model, then asks separately before each mouse or keyboard action. Check which app will receive input before approving it. On Mac, grant Accessibility for input and Screen Recording for screen sharing. On Linux, use an X11 session. See the [release notes](https://github.com/rayanraxay/shy/releases/latest) for installation and checksums.

## Building and testing

With Node 24, run `npm ci --prefix app --ignore-scripts` and `node --test tests/*.mjs`. With Python 3.10+, run `python3 build/desktop.py linux-x64`, or on macOS use `darwin-arm64` or `darwin-x64`. The build verifies the Electron archive and writes the installer to `dist/`. The [desktop workflow](.github/workflows/desktop.yml) checks installed packages on disposable runners.

In Windows x64 builds from this source, open **Settings → Models → Local models → Dive-Vision 0.8B**, choose a model folder, and download the roughly 680 MB pack. Select Dive Vision as your primary or fallback brain in the same Models tab. Shy runs the model locally through [llama.cpp](https://github.com/ggml-org/llama.cpp). For direct screen questions such as “What is on my screen?”, Shy asks permission before taking a screenshot. Desktop actions use Shy’s existing controls and approval settings.

## Source and credits

`app/` contains Shy’s Electron shell, local server, and bundled island UI. `docs/` is the GitHub Pages site. The native Windows runtime and bundled transcription model are distributed in the installer rather than tracked in Git.

Shy builds on [Bob the Notchling](https://github.com/Souravdey777/notchling) by Sourav Dey. See the [MIT license](LICENSE) and [third-party notices](licenses/). Shy is an independent project, unaffiliated with OpenAI.

Thanks to Ali Sharjeel and the [BUA Dive contributors](https://github.com/AliSharjeell/BUADive) for the desktop interaction reference and [Dive-Vision 0.8B](https://huggingface.co/alisharjeell/dive-vision-0.8b-gguf). See the [BUA Dive MIT notice](licenses/BUADive-MIT.txt).
