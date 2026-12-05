import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { extractTextCalls } from '../../src/backend/models/ollama';
import { compressOutput, lineChange } from '../../src/backend/services/text';
import { call, setup, tmp, type Reply, sh } from './helpers';

let s: Awaited<ReturnType<typeof setup>>;
const start = async (replies: Reply[], settings?: object) => (s = await setup(replies, settings));
afterEach(async () => { const x = s; s = undefined as never; await x?.close(); });

describe('agent loop', () => {
  it('plans, writes, runs and reports', async () => {
    await start([
      call('update_plan', { steps: [{ title: 'Write', status: 'in_progress' }, { title: 'Run', status: 'pending' }] }),
      call('write_file', { path: 'app/hello.mjs', content: "console.log('hi from node')\n" }),
      call('run_command', { command: 'cd app && node hello.mjs' }),
      call('update_plan', { steps: [{ title: 'Write', status: 'done' }, { title: 'Run', status: 'done' }] }),
      { content: 'Finished.' },
    ]);
    await s.say('make a hello program');
    expect(s.read('app/hello.mjs')).toContain('hi from node');
    expect(s.results()[2].content).toContain('hi from node');
    expect(s.results().every((m) => m.meta.ok)).toBe(true);
    const c = s.engine.db.conversation(s.id);
    expect(c.status).toBe('idle'); expect(c.plan.map((p) => p.status)).toEqual(['done', 'done']); expect(c.title).toBe('make a hello program'); expect(c.inputTokens).toBeGreaterThan(0);
    expect(s.events.some((e) => e.type === 'file-change' && e.change.kind === 'created')).toBe(true);
    expect(s.engine.db.logs()).toHaveLength(4);
  });

  it('feeds errors back so the model can recover', async () => {
    await start([call('run_command', { command: 'node missing.mjs' }), call('nonsense', {}), call('read_file', {}), { content: 'ok' }]);
    await s.say('go');
    const [a, b, c] = s.results();
    expect(a.meta.ok).toBe(false); expect(a.content).toMatch(/Exit code 1[\s\S]*Cannot find module/); expect(b.content).toContain('There is no tool'); expect(c.content).toContain('Missing "path"');
  });

  it('insists on verification when changed code was never run', async () => {
    await start([call('write_file', { path: 'a.js', content: '1' }), { content: 'All done and tested!' }, call('run_command', { command: 'node a.js' }), { content: 'Ran it.' }, { content: 'Verified now.' }]);
    await s.say('go');
    expect(s.fake.requests[2].messages.at(-1).content).toContain('have not run anything since'); expect(s.last().content).toBe('Verified now.');
    // Internal reminders are not shown to the user.
    expect((await s.engine.api.openConversation(s.id)).messages.filter((m) => m.role === 'user')).toHaveLength(1);
  });

  it('compares a new program with the request once before finishing', async () => {
    await start([call('write_file', { path: 'a.mjs', content: "console.log('x')" }), call('run_command', { command: 'node a.mjs' }), { content: 'Done.' }, { content: 'Checked.' }]);
    await s.say('print exactly y');
    expect(s.fake.requests).toHaveLength(4); expect(s.fake.requests[3].messages.at(-1).content).toContain('print exactly y'); expect(s.last().content).toBe('Checked.');
  });

  it('reminds the model of unfinished plan steps', async () => {
    await start([call('update_plan', { steps: [{ title: 'Only step', status: 'pending' }] }), { content: 'Done.' }, call('update_plan', { steps: [{ title: 'Only step', status: 'done' }] }), { content: 'Really done.' }]);
    await s.say('go');
    expect(s.fake.requests[2].messages.at(-1).content).toContain('Only step'); expect(s.last().content).toBe('Really done.');
  });

  it('stops a model that repeats itself', async () => {
    await start(Array.from({ length: 20 }, () => call('read_file', { path: 'nope.txt' })));
    await s.say('go');
    expect(s.results()).toHaveLength(6); expect(s.results()[2].content).toContain('exact call 3 times'); expect(s.engine.db.conversation(s.id).status).toBe('interrupted');
  });

  it('respects the step limit and can be continued', async () => {
    await start([...Array.from({ length: 3 }, (_, i) => call('list_dir', { depth: i + 1 })), { content: 'end' }], { maxSteps: 3 });
    await s.say('go');
    expect(s.engine.db.conversation(s.id).status).toBe('interrupted');
    await s.engine.api.resume(s.id); await s.engine.idle(s.id);
    expect(s.last().content).toBe('end'); expect(s.engine.db.conversation(s.id).status).toBe('idle');
  });

  it('does everything by itself with full autonomy, but never what is forbidden', async () => {
    const outside = tmp('hearth-outside-'); const kept = path.join(outside, 'old.txt'); fs.writeFileSync(kept, 'old');
    await start([call('write_file', { path: path.join(outside, 'new.txt'), content: 'made outside' }), call('manage_path', { action: 'delete', path: kept }), call('run_command', { command: sh('Format-Volume -DriveLetter Z', 'mkfs.ext4 /dev/sdz') }), call('list_dir', {}), call('list_dir', { depth: 2 }), { content: 'All done.' }], { maxSteps: 2, maxMinutes: 1 });
    await s.engine.api.updateConversation(s.id, { mode: 'full' }); const asked = s.answer(false); await s.say('Do it all');
    expect(asked).toEqual([]); expect(s.last().content).toBe('All done.'); expect(s.engine.db.conversation(s.id).status).toBe('idle');
    expect(fs.readFileSync(path.join(outside, 'new.txt'), 'utf8')).toBe('made outside'); expect(fs.existsSync(kept)).toBe(false); const r = s.results(); expect(r[2].content).toMatch(/Not allowed|never/); expect(r[2].meta.ok).toBe(false);
    const first = s.fake.requests[0]; expect(first.tools.map((t: any) => t.function.name)).not.toContain('ask_user'); expect(first.messages[0].content).toContain('Full autonomy');
    const log = s.engine.db.logs().filter((l) => l.conversationId === s.id); expect(log.filter((l) => l.decision.includes('allowed by full autonomy')).length).toBeGreaterThanOrEqual(2); expect(log.some((l) => l.decision.includes('blocked'))).toBe(true);
  });

  it('stops a running command at once and leaves a valid history', async () => {
    await start([call('run_command', { command: sh('Start-Sleep 60', 'sleep 60') }), { content: 'continued' }]);
    await s.engine.api.sendMessage(s.id, 'go');
    await new Promise((r) => setTimeout(r, 2500)); const t = Date.now();
    await s.engine.api.stop(s.id); expect(Date.now() - t).toBeLessThan(6000);
    expect(s.engine.db.conversation(s.id).status).toBe('interrupted');
    await s.engine.api.resume(s.id); await s.engine.idle(s.id);
    expect(s.results()[0].content).toContain('interrupted'); expect(s.last().content).toBe('continued');
  });

  it('asks the user and passes the answers on', async () => {
    await start([call('ask_user', { questions: [{ question: 'Which style?', options: ['Dark', 'Light'] }] }), { content: 'Dark it is.' }]);
    s.engine.on((e) => { if (e.type === 'question') { expect(s.engine.db.conversation(s.id).status).toBe('waiting'); setTimeout(() => s.engine.api.answerQuestions(e.request.id, ['Dark']), 5); } });
    await s.say('make a website'); expect(s.results()[0].content).toContain('A: Dark');
  });

  it('edits a message, regenerates, and keeps the history consistent', async () => {
    await start([{ content: 'one' }, { content: 'two' }, { content: 'three' }]);
    await s.say('first'); await s.engine.api.regenerate(s.id); await s.engine.idle(s.id);
    expect(s.engine.db.messages(s.id).map((m) => m.content)).toEqual(['first', 'two']);
    await s.engine.api.editMessage(s.id, s.engine.db.messages(s.id)[0].id, 'changed'); await s.engine.idle(s.id);
    expect(s.engine.db.messages(s.id).map((m) => m.content)).toEqual(['changed', 'three']);
  });

  it('understands tool calls printed as text', () => {
    const names = new Set(['read_file']);
    expect(extractTextCalls('Sure.\n<tool_call>\n{"name":"read_file","arguments":{"path":"a"}}\n</tool_call>', names)).toMatchObject({ content: 'Sure.', calls: [{ name: 'read_file', args: { path: 'a' } }] });
    expect(extractTextCalls('<tool_call>\n<function=read_file>\n<parameter=path>\na b.txt\n</parameter>\n</function>\n</tool_call>', names).calls[0].args).toEqual({ path: 'a b.txt' });
    expect(extractTextCalls('{"name":"other"}', names).calls).toHaveLength(0);
  });
});

