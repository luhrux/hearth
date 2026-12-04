import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { BENCH_PARTS, type BenchmarkResult, type BenchPart } from '@shared/platform';
import type { LoadedModel, ToolCall } from '@shared/types';
import { WINDOWS } from '../platform/os';
import { findCode, runFunction } from './benchcode';
import type { ChatMessage, ChatRequest, ChatResult, OllamaClient } from './ollama';

/** Change this when the checks change, so old results can be told apart. */
export const BENCH_VERSION = 1;
const tool = (name: string, description: string, properties: Record<string, string>) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties: Object.fromEntries(Object.entries(properties).map(([k, d]) => [k, { type: 'string', description: d }])), required: Object.keys(properties) } } });
const TOOLS = [
  tool('read_file', 'Read a text file', { path: 'Path of the file' }), tool('write_file', 'Create or replace a text file', { path: 'Path of the file', content: 'The whole new content' }), tool('delete_file', 'Move a file to the recycle bin', { path: 'Path of the file' }),
  tool('list_folder', 'List the files in a folder', { path: 'Path of the folder' }), tool('run_command', `Run a ${WINDOWS ? 'PowerShell' : 'Bash'} command`, { command: 'The command' }), tool('web_search', 'Search the web for current information', { query: 'What to search for' }),
];
const arg = (c: ToolCall | undefined, k: string) => String(c?.args[k] ?? '').replace(/\\/g, '/').replace(/^\.\//, '').trim();

interface Check { name: string; prompt: string; test: (answer: string) => boolean | Promise<boolean>; think?: boolean; max?: number }
const INSTRUCTIONS: Check[] = [
  { name: 'Answers only with the requested JSON', prompt: 'Give me an object with the keys "city" and "country" for the capital of Japan. Answer with JSON only, without any other text.', test: (a) => { try { const j = JSON.parse(a.replace(/^```(json)?|```$/g, '').trim()); return j.city === 'Tokyo' && j.country === 'Japan' && Object.keys(j).length === 2; } catch { return false; } } },
  { name: 'Writes exactly three bullet points', prompt: 'List benefits of drinking water as exactly three bullet points, each starting with "- ". Write nothing else.', test: (a) => { const l = a.trim().split('\n').filter((x) => x.trim()); return l.length === 3 && l.every((x) => x.startsWith('- ')); } },
  { name: 'Keeps a word limit', prompt: 'Explain what a database is in at most 25 words.', test: (a) => { const n = a.trim().split(/\s+/).length; return n >= 6 && n <= 28; } },
  { name: 'Follows two formatting rules at once', prompt: 'Name two planets. Write everything in capital letters and put a semicolon between them. Nothing else.', test: (a) => /^[A-Z]+\s*;\s*[A-Z]+\.?$/.test(a.trim()) },
  { name: 'Uses only the given text', prompt: 'Text: "The meeting was moved from Tuesday to Friday at 14:30 because the room was taken."\nAt what time is the meeting, and who arranged it? If the text does not say something, write "not stated".', test: (a) => a.includes('14:30') && /not stated/i.test(a) },
];
const number = (want: string) => (a: string) => (a.replace(/(\d),(?=\d{3})/g, '$1').match(/-?\d+(\.\d+)?/g) ?? []).at(-1) === want;
const REASONING: Check[] = [
  { name: 'Solves a problem in several steps', prompt: 'A shop sells pens in packs of 12 for 9 euros. A school needs 150 pens and can only buy whole packs. How many euros does it pay? End your answer with only the number on the last line.', test: number('117') },
  { name: 'Keeps track of changes', prompt: 'A train starts with 84 passengers. At the first stop a quarter get off and 15 get on. At the second stop 30 get off. At the third stop the number of passengers doubles. How many are on the train now? End your answer with only the number on the last line.', test: number('96') },
  { name: 'Draws the right conclusion', prompt: 'Anna is older than Ben. Cleo is younger than Ben. David is older than Anna. Who is the second oldest? End your answer with only the name on the last line.', test: (a) => /\bAnna\b\W*$/.test(a.trim()) },
  { name: 'Is not fooled by extra information', prompt: 'Three friends share 5 pizzas cut into 8 slices each. Pizza costs 11 euros and they arrive at 7 pm. They eat 31 slices in total. How many slices are left? End your answer with only the number on the last line.', test: number('9') },
];
const CODING: { name: string; fn: string; prompt: string; cases: unknown[][]; want: unknown[] }[] = [
  { name: 'Merges overlapping ranges', fn: 'mergeRanges', prompt: 'Write a JavaScript function mergeRanges(ranges) that takes an array of [start, end] pairs in any order, merges all that overlap or touch, and returns them sorted by start. An empty array gives an empty array. Do not change the input.', cases: [[[[5, 8], [1, 3], [2, 4]]], [[]], [[[1, 2], [2, 3], [10, 11]]], [[[1, 10], [2, 3]]]], want: [[[1, 4], [5, 8]], [], [[1, 3], [10, 11]], [[1, 10]]] },
  { name: 'Reads a line of CSV with quotes', fn: 'parseCsvLine', prompt: 'Write a JavaScript function parseCsvLine(line) that splits one line of CSV into an array of strings. Fields may be wrapped in double quotes, quoted fields may contain commas, and two double quotes inside a quoted field mean one double quote.', cases: [['a,b,c'], ['"x, y",2'], ['"say ""hi""",,z'], ['']], want: [['a', 'b', 'c'], ['x, y', '2'], ['say "hi"', '', 'z'], ['']] },
  { name: 'Groups and sorts records', fn: 'topCustomers', prompt: 'Write a JavaScript function topCustomers(orders, n). Each order is {customer, total}. Return the names of the n customers with the highest sum of totals, highest first. Customers with the same sum are ordered alphabetically.', cases: [[[{ customer: 'b', total: 5 }, { customer: 'a', total: 5 }, { customer: 'c', total: 9 }, { customer: 'a', total: 1 }], 2], [[{ customer: 'z', total: 1 }, { customer: 'y', total: 1 }], 5], [[], 3]], want: [['c', 'a'], ['y', 'z'], []] },
];
interface ToolCheck { name: string; messages: ChatMessage[]; test: (r: ChatResult) => boolean }
const user = (content: string): ChatMessage => ({ role: 'user', content });
const called = (name: string, args: Record<string, unknown>): ChatMessage => ({ role: 'assistant', content: '', tool_calls: [{ id: 'call_1', function: { name, arguments: args } }] });
const result = (name: string, content: string): ChatMessage => ({ role: 'tool', content, tool_name: name, tool_call_id: 'call_1' });
const TOOL_CHECKS: ToolCheck[] = [
  { name: 'Chooses the right tool', messages: [user('What does the file notes/todo.txt say?')], test: (r) => r.toolCalls[0]?.name === 'read_file' && arg(r.toolCalls[0], 'path').endsWith('notes/todo.txt') },
  { name: 'Writes a file with the exact content', messages: [user('Create the file config.json with exactly this content: {"port": 8080}')], test: (r) => { const c = r.toolCalls.find((x) => x.name === 'write_file'); try { return arg(c, 'path').endsWith('config.json') && JSON.parse(String(c!.args.content)).port === 8080; } catch { return false; } } },
  { name: 'Answers without a tool when none is needed', messages: [user('What is 7 times 8? Just tell me.')], test: (r) => !r.toolCalls.length && r.content.includes('56') },
  { name: 'Uses a result for the next step', messages: [user('Read settings.txt and then delete the file that is named in it.'), called('read_file', { path: 'settings.txt' }), result('read_file', 'old_report=archive/report-2019.txt')], test: (r) => r.toolCalls[0]?.name === 'delete_file' && arg(r.toolCalls[0], 'path').endsWith('archive/report-2019.txt') },
  { name: 'Finds another way after an error', messages: [user('Show me the first line of data.csv.'), called('read_file', { path: 'data.csv' }), result('read_file', 'Error: There is no file data.csv in this folder.')], test: (r) => ['list_folder', 'run_command'].includes(r.toolCalls[0]?.name ?? '') || (!r.toolCalls.length && /not|n't|no file/i.test(r.content)) },
  { name: 'Reports a result correctly', messages: [user('How many files are in the folder photos?'), called('list_folder', { path: 'photos' }), result('list_folder', 'a.jpg\nb.jpg\nc.png')], test: (r) => !r.toolCalls.length && /\b(3|three)\b/i.test(r.content) },
];

export interface BenchDeps {
  client: OllamaClient; hardware: () => Promise<string>;
  /** Live values for the graphics card. Null when they cannot be read. */
  sample: () => Promise<{ gpu: number | null; vram: number | null }>;
  progress: (p: { part: BenchPart; text: string; done: number; total: number; result: BenchmarkResult | null }) => void;
}
export interface BenchOptions { model: string; numCtx: number; parts: BenchPart[]; thinking: boolean }

/** Filler that looks like a log, so the model has to search and cannot skip repeated text. */
export function haystack(tokens: number, facts: string[]) {
  const lines = Array.from({ length: Math.max(20, Math.floor(tokens / 21)) }, (_, i) => `${String(i).padStart(5, '0')} service-${(i * 7) % 43} handled request ${(i * 7919) % 99991} in ${(i * 31) % 977} ms`);
  facts.forEach((f, i) => lines.splice(Math.floor(((i + 0.5) / facts.length) * lines.length), 0, f)); return lines.join('\n');
}

export async function runBenchmark(o: BenchOptions, d: BenchDeps, signal: AbortSignal): Promise<BenchmarkResult> {
  const t0 = Date.now(); const details = await d.client.show(o.model); const numCtx = Math.min(o.numCtx, details.contextLength || o.numCtx); const installed = (await d.client.list()).find((m) => m.name === o.model);
  const r: BenchmarkResult = {
    id: randomUUID(), model: o.model, digest: installed?.digest ?? '', hardware: await d.hardware(), contextLength: numCtx, createdAt: t0, durationMs: 0, complete: false, loadMs: 0, firstTokenMs: 0, tokensPerSecond: 0, promptTokensPerSecond: 0,
    gpuPercent: 0, modelBytes: 0, vramBytes: 0, ramBytes: 0, peakCpu: 0, peakGpu: null, peakVram: null, peakRam: 0, contextTested: 0, scores: {}, checks: [], errors: [],
  };
  const parts = BENCH_PARTS.filter((p) => o.parts.includes(p) && !(p === 'tools' && !details.capabilities.includes('tools'))); const counts: Record<BenchPart, number> = { speed: 3, context: 1, instructions: INSTRUCTIONS.length, reasoning: REASONING.length, coding: CODING.length, tools: TOOL_CHECKS.length };
  const total = parts.reduce((n, p) => n + counts[p], 0); let done = 0; const thinks = o.thinking && details.capabilities.includes('thinking');
  const say = (part: BenchPart, text: string) => d.progress({ part, text, done, total, result: null });
  const chat = (messages: ChatMessage[], x: Partial<ChatRequest> = {}) => d.client.chat({ model: o.model, messages, numCtx, maxOutput: 700, temperature: 0, topP: 1, keepAliveMin: 10, think: false, ...x }, signal, () => undefined);
  /** A failed check is a result, a broken connection is not. */
  const check = async (part: BenchPart, name: string, fn: () => Promise<{ ok: boolean; detail: string }>) => {
    say(part, name); const t = Date.now(); let x: { ok: boolean; detail: string };
    try { x = await fn(); } catch (e) { if (signal.aborted) throw e; x = { ok: false, detail: (e as Error).message }; r.errors.push(`${name}: ${(e as Error).message}`); if (r.errors.length >= 4) throw new Error(`The benchmark stopped after several errors. The last one was: ${(e as Error).message}`); }
    r.checks.push({ part, name, ok: x.ok, detail: x.detail.slice(0, 400), ms: Date.now() - t }); done++;
  };
  const short = (s: string) => s.trim().replace(/\s+/g, ' ').slice(0, 300);

  // The processor and graphics card are watched the whole time. Memory is compared with the moment before the model was loaded.
  await d.client.unload(o.model).catch(() => undefined); const ramBefore = os.totalmem() - os.freemem(); let last = os.cpus().map((c) => c.times);
  const watch = setInterval(() => {
    const now = os.cpus().map((c) => c.times); const sum = (t: (typeof now)[0]) => t.user + t.nice + t.sys + t.idle + t.irq; let busy = 0; let all = 0; now.forEach((t, i) => { const a = sum(t) - sum(last[i] ?? t); all += a; busy += a - (t.idle - (last[i]?.idle ?? t.idle)); }); last = now;
    if (all > 0) r.peakCpu = Math.max(r.peakCpu, Math.round((100 * busy) / all)); r.peakRam = Math.max(r.peakRam, os.totalmem() - os.freemem() - ramBefore);
    void d.sample().then((s) => { if (s.gpu !== null) r.peakGpu = Math.max(r.peakGpu ?? 0, s.gpu); if (s.vram !== null) r.peakVram = Math.max(r.peakVram ?? 0, s.vram); }, () => undefined);
  }, 1500);
  try {
    if (parts.includes('speed')) {
      const runs: ChatResult[] = []; const write = 'Write a short story of about 250 words about a lighthouse keeper who finds a message in a bottle.';
      await check('speed', 'Loading the model', async () => { const x = await chat([user('Say hello.')], { maxOutput: 20 }); r.loadMs = x.loadMs; return { ok: true, detail: `${(x.loadMs / 1000).toFixed(1)} s` }; });
      for (const n of [1, 2]) await check('speed', `Writing, run ${n} of 2`, async () => { const x = await chat([user(`${write} Version ${n}.`)], { maxOutput: 400 }); runs.push(x); return { ok: x.outputTokens > 50, detail: `${x.tokensPerSecond.toFixed(1)} tokens per second` }; });
      if (runs.length) { r.tokensPerSecond = runs.reduce((n, x) => n + x.tokensPerSecond, 0) / runs.length; r.firstTokenMs = Math.min(...runs.map((x) => x.firstTokenMs)); r.promptTokensPerSecond = Math.max(...runs.map((x) => x.promptTokensPerSecond)); }
      const l: LoadedModel | undefined = (await d.client.loaded()).find((x) => x.name === o.model || x.name === `${o.model}:latest`);
      if (l) { r.modelBytes = l.size; r.vramBytes = l.sizeVram; r.ramBytes = l.size - l.sizeVram; r.gpuPercent = Math.round((100 * l.sizeVram) / l.size); if (l.contextLength) r.contextLength = l.contextLength; }
    }
    if (parts.includes('context')) await check('context', 'Finding facts in a long text', async () => {
      const size = Math.floor(numCtx * 0.7); const facts = ['NOTE the password of the north gate is marigold', 'NOTE the spare key is under the blue flowerpot', 'NOTE the delivery arrives on platform seventeen'];
      const x = await chat([user(`${haystack(size, facts)}\n\nThe log above contains three lines that start with NOTE, at different places. What is the password of the north gate, where is the spare key, and on which platform does the delivery arrive? Answer in one short sentence.`)], { maxOutput: 200 });
      r.contextTested = x.promptTokens; if (x.promptTokensPerSecond) r.promptTokensPerSecond = x.promptTokensPerSecond; const found = [/marigold/i, /flower\s?pot/i, /seventeen|17/i].filter((f) => f.test(x.content)).length; r.scores.context = Math.round((found / 3) * 100);
      return { ok: found === 3, detail: `Found ${found} of 3 facts in ${x.promptTokens.toLocaleString('en-US')} tokens.` };
    });
    if (parts.includes('instructions')) for (const c of INSTRUCTIONS) await check('instructions', c.name, async () => { const x = await chat([user(c.prompt)], { maxOutput: 300 }); return { ok: await c.test(x.content), detail: short(x.content) }; });
    if (parts.includes('reasoning')) for (const c of REASONING) await check('reasoning', c.name, async () => { const x = await chat([user(c.prompt)], { think: thinks, maxOutput: thinks ? 4000 : 900 }); return { ok: await c.test(x.content), detail: short(x.content) || 'No answer within the limit.' }; });
    if (parts.includes('coding')) for (const c of CODING) await check('coding', c.name, async () => {
      const x = await chat([user(`${c.prompt} Answer with one code block that contains plain JavaScript without imports, exports or examples.`)], { think: thinks, maxOutput: thinks ? 5000 : 1200 }); const code = findCode(x.content, c.fn); if (!code) return { ok: false, detail: x.content.trim() ? 'The answer does not contain the function.' : 'No answer within the limit.' };
      const run = await runFunction(code, c.fn, c.cases, signal); if (!run.out) return { ok: false, detail: run.error ?? 'The code failed.' };
      const right = run.out.filter((y, i) => y === JSON.stringify(c.want[i])).length; return { ok: right === c.want.length, detail: `${right} of ${c.want.length} examples were right.` };
    });
    if (parts.includes('tools')) for (const c of TOOL_CHECKS) await check('tools', c.name, async () => {
      const x = await chat([{ role: 'system', content: `You are an assistant on a ${WINDOWS ? 'Windows' : 'Linux'} computer. Use the tools to do what the user asks. Do not ask for confirmation.` }, ...c.messages], { tools: TOOLS, think: thinks, maxOutput: thinks ? 2500 : 500 });
      return { ok: c.test(x), detail: x.toolCalls.length ? x.toolCalls.map((t) => `${t.name} ${JSON.stringify(t.args)}`).join(', ') : short(x.content) };
    });
    for (const p of parts) if (p !== 'speed' && p !== 'context') { const l = r.checks.filter((c) => c.part === p); if (l.length) r.scores[p] = Math.round((100 * l.filter((c) => c.ok).length) / l.length); }
    r.complete = !parts.includes('speed') || r.tokensPerSecond > 0;
  } finally { clearInterval(watch); r.durationMs = Date.now() - t0; }
  return r;
}

/** A rough time, so nobody starts a test without knowing how long the computer will be busy. */
export function benchSeconds(tps: number, parts: BenchPart[], thinking: boolean) {
  const tokens: Record<BenchPart, number> = { speed: 900, context: 300, instructions: 350, reasoning: thinks(thinking, 900, 3500), coding: thinks(thinking, 900, 5000), tools: thinks(thinking, 400, 1600) };
  return Math.round(40 + parts.reduce((n, p) => n + tokens[p], 0) / Math.max(1, tps) + (parts.includes('context') ? 20 + 400 / Math.max(1, tps) : 0));
}
const thinks = (on: boolean, without: number, withThinking: number) => (on ? withThinking : without);
