# Changelog

## Next version

**Use Hearth from your phone.** The models keep running on your PC; the phone, a tablet or another computer only needs a browser.

- **Remote access**, off until you turn it on under Settings, Remote access. It needs a password first. Only a scrambled form (scrypt) is kept, and after 5 wrong passwords an address has to wait, longer each time.
- **From anywhere with Tailscale Funnel.** Hearth gives itself an address such as https://my-pc.example.ts.net with a real certificate, without opening ports on your router. Tailscale is installed on the PC only, and Hearth switches Funnel on and off itself. It never changes anything else that Tailscale serves.
- **In your home network**, encrypted with a certificate Hearth makes itself. Its fingerprint is shown, so you can compare it with what the browser shows.
- **The whole app on the phone:** chat with streaming answers, conversations, models, files from the phone, settings, approvals, tools, and a new page "Your PC" with the processor, memory, graphics card, storage and loaded models. It can be put on the home screen.
- **Connections that come back by themselves.** A conversation stays open when the page is reloaded or the connection breaks, even in the middle of an answer, and a request is never carried out twice.
- **Devices** are listed with the time they were last seen, and can be signed out from the PC. Things that run programs or change folders, addresses, tool servers, updates and remote access itself can only be changed on the PC.
- Opening a conversation while the model is still answering now shows what it has written so far, also on the desktop.

## 0.6.0

Eight new skills. Everything runs on your computer.

- **Built-in speech recognition.** Add it under Settings, Pictures and speech: about 200 MB with whisper.cpp and the Whisper "small" model, downloaded only after a click. Then dictate with the microphone below the message field, or let the assistant write down WAV, MP3, OGG and FLAC files. It finds the language by itself and runs on the processor. On a Ryzen 9 5900X a short sentence took 3 to 7 seconds, the first one the longest.
- **Presentations.** The assistant creates PowerPoint files (.pptx) from its notes: a title slide, bullet points, numbered lists, pictures, tables and links. Slides with too much text continue on the next one. The files pass Microsoft's Open XML checker and open in LibreOffice.
- **Charts.** Bar, line and pie charts as PNG pictures (or SVG), with colors that people who see red and green alike can tell apart. They can go straight into documents and presentations.
- **Reading text in pictures and scanned PDFs (OCR).** Photos of letters, receipts, screenshots and scanned pages. Windows uses its own text recognition, so nothing is downloaded. On Linux it needs Tesseract (`sudo apt install tesseract-ocr`).
- **Reminders and scheduled tasks.** "Remind me at 17:00 to call the bakery", or "every weekday at 8:00, sum up the new files in my inbox folder". Hearth asks before it sets one up, and Settings, Scheduled lists them and removes them. They only happen while Hearth is open.
- **The clipboard.** The assistant can copy a result for you, and read what you copied after asking. Passwords and keys it recognizes are hidden from the model.
- **Looking at your screen.** After asking, for models that can see, for example to find an error message.
- **A notice when a task is finished**, while Hearth is not in front, with the beginning of the answer. It can be switched off under Settings, General.

## 0.5.3

- **Full autonomy**, a new mode next to "Work freely". The assistant does everything by itself: it asks no questions and has no limit for steps or time. Changing the files of the system or of Hearth, formatting drives, switching off protection and typing passwords into websites stay forbidden. Hearth asks once before the mode is switched on, and the activity log shows what was allowed.

## 0.5.2

- **"Help me buy a fursuit" is now a button in the sidebar** that opens the Ko-fi page of the maker of Hearth, for anyone who wants to support it. Until now it was a suggestion that helped with buying a fursuit, which was a misunderstanding. The button can be switched off under Settings, General.
- Each suggestion on the start page can be switched off there too.

## 0.5.1

- The downloads of the picture generator and the AI runtime no longer get stuck when the connection becomes extremely slow. They connect again by themselves and go on where they stopped, also after a short interruption.

## 0.5.0

- **A picture generator.** Add it under Settings, Pictures and speech, then ask for a picture in any chat. It runs on your own computer with Z-Image-Turbo and stable-diffusion.cpp. Nothing is downloaded before you click, and the size is shown first.
- The picture generator needs about 6.7 GB on the drive and a 64-bit PC with Windows or a new Linux. On an RTX 3060 a picture takes about 45 seconds. Without a graphics card it can take many minutes.
- The AI runtime is downloaded with a faster method, which is also used for the picture generator. There it was more than ten times faster than the old one on the PC it was tested on.

## 0.4.1

- **Updating and uninstalling no longer delete your own files in the program folder.** Until now the Windows installer emptied the whole folder. From this version on it only removes what Hearth has installed. The update to 0.4.1 itself still uses the old way, so move your own files out of the program folder first.
- Models, workspaces and projects can no longer be put into the program folder, and Hearth tells you when some are already there.
- A new version of the AppImage waits until the old one is closed.

## 0.4.0

- **Updates from inside the app.** Hearth tells you about a new version and installs it under Settings, About. This can be switched off.
- On Linux the assistant tries the next installed browser when one cannot use its sandbox.

## 0.3.0

- **A first version for Linux,** as AppImage, deb, rpm and tar.gz. It is experimental.
- Commands on Linux are Bash. They are read and judged before they run, with the same rules as on Windows.
- What a command leaves running on Linux ends with it, and stopping a program also stops everything it started.
- The browser the assistant uses for testing now runs in its own sandbox.
- Hearth asks before git is told to start another program.

## 0.2.1

- Hearth starts even when another program has damaged its settings. Damaged or forbidden values go back to standard, and a message says which ones.
- The assistant can no longer read or change the data of Hearth itself, and asks before it starts a script that works with it.
- The stored address of the AI server is checked at every start, so it can never be opened to the network.
- A new start card helps with buying a fursuit.

## 0.2.0

### New

- **Hardware and models:** finds the processor, memory, graphics cards and drives, and recommends models for eight kinds of work with reasons. Estimates and measurements are kept apart.
- **Models page:** search, install with progress, cancel and continue, test, compare, benchmark and remove models. Another local server with OpenAI addresses, such as LM Studio or llama.cpp, can be used next to Ollama.
- **Benchmarks** for speed, loading, context, instructions, reasoning, programming and tools. Their results improve the recommendations.
- **Appearance studio:** eight themes, six workspaces, own colors, fonts, shapes, layout, background pictures and safe custom CSS, with undo, saving, export and import.
- **Conversations:** edit a message, ask again, continue from any point in a new conversation, search everywhere, favorites, archive, export and import, pause and continue.
- **Projects** with own instructions, permissions and model, a search index, tasks and memories.
- **Documents:** reads Word, Excel, PowerPoint and PDF, creates Word, Excel and PDF, and changes Word and Excel files without losing their format.
- **Pictures and speech:** shows pictures in the conversation, lets models that can see look at files and websites, and reads answers aloud. Dictation, transcription and creating pictures work with programs you run yourself.
- Rules for every single tool, own keyboard shortcuts, a command list and a storage overview.
- A portable version.

### Changed

- The scripts no longer download a model by themselves. Hearth recommends one at the first start.
- Values for MCP servers are encrypted with the Windows account. Existing ones are converted at the first start.
- AMD graphics cards get the extra part of Ollama they need.

## 0.1.0

First version: an assistant that plans, edits files, runs commands, uses a browser and remembers, with local models through Ollama.
