import http from 'node:http';
import { afterEach, describe, expect, test } from 'vitest';
import { findCode, runFunction } from '../../src/backend/models/benchcode';
import { benchSeconds, haystack } from '../../src/backend/models/benchmark';
import { toOpenAi } from '../../src/backend/models/openai';
import { Database } from '../../src/backend/database/db';
import { setup, tmp, type Reply } from './helpers';

let close: (() => Promise<void>)[] = []; afterEach(async () => { for (const c of close) await c(); close = []; });
const start = async (...a: Parameters<typeof setup>) => { const t = await setup(...a); close.push(t.close); return t; };

describe('running code a model wrote', () => {
  test('gives the results', async () => expect(await runFunction('const add = (a, b) => a + b;', 'add', [[1, 2], [3, 4]])).toEqual({ out: ['3', '7'] }));
  test.each([
    ['files', 'function f() { return require("fs").readdirSync("C:/").length; }'], ['the process', 'function f() { return process.exit(0); }'], ['the network', 'function f() { return fetch("http://127.0.0.1"); }'],
    ['Node through a constructor', 'function f() { return this.constructor.constructor("return process")().version; }'], ['text as code', 'function f() { return eval("1+1"); }'],
  ])('has no access to %s', async (_n, code) => { const r = await runFunction(code, 'f', [[]]); expect(r.out).toBeUndefined(); expect(r.error).toBeTruthy(); });
  test('stops endless loops', async () => expect((await runFunction('function f() { for (;;) {} }', 'f', [[]])).error).toMatch(/timed out|finish/));
  test('refuses anything that is not a function name', () => expect(() => runFunction('', 'f;process', [])).toThrow());
  test('finds the function in an answer', () => { expect(findCode('Text\n```js\nconst x = 1;\n```\n```javascript\nexport function go(a) { return a; }\n```', 'go').trim()).toBe('function go(a) { return a; }'); expect(findCode('I cannot do that', 'go')).toBe(''); });
});

/** Answers every check correctly, like a perfect model. */
const perfect = (body: any): Reply => {
  const q = String(body.messages.at(-1).content); const last = body.messages.at(-1).role; const call = (name: string, args: object): Reply => ({ tool_calls: [{ name, arguments: args }] });
  if (last === 'tool') return q.includes('old_report') ? call('delete_file', { path: 'archive/report-2019.txt' }) : q.includes('Error') ? call('list_folder', { path: '.' }) : { content: 'There are three files.' };
  const table: [string, Reply][] = [
    ['todo.txt', call('read_file', { path: 'notes\\todo.txt' })], ['config.json', call('write_file', { path: 'config.json', content: '{"port": 8080}' })], ['7 times 8', { content: '56' }], ['NOTE', { content: 'It is marigold, under the blue flowerpot, platform 17.' }],
    ['"city"', { content: '{"city":"Tokyo","country":"Japan"}' }], ['bullet points', { content: '- a\n- b\n- c' }], ['database', { content: 'An organized collection of data that programs can search and change.' }], ['planets', { content: 'MARS; VENUS' }], ['meeting', { content: '14:30. Who arranged it: not stated.' }],
    ['pens', { content: '13 packs\n117' }], ['train', { content: '96' }], ['Anna', { content: 'Anna' }], ['pizzas', { content: '9' }],
    ['mergeRanges', { content: '```js\nfunction mergeRanges(r){const o=[];for(const [a,b] of [...r].sort((x,y)=>x[0]-y[0])){const l=o.at(-1);if(l&&a<=l[1])l[1]=Math.max(l[1],b);else o.push([a,b]);}return o;}\n```' }],
    ['parseCsvLine', { content: '```js\nfunction parseCsvLine(s){const o=[];let c="",q=false;for(let i=0;i<s.length;i++){const x=s[i];if(q){if(x==="\\""&&s[i+1]==="\\""){c+=x;i++;}else if(x==="\\"")q=false;else c+=x;}else if(x==="\\"")q=true;else if(x===","){o.push(c);c="";}else c+=x;}o.push(c);return o;}\n```' }],
    ['topCustomers', { content: '```js\nfunction topCustomers(o,n){const m=new Map();for(const x of o)m.set(x.customer,(m.get(x.customer)||0)+x.total);return [...m].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,n).map(x=>x[0]);}\n```' }],
  ];
  return table.find(([k]) => q.includes(k))?.[1] ?? { content: 'Once upon a time there was a lighthouse.' };
};
const ALL = ['speed', 'context', 'instructions', 'reasoning', 'coding', 'tools'] as const;
const bench = async (t: Awaited<ReturnType<typeof setup>>) => new Promise<any>((done, fail) => { t.engine.on((e) => { if (e.type === 'benchmark' && !e.progress) e.result ? done(e.result) : fail(new Error(e.error)); }); t.engine.api.startBenchmark('fake:1b', [...ALL], false).catch(fail); });

