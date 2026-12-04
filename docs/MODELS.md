# How models are chosen

Hearth recommends models with the help of five things: what it finds in the computer, facts about each model, a formula for the speed, ratings of the quality, and benchmarks you run. This page explains all of them, including where they are weak.

## Facts about the models

`src/backend/models/catalog.json` holds 25 models. Their size, context length, abilities, layers, experts and the size of their cache are read from the model files in the official [Ollama library](https://ollama.com/library). Nothing of this is typed in by hand. The page shows the date of the catalog.

Models you install by another name are read in the same way on your computer. They have no rating, so they are only recommended after a benchmark.

## Does it fit?

```
needed memory = size of the model + cache for the chosen context + 0.35 GB to work with
```

The cache grows with the context and is stored with 8 bits per value.

Not all memory is offered to a model. Hearth keeps 28% of the normal memory free (between 3.5 and 16 GB) and 8% of the graphics memory (between 0.7 and 2.5 GB), for Windows and your other programs. You can correct the sizes by hand on the Models page under Your computer.

| Result | Meaning |
| --- | --- |
| On the graphics card | Everything fits there. The fastest case. |
| Shared | The rest is in normal memory, which is much slower. |
| On the processor | No usable graphics card |
| Does not fit | Not recommended |

**Models with experts** (their names often contain A3B or similar) use only a small part of themselves for each word. The always busy part stays on the graphics card, and experts move to normal memory first. This is why a 22 GB model can be fast on a 12 GB card.

## How fast is it?

To write one token, the computer reads the active part of the model once. The speed therefore depends mostly on how fast memory can be read:

```
time per token = bytes on the card / card speed + bytes in normal memory / memory speed + 2.5 ms
```

The speed of a card is the bandwidth from its data sheet times the share that is really reached. That share was measured on an RTX 3060 (58%) and for normal memory on DDR4-3200 (58%). The shares for AMD (46%), Intel (36%) and Apple (55%) are **assumptions**, because no such computer was available. [Measurements are welcome.](../CONTRIBUTING.md#reporting-hardware)

An estimate is always shown as a range and called estimated. The range is wider for unknown cards. After a benchmark the model shows its measured speed, and the estimates of the other models are corrected by the same factor.

## How good is it?

Every model in the catalog has four ratings from 0 to 100: general, reasoning, coding and working with tools. **They are the judgement of this project, not measurements.** They follow published comparisons, and inside a family newer and larger models rate higher:

- [Artificial Analysis: Qwen3.8 27B and Qwen3.6 35B A3B](https://artificialanalysis.ai/models/comparisons/qwen3-8-27b-vs-qwen3-6-35b-a3b)
- [Artificial Analysis: Qwen3.8 27B and Gemma 4 31B](https://artificialanalysis.ai/models/comparisons/qwen3-8-27b-vs-gemma-4-31b?intelligence-comparison=intelligence-vs-end-to-end-response-time)
- [Artificial Analysis about Qwen3.6 27B](https://x.com/ArtificialAnlys/status/2049881951260283097)
- [Gemma 4 and Qwen 3.5 by size](https://www.betterclaw.io/blog/gemma-4-vs-qwen-3-5)
- [Gemma 4 E4B and Qwen 3.5 9B](https://vibecoderjournal.com/comparisons/gemma-4-e4b-vs-qwen-3-5-9b/)
- [AgentFloor, a comparison of models working with tools](https://arxiv.org/html/2605.00334)
- [Ministral 3](https://arxiv.org/pdf/2601.08584)

A benchmark on your computer can lower a rating when checks fail. It cannot raise one, because its questions are easy.

## What is recommended?

For each of eight purposes a model gets its rating minus points for being slower than that purpose needs. Each halving of the speed costs 12 to 14 points, and 22 for quick answers. Some purposes have conditions:

| Purpose | Condition |
| --- | --- |
| Autonomous work | Can use tools and is good enough at it |
| Pictures | Can see |
| Long texts | Accepts at least 131,072 tokens |
| Leaving your computer free | Needs little memory. Each gigabyte costs points. |

A model that is already installed gets a small lead of 3.5 points, so nobody downloads 20 GB for a tiny difference. The best choice overall weighs everyday use 40%, autonomous work 35% and programming 25%.

The page names the reasons, and also says why a stronger model was not chosen.

## Updating the catalog

```
node scripts/update-catalog.mjs
```

The script reads the beginning of each model file from the registry, without downloading the model. To add a model, add a line with its exact name and four ratings to the list in the script, and write into the pull request what the ratings are based on. A name that does not exist is reported as FAILED and not added.
