// Compares local models on real agent work. Usage: node tests/bench/model-bench.mjs [numCtx] model...
// A task passes only when hidden checks succeed on the files the model wrote.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const URL = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11500';
const numCtx = Number(process.argv[2] ?? 32768); const models = process.argv.slice(3);
const T = (name, description, props) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties: Object.fromEntries(Object.entries(props).map(([k, d]) => [k, { type: 'string', description: d }])), required: Object.keys(props) } } });
const tools = [T('list_files', 'List files in the project', {}), T('read_file', 'Read a file', { path: 'Relative path' }), T('write_file', 'Create or replace a file', { path: 'Relative path', content: 'Whole file content' }),
  T('edit_file', 'Replace one exact piece of text in a file', { path: 'Relative path', old_text: 'Exact text to find', new_text: 'Replacement' }), T('run_node', 'Run a JavaScript file with Node.js and return its output', { file: 'Relative path', args: 'Command line arguments separated by spaces, with double quotes around values that contain spaces. Empty for none' })];
const node = (cwd, f, args = []) => { const r = spawnSync(process.execPath, [f, ...args], { cwd, encoding: 'utf8', timeout: 20000 }); return { ok: r.status === 0, out: `exit ${r.status}\n${(r.stdout + r.stderr).slice(0, 3000)}` }; };
function exec(dir, n, a) {
  try {
    const p = a.path ?? a.file; const f = p ? path.resolve(dir, p) : dir; if (!f.startsWith(dir)) return 'Error: outside project';
    if (n === 'list_files') return fs.readdirSync(dir, { recursive: true }).join('\n');
    if (n === 'read_file') return fs.readFileSync(f, 'utf8');
    if (n === 'write_file') { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, a.content); return 'written'; }
    if (n === 'edit_file') { const s = fs.readFileSync(f, 'utf8'); if (s.split(a.old_text).length !== 2) return 'Error: old_text must match exactly once'; fs.writeFileSync(f, s.replace(a.old_text, () => a.new_text)); return 'edited'; }
    if (n === 'run_node') return node(dir, p, [...String(a.args ?? '').matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2])).out; return 'Error: unknown tool ' + n;
  } catch (e) { return 'Error: ' + e.message; }
}
const TASKS = [
  { name: 'fix-bugs', files: {
      'src/cart.mjs': "import { round } from './money.mjs';\nexport function total(items, coupon) {\n  let sum = 0;\n  for (let i = 0; i <= items.length; i++) sum += items[i].price * items[i].qty;\n  if (coupon?.type === 'percent') sum = sum - coupon.value / 100;\n  if (coupon?.type === 'fixed') sum = sum - coupon.value;\n  return round(sum);\n}\n",
      'src/money.mjs': "export const round = (n) => Math.floor(n * 100) / 100;\n",
      'test.mjs': "import assert from 'node:assert';\nimport { total } from './src/cart.mjs';\nassert.equal(total([{ price: 10, qty: 2 }]), 20);\nassert.equal(total([{ price: 1.005, qty: 1 }]), 1.01);\nassert.equal(total([{ price: 50, qty: 2 }], { type: 'percent', value: 10 }), 90);\nassert.equal(total([{ price: 5, qty: 1 }], { type: 'fixed', value: 9 }), 0);\nconsole.log('all passed');\n" },
    prompt: 'The test in test.mjs fails. Find and fix the bugs in src, without changing the test, and run the test until it passes.',
    check: "import assert from 'node:assert';import {total} from './src/cart.mjs';assert.equal(total([]),0);assert.equal(total([{price:1.005,qty:1}]),1.01);assert.equal(total([{price:19.99,qty:3}],{type:'percent',value:15}),50.97);assert.equal(total([{price:5,qty:1}],{type:'fixed',value:9}),0);" },
  { name: 'build-module', files: {}, prompt: 'Create lru.mjs exporting class LRUCache with constructor(capacity, ttlMs = Infinity), get(key) returning undefined when missing or expired, set(key, value), has(key), delete(key), clear(), a size getter that counts only live entries, and keys() returning an array from most to least recently used. get and set refresh recency, has does not. A capacity below 1 throws RangeError. Also write test.mjs with your own checks and run it until it passes.',
    check: "import assert from 'node:assert';import {LRUCache as L} from './lru.mjs';const c=new L(2);c.set('a',1);c.set('b',2);c.get('a');c.set('c',3);assert.equal(c.get('b'),undefined);assert.deepEqual(c.keys(),['c','a']);c.has('a');assert.deepEqual(c.keys(),['c','a']);c.set('a',undefined);assert.equal(c.has('a'),true);assert.throws(()=>new L(0),RangeError);const t=new L(5,30);t.set('x',1);await new Promise(r=>setTimeout(r,60));assert.equal(t.size,0);assert.equal(t.get('x'),undefined);assert.deepEqual(t.keys(),[]);" },
  { name: 'multi-file', files: { 'README.md': '# Notes\nData lives in data/notes.json as an array of {id,title,tags,done}. ids are increasing integers and are never reused, even after deletion.\nStyle: ES modules, no dependencies.\n', 'data/notes.json': '[{"id":1,"title":"Buy milk","tags":["home"],"done":false},{"id":4,"title":"Ship release","tags":["work","urgent"],"done":true}]\n' },
    prompt: 'Read the README first. Then create src/store.mjs (load, save, add(title, tags), remove(id), search(text) matching title or tags case-insensitively; all take the data file path as first argument) and, in the project root next to README.md, cli.mjs supporting: add "title" --tags a,b | list | rm <id> | search <text>. list and search print one line per note as "#id [x] title (tag,tag)" with [ ] when not done. The README rule about ids must hold. Test what you built, then restore data/notes.json to its original content.',
    check: "import assert from 'node:assert';import {execFileSync as e} from 'node:child_process';import fs from 'node:fs';const r=(...a)=>e(process.execPath,['cli.mjs',...a],{encoding:'utf8'});assert.equal(JSON.parse(fs.readFileSync('data/notes.json')).length,2);assert.match(r('list'),/#4 \\[x\\] Ship release \\(work,urgent\\)/);r('add','Call Bob','--tags','phone,work');assert.match(r('search','PHONE'),/#5 \\[ \\] Call Bob \\(phone,work\\)/);r('rm','5');r('add','Next');assert.match(r('list'),/#6 \\[ \\] Next/);" },
];
async function chat(model, messages, opts = {}) {
  const r = await fetch(`${URL}/api/chat`, { method: 'POST', signal: AbortSignal.timeout(900000), body: JSON.stringify({ model, messages, tools, stream: false, options: { num_ctx: numCtx, num_predict: 8192 }, ...opts }) });
  const j = await r.json(); if (j.error) throw new Error(j.error); return j;
}
for (const model of models) {
  console.log(`\n### ${model} ctx ${numCtx}`);
  try {
    await chat(model, [{ role: 'user', content: 'hi' }]);
    const ps = (await (await fetch(`${URL}/api/ps`)).json()).models[0];
    console.log(`loaded ${(ps.size / 1e9).toFixed(1)} GB, ${(100 * ps.size_vram / ps.size).toFixed(0)}% on GPU, free RAM ${(os.freemem() / 1e9).toFixed(1)} GB`);
    const filler = Array.from({ length: 900 }, (_, i) => `function helper${i}(a, b) { return a * ${i} + b; }`).join('\n');
    const s = await chat(model, [{ role: 'user', content: filler + '\nIn two sentences, what do these functions do?' }]);
    console.log(`prompt ${s.prompt_eval_count} tok at ${(s.prompt_eval_count / s.prompt_eval_duration * 1e9).toFixed(0)} tok/s, output ${(s.eval_count / s.eval_duration * 1e9).toFixed(1)} tok/s`);
  } catch (e) { console.log('LOAD FAILED', e.message); continue; }
  for (const t of TASKS.filter((x) => !process.env.TASK || x.name === process.env.TASK)) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-'));
    for (const [f, c] of Object.entries(t.files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); }
    const messages = [{ role: 'system', content: 'You are a coding agent. Use the tools to do the work, verify it, then finish with a short summary.' }, { role: 'user', content: t.prompt }];
    let steps = 0, out = 0, bad = 0; const t0 = Date.now(); let err = '';
    try {
      for (; steps < 25 && Date.now() - t0 < 900000; steps++) {
        const r = await chat(model, messages); out += r.eval_count; messages.push(r.message);
        if (!r.message.tool_calls?.length) break;
        for (const c of r.message.tool_calls) { const res = exec(dir, c.function.name, c.function.arguments ?? {}); if (res.startsWith('Error')) bad++; messages.push({ role: 'tool', tool_name: c.function.name, content: res }); }
      }
    } catch (e) { err = e.message; }
    fs.writeFileSync(path.join(dir, '__check.mjs'), t.check); const c = node(dir, '__check.mjs');
    console.log(`${c.ok ? 'PASS' : 'FAIL'} ${t.name}: ${steps} steps, ${((Date.now() - t0) / 1000).toFixed(0)}s, ${out} tokens, ${bad} tool errors ${err}${c.ok ? '' : ' | ' + (c.out.match(/\w*Error.*/)?.[0] ?? '').slice(0, 160)}`);
    if (c.ok) fs.rmSync(dir, { recursive: true, force: true }); else console.log(`  files kept in ${dir}: ${fs.readdirSync(dir, { recursive: true }).join(', ')}`);
  }
}