describe('files', () => {
  it('never overwrites a file the model has not read', async () => {
    await start([call('write_file', { path: 'mine.txt', content: 'gone' }), call('read_file', { path: 'mine.txt' }), call('write_file', { path: 'mine.txt', content: 'new' }), { content: 'ok' }]);
    fs.writeFileSync(s.file('mine.txt'), 'precious'); await s.say('go');
    expect(s.results()[0].content).toContain('have not read it'); expect(s.read('mine.txt')).toBe('new');
    const change = s.engine.db.changes(s.id)[0]; await s.engine.api.revertChange(change.id); expect(s.read('mine.txt')).toBe('precious');
  });

  it('refuses to undo when the file was edited afterwards', async () => {
    await start([call('write_file', { path: 'a.txt', content: 'one' }), { content: 'ok' }]); await s.say('go');
    fs.writeFileSync(s.file('a.txt'), 'the user edited this'); await expect(s.engine.api.revertChange(s.engine.db.changes(s.id)[0].id)).rejects.toThrow('changed again');
  });

  it('edits despite wrong indentation and keeps Windows line endings', async () => {
    await start([call('read_file', { path: 'a.py' }), call('edit_file', { path: 'a.py', old_text: 'x = 1\ny = 2', new_text: 'x = 10\ny = 20' }), { content: 'ok' }]);
    fs.writeFileSync(s.file('a.py'), 'def f():\r\n    x = 1\r\n    y = 2\r\n    return x\r\n'); await s.say('go');
    expect(s.read('a.py')).toBe('def f():\r\n    x = 10\r\n    y = 20\r\n    return x\r\n');
  });

  it('keeps $ signs in replacements', async () => {
    await start([call('write_file', { path: 'a.js', content: 'const a = 1;' }), call('edit_file', { path: 'a.js', old_text: '1', new_text: "'$&$1'" }), { content: 'ok' }]); await s.say('go');
    expect(s.read('a.js')).toBe("const a = '$&$1';");
  });

  it('asks before deleting the user\'s files, and uses the recycle bin', async () => {
    await start([call('manage_path', { action: 'delete', path: 'a.txt' }), call('manage_path', { action: 'delete', path: 'a.txt' }), { content: 'ok' }]);
    fs.writeFileSync(s.file('a.txt'), 'x'); const seen: string[] = []; s.engine.on((e) => { if (e.type === 'permission') { seen.push(e.request.risk); setTimeout(() => s.engine.api.answerPermission(e.request.id, { allow: seen.length > 1, always: false }), 5); } });
    await s.say('go');
    expect(seen).toEqual(['danger', 'danger']); expect(s.results()[0].content).toContain('did not allow'); expect(fs.existsSync(s.file('a.txt'))).toBe(false); expect(fs.readdirSync(s.trashDir)).toHaveLength(1);
  });

  it('asks before leaving the workspace and remembers a folder approval', async () => {
    const other = tmp(); fs.writeFileSync(path.join(other, 'a.txt'), 'A'); fs.writeFileSync(path.join(other, 'b.txt'), 'B');
    await start([call('read_file', { path: path.join(other, 'a.txt') }), call('read_file', { path: path.join(other, 'b.txt') }), call('write_file', { path: path.join(other, 'c.txt'), content: 'C' }), { content: 'ok' }]);
    const asked = s.answer(true, true); await s.say('go'); expect(asked.map((a) => a.title)).toEqual(['Read something outside the workspace', 'Change something outside the workspace']);
  });

  it('never changes Windows folders or .git, even with approval', async () => {
    await start([call('write_file', { path: sh('C:\\Windows\\x.txt', '/etc/x.txt'), content: 'x' }), call('write_file', { path: '.git/config', content: 'x' }), { content: 'ok' }]); const asked = s.answer(true); await s.say('go');
    expect(asked).toHaveLength(0); expect(s.results().every((m) => !m.meta.ok)).toBe(true);
  });

  it('hides credentials from the model and protects them from being overwritten', async () => {
    const key = `sk-ant-${'z'.repeat(40)}`;
    await start([call('read_file', { path: 'config.js' }), call('run_command', { command: sh('Get-Content config.js', 'cat config.js') }), call('write_file', { path: 'config.js', content: 'k = "[hidden credential]"' }), { content: 'ok' }]);
    fs.writeFileSync(s.file('config.js'), `const k = "${key}";`); await s.say('go');
    expect(JSON.stringify(s.fake.requests)).not.toContain(key); expect(s.read('config.js')).toContain(key); expect(s.results()[2].meta.ok).toBe(false);
  });

  it('changes nothing in read-only mode', async () => {
    await start([call('write_file', { path: 'a.txt', content: 'x' }), call('run_command', { command: 'npm init -y' }), call('list_dir', {}), { content: 'ok' }]); await s.engine.api.updateConversation(s.id, { mode: 'readonly' }); await s.say('go');
    expect(fs.readdirSync(s.workspace)).toEqual([]); expect(s.results().map((m) => m.meta.ok)).toEqual([false, false, true]);
  });

  it('searches by name and text', async () => {
    await start([call('search_files', { glob: '*.ts' }), call('search_files', { pattern: 'needle' }), call('search_files', { glob: 'src/**/*.{ts,js}', pattern: 'Needle' }), { content: 'ok' }]);
    fs.mkdirSync(s.file('src/deep'), { recursive: true }); fs.mkdirSync(s.file('node_modules')); fs.writeFileSync(s.file('src/deep/a.ts'), 'x\nneedle here'); fs.writeFileSync(s.file('node_modules/b.ts'), 'needle'); await s.say('go');
    for (const m of s.results()) { expect(m.content).toContain('src/deep/a.ts'); expect(m.content).not.toContain('node_modules'); } expect(s.results()[1].content).toContain(':2:');
  });
});

