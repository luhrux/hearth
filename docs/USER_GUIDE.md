# User guide

## First start

The setup checks your computer, recommends a model, asks which folder to work in, and asks for your name if you want to give it. Nothing is downloaded before you agree, and the size is shown first.

The first answer after a start takes longer, because the model has to be loaded into memory. With a large model this can take half a minute. After ten minutes without use it is unloaded again. Settings, General can load the model when Hearth opens, and Settings, Answers changes how long it stays loaded.

## Giving it work

Describe the result you want, as you would to a colleague. Good requests say what it is for, where it goes and how you will know it works:

> Build a small web page in a folder called recipes that shows the recipes from recipes.csv, with a search box. Test it in the browser.

Enter sends, Shift+Enter starts a new line. Attach files with the paperclip, by dropping them on the window or by pasting them.

While it works, the panel on the right shows the plan, the files it changed, programs running in the background and how full its memory of the conversation is. You can pause and continue it, or stop it at once. If it needs an answer from you, a question appears in the conversation.

### Conversations

- **Edit** one of your messages and send it again. This replaces the later messages. Choose "Send in a branch" to keep them. **Answer again** repeats the last answer.
- **Continue from here in a new conversation** copies everything up to a message. The original stays as it is.
- The search field looks through titles and messages. Ctrl+F searches in the open conversation.
- Conversations can be favorites, archived, saved as a document, or exported and imported under Settings, Data.

Undoing or editing a message does not undo files. Use the arrow next to the file for that.

## What it may do

Choose this below the message box:

| Mode | Meaning |
| --- | --- |
| Work freely | Edits files in the workspace and runs known developer tools. Asks before anything risky. |
| Full autonomy | Does everything by itself, without questions and without a limit for steps or time. What is never allowed stays forbidden. Hearth asks once before you switch it on. |
| Ask before changes | Asks before every change and command |
| Read only | Reads and explains. Changes nothing. |

In every mode it asks before deleting, installing software, using administrator rights, sending data or leaving the workspace. When it asks, you see the exact command and the reason.

Single tools can be switched off or made to ask every time under Settings, Permissions, or for one project on its page.

**Undo:** click the arrow next to a file in the right panel. This works for files the assistant wrote directly. It does not work for files changed by a program or command it ran.

## Models

Open **Models** in the sidebar or press Ctrl+M.

| Page | What it is for |
| --- | --- |
| For you | The best model for this computer, the best one for each purpose, and why |
| Library | All known models with size, abilities and expected speed. Install, choose, test and delete them. |
| Compare | Several models next to each other |
| Benchmarks | Measures how fast and how reliable a model is here |
| Your computer | What Hearth found, corrections by hand, and how models run |

**Estimated or measured.** Speeds are estimates until you run a benchmark. The page always says which one you see. Measurements also make the estimates for other models better.

**Benchmarks** keep the graphics card and the processor busy for several minutes, so Hearth asks before it starts one. The questions are easy on purpose. A model that fails them is not suited for that kind of work. Passing them does not prove that it can do everything.