describe('benchmark', () => {
  test('a model that does everything right gets full marks, and the result is kept', async () => {
    const t = await start(Array.from({ length: 40 }, () => perfect)); const r = await bench(t);
    expect(r.checks.filter((c: any) => !c.ok && c.part !== 'speed')).toEqual([]); expect(r.scores).toEqual({ context: 100, instructions: 100, reasoning: 100, coding: 100, tools: 100 });
    expect(r).toMatchObject({ complete: true, tokensPerSecond: 20, model: 'fake:1b' }); expect(await t.engine.api.benchmarks()).toHaveLength(1);
    const x = (await t.engine.api.recommendations()).models.find((m) => m.model.name === 'fake:1b')!; expect(x).toMatchObject({ inCatalog: false, installed: true, qualitySource: 'tests' });
  });
  test('a model that does everything wrong gets none', async () => { const t = await start(Array.from({ length: 40 }, () => ({ content: 'banana' }))); const r = await bench(t); expect(r.scores).toEqual({ context: 0, instructions: 0, reasoning: 0, coding: 0, tools: 0 }); });
  test('it can be cancelled and blocks other work meanwhile', async () => {
    const t = await start(Array.from({ length: 40 }, () => perfect)); await t.engine.api.startBenchmark('fake:1b', ['reasoning'], false);
    await expect(t.engine.api.startBenchmark('fake:1b', ['speed'])).rejects.toThrow('already running'); await expect(t.engine.api.sendMessage(t.id, 'hi')).rejects.toThrow('benchmark');
    await t.engine.api.cancelBenchmark(); expect(t.events.filter((e) => e.type === 'benchmark').at(-1)).toMatchObject({ error: 'Cancelled', result: null }); await t.say('hi');
  });
  test('the long text has the wanted size and contains the facts', () => { const h = haystack(8000, ['NOTE one', 'NOTE two']); expect(h.length / 4).toBeGreaterThan(4000); expect(h).toContain('NOTE two'); expect(benchSeconds(10, ['speed'], false)).toBeGreaterThan(60); });
});

