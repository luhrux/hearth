import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { BENCH_PARTS, type BenchmarkResult } from '@shared/platform';
import { Engine } from '../../src/backend/engine';
import { tmp } from '../unit/helpers';

// Runs the built-in benchmark on the models given in HEARTH_BENCH, or on the default model. The results are printed, not judged:
// they say something about the model and the computer, not about the code.
const root = path.resolve(import.meta.dirname, '../..');
const env = JSON.parse(fs.readFileSync(process.env.HEARTH_ENV || path.join(process.env.APPDATA!, 'Hearth', 'environment.json'), 'utf8'));
const models = (process.env.HEARTH_BENCH || env.model || 'qwen3.5:9b').split(',');

for (const model of models) test(`benchmark of ${model}`, { timeout: 3600000 }, async () => {
  const e = new Engine({ dataDir: tmp(), emit: (x) => { if (x.type === 'benchmark' && x.progress) process.stdout.write(`${x.progress.done}/${x.progress.total} ${x.progress.text}\n`); }, trash: async () => undefined });
  e.settings.update({ ollamaExe: env.ollamaExe, modelsDir: env.modelsDir });
  try {
    await e.runtime.start(); const before = (await e.api.recommendations()).models.find((m) => m.model.name === model)!;
    const r = await new Promise<BenchmarkResult>((ok, no) => { e.on((x) => { if (x.type === 'benchmark' && !x.progress) if (x.result) ok(x.result); else no(new Error(x.error)); }); e.api.startBenchmark(model, [...BENCH_PARTS], process.env.HEARTH_THINK !== '0').catch(no); });
    const after = await e.api.recommendations(); fs.mkdirSync(path.join(root, 'logs'), { recursive: true }); fs.appendFileSync(path.join(root, 'logs', 'benchmarks.jsonl'), `${JSON.stringify(r)}\n`);
    console.log(JSON.stringify({ ...r, checks: r.checks.map((c) => `${c.ok ? 'ok  ' : 'FAIL'} ${c.part}: ${c.name} (${(c.ms / 1000).toFixed(1)} s)${c.ok ? '' : ` -> ${c.detail}`}`) }, null, 1));
    console.log('estimated before:', before.estimate.speed, before.estimate.needBytes / 1e9, 'GB, best now:', after.best, after.picks.map((p) => `${p.category}=${p.model}`).join(' '));
    expect(r.complete).toBe(true);
  } finally { await e.shutdown(); }
});
