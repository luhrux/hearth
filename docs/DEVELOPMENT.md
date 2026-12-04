# Development

Requirements: Windows 10 22H2, Windows 11 or a current Linux distribution, and Node.js 22.12 or newer. Run `npm ci`, then `npx install-electron`. A model and Ollama are only needed for the tests that say so. `scripts\install.ps1` installs them on Windows.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the app with live reload. F12 opens the developer tools. |
| `npm run typecheck` | Checks all types |
| `npm test` | Tests the engine, with a scripted model. Takes under a minute. |
| `npm run test:app` | Drives the real window with a scripted model and saves screenshots in `logs/shots`. Run `npm run build` first. |
| `npm run live` | Gives real tasks to the real model and checks the resulting files. Takes many minutes. The report is in `logs/live.log`. |
| `npm run test:installed` | Starts the installed app with an empty profile and lets the real model build a project through the window |
| `npm run notices` | Collects the licenses of everything that is shipped. Run it after changing packages. |
| `npm run live:runtime` | Downloads the real Ollama and a model of 0.5 GB into a temporary folder, and lets it answer |
| `npm run dist` | Builds the installer and the portable version for Windows in `release` |
| `npm run dist:linux` | Builds the AppImage, deb, rpm and tar.gz. Needs Linux and `rpm`. |
| `node scripts/update-catalog.mjs` | Reads the facts about the models again from the official registry. See [How models are chosen](MODELS.md#updating-the-catalog). |

To test the installed app instead of the build, set `HEARTH_EXE` to the path of `Hearth.exe` before `npm run test:app`. The tests set `HEARTH_DATA_DIR`, so they never touch real conversations.

## Linux

The Linux version was written on Windows. The reader for Bash and its rules are tested on every system with a made-up Linux computer in `tests/unit/posix.test.ts`.

The job `linux` in `.github/workflows/ci.yml` does the rest on Ubuntu 24.04: it runs all tests, builds the packages, installs the deb and drives the installed app. Started by hand, it also installs the real Ollama and asks a tiny model. The finished packages are attached to the run.

Nobody has reported a graphics card, a password store, Wayland, the rpm or a distribution other than Ubuntu yet.

## Comparing models

```
node tests/bench/model-bench.mjs 32768 model-a model-b
```

The first number is the context length. The private Ollama server must be running, which is the case while Hearth is open. A task only counts as passed when hidden checks succeed on the files the model wrote. To offer a model in the app, add it to the list in `scripts/update-catalog.mjs`.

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
| `npm run live`, 7 tasks | All passed, before and after the review step below was added |
| `npm run test:installed`, before the review step | The project was right in 1 of 3 runs. In the others the program ignored the file name it was given. |
| `npm run test:installed`, with the review step | The project was right in 3 of 3 runs, in 135 to 326 seconds for the whole test |

Version 0.2.0 was tested again on 4 December 2026: all 7 tasks of `npm run live` passed in 881 seconds, and `npm run test:installed` passed in 129 seconds.

In the review step the model gets the request again and compares it with the result. Three runs are few, so expect mistakes on other tasks.

### Benchmarks of the app

RTX 3060 12 GB, 32 GB DDR4-3200, context 32768, 4 December 2026. The numbers in the last columns are the percentage of passed checks.

| Model | Tokens per second | Loading | On GPU | Context | Instructions | Reasoning | Programming | Tools |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `qwen3.6:35b-a3b-coding` | 44.7 | 18.4 s | 42% | 100 | 100 | 100 | 100 | 100 |
| `qwen3.5:9b`, two runs | 46.8 and 46.9 | 4.7 s and 4.4 s | 100% | 100 | 100 | 75 | 67 | 100 |

The estimates before the measurement were 34 to 55 tokens per second for the 35B model and 28 to 45 for the 9B model, so the second one was slightly too low.

## Releasing

1. Change the version in `package.json` and `src/backend/mcp/manager.ts`, and write `CHANGELOG.md`.
2. Run `npm run notices`, `npm test`, `npm run test:app` and, with a model, `npm run live`.
3. Run `npm run dist`. The installer and the portable version are in `release`. Take the Linux packages from the `linux` job on GitHub.
4. Create the release by hand with the tag `v` and the version, and add all files before publishing it. Nothing is published automatically.

Installed copies find the release through `services/updates.ts`. It needs a tag such as `v0.4.0` and the file names that `npm run dist` gives, and shows the text of the release as "What is new". The checks on GitHub install Hearth, offer it a newer build and click through the update on Windows and with the AppImage (`npm run test:update`, only on test servers, because it replaces the installed app).

`npm audit --omit=dev` reports no known problems in what is shipped. `npm audit` still lists some in `electron-builder`, which only runs while packaging and only handles our own files. They disappear with its next version.

## Where things are

On Linux `~/.config/Hearth` takes the place of `%APPDATA%\Hearth`.

| Path | Content |
| --- | --- |
| `%APPDATA%\Hearth\hearth.db` | Conversations, settings, memories, benchmark results and the activity log |
| `HearthData` next to `Hearth.exe` | Used instead of `%APPDATA%\Hearth` when it exists |
| `%APPDATA%\Hearth\environment.json` | Paths written by the install scripts. Settings changed in the app win over it. |
| `%APPDATA%\Hearth\backups` | Undo copies |
| `%APPDATA%\Hearth\logs\ollama.log` | Log of the AI server |
| `runtime` | Ollama and the browser. Not in git. |
| `models` | Model files. Not in git. |
