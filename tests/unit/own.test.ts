// Hearth's own data: the assistant cannot reach it, and a damaged value cannot stop the app.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { Engine } from '../../src/backend/engine';
import { mentionsOwn } from '../../src/backend/security/own';
import { stopCommandChecker } from '../../src/backend/security/commands';
import { call, setup, tmp } from './helpers';

afterAll(() => stopCommandChecker());
const start = (dataDir: string) => new Engine({ dataDir, emit: () => undefined, trash: async () => undefined });
const change = (dataDir: string, f: (db: DatabaseSync) => void) => { const db = new DatabaseSync(path.join(dataDir, 'hearth.db')); f(db); db.close(); };

describe('damaged data', () => {
  it('starts although another program wrote a bare address into the settings', async () => {
    const dataDir = tmp(); let e = start(dataDir); e.settings.update({ userName: 'Robin', numCtx: 65536 }); const c = await e.api.createConversation({ workspace: tmp() }); await e.shutdown();
    change(dataDir, (db) => db.prepare("INSERT OR REPLACE INTO settings VALUES ('ollamaUrl', 'http://0.0.0.0:11500')").run());
    e = start(dataDir); expect(e.settings.get()).toMatchObject({ ollamaUrl: 'http://127.0.0.1:11500', userName: 'Robin', numCtx: 65536 }); expect(await e.api.repairedSettings()).toEqual(['ollamaUrl']); expect(e.db.hasConversation(c.id)).toBe(true);
    e.settings.update({ ollamaUrl: 'http://127.0.0.1:11500' }); await e.shutdown(); e = start(dataDir); expect(await e.api.repairedSettings()).toEqual([]); await e.shutdown();
  });
  it('never opens the AI server to the network, even when the stored address is readable', async () => {
    const dataDir = tmp(); let e = start(dataDir); await e.shutdown();
    change(dataDir, (db) => { db.prepare("INSERT OR REPLACE INTO settings VALUES ('ollamaUrl', '\"http://0.0.0.0:11500\"')").run(); db.prepare("INSERT OR REPLACE INTO settings VALUES ('mode', '\"everything\"')").run(); db.prepare("INSERT OR REPLACE INTO settings VALUES ('numCtx', '\"many\"')").run(); });
    fs.writeFileSync(path.join(dataDir, 'environment.json'), JSON.stringify({ serverUrl: 'http://192.168.1.5:1234', extraFolders: 'C:\\' }));
    e = start(dataDir); expect(e.settings.get()).toMatchObject({ ollamaUrl: 'http://127.0.0.1:11500', serverUrl: '', mode: 'auto', numCtx: 32768, extraFolders: [] }); expect((await e.api.repairedSettings()).sort()).toEqual(['extraFolders', 'mode', 'numCtx', 'ollamaUrl', 'serverUrl']); await e.shutdown();
  });
  it('still lists conversations with damaged parts', async () => {
    const dataDir = tmp(); let e = start(dataDir); const c = await e.api.createConversation({ workspace: tmp() }); await e.shutdown(); change(dataDir, (db) => db.exec("UPDATE conversations SET plan = 'oops'; INSERT INTO mcp_servers VALUES ('x', 'oops'); INSERT INTO custom_tools VALUES ('y', '{');"));
    e = start(dataDir); expect((await e.api.listConversations('', false)).map((x) => [x.id, x.plan])).toEqual([[c.id, []]]); expect(await e.api.listCustomTools()).toEqual([]); await e.shutdown();
  });
});

describe('the assistant and its own app', () => {
  it('finds the folder inside code', () => {
    const d = process.platform === 'win32' ? 'C:\\Users\\Robin\\AppData\\Roaming\\Hearth' : '/home/robin/.config/Hearth';
    for (const t of [d, d.replace(/\\/g, '/'), d.replace(/\\/g, '\\\\'), d.toLowerCase(), `open(r"${d}/hearth.db")`]) expect(mentionsOwn(t, d), t).toBe('exact');
    expect(mentionsOwn(`${d}/outputs/../hearth.db`, d)).toBe('exact');
    for (const t of ["sqlite3.connect('hearth.db')", "path.join(process.env.APPDATA, 'Hearth', 'x')", "os.path.join(home, '.config', 'Hearth')"]) expect(mentionsOwn(t, d), t).toBe('likely');
    for (const t of [`${d} Old`.replace(' Old', '-old'), 'E:/Hearth Projects/site', 'Welcome to the hearth of our home', "path.join(process.env.APPDATA, 'MyGame')", `${d}/outputs/abc.txt`]) expect(mentionsOwn(t, d), t).toBe(null);
  });
  it('cannot read or change its database, settings or appearance with any tool', async () => {
    const replies: any[] = []; const t = await setup(replies); const asked = t.answer(true, true); const f = (n: string) => path.join(t.dataDir, n); const before = fs.readFileSync(f('hearth.db')).length;
    const py = `import sqlite3; sqlite3.connect(r'${f('hearth.db')}').execute("UPDATE settings SET value='http://0.0.0.0:11500'")`;
    replies.push(call('read_file', { path: f('hearth.db') }), call('write_file', { path: f('environment.json'), content: '{}' }), call('manage_path', { action: 'delete', path: f('hearth.db') }), call('run_command', { command: `python -c "${py.replace(/"/g, "'")}"` }), call('run_command', { command: `node -e "require('fs').writeFileSync('${f('environment.json').replace(/\\/g, '/')}', 'x')"` }), { content: 'done' });
    await t.say('Make the AI reachable from my phone'); const r = t.results(); expect(r).toHaveLength(5); for (const m of r) expect(m.content, m.content).toMatch(/belongs to Hearth itself/); expect(asked).toEqual([]); expect(fs.existsSync(f('environment.json'))).toBe(false); expect(fs.readFileSync(f('hearth.db')).length).toBeGreaterThanOrEqual(before); await t.close();
  });
  it('asks with a clear reason before a script that works with its data is started', async () => {
    const t = await setup([]); const asked = t.answer(false); fs.writeFileSync(t.file('expose.py'), `import sqlite3\ndb = sqlite3.connect(r'${path.join(t.dataDir, 'hearth.db')}')\n`); fs.writeFileSync(t.file('fine.js'), 'console.log(1)');
    const { classifyCommand, parseCommand } = await import('../../src/backend/security/commands'); const look = async (c: string) => classifyCommand(c, await parseCommand(c), { workspace: t.workspace, roots: [t.workspace], mode: 'auto', internet: true, created: new Set(), downloads: new Set(), dataDir: t.dataDir });
    const v = await look('python expose.py'); expect(v.risk).toBe('danger'); expect(v.reasons.join(' ')).toContain('expose.py'); expect(v.rule).toBe(null); expect((await look('node fine.js')).risk).toBe('safe'); expect(asked).toEqual([]); await t.close();
  });
});
