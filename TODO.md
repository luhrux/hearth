# To do

What is missing, limited or untested. Everything else described in the [user guide](docs/USER_GUIDE.md) is built.

## Not built

- Image generation
- Transcribing audio
- Reading text aloud
- Creating Word, Excel and PDF files through a tool of their own. The assistant can write a Python script for this instead.
- Reading Word and Excel files, and scanned PDFs without text
- A GitHub page in the app. The assistant can use `git` and `gh` through commands, and asks before it uploads anything.
- Docker
- Automatic updates of the app. Run `scripts\update.ps1` instead.

[Architecture](docs/ARCHITECTURE.md#adding-things) describes where each of these fits in.

## Limits

- **The model makes mistakes.** It can miss details of a request. The app makes it compare new programs with the request, which helps but does not guarantee anything. Results are in [Development](docs/DEVELOPMENT.md#results-so-far).
- **The model does not see the browser.** It reads the text and controls of a page, but not how it looks. Screenshots are for you.
- **Hearth is not a sandbox.** See [Security](docs/SECURITY.md#what-it-does-not-protect-against).
- **Undo covers only files changed with the file tools**, not those changed by commands.
- **The installer is not signed.** Windows may warn when it is started on another PC.

## Not tested

- The options of `scripts\uninstall.ps1` that also delete models, the runtime or your data
- What `scripts\update.ps1` does when a test fails, and updating Ollama or the model with it
- Installing on another computer, on Windows 10, or without an NVIDIA card
- Installing Ollama from inside the app. The install script has been used instead.
- Very long conversations with the real model. Shortening old messages is tested with a scripted model.

## Next

1. Word and Excel files
2. Letting the model look at browser screenshots
3. Transcribing audio
