# Security

## What protects you

**Commands.** Every PowerShell command is read by PowerShell's own parser before it runs. Hearth looks at the programs, arguments, .NET calls and paths it finds, also inside blocks and pipelines, and decides:

| Result | Examples |
| --- | --- |
| Runs | Known developer tools, reading, creating files in the workspace |
| Asks | Unknown programs, locations outside the workspace, shared Python or npm packages, closing programs |
| Asks every time | Deleting, administrator rights, installing software, registry, services, scheduled tasks, git commands that discard work or upload, sending data, running downloaded programs |
| Never runs | Formatting drives, boot settings, Windows backups, switching off virus protection |

A command that cannot be checked is not run.

**Files.** The assistant works inside the workspace of the conversation and folders you add. Links and junctions are followed first, so a link cannot lead outside unnoticed. Windows and program folders are never changed. An existing file can only be replaced after it was read. Deleting through the file tool uses the recycle bin. A copy is kept before each change through the file tools, and you can undo it in the activity panel.

**Credentials.** Known formats of keys, tokens, private keys and passwords are removed from file contents, command output, web pages and logs before the model or the database sees them. Files that usually hold credentials need your approval every time. Programs started by the assistant do not receive environment variables with names such as `API_KEY` or `TOKEN`.

**Network.** Models run on this computer, and cloud models are refused. The Ollama server only listens on `127.0.0.1`. Websites contacted by the tools are counted in the title bar. Web text is marked as untrusted for the model. Typing into or submitting a form on a website needs your approval once per site, and passwords are never typed.

**MCP and custom tools.** Tools of an MCP server stay hidden from the model until you switch on each one, and then ask before first use in a conversation. Changing the program of a server removes its approvals. Values for custom tools are passed as data and are never inserted into the command.

**The app.** The interface runs in Electron's sandbox without access to Node.js, loads nothing from the internet and can only call the functions of the engine.

## What it does not protect against

Read this before you let it work on important files.

- **Hearth is not a sandbox.** Programs and scripts the assistant writes run with your own Windows rights. A command such as `node script.js` is allowed, and Hearth does not check what the script does. Use "Ask before changes" for sensitive folders, and keep backups.
- **Undo covers the file tools only.** Files changed by a command or a program cannot be restored by Hearth.
- **Hidden instructions can still mislead a model.** Text from websites and files is marked as untrusted, but no model ignores such text every time. The command and file checks apply regardless.
- **Credential removal knows common formats.** A password in an ordinary sentence is not recognized. What you type into the chat yourself is not changed.
- **The website counter is incomplete.** It shows addresses used by tools and visible in commands, not connections made by programs.
- **Switching off the internet** stops the web tools and direct downloads. It does not stop programs, including npm and pip.
- **Local data is not encrypted.** Conversations, undo copies and MCP environment variables are ordinary files in `%APPDATA%\Hearth`.
- **The installer is not signed**, so Windows may warn when it is started on another PC.