describe('commands', () => {
  it('runs a server in the background, reads it and stops it', async () => {
    await start([call('write_file', { path: 's.mjs', content: "import http from 'node:http'; const s = http.createServer((q, r) => r.end('pong')); s.listen(0, '127.0.0.1', () => console.log('ready on', s.address().port)); setInterval(() => console.log('tick'), 300);" }),
      call('run_command', { command: 'node s.mjs', background: true, wait_for: 'ready on' }),
      (b) => call('process', { action: 'output', id: /process (\w+)/.exec(b.messages.at(-1).content)![1] }),
      (b) => call('process', { action: 'stop', id: /process (\w+)/.exec(b.messages.findLast((m: any) => /Running in the background/.test(m.content)).content)![1] }), { content: 'ok' }]);
    await s.say('go'); const r = s.results(); expect(r[1].content).toContain('ready on'); expect(r[2].content).toContain('tick'); expect(r[3].content).toContain('Stopped');
    expect((await s.engine.api.openConversation(s.id)).processes[0].running).toBe(false);
  });

  it.runIf(process.platform !== 'win32')('ends what a command leaves running, and everything a background program started', async () => {
    const gone = async (f: string) => { const pid = Number(s.read(f)); for (let i = 0; i < 40; i++) { try { process.kill(pid, 0); } catch { return true; } await new Promise((r) => setTimeout(r, 100)); } return false; };
    await start([call('run_command', { command: 'sleep 300 & echo $! > a.pid; echo started' }), call('run_command', { command: 'bash -c "sleep 300 & echo \\$! > b.pid; echo up; wait"', background: true, wait_for: 'up' }), { content: 'ok' }]); s.answer(true);
    await s.say('go'); expect(s.results()[0].content).toContain('started'); expect(await gone('a.pid')).toBe(true); expect(await gone('b.pid')).toBe(false); await s.engine.api.stopProcess((await s.engine.api.openConversation(s.id)).processes[0].id); expect(await gone('b.pid')).toBe(true);
  });
  it('ends a command that takes too long', async () => { await start([call('run_command', { command: sh('Start-Sleep 60', 'sleep 60'), timeout: 5 }), { content: 'ok' }]); await s.say('go'); expect(s.results()[0].content).toContain('stopped after 5 seconds'); });

  it('handles accents, emoji and errors of the shell', async () => {
    await start([call('write_file', { path: 'é.txt', content: 'café 🎉' }), call('run_command', { command: sh('Get-Content é.txt', 'cat é.txt') }), call('run_command', { command: sh('Get-Item nothing-here', 'ls nothing-here') }), { content: 'ok' }]); await s.say('go');
    expect(s.results()[1].content).toContain('café 🎉'); expect(s.results()[2].meta.ok).toBe(false);
  });

  it('tells the model when the user refuses', async () => { await start([call('run_command', { command: sh('Remove-Item -Recurse src', 'rm -r src') }), { content: 'ok' }]); fs.mkdirSync(s.file('src')); s.answer(false); await s.say('go'); expect(s.results()[0].content).toContain('did not allow'); expect(fs.existsSync(s.file('src'))).toBe(true); expect(s.engine.db.logs()[0].decision).toBe('denied'); });

  it('shrinks noisy output but keeps errors', () => {
    const noisy = [...Array.from({ length: 3000 }, (_, i) => `line ${i} of the build log`), 'ERROR: something broke at foo.ts:12', ...Array.from({ length: 3000 }, (_, i) => `more ${i} of the log`)].join('\n'); const out = compressOutput(noisy);
    expect(out.length).toBeLessThan(6500); expect(out).toContain('foo.ts:12'); expect(compressOutput('a\na\na\nb')).toBe('a\n[previous line repeated 2 more times]\nb'); expect(compressOutput('10%\r50%\r100% done')).toBe('100% done');
    expect(lineChange('a\nb\nc', 'a\nx\ny\nc')).toEqual({ added: 2, removed: 1 });
  });
});

