# Hearth

**A private AI assistant for Windows and Linux that does real work on your computer.** It plans, edits files, runs commands, tests what it built in a browser, reads and writes documents, and fixes its own mistakes. The AI model runs on your own hardware. There is no account, no API key, no cloud model and no telemetry.

You do not have to know anything about local AI. Hearth looks at your computer, says which model fits and why, and installs it when you agree.

![Hearth working on a task](docs/images/work.png)

## What it does

- **Finds the right model.** It reads your processor, memory and graphics cards and recommends a model for everyday use, programming, autonomous work, long texts and more. Every recommendation has reasons, and estimated speeds are never mixed up with measured ones.
- **Works on its own, with limits you set.** It shows its plan, every file it changes and every command it runs. You can pause, stop, undo file changes, and decide what it may do. It asks before anything risky.
- **Handles your files.** Code, text, Word, Excel, PowerPoint and PDF, scanned pages, and pictures when the model can see. It creates documents, presentations and charts.
- **Makes pictures and understands speech.** An optional picture generator runs on your own graphics card, and an optional speech recognition on your processor. You choose whether to download them.
- **Helps on your computer.** Reminders and scheduled tasks, the clipboard, a look at your screen after asking, and a message when a task is finished.
- **Works from your phone.** Optional remote access with a password, in your home network or from anywhere through Tailscale Funnel. The phone needs only a browser; the models keep running on your PC.
- **Looks the way you like.** Eight themes, six workspaces, your own colors, fonts, shapes and layout, safe custom CSS, and undo for every step.
- **Keeps things together.** Projects with their own instructions and permissions, a memory you can read and edit, search in all conversations.
- **Can be extended.** MCP servers, your own tools, and a second local model server such as LM Studio or llama.cpp.

| Model recommendations | Appearance studio |
| --- | --- |
| ![Recommended models for this computer](docs/images/models.png) | ![Themes and colors](docs/images/appearance.png) |

## What you need

Windows 10 22H2 or Windows 11, or a current Linux distribution with a desktop, on a 64-bit processor. The Linux version is new and experimental. Any graphics card helps, but none is required.

| Your computer | What to expect |
| --- | --- |
| 8 GB memory, no graphics card | Small models for questions and short texts. Not reliable for autonomous work. |
| 16 GB memory, graphics card with 6 to 8 GB | Good answers, pictures and simple tasks |
| 32 GB memory, graphics card with 12 GB or more | Programming and longer autonomous work |

A model needs between 1 and 25 GB of disk space, very large ones more. Hearth shows the size before every download.

Hearth has been tested on one computer with an NVIDIA RTX 3060. Other hardware is covered by simulated tests and by what Ollama supports, so [reports from other computers](CONTRIBUTING.md#reporting-hardware) are very welcome. macOS is not supported yet.

## Install

### Windows, from a release

Download `Hearth-Setup-x.y.z.exe` from the Releases page and run it. It installs for your Windows account and needs no administrator rights. At the first start Hearth offers to install Ollama, the program that runs the models, and recommends a model. Both are downloaded from their official sources after you agree.

The installer is not signed, so Windows may show a warning.

**Portable:** unpack `Hearth-x.y.z-portable-x64.zip` anywhere and start `Hearth.exe`. To also keep conversations, models and settings in that folder, create an empty folder named `HearthData` next to `Hearth.exe` first.

### Linux, from a release

| File | For | How |
| --- | --- | --- |
| `Hearth-x.y.z-linux-amd64.deb` | Debian, Ubuntu, Mint, Pop!_OS | `sudo apt install ./Hearth-x.y.z-linux-amd64.deb` |
| `Hearth-x.y.z-linux-x86_64.rpm` | Fedora | `sudo dnf install ./Hearth-x.y.z-linux-x86_64.rpm` |
| `Hearth-x.y.z-linux-x86_64.AppImage` | Other distributions | Make it executable and start it |
| `Hearth-x.y.z-linux-x64.tar.gz` | Everything else, such as Arch | Unpack it and start `hearth` |

Ollama and a model are offered at the first start, as on Windows, and need no administrator rights. Conversations and settings are in `~/.config/Hearth`.

- **The AppImage or the tar.gz does not start on Ubuntu 24.04 or newer:** these versions forbid the sandbox of Chromium to programs that were not installed. Use the `.deb`. Do not start Hearth with `--no-sandbox`, because that removes a protection.
- **Testing websites** needs Chromium, Google Chrome, Edge or Brave.
- **Variables of MCP servers** can only be saved with a password store such as GNOME Keyring or KWallet.
- **Reading aloud** needs Speech Dispatcher and a voice.

### Updates

From version 0.4.0 on, Hearth tells you when there is a new version, and installs it with two clicks under Settings, About. Conversations, settings and models stay. This works for the Windows installer and the AppImage. Portable copies and the packages for Linux open the download page instead.

### Windows, from the source

Open PowerShell in this folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1
```

This installs what is missing, builds the app, installs it for your account and creates a desktop shortcut. It can be run again at any time and leaves alone what is already there. Windows may ask for administrator approval if Node.js or Git is missing. Nothing else needs it. No model is downloaded without your choice.

| Script | What it does |
| --- | --- |
| `scripts\install.ps1` | Installs the tools, Ollama, the packages and the browser, then runs `setup.ps1` |
| `scripts\setup.ps1` | Builds and installs the app, and tests the model if there is one. `-Model qwen3.5:9b` also downloads that model. |
| `scripts\verify-installation.ps1` | Tests every part. Changes nothing. |
| `scripts\update.ps1` | Updates packages and your model, runs the tests and reinstalls the app |
| `scripts\uninstall.ps1` | Removes the app. Keeps your conversations and models unless you ask otherwise. |

## Privacy and safety

Conversations, files and hardware details stay on your computer. Hearth uses the internet only to download Ollama and models you chose, for web searches and websites the assistant opens, and to ask GitHub for a new version of Hearth once a day. You can switch that off, and the addresses are shown in the title bar. Remote access is off until you set a password and turn it on.

**Hearth is not a sandbox.** Programs it starts run with your own rights. Read [what it does and does not protect against](docs/SECURITY.md#what-it-does-not-protect-against) before you use it with important files. Local models also make more mistakes than the large cloud models, so check important results.

## Documentation

- [User guide](docs/USER_GUIDE.md)
- [How models are chosen](docs/MODELS.md)
- [Security](docs/SECURITY.md)
- [Architecture](docs/ARCHITECTURE.md) and [development](docs/DEVELOPMENT.md)
- [Contributing](CONTRIBUTING.md)
- [What is missing and what comes next](TODO.md)
- [Changes](CHANGELOG.md)

## License

[MIT](LICENSE). The licenses of included software are in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). Models are not part of Hearth and have their own licenses, which the Models page shows.
