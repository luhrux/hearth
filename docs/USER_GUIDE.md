# User guide

## First start

The setup has four steps: it checks your computer, lets you choose and test a model, asks which folder to work in, and asks for your name if you want to give it.

The first answer after a start takes longer, because the model has to be loaded into memory. After ten minutes without use it is unloaded again. You can change that under Settings, Models.

## Giving it work

Describe the result you want, as you would to a colleague. Good requests say what it is for, where it goes and how you will know it works:

> Build a small web page in a folder called recipes that shows the recipes from recipes.csv, with a search box. Test it in the browser.

Enter sends, Shift+Enter starts a new line. Attach files with the paperclip, by dropping them on the window or by pasting them. Text, code, PDF and image files can be read.

While it works, the panel on the right shows the plan, the files it changed, programs running in the background and how full its memory of the conversation is. The square button stops it at once.

If it needs an answer from you, a question appears in the conversation. If it pauses because a task takes very long, you can let it continue.

## What it may do

Choose this below the message box:

| Mode | Meaning |
| --- | --- |
| Work freely | Edits files in the workspace and runs known developer tools. Asks before anything risky. |
| Ask before changes | Asks before every change and command |
| Read only | Reads and explains. Changes nothing. |

In every mode it asks before deleting, installing software, using administrator rights, sending data or leaving the workspace. When it asks, you see the exact command and the reason.

**Undo:** click the arrow next to a file in the right panel. This works for files the assistant wrote directly. It does not work for files changed by a program or command it ran.

## Projects

Add a project folder in the sidebar to let the assistant work in an existing folder. A project can have its own instructions, for example "run npm test after every change".

## Memory

The assistant can remember things such as your preferences and project decisions between conversations. Look at, change or delete everything it remembers under Settings, Memory. You can also switch memory off there. Memories stay on this computer.

## Models

Under Settings, Models you can download, test, switch and delete models. Any model from [ollama.com/library](https://ollama.com/library) works if it can use tools. Press **Test** to find out.

| | Qwen3.6 35B Coding | Qwen3.5 9B |
| --- | --- | --- |
| Download | 22.6 GB | 6.6 GB |
| Memory while in use | All graphics memory and about 13 GB of normal memory | About 6 GB of graphics memory |
| Choose it when | You want software built | You also play games or run other large programs |

Close games before you use the larger model. If answers become very slow, choose a shorter context length.

## More tools

Under Settings, Tools and MCP you can add:

- **MCP servers.** These are programs that give the assistant more abilities. Each of their tools stays off until you switch it on.
- **Your own tools.** A name, a description and a PowerShell command. Values are available as variables.

## Keyboard

| Keys | Action |
| --- | --- |
| Ctrl+N | New conversation |
| Ctrl+B | Show or hide the sidebar |
| Ctrl+J | Show or hide the activity panel |
| Ctrl+, | Settings |

## When something is wrong

| Problem | What to do |
| --- | --- |
| "Ollama is not running" | Settings, Models, Restart. The log is in `%APPDATA%\Hearth\logs\ollama.log`. |
| Very slow answers | Close other programs that use the graphics card, or use the smaller model. |
| It goes in circles | Stop it and say what is wrong, or start a new conversation with a smaller request. |
| Anything else | Run `scripts\verify-installation.ps1`. It tests every part and names the one that fails. |

Local models make more mistakes than the large cloud models. Check important results yourself.