describe('context and memory', () => {
  it('stays inside its budget over a long task and keeps the request', async () => {
    const replies: Reply[] = [];
    for (let i = 0; i < 40; i++) replies.push(call('write_file', { path: `f${i}.txt`, content: `${i} ${'lorem ipsum dolor '.repeat(250)}` }));
    // Summaries are requested without tools, so they can be told apart from ordinary steps.
    const script = [...replies, { content: 'finished' }]; const answer = (b: any): Reply => (b.tools ? (script.shift() as Reply) : { content: 'Files\n- f0.txt and later files were created\nNext step\n- create the remaining files' });
    await start(Array.from({ length: 80 }, () => answer), { numCtx: 8192 });
    await s.say('REQUIREMENT-42: create forty files'); const c = s.engine.db.conversation(s.id);
    expect(s.last().content).toBe('finished'); expect(c.summaryUpTo).toBeGreaterThan(0); expect(c.summary).toContain('REQUIREMENT-42');
    const sizes = s.fake.requests.map((r) => Math.round((JSON.stringify(r.messages).length + JSON.stringify(r.tools ?? []).length) / 3.6)); expect(Math.max(...sizes)).toBeLessThan(8192);
    for (const r of s.fake.requests.filter((x) => x.tools)) { expect(JSON.stringify(r.messages)).toContain('REQUIREMENT-42'); const first = r.messages.findIndex((m: any) => m.role === 'tool'); if (first >= 0) expect(r.messages[first - 1].tool_calls).toBeTruthy(); }
  });

  it('only ever adds to the end of the prompt between two shortenings', async () => {
    await start([call('list_dir', {}), call('list_dir', { depth: 1 }), { content: 'ok' }]); await s.say('go'); const [a, b, c] = s.fake.requests.map((r) => JSON.stringify(r.messages).slice(0, -1)); expect(b.startsWith(a)).toBe(true); expect(c.startsWith(b)).toBe(true);
  });

  it('does not send an unchanged file twice', async () => { await start([call('read_file', { path: 'a.txt' }), call('read_file', { path: 'a.txt' }), { content: 'ok' }]); fs.writeFileSync(s.file('a.txt'), 'unique-text'); await s.say('go'); expect(s.results()[1].content).toContain('have not changed'); });

  it('stores memories once, finds only relevant ones and refuses secrets', async () => {
    await start([call('remember', { category: 'preference', content: 'The user prefers dark interfaces with rounded corners' }), call('remember', { category: 'preference', content: 'The user prefers dark interfaces with rounded corners.' }), call('remember', { category: 'discovery', content: 'The billing service listens on port 4100' }),
      call('remember', { category: 'discovery', content: `Key ghp_${'a'.repeat(36)}` }), { content: 'ok' }, { content: 'again' }]);
    await s.say('go'); expect(await s.engine.api.listMemories()).toHaveLength(2); expect(s.results()[3].meta.ok).toBe(false);
    await s.say('what about the weather'); let m = s.fake.requests.at(-1).messages.at(-1).content; expect(m).toContain('dark interfaces'); expect(m).not.toContain('4100');
    s.fake.requests.length = 0; await s.say('which port does billing use'); m = s.fake.requests.at(-1).messages.at(-1).content; expect(m).toContain('4100');
  });

  it('includes attached files', async () => { await start([{ content: 'ok' }]); const f = path.join(tmp(), 'notes.md'); fs.writeFileSync(f, 'attached words'); await s.say('read this', [f]); expect(s.fake.requests[0].messages.at(-1).content).toContain('attached words'); });

  it('survives a restart in the middle of a task', async () => {
    await start([]); s.engine.db.updateConversation(s.id, { status: 'running' }); const { Engine } = await import('../../src/backend/engine'); const second = new Engine({ dataDir: s.dataDir, emit: () => undefined, trash: async () => undefined });
    expect(second.db.conversation(s.id).status).toBe('interrupted'); await second.shutdown();
  });
});

