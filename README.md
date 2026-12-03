# Hearth

A private AI assistant for Windows that does real work on your computer. It plans, writes files, runs commands, tests what it built in a browser and fixes its own mistakes. The AI model runs on your own graphics card through Ollama. There is no account, no API key and no cloud model.

## Install

You need Windows 10 22H2 or Windows 11, about 45 GB of free disk space, and ideally an NVIDIA graphics card with 12 GB of memory plus 32 GB of normal memory. Open PowerShell in this folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1
```

This installs what is missing, downloads the model (22.6 GB), builds the app, installs it for your Windows account and puts a shortcut on the desktop. You can run it again at any time. It leaves alone what is already there.

Windows may ask for administrator approval if Node.js or Git is missing. Nothing else needs it.

| Script | What it does |
| --- | --- |
| `scripts\install.ps1` | Installs the tools, Ollama, the packages and the browser, then runs `setup.ps1` |
| `scripts\setup.ps1` | Downloads and tests the model, then builds and installs the app. Use `-Model qwen3.5:9b` for the smaller model. |
| `scripts\verify-installation.ps1` | Tests every part, including the model. Changes nothing. |
| `scripts\update.ps1` | Updates packages and the model, runs the tests and reinstalls the app |
| `scripts\uninstall.ps1` | Removes the app. Keeps your conversations and models unless you ask otherwise. |

## Use

Start Hearth from the desktop, follow the short setup, and describe what you want. The [user guide](docs/USER_GUIDE.md) explains the rest.

Hearth runs programs with your own Windows rights and is not a sandbox. Read [what it does and does not protect against](docs/SECURITY.md#what-it-does-not-protect-against) before you use it with important files.

## More

- [User guide](docs/USER_GUIDE.md)
- [Security](docs/SECURITY.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Development](docs/DEVELOPMENT.md)
- [What is missing and what comes next](TODO.md)
