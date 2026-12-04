# Architecture

Hearth is an Electron app. All work happens in an engine that knows nothing about windows, so the same code runs in the app and in the tests.

```
src/renderer   Interface (React). Has no access to files or programs.
      |        one checked channel: api(name, args), and a stream of events back
src/preload    Exposes that channel to the interface
src/main       Window, dialogs, notifications, start and shutdown.
               host.ts gives the engine what only Electron can do: PDF, smaller pictures, encryption
src/backend    The engine
   engine.ts        Connects the parts. Its `api` object is everything the interface can do
   agent/           The agent loop and the fixed instructions
   context/         Decides what the model sees
   tools/           Files, commands, browser, web, documents, plan, questions, memory
   security/        Command checks, path checks, credential removal, approvals
   models/          Model servers, catalog, recommendations, benchmarks
   platform/        Hardware detection for each operating system
   documents/       Reading and writing Word, Excel, PowerPoint and PDF
   mcp/             MCP servers
   memory/          Long-term memory
   database/        SQLite storage
   services/        Settings, appearance, project index, pictures and speech,
                    export and import, hardware status, text shortening
src/shared     Types used on both sides
```

## Main choices

| Choice | Reason |
| --- | --- |
| SQLite through Node's own `node:sqlite` | It is part of Electron and has full-text search. No native module has to be compiled. |
| A private copy of Ollama on `127.0.0.1:11500` | It does not collide with another Ollama, ignores global `OLLAMA_*` variables, needs no administrator rights, has no tray program and cannot be reached from the network. |
| Windows PowerShell 5.1 for commands | It is on every Windows PC. `&&` is translated, because models use it all the time. |
| Playwright with its own Chromium, or Edge when that is missing | The assistant's browser never shares logins with the user's browser. |
| Word and Excel files through own code and `fflate` | Only a small part of the formats is needed, and changing single places keeps everything else in the file |
| One model request at a time | A second one would not fit in graphics memory. Other conversations wait in Ollama's queue. |

## The agent loop

`agent/agent.ts` repeats these steps until the model answers without calling a tool:

1. Shorten the history if it would not fit.
2. Send the instructions, the history and the tools to the model, and stream the answer.
3. Save the answer, then run each tool call in order and save each result.

The loop also makes up for typical faults of small models:

- Wrong argument types are repaired, and tool calls printed as text are recognized.
- When code was changed but nothing was run afterwards, the model is told once to check its work.
- When a new program was written, the model gets the request once more and compares it with the result.
- When plan steps are still open, the model is told to finish them.
- The same call with the same result gets a warning after three times and pauses the task after six.
- A cut-off or empty answer is continued.
- The step and time limits pause the task. Waiting for the user does not count.

Every message is stored at once. After a crash or a forced quit the conversation is marked as interrupted and can be continued.

## Context

Ollama reuses what it has already read as long as the beginning of the prompt stays the same. The prompt therefore only grows at the end. Memories are attached to the user message they belong to, and the plan is kept in tool results.

When the history passes 85% of the budget:

1. Tool output older than the last eight messages becomes one line. Long file contents in old tool calls are cut. This costs no model time.
2. If that is not enough, older messages are summarized by the model. The user's own requests and the plan are copied word for word and do not depend on the summary.

Command output is shortened before it is stored: progress bars and repeats are removed, and the start, the end and lines that report problems are kept. The full text stays available in a file. A file that has not changed is not sent twice.

Token counts are estimated from the text length and corrected with the real numbers Ollama reports.

## Memory

Memories are short sentences in SQLite with a category and, if needed, a project. With each message go at most five preferences, six memories that match the words used, and the three newest decisions or progress notes of the project, up to 1,600 characters in total. The model can search for more with the `recall` tool.

## Hardware and recommendations

`platform/` has one adapter for each operating system. An adapter turns the output of system programs into one common description and gets everything it reads through an `Io` object, so the tests can feed it recorded output of computers nobody here owns. `index.ts` adds what the running Ollama says about the cards it really uses, the corrections of the user, and the memory that stays free for other programs.

`models/recommend.ts` combines that with `catalog.json`, the installed models and the benchmark results. It is one function without side effects. [How models are chosen](MODELS.md) explains the rules.

Adapters for Linux and macOS exist and are tested with recorded output.

## Commands on Windows and Linux

Both systems answer the same questions, so the rest of the app does not have to know the difference. `platform/os.ts` says which one it is.

| | Windows | Linux |
| --- | --- | --- |
| Reading a command | `security/commands.ts`, with PowerShell's own parser | `security/bash.ts`, our own reader, which never runs anything |
| Judging it | `security/commands.ts` | `security/posix.ts` |
| Shared rules | `security/rules.ts`: git, npm, pip, downloads, Hearth's own data, paths | the same |
| Ending programs | `taskkill` for the process tree | Each command has a process group of its own |

The reader for Bash knows the parts of the language that commands normally use. Anything else, such as `case` or functions, becomes an error, and an error always leads to a question.

## Model servers

`models/backend.ts` describes what a model server has to offer. `ModelHub` sends each request to the server the model belongs to: Ollama, or a second local server with OpenAI addresses, whose models have names that start with `server:`.

## Appearance

A theme is data: colors, sizes and choices in `src/shared/appearance.ts`. `look.ts` turns it into CSS variables, and `styles.css` uses only those. Everything read from a file or the database goes through the `clean` functions, which replace what is missing or wrong, so a broken theme cannot break the app. The configuration has a version number.

## Project index

`services/projectindex.ts` keeps the positions of words in the files of a project, not their text, so the assistant finds places by meaning of names without reading everything. It is a cache in its own file and can be deleted at any time.

## Adding things

- **A tool:** add an object of type `Tool` to a file in `tools/` and to `BUILT_IN` in `engine.ts`. Use `access()` for paths and `authorize()` for commands, so the security rules apply.
- **A database change:** append a migration in `database/db.ts`. Never edit an old one.
- **A model server:** implement `ModelBackend` and add it to `ModelHub`.
- **An operating system or a kind of graphics card:** add or extend an adapter in `platform/` and a recorded computer in `tests/unit/profiles.ts`. The bandwidth of cards is in `models/speed.ts`.
- **A theme:** add it to `THEMES` in `src/shared/appearance.ts`. A test checks that its text is readable.
- **A service such as speech:** see `services/media.ts` and the tools with `needs` in `tools/documents.ts`. A tool is only offered to the model when its service is set up.
