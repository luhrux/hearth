# Development

Requirements: Windows 10 22H2 or Windows 11 and Node.js 22 or newer. `scripts\install.ps1` installs everything else.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the app with live reload. F12 opens the developer tools. |
| `npm run typecheck` | Checks all types |
| `npm test` | Tests the engine, with a scripted model. Takes under a minute. |
| `npm run test:app` | Drives the real window with a scripted model and saves screenshots in `logs/shots`. Run `npm run build` first. |
| `npm run live` | Gives real tasks to the real model and checks the resulting files. Takes many minutes. The report is in `logs/live.log`. |
| `npm run test:installed` | Starts the installed app with an empty profile and lets the real model build a project through the window |
| `npm run dist` | Builds the Windows installer in `release` |

To test the installed app instead of the build, set `HEARTH_EXE` to the path of `Hearth.exe` before `npm run test:app`. The tests set `HEARTH_DATA_DIR`, so they never touch real conversations.

## Comparing models

```
node tests/bench/model-bench.mjs 32768 model-a model-b
```

The first number is the context length. The private Ollama server must be running, which is the case while Hearth is open. A task only counts as passed when hidden checks succeed on the files the model wrote. Add a tested model to `src/backend/models/catalog.ts` to offer it in the app.

### Results so far

RTX 3060 12 GB, 32 GB memory, context 32768. Each task was run once per model, so treat small differences as noise.

| Model | On GPU | Output | fix-bugs | build-module | multi-file |
| --- | --- | --- | --- | --- | --- |
| `qwen3.6:35b-a3b-coding` | 42% of 22.5 GB | 43 tokens/s | passed, 73 s | passed, 224 s | **failed** |
| `qwen3.5:9b` | 100% of 6.2 GB | 40 tokens/s | passed, 82 s | passed, 700 s | **failed** |
| `bonsai-2:27b` | 100% of 9.1 GB | 22 tokens/s | passed, 385 s | stopped, too slow | not run |

`multi-file` is a strict task with an exact output format and a rule hidden in the README. The 35B model followed the rule but changed the documented file format and did not restore the data file. The 9B model got the output format wrong and broke the rule. Two earlier runs of this task do not count, because the test itself was faulty.

The 35B model is the default because it was three times as fast on the larger task, not because it passed more of them.

### The whole app with the real model

Tested with `qwen3.6:35b-a3b-coding` on 3 December 2026.

| Test | Result |
| --- | --- |
| `npm run live`, 7 tasks | All passed in the last complete run, before the review step below was added |
| `npm run test:installed`, before the review step | The project was right in 1 of 3 runs. In the others the program ignored the file name it was given. |
| `npm run test:installed`, with the review step | The project was right in 3 of 3 runs, in 135 to 326 seconds for the whole test |

In the review step the model gets the request again and compares it with the result. Three runs are few, so expect mistakes on other tasks.

## Where things are

| Path | Content |
| --- | --- |
| `%APPDATA%\Hearth\hearth.db` | Conversations, settings, memories and the activity log |
| `%APPDATA%\Hearth\environment.json` | Paths written by the install scripts. Settings changed in the app win over it. |
| `%APPDATA%\Hearth\backups` | Undo copies |
| `%APPDATA%\Hearth\logs\ollama.log` | Log of the AI server |
| `runtime` | Ollama and the browser. Not in git. |
| `models` | Model files. Not in git. |