**Other models.** Any model from [ollama.com/library](https://ollama.com/library) can be installed by its name in the Library. Press Test to find out whether it can use tools. Without tools a model can chat, but not work on your files.

**Another program for models.** If you already use LM Studio, llama.cpp or another local server with OpenAI addresses, enter its address under Your computer. Its models then appear next to the others. Servers on other computers are refused.

Close games and video programs before you use a large model. If answers become very slow, choose a shorter context or a smaller model. More about the numbers is in [How models are chosen](MODELS.md).

## Documents

The assistant can read Word, Excel, PowerPoint, PDF, CSV, text and code files. It can create Word, Excel, PowerPoint and PDF files, and change single places in Word and Excel files while everything else, such as formats and other sheets, stays as it is.

**Presentations.** Ask for slides about a topic. Each heading becomes a slide, and a first heading with one short line under it becomes the title slide. Bullet points, numbered lists, pictures, tables and links are kept. A slide with too much text continues on the next one, so the letters stay readable.

**Charts.** Ask for a bar, line or pie chart from numbers or a table. It is saved as a PNG picture and can be put into documents and presentations.

**Scanned pages and photos of text.** The assistant reads them with the text recognition of your system: on Windows it is built in, on Linux install Tesseract first (`sudo apt install tesseract-ocr`). It works best with clear, straight pages.

Old `.doc` and `.xls` files have to be saved in the newer format first.

## Pictures and speech

Find these under Settings, Pictures and speech.

| | What you need |
| --- | --- |
| Look at pictures, screenshots and websites | A model that can see. The Library marks them with Pictures. |
| Read answers aloud | Nothing. The voices of the system are used. Linux needs Speech Dispatcher. |
| Dictate, and write down recordings | The built-in speech recognition, a download of about 200 MB. You can also connect a speech program you run yourself, such as the server of [whisper.cpp](https://github.com/ggml-org/whisper.cpp) |
| Create pictures | The built-in picture generator, a download of about 6.7 GB. You can also connect a picture program you run yourself, such as Stable Diffusion WebUI Forge started with `--api` |

Nothing is downloaded before you click, and the size is shown first. The microphone and the tools for recordings and pictures appear only when one of these is installed or set up. Programs of your own can only have addresses on this computer.

The built-in speech recognition reads WAV, MP3, OGG and FLAC, and finds the language by itself. For other formats such as M4A, convert the recording first, for example with ffmpeg.

## Your computer

- **Clipboard.** Ask the assistant to copy a result, and paste it wherever you like. It can also read what you copied, after asking. Passwords and keys it recognizes are hidden from the model.
- **Your screen.** A model that can see can look at your screen after asking, for example to find an error message. Close what is private first. The picture stays in Hearth's own folder.
- **Reminders and scheduled tasks.** "Remind me at 17:00 to call the bakery" shows a message at that time. A task such as "every weekday at 8:00, sum up the new files in my inbox folder" is carried out by the assistant in the conversation where you set it up, with the permissions of that conversation. Hearth asks before it sets one up. Settings, Scheduled shows all of them and removes them.

  They only happen while Hearth is open. A reminder you missed is shown when Hearth starts. A task that is more than 12 hours late is skipped, and you are told.
- **When a task is finished**, a message of the system tells you, while Hearth is not in front. Switch it off under Settings, General.

## From your phone

Hearth can be used from a phone, a tablet or another computer. The models keep running on your PC; the other device only shows the app in its browser, so it needs no app of its own. Everything is set up under Settings, Remote access:

1. **Set a password** with at least 10 characters that you use nowhere else. A new password signs out every device.
2. **Turn on "Allow other devices".** Until then, nothing can reach Hearth.
3. **At home:** turn on "In your home network" and open the home address on the phone. The browser warns once, because the certificate was made by Hearth and not by a known company. Compare the fingerprint in the settings with the one the browser shows, then continue. Windows may ask whether Hearth may use private networks: allow it.
4. **From anywhere:** install [Tailscale](https://tailscale.com/download) on the PC, sign in with any account, and turn on "Reachable from the internet". The first time, Tailscale asks you with a link to allow Funnel for your network. Then the address looks like https://my-pc.example.ts.net. The phone does not need Tailscale. On Linux, Tailscale may need permission for your user once: `sudo tailscale set --operator=$USER`.
5. **On the phone,** open the address, sign in, and add Hearth to the home screen: in Chrome with the menu and "Add to home screen", in Safari with Share and "Add to Home Screen".

On the phone you can chat, switch models, send files from the phone, answer the assistant's questions, approve its steps, change settings and see the state of your PC under Settings, Your PC. Some things stay on the PC: tool servers and own tools, updates, the appearance, folders and addresses in the settings, full autonomy, and remote access itself. Files from the phone are kept in Hearth's data folder under `uploads`; those never sent with a message are removed after a day.

If the connection breaks, the app connects again by itself and shows what happened meanwhile. Hearth has to stay open on the PC, and the PC must not sleep.

**Devices** that signed in are listed with the time they were last seen. "Sign out" ends a device's access at once. A device is also signed out after 7 days without use, and after 30 days at the latest.

## Projects

Add a folder under Projects in the sidebar to let the assistant work in it. On the page of a project you find its work so far, instructions such as "run npm test after every change", memories, the search index, and its own permissions and model. Its text and PDF documents are listed there too.

Removing a project from Hearth never deletes its folder.

## Memory

The assistant can remember preferences and decisions between conversations. Look at, change or delete everything it remembers under Settings, Memory, or switch memory off there. Memories stay on this computer.

Long conversations are shortened when they no longer fit. Your own requests and the plan are kept word for word, and the panel shows when it happens.

## Appearance

Press Ctrl+Shift+A or click Appearance. Changes show at once, and every step can be undone.

- **Theme:** choose one for light and one for dark. Themes that come with Hearth stay as they are. When you change one, you continue with your own copy.
- **Colors:** let Hearth make a whole palette from one color, or set each color. A hint appears when text becomes hard to read.
- **Details:** fonts, text size, spacing, corners, borders, shadows, movement, icon size and line width, and the style of messages and buttons.
- **Layout:** workspaces for chatting, programming, research or watching the assistant, and the order and size of every part.
- **Extras:** background picture, your own font files and custom CSS.

Themes can be exported and shared. CSS from somebody else does nothing until you have looked at it and allowed it. While the assistant asks for permission, custom CSS is switched off, so a theme can never hide or change a question.

**When a theme went wrong,** Ctrl+Alt+0 returns to the standard appearance. Your own themes are kept.

## More tools

Under Settings, Tools and MCP you can add:

- **MCP servers.** These are programs that give the assistant more abilities. Each of their tools stays off until you switch it on.
- **Your own tools.** A name, a description and a PowerShell command, or Bash on Linux. Values are available as variables.

## Keyboard

| Keys | Action |
| --- | --- |
| Ctrl+K | Search commands and conversations |
| Ctrl+N | New conversation |
| Ctrl+Shift+F | Search in all conversations |
| Ctrl+F | Find in this conversation |
| Ctrl+. | Stop the assistant |
| Ctrl+Shift+P | Pause or continue |
| Ctrl+B, Ctrl+J | Show or hide the sidebar, the activity panel |
| Ctrl+M | Models |
| Ctrl+Shift+A | Appearance |
| Ctrl+D, Ctrl+S | Favorite, save as a document |
| Ctrl+, | Settings |
| Ctrl+Alt+0 | Return to the standard appearance |

All except the last one can be changed under Settings, Keyboard.

## Updates

When there is a new version, "Update to ..." appears at the bottom of the sidebar. It opens Settings, About, where you can read what is new, download it and choose "Install and restart". Hearth closes, installs it and opens again. It does not do that while the assistant is working.

Keep models and projects outside the folder Hearth is installed in.

The suggestions on the start page can be switched off one by one under Settings, General.

Switch off "Look for updates by itself" if Hearth should never ask GitHub on its own. "Check for updates" still works.

## When something is wrong

| Problem | What to do |
| --- | --- |
| The picture generator does not start | Hearth says what is missing. On Windows it needs the free Visual C++ runtime from Microsoft, on Linux a system about as new as Ubuntu 26.04 and the package `libgomp1`. |
| The AI runtime does not start | Models, Your computer, Restart. The log is `logs\ollama.log` in the data folder, which Settings, About opens. |
| Very slow answers | Close other programs that use the graphics card, or use a smaller model |
| The graphics card is not used | Models, Your computer says why for each card. Often a newer driver helps. |
| A recommendation seems wrong | Run a benchmark, or correct the memory sizes under Your computer |
| It goes in circles | Stop it and say what is wrong, or start a new conversation with a smaller request |
| Anything else | With an installation from the source, run `scripts\verify-installation.ps1`. It names the part that fails. |

Local models make more mistakes than the large cloud models. Check important results yourself.