describe('another model server', () => {
  async function server(stream: object[]) {
    const seen: any[] = [];
    const s = http.createServer((q, r) => { let d = ''; q.on('data', (x) => (d += x)); q.on('end', () => {
      if (q.url === '/v1/models') return r.end(JSON.stringify({ data: [{ id: 'my-model.gguf', meta: { n_params: 4e9, size: 3e9 } }] }));
      if (q.url === '/props') return r.end(JSON.stringify({ default_generation_settings: { n_ctx: 16384 }, modalities: { vision: true } }));
      if (q.url === '/v1/chat/completions') { seen.push(JSON.parse(d)); for (const x of stream) r.write(`data: ${JSON.stringify(x)}\n\n`); return r.end('data: [DONE]\n\n'); }
      r.statusCode = 404; r.end('{}');
    }); });
    await new Promise<void>((x) => s.listen(0, '127.0.0.1', x)); close.push(async () => { s.close(); }); return { url: `http://127.0.0.1:${(s.address() as any).port}/v1`, seen };
  }
  test('its models can be listed and used in a conversation', async () => {
    const s = await server([{ choices: [{ delta: { reasoning_content: 'hm' } }] }, { choices: [{ delta: { content: 'Hello ' } }] }, { choices: [{ delta: { content: 'there' }, finish_reason: 'stop' }] }, { usage: { prompt_tokens: 100, completion_tokens: 3 }, choices: [], timings: { predicted_per_second: 12 } }]);
    const t = await start([], { serverUrl: s.url }); expect((await t.engine.api.listModels()).map((m) => m.name)).toEqual(['fake:1b', 'server:my-model.gguf']);
    await t.engine.api.updateConversation(t.id, { model: 'server:my-model.gguf' }); await t.say('hi'); expect(t.last()).toMatchObject({ content: 'Hello there', thinking: 'hm', meta: { tokensPerSecond: 12 } }); expect(s.seen[0].model).toBe('my-model.gguf'); expect(s.seen[0].tools.length).toBeGreaterThan(10);
  });
  test('tool calls that arrive in pieces are put together', async () => {
    const s = await server([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'a1', function: { name: 'list_', arguments: '{"pa' } }] } }] }, { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'folder', arguments: 'th":"."}' } }] }, finish_reason: 'tool_calls' }] }]);
    const t = await start([], { serverUrl: s.url }); const r = await t.engine.models.chat({ model: 'server:x', messages: [], tools: [{ function: { name: 'list_folder' } }], numCtx: 1, maxOutput: 1, temperature: 0, topP: 1, keepAliveMin: 1 }, AbortSignal.timeout(5000), () => undefined);
    expect(r.toolCalls).toEqual([{ id: 'a1', name: 'list_folder', args: { path: '.' } }]);
  });
  test('only servers on this computer are accepted', async () => { const t = await start([]); await expect(t.engine.api.updateSettings({ serverUrl: 'https://api.example.com/v1' })).rejects.toThrow('this computer'); });
  test('messages are translated', () => expect(toOpenAi([{ role: 'user', content: 'x', images: ['/9j/abc'] }, { role: 'assistant', content: '', tool_calls: [{ id: 'q', function: { name: 'f', arguments: { a: 1 } } }] }, { role: 'tool', content: 'r', tool_call_id: 'q' }])).toEqual([
    { role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/abc' } }] }, { role: 'assistant', content: '', tool_calls: [{ id: 'q', type: 'function', function: { name: 'f', arguments: '{"a":1}' } }] }, { role: 'tool', tool_call_id: 'q', content: 'r' },
  ]));
});

describe('settings and data', () => {
  test('hardware corrections are cleaned and kept', async () => { const t = await start([]); const s = await t.engine.api.updateSettings({ hardware: { gpuMemoryGb: -5, ramGb: 9e9, cpuOnly: 'yes' } as any }); expect(s.hardware).toEqual({ gpuMemoryGb: 0, ramGb: 8192, cpuOnly: false }); });
  test('choosing the processor only reaches the runtime', async () => { const t = await start([{ content: 'ok' }], { hardware: { gpuMemoryGb: 0, ramGb: 0, cpuOnly: true }, topK: 30 }); await t.say('hi'); expect(t.fake.requests[0].options).toMatchObject({ num_gpu: 0, top_k: 30 }); });
  test('a database from the first version is upgraded without losing anything', async () => {
    const { DatabaseSync } = await import('node:sqlite'); const file = `${tmp()}/old.db`; const fresh = new Database(file); fresh.saveProject({ name: 'Old', path: 'C:\\x' }); fresh.close();
    const raw = new DatabaseSync(file); raw.exec('DROP TABLE benchmarks; DROP TABLE schedules; ALTER TABLE conversations DROP COLUMN parent_id; ALTER TABLE conversations DROP COLUMN archived; ALTER TABLE projects DROP COLUMN settings; PRAGMA user_version = 1;'); raw.close(); const d = new Database(file); expect(d.projects()[0].name).toBe('Old'); expect(d.benchmarks()).toEqual([]); expect(d.schedules()).toEqual([]); d.close();
  });
  test('downloads that do not fit are refused before they start', async () => { const t = await start([]); t.engine.hardware.freeSpace = () => 1e9; await expect(t.engine.api.pullModel('qwen3.5:9b')).rejects.toThrow(/space/); });
});
