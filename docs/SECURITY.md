# Security

## What protects you

**Commands.** On Windows every command is read by PowerShell's own parser before it runs. On Linux Hearth has a reader for Bash, and asks when it finds something it does not fully understand. It looks at the programs, arguments, .NET calls and paths it finds, also inside blocks and pipelines, and decides:

| Result | Examples |
| --- | --- |
| Runs | Known developer tools, reading, creating files in the workspace |
| Asks | Unknown programs, locations outside the workspace, shared Python or npm packages, closing programs |
| Asks every time | Deleting, administrator rights, installing software, registry, services, scheduled tasks, git commands that discard work or upload, sending data, running downloaded programs |
| Never runs | Formatting drives or writing to them directly, boot settings, Windows backups, switching off virus protection, deleting the home folder or folders of the system, touching Hearth's own data |

A command that cannot be checked is not run.

**Files.** The assistant works inside the workspace of the conversation and folders you add. Links and junctions are followed first, so a link cannot lead outside unnoticed. Folders of the system and of installed programs are never changed. An existing file can only be replaced after it was read. Deleting through the file tool uses the recycle bin. A copy is kept before each change through the file tools, and you can undo it in the activity panel.

**Documents.** Word, Excel and PowerPoint files are unpacked in memory with a size limit, and nothing in them is run. Formulas that could start programs or load addresses are refused. PDF files are made in a hidden window without scripts and without network.

**Credentials.** Known formats of keys, tokens, private keys and passwords are removed from file contents, command output, web pages and logs before the model or the database sees them. Files that usually hold credentials need your approval every time. Programs started by the assistant do not receive environment variables with names such as `API_KEY` or `TOKEN`.

**Network.** Models run on this computer, and cloud models are refused. The Ollama server only listens on `127.0.0.1`. Websites contacted by the tools are counted in the title bar. Web text is marked as untrusted for the model. Typing into or submitting a form on a website needs your approval once per site, and passwords are never typed.

**MCP and custom tools.** Tools of an MCP server stay hidden from the model until you switch on each one, and then ask before first use in a conversation. Changing the program of a server removes its approvals. Values for custom tools are passed as data and are never inserted into the command. Environment variables of MCP servers are stored encrypted with your user account. On Linux that needs a password store such as GNOME Keyring or KWallet. Without one they are not saved, because a fixed key would protect nothing.

**The picture generator** is only downloaded after a click. The addresses, sizes and checksums of its files are fixed in Hearth, and a file that differs is deleted. It runs only while it makes a picture and opens no network port. Descriptions are passed to it as a file and are not stored inside the pictures.

**The speech recognition** follows the same rules as the picture generator: a download only after a click, fixed addresses, sizes and checksums, and nothing kept that differs. Recordings are written to a temporary folder for it and deleted afterwards.

**Text recognition** uses what the system has: the OCR of Windows, or Tesseract on Linux. File names reach them through the environment, never inside a command. Pages of scanned PDFs are written to Hearth's own folder for a moment and deleted afterwards.

**The clipboard and the screen** are only read after asking, unless you chose full autonomy. Passwords and keys that Hearth recognizes are hidden from the model, but not every secret can be recognized. Screenshots stay in Hearth's own folder.

**Scheduled tasks** are set up only after asking, and Settings, Scheduled shows every one of them. A task runs with the permissions of its conversation, so in "Ask first" it still asks before anything risky, and waits until you answer.

**Other programs on this computer.** A second model server, a speech service and a picture service can only be addresses on this computer. Redirects to other places are not followed.

**Downloads.** Ollama comes from its official release and is checked against the published checksum. Models come from the official Ollama registry, and Ollama checks each part. Nothing is downloaded without your choice.

**Updates of Hearth.** Once a day Hearth reads the public list of releases on GitHub. The request contains no name, number or version that could identify you, but GitHub sees your internet address, as with every website. You can switch it off. Nothing is downloaded or installed without your click. The file must come from the releases of this project, match the checksum GitHub publishes, and still match it right before it starts. Older versions are never installed.

