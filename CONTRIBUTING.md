# Contributing

Thank you for helping. Bug reports, measured speeds of other graphics cards, fixes, translations of unclear sentences and new features are all welcome. For a large change, open an issue first, so nobody works in vain.

## Set up

You need Windows 10 22H2, Windows 11 or Linux, Node.js 22.12 or newer and Git.

```powershell
npm ci
npx install-electron
npm run dev
```

No model is needed for development. The tests use a scripted one. [Development](docs/DEVELOPMENT.md) lists every command, and [Architecture](docs/ARCHITECTURE.md) explains how the parts fit together and where to add a tool, a model server or support for other hardware.

## Before a pull request

1. `npm run build` and `npm test` pass. For changes to the interface also `npm run test:app`.
2. New behavior has a test. A fixed bug has a test that failed before.
3. After changing packages, `npm run notices` was run. Only licenses that allow free redistribution can be used.
4. The guides describe what is really there.

## Rules of this project

- **Nothing leaves the computer** unless the user asked for it and can see where it goes. No telemetry, no accounts, no required keys.
- **Nothing that cannot be undone happens without a question.** New tools use `access()` for paths and `authorize()` for commands.
- **No invented facts.** Model names come from the official registry through `scripts/update-catalog.mjs`. Estimates are called estimates. A feature that does not work yet is not shown.
- **User data is kept.** Database migrations are added at the end and never edited. Files written by older versions stay readable.
- **Plain language.** A person who has never heard of tokens or layers should understand the interface. Explain technical words where they cannot be avoided.
- **Few packages.** Every package has to be updated and trusted, so a few lines of own code are often better.

## Reporting hardware

The most useful thing you can do without programming: run a benchmark on the Models page, and open a "Wrong hardware or recommendation" issue when the result is far from the estimate. This is how the speed formula gets better.

By contributing you agree that your work is published under the [MIT license](LICENSE).
