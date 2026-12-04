import { spawn } from 'node:child_process';

// Runs a function that a model wrote. Two layers keep it harmless: the process may not touch files, programs or workers
// (Node's permission model), and the code only sees an empty context, so it has no network and no access to Node either.
const RUNNER = `
const vm = require('node:vm'); let input = '';
process.stdin.on('data', (d) => (input += d)); process.stdin.on('end', () => {
  const { code, name, cases } = JSON.parse(input); const out = [];
  try {
    const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
    vm.runInContext(code, context, { timeout: 2000 });
    for (const args of cases) out.push(vm.runInContext('JSON.stringify((' + name + ')(...' + JSON.stringify(args) + '))', context, { timeout: 2000 }) ?? 'undefined');
    process.stdout.write(JSON.stringify({ out: out.map(String) }));
  } catch (e) { process.stdout.write(JSON.stringify({ error: String(e && e.message).slice(0, 200) })); }
});`;

export function runFunction(code: string, name: string, cases: unknown[][], signal?: AbortSignal): Promise<{ out?: string[]; error?: string }> {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error('This is not a function name.');
  return new Promise((done) => {
    const env = { ELECTRON_RUN_AS_NODE: '1', SystemRoot: process.env.SystemRoot ?? '' };
    const p = spawn(process.execPath, ['--permission', '--max-old-space-size=128', '-e', RUNNER], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], signal }); let text = '';
    const timer = setTimeout(() => p.kill(), 15000);
    p.stdout.on('data', (d) => { if (text.length < 100000) text += d; });
    p.on('error', (e) => { clearTimeout(timer); done({ error: e.message }); });
    p.on('close', () => { clearTimeout(timer); try { done(JSON.parse(text)); } catch { done({ error: 'The code did not finish.' }); } });
    p.stdin.on('error', () => undefined); p.stdin.end(JSON.stringify({ code, name, cases }));
  });
}
/** The last code block that defines the function, or the whole answer when there is no block. */
export function findCode(answer: string, name: string) {
  const blocks = [...answer.matchAll(/```[\w+-]*\n([\s\S]*?)```/g)].map((m) => m[1]); const defines = (s: string) => new RegExp(`(function\\s+${name}\\b|\\b(const|let|var)\\s+${name}\\s*=)`).test(s);
  return (blocks.filter(defines).at(-1) ?? (defines(answer) ? answer.replace(/```[\w+-]*/g, '') : '')).replace(/^\s*(export\s+(default\s+)?|module\.exports.*$)/gm, '');
}