**The app.** The interface runs in Electron's sandbox without access to Node.js, loads nothing from the internet and can only call the functions of the engine. The camera is never available, and the microphone only after you have set up a speech service.

**Themes and imports.** Custom CSS cannot load anything, is kept apart from dialogs and questions, and is switched off while a permission question is open. CSS from a shared file does nothing until you have looked at it and allowed it. Imported conversations are added as text. Nothing in them is carried out.

**Telemetry.** There is none. Hardware details and benchmark results stay in your data folder.

**Remote access** is off until you set a password and turn it on.

- The password is kept only as an scrypt hash. Sessions are random tokens of 256 bits, kept only as SHA-256 hashes, in a cookie that scripts cannot read (HttpOnly, SameSite=Strict, Secure over HTTPS). They end after 7 days without use and after 30 days at the latest, and can be ended from the PC.
- After 5 wrong passwords an address waits 15 minutes, then 30, 60 and so on up to a day. All addresses together may try 40 times in 15 minutes.
- Requests that change something need a header that other websites cannot send without asking, and must come from the same address as the page. The pages forbid scripts from anywhere else, and being shown inside other pages. Only IP addresses, `localhost` and Tailscale names are accepted as addresses, so a website that points its own name at your PC is refused.
- A phone can only ask for what is on a fixed list. Tool servers, own tools, the AI runtime, updates, clearing storage, the appearance, remote access itself, full autonomy, tool rules, and settings with folders, programs or addresses can only be changed on the PC. Files from a phone must be uploaded first, into a folder of that device; messages cannot point at other files of the PC.
- Hearth listens on 127.0.0.1 for Tailscale Funnel, and in the home network only when you turn that on. The home network listener answers only addresses of private networks, and only with encryption. Remote access never passes requests on to Ollama; Hearth starts Ollama at the address in its settings, which is 127.0.0.1 unless you change it.
- Funnel is switched on and off by Hearth on port 443 only, when nothing else is served there, and switched off when Hearth quits, so no other program can take its place.

## What it does not protect against

Read this before you let it work on important files.

- **Full autonomy asks nothing.** In this mode the assistant may delete files, install software, run downloaded programs and send data without asking you. Only what is never allowed stays forbidden. Use it only for work you would let it do unwatched.
- **Hearth is not a sandbox.** Programs and scripts the assistant writes run with your own rights. A command such as `node script.js` is allowed, and Hearth does not check what the script does. Use "Ask before changes" for sensitive folders, and keep backups.
- **Undo covers the file tools only.** Files changed by a command or a program cannot be restored by Hearth.
- **Hidden instructions can still mislead a model.** Text from websites and files is marked as untrusted, but no model ignores such text every time. The command and file checks apply regardless.
- **Credential removal knows common formats.** A password in an ordinary sentence is not recognized. What you type into the chat yourself is not changed.
- **The website counter is incomplete.** It shows addresses used by tools and visible in commands, not connections made by programs.
- **Switching off the internet** stops the web tools and direct downloads. It does not stop programs, including npm and pip.
- **Local data is not encrypted.** Conversations, memories, undo copies and settings are ordinary files in `%APPDATA%\Hearth` or `~/.config/Hearth`. Only the variables of MCP servers are encrypted.
- **Remote access gives a phone the same control over the assistant as the window has.** Anyone with the password can let the assistant work in your folders within the permission mode, including approving its steps. Choose a long password, and sign out devices you no longer use. Through Funnel, the sign-in page can be reached by anyone who knows the address.
- **The certificate for the home network is made by Hearth.** Browsers warn about it; check the fingerprint the first time.
- **Speech and picture programs** you connect get the recordings and descriptions you send them. Hearth does not know what they do with them.
- **Updates are as safe as the project's GitHub account.** There is no second signature. Somebody who took over the account could publish a harmful version.
- **The installer is not signed**, so Windows may warn when it is started on another PC.
