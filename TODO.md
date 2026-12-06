# To do

What is missing, limited or untested. Everything described in the [user guide](docs/USER_GUIDE.md) is built.

## Not built

- **macOS.** Its hardware can be read, and many rules for Linux fit, but there is no package and nobody has tried it.
- **Built-in speech recognition on a graphics card, on a Mac and on ARM computers.** It runs on the processor, because the builds for graphics cards are about 700 MB.
- **Scheduled tasks while Hearth is closed.** They only run while it is open.
- **Reading text in pictures on Linux without Tesseract.** Windows has its own text recognition.
- **Charts other than bar, line and pie.**
- **The picture generator on a Mac, on ARM computers and on Linux systems older than about Ubuntu 26.04.** Its program is not made for them.
- **Other icon packs.** Size and line width of the icons can be changed.
- **Spoken conversation** that listens all the time. You can dictate a message and have an answer read aloud.
- **A GitHub page in the app.** The assistant can use `git` and `gh` through commands, and asks before it uploads anything.
- **Updates of portable copies and of the deb, rpm and tar.gz.** Hearth opens the download page for them.
- **A signature for updates** that does not depend on the GitHub account
- **Several assistants at once on one task.** Reading tools can run side by side, but one model does the work.

## Limits

- **Remote access needs Hearth to stay open on the PC,** and the PC to stay awake. A phone cannot start Hearth or wake the PC.
- **No QR code** for the addresses yet. They have to be typed or copied to the phone.
- **The model makes mistakes.** It can miss details of a request. Results are in [Development](docs/DEVELOPMENT.md#results-so-far).
- **Ratings of models are a judgement,** and speeds for other cards than the RTX 3060 are calculated. See [How models are chosen](docs/MODELS.md).
- **Hearth is not a sandbox.** See [Security](docs/SECURITY.md#what-it-does-not-protect-against).
- **Undo covers only files changed with the file tools**, not those changed by commands.
- **The installer is not signed.** Windows may warn when it is started.

## Not tested

- **Linux on a real computer.** See [Development](docs/DEVELOPMENT.md#linux) for what is checked.
- Windows 10, ARM computers, graphics cards from AMD and Intel, several cards, and computers without one. There are tests with simulated hardware only.
- Opening created files in Microsoft Office itself. Word, Excel and PowerPoint files pass Microsoft's Open XML checker, and LibreOffice opens them, but PowerPoint was not available for a test.
- Text recognition of scans whose pictures are stored as JBIG2 or CCITT. They are read by the PDF library, but only pictures made by the tests were tried.
- The screenshot on Linux with Wayland. It was tried on Windows.
- The options of `scripts\uninstall.ps1` that also delete models, the runtime or your data
- What `scripts\update.ps1` does when a test fails, and updating Ollama or the model with it
- **Remote access on real phones.** The phone layouts were tried in Chromium with the sizes and touch of a Pixel 7 and an iPhone 14. Safari (WebKit) was not tried at all. Tailscale Funnel was tried for real on Windows (`npm run live:funnel` with `HEARTH_FUNNEL=1` set): the public address, its certificate, signing in, a chat, and switching it off. That request came from the PC itself, though, not from a phone on mobile data.
- **The address a sign-in comes from, behind Funnel.** Tested from the PC itself, Hearth saw a Tailscale address (100.x) instead of the address of the device. If Tailscale shows every visitor that way, the limit of 5 wrong passwords counts for all of them together, so someone guessing could make you wait, too. It would not let anyone in.
- Dictating with the microphone on a phone. The browser allows it only over HTTPS.
- Very long conversations with the real model. Shortening old messages is tested with a scripted model.

## Next

1. Measured speeds from other graphics cards
2. Reports from Linux computers