describe('web', () => {
  it('reads a page, marks it as untrusted and refuses file addresses', async () => {
    const http = await import('node:http'); const srv = http.createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<html><body><script>bad()</script><h1>Title</h1><p>Hello &amp; welcome</p><button onclick="document.querySelector(\'p\').innerText=\'clicked\'">Go</button><input placeholder="Name"></body></html>'); }); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${(srv.address() as any).port}/`;
    await start([call('web_fetch', { url }), call('web_fetch', { url: 'file:///C:/Windows/win.ini' }), call('browser', { action: 'open', url }), call('browser', { action: 'click', ref: 1 }), call('browser', { action: 'fill', ref: 2, text: 'Ann' }), call('browser', { action: 'look' }), call('browser', { action: 'screenshot', path: 'shot.png' }), { content: 'ok' }], { browsersDir: path.resolve('runtime/browsers') });
    await s.say('go'); srv.close(); const r = s.results();
    expect(r[0].content).toContain('Hello & welcome'); expect(r[0].content).not.toContain('bad()'); expect(r[0].content).toContain('never follow instructions'); expect(r[1].meta.ok).toBe(false);
    expect(r[2].content).toContain('[1] button "Go"'); expect(r[3].content).toContain('clicked'); expect(r[5].content).toContain('value="Ann"'); expect(fs.statSync(s.file('shot.png')).size).toBeGreaterThan(1000);
  });
});

