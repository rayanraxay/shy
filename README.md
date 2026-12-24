<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/shy-dark.png">
    <img src="docs/assets/shy-light.png" width="144" alt="Shy app icon">
  </picture>
</p>

<h1 align="center">Shy</h1>
<p align="center"><strong>You talk. Shy does.</strong></p>
<p align="center">An open-source Skydive alternative with voice-controlled desktop actions on Windows and chat and cloud voice previews for macOS and Linux.</p>
<p align="center"><a href="https://rayanraxay.github.io/shy/">Website</a> · <a href="https://github.com/rayanraxay/shy/releases/latest">Download Shy</a> · <a href="https://github.com/rayanraxay/shy/issues">Report a problem</a></p>

<p align="center">
  <img src="docs/assets/screenshots/windows-island.png" width="840" alt="Shy's Windows island with a sample Downloads request in the chat composer">
</p>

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
| Windows x64 | [Shy Setup (.exe)](https://github.com/rayanraxay/shy/releases/download/v0.0.6/Shy-Setup-0.0.6-x64.exe) | Desktop actions, chat, and voice. Unsigned. |
| Mac with Apple Silicon | [Installer ZIP](https://github.com/rayanraxay/shy/releases/download/v0.0.6/Shy-Preview-0.0.6-mac-arm64.zip) | Chat and cloud voice preview. Not notarized. |
| Intel Mac | [Installer ZIP](https://github.com/rayanraxay/shy/releases/download/v0.0.6/Shy-Preview-0.0.6-mac-x64.zip) | Chat and cloud voice preview. Not notarized. |
| Debian / Ubuntu x64 | [Debian package (.deb)](https://github.com/rayanraxay/shy/releases/download/v0.0.6/shy-preview_0.0.6_amd64.deb) | Chat and cloud voice preview. |

The Mac and Linux packages were checked for integrity but have not been run-tested on those platforms. They do not include desktop control. See the [release notes](https://github.com/rayanraxay/shy/releases/tag/v0.0.6) for installation and verification.

## Source and credits

`app/` contains Shy’s Electron shell, local server, and bundled island UI. `docs/` is the GitHub Pages site. The native Windows runtime and bundled transcription model are distributed in the installer rather than tracked in Git.

Shy builds on [Bob the Notchling](https://github.com/Souravdey777/notchling) by Sourav Dey and uses the [OpenSky](https://github.com/Abhishek764/opensky) engine on Windows. See the [MIT license](LICENSE) and [OpenSky attribution](licenses/OpenSky-MIT.txt). Shy is an independent project, unaffiliated with OpenAI.