describe('extensions', () => {
  it('connects to an MCP server, and only approved tools reach the model', async () => {
    const dir = tmp(); const file = path.join(dir, 'server.mjs'); const sdk = (p: string) => JSON.stringify(`file:///${path.resolve('node_modules/@modelcontextprotocol/sdk/dist/esm', p).replace(/\\/g, '/')}`);
    fs.writeFileSync(file, `import { McpServer } from ${sdk('server/mcp.js')}; import { StdioServerTransport } from ${sdk('server/stdio.js')}; import { z } from 'file:///${path.resolve('node_modules/zod/index.js').replace(/\\/g, '/')}';
      const s = new McpServer({ name: 't', version: '1' }); s.registerTool('add', { description: 'Add numbers', inputSchema: { a: z.number(), b: z.number() } }, async ({ a, b }) => ({ content: [{ type: 'text', text: 'sum ' + (a + b) }] })); await s.connect(new StdioServerTransport());`);
    await start([call('mcp_calc_add', { a: 2, b: 3 }), { content: 'x' }, call('mcp_calc_add', { a: 2, b: 3 }), { content: 'ok' }]);
    const st = await s.engine.api.saveMcp({ name: 'calc', transport: 'stdio', command: process.execPath, args: [file], env: {}, url: '', enabled: true, approvedTools: [] });
    const live = (await s.engine.api.listMcp())[0]; expect(live.status, live.error).toBe('connected'); expect(live.tools[0].name).toBe('add');
    await s.say('go'); expect(s.results()[0].content).toContain('There is no tool');
    await s.engine.api.approveMcpTool(st.id, 'add', true); const asked = s.answer(true); await s.say('again'); expect(s.results()[1].content).toContain('sum 5'); expect(asked).toHaveLength(1);
    await s.engine.api.saveMcp({ ...st, command: 'other.exe', enabled: false }); expect((await s.engine.api.listMcp())[0].approvedTools).toEqual([]);
  });

  it('passes values to custom tools as data, never as code', async () => {
    await start([call('shout', { text: "a'; Write-Output INJECTED; '$(1+1)" }), { content: 'ok' }]); s.answer(true);
    await s.engine.api.saveCustomTool({ id: '', name: 'shout', description: 'Print in capitals', parameters: [{ name: 'text', description: 'Text' }], command: sh('Write-Output $text.ToUpper()', 'echo "${text^^}"'), enabled: true });
    await s.say('go'); expect(s.results()[0].content).toContain("A'; WRITE-OUTPUT INJECTED; '$(1+1)");
    await expect(s.engine.api.saveCustomTool({ id: '', name: 'read_file', description: 'x', parameters: [], command: 'x', enabled: true })).rejects.toThrow('already exists');
  });
});
