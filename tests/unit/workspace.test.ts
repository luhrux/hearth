import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectIndex } from '../../src/backend/services/projectindex';
import { call, setup, tmp, type Reply } from './helpers';

let open: { close: () => Promise<void> }[] = [];
const start = async (replies: Reply[], settings: object = {}) => { const s = await setup(replies, settings); open.push(s); return s; };
afterEach(async () => { await Promise.all(open.map((s) => s.close())); open = []; });
const until = async (fn: () => boolean) => { const end = Date.now() + 8000; while (!fn()) { if (Date.now() > end) throw new Error('Waited too long.'); await new Promise((r) => setTimeout(r, 10)); } };

describe('pausing', () => {
  it('waits before the next step and then continues', async () => {
    const s = await start([call('write_file', { path: 'a.txt', content: 'one' }), call('write_file', { path: 'b.txt', content: 'two' }), { content: 'Done.' }]);
    s.engine.on((e) => { if (e.type === 'tool-start' && s.fake.requests.length === 1) void s.engine.api.pause(s.id); });
    await s.engine.api.sendMessage(s.id, 'Write two files'); await until(() => s.engine.db.conversation(s.id).status === 'paused'); await new Promise((r) => setTimeout(r, 150));
    expect(s.read('a.txt')).toBe('one'); expect(fs.existsSync(s.file('b.txt'))).toBe(false); expect(s.fake.requests.length).toBe(1);
    await s.engine.api.resume(s.id); await s.engine.idle(s.id); expect(s.read('b.txt')).toBe('two'); expect(s.engine.db.conversation(s.id).status).toBe('idle');
  });
  it('can be stopped while paused and never counts paused time as work', async () => {
    const s = await start([call('list_dir', {}), { content: 'Done.' }]); s.engine.on((e) => { if (e.type === 'tool-start') void s.engine.api.pause(s.id); });
    await s.engine.api.sendMessage(s.id, 'Look'); await until(() => s.engine.db.conversation(s.id).status === 'paused'); await s.engine.api.stop(s.id); expect(s.engine.db.conversation(s.id).status).toBe('interrupted'); await expect(s.engine.api.pause(s.id)).rejects.toThrow('Nothing is running');
  });
});

describe('several tools at once', () => {
  it('runs neighbouring read-only tools together and keeps the order of their results', async () => {
    const s = await start([{ tool_calls: [{ name: 'read_file', arguments: { path: 'a.txt' } }, { name: 'read_file', arguments: { path: 'b.txt' } }, { name: 'write_file', arguments: { path: 'c.txt', content: 'x' } }, { name: 'list_dir', arguments: {} }] }, { content: 'Done.' }, { content: 'Done.' }]);
    fs.writeFileSync(s.file('a.txt'), 'AAA'); fs.writeFileSync(s.file('b.txt'), 'BBB'); await s.say('Read and write');
    expect(s.results().map((m) => m.toolName)).toEqual(['read_file', 'read_file', 'write_file', 'list_dir']); expect(s.results()[0].content).toContain('AAA'); expect(s.results()[1].content).toContain('BBB'); expect(s.results()[3].content).toContain('c.txt');
    const order = s.events.filter((e) => e.type === 'tool-start' || e.type === 'tool-end').map((e) => e.type); expect(order.slice(0, 2)).toEqual(['tool-start', 'tool-start']);
  });
});

describe('rules for tools', () => {
  it('hides a tool that is switched off and asks before one that needs approval', async () => {
    const s = await start([call('list_dir', {}), call('write_file', { path: 'a.txt', content: 'x' }), { content: 'Done.' }], { toolRules: { web_search: 'off', list_dir: 'ask' } }); const asked = s.answer(false); await s.say('Look around');
    const names = s.fake.requests[0].tools.map((t: any) => t.function.name); expect(names).not.toContain('web_search'); expect(names).toContain('web_fetch');
    expect(asked.map((r) => r.rule)).toEqual(['tool:list_dir']); expect(s.results()[0].content).toContain('did not allow'); expect(s.read('a.txt')).toBe('x');
  });
  it('lets a project override them, and never accepts a rule that would skip questions', async () => {
    const s = await start([{ content: 'Hi.' }], { toolRules: { web_search: 'off', run_command: 'always' } }); expect(s.engine.settings.get().toolRules).toEqual({ web_search: 'off' });
    const p = await s.engine.api.saveProject({ name: 'P', path: tmp('hearth-p-'), settings: { mode: 'ask', model: 'fake:1b', toolRules: { browser: 'off', run_command: 'always' as never } } }); expect(p.settings.toolRules).toEqual({ browser: 'off' });
    const c = await s.engine.api.createConversation({ projectId: p.id }); expect([c.mode, c.model]).toEqual(['ask', 'fake:1b']); const names = s.engine.tools(c).map((t) => t.name); expect(names).not.toContain('browser'); expect(names).toContain('search_project'); expect(s.engine.tools(s.engine.db.conversation(s.id)).map((t) => t.name)).not.toContain('search_project');
    expect((await s.engine.api.saveProject({ id: p.id, name: 'Q', path: p.path })).settings.mode).toBe('ask');
  });
});

describe('branches, archive and search', () => {
  it('continues from an answer in a new conversation and leaves the first one alone', async () => {
    const s = await start([call('list_dir', {}), { content: 'First answer.' }, { content: 'Second answer.' }, { content: 'Other answer.' }]); await s.say('First question'); await s.say('Second question'); const before = s.engine.db.messages(s.id);
    const a = before.find((m) => m.content === 'First answer.')!; const b = await s.engine.api.branchConversation(s.id, a.id); expect(s.engine.db.messages(b.id).map((m) => m.content).at(-1)).toBe('First answer.'); expect(b.parentId).toBe(s.id); expect(b.title).toBe('First question (2)');
    const call0 = before.find((m) => m.toolCalls.length)!; const mid = await s.engine.api.branchConversation(s.id, call0.id); expect(s.engine.db.messages(mid.id).map((m) => m.role)).toEqual(['user', 'assistant', 'tool']); expect(mid.title).toBe('First question (3)');
    const q = before.find((m) => m.content === 'Second question')!; const n = await s.engine.api.branchConversation(s.id, q.id, 'Changed question'); await s.engine.idle(n.id);
    expect(s.engine.db.messages(n.id).slice(-2).map((m) => m.content)).toEqual(['Changed question', 'Other answer.']); expect(s.engine.db.messages(s.id)).toEqual(before); await expect(s.engine.api.branchConversation(s.id, a.id, 'x')).rejects.toThrow();
  });
  it('finds text in messages with what stands around it', async () => {
    const s = await start([{ content: 'The 100%_sure answer is a purple elephant in the garden.' }]); await s.say('Which animal?');
    const [f] = await s.engine.api.findMessages('PURPLE ele'); expect(f).toMatchObject({ conversationId: s.id, match: 'purple ele', role: 'assistant' }); expect(f.before).toContain('sure answer'); expect(await s.engine.api.findMessages('100%_s')).toHaveLength(1); expect(await s.engine.api.findMessages('1_0%')).toHaveLength(0); expect(await s.engine.api.findMessages('x')).toEqual([]);
  });
  it('archives without deleting', async () => {
    const s = await start([{ content: 'Hi.' }]); await s.say('Hello'); await s.engine.api.updateConversation(s.id, { archived: true });
    expect(await s.engine.api.listConversations()).toEqual([]); expect((await s.engine.api.listConversations('', true)).map((c) => c.id)).toEqual([s.id]); expect(await s.engine.api.deleteArchived()).toBe(1); expect(s.engine.db.everyConversation()).toEqual([]);
  });
});

describe('export and import', () => {
  it('brings conversations back as new ones', async () => {
    const s = await start([call('list_dir', {}), { content: 'All ````good```` here.' }]); await s.say('Look'); const text = await s.engine.api.exportAll(); expect(await s.engine.api.importConversations(text)).toBe(1);
    const all = s.engine.db.everyConversation(); expect(all).toHaveLength(2); const copy = all.find((c) => c.id !== s.id)!; const [a, b] = [s.engine.db.messages(s.id), s.engine.db.messages(copy.id)]; expect(b.map((m) => [m.role, m.content])).toEqual(a.map((m) => [m.role, m.content]));
    expect(b.find((m) => m.role === 'tool')!.toolCallId).toBe(b.find((m) => m.toolCalls.length)!.toolCalls[0].id); expect(copy.mode).toBe('ask');
    const md = await s.engine.api.exportConversation(s.id, 'md'); expect(md.name).toBe('Look.md'); expect(md.text).toMatch(/## You\n\nLook[\s\S]*list_dir[\s\S]*## Hearth/);
  });
  it('refuses files that are something else and survives broken entries', async () => {
    const s = await start([]); await expect(s.engine.api.importConversations('{"a":1}')).rejects.toThrow('does not hold'); await expect(s.engine.api.importConversations('nope')).rejects.toThrow('does not hold');
    expect(await s.engine.api.importConversations(JSON.stringify({ hearthConversations: 1, conversations: [null, { messages: 'x' }, { title: 7, messages: [{ role: 'system', content: 'evil' }, { role: 'user', content: 5 }, { role: 'assistant', content: 'ok', toolCalls: [null] }] }] }))).toBe(1);
    const c = s.engine.db.everyConversation().find((x) => x.id !== s.id)!; expect(s.engine.db.messages(c.id).map((m) => m.role)).toEqual(['user', 'assistant']);
  });
  it('shows and clears storage without touching conversations', async () => {
    const s = await start([call('read_file', { path: 'a.txt' }), call('write_file', { path: 'a.txt', content: 'new' }), { content: 'Done.' }, { content: 'Done.' }, { content: 'Done.' }]); fs.writeFileSync(s.file('a.txt'), 'old'); await s.say('Change it');
    const parts = await s.engine.api.storage(); expect(parts.find((p) => p.id === 'backups')!.bytes).toBe(3); expect(parts.find((p) => p.id === 'database')!.bytes).toBeGreaterThan(1000); await s.engine.api.clearStorage('backups');
    expect((await s.engine.api.storage()).find((p) => p.id === 'backups')!.bytes).toBe(0); await expect(s.engine.api.revertChange(s.engine.db.changes(s.id)[0].id)).rejects.toThrow('No backup'); for (const id of ['database', 'models', '../x']) await expect(s.engine.api.clearStorage(id)).rejects.toThrow('cannot be cleared'); expect(s.read('a.txt')).toBe('new');
  });
});

describe('project search', () => {
  it('finds the right part, follows changes and keeps secrets out', async () => {
    const root = tmp('hearth-proj-'); const put = (f: string, t: string) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
    put('src/auth/loginUser.ts', `${'// filler\n'.repeat(100)}export function verifyPassword(user: string) { return checkHash(user); }\n`); put('src/ui/button.tsx', 'export const Button = () => null;'); put('.env', 'PASSWORD=verify'); put('node_modules/x/i.js', 'verifyPassword'); put('logo.bin', 'a\0b');
    const ix = new ProjectIndex(path.join(tmp(), 'index.db')); expect(await ix.update('p', root)).toMatchObject({ files: 3, complete: true });
    expect(ix.search('p', 'where is the password verified')[0]).toEqual({ path: 'src/auth/loginUser.ts', from: 61, to: 102 }); expect(ix.search('p', 'login')[0].path).toContain('loginUser'); expect(ix.search('other', 'login')).toEqual([]); expect(ix.search('p', '"; DROP')).toEqual([]);
    put('src/ui/button.tsx', 'export const Menu = () => "flamingo";'); fs.rmSync(path.join(root, 'src/auth'), { recursive: true }); (ix as any).last.clear(); await ix.update('p', root); expect(ix.search('p', 'flamingo')).toHaveLength(1); expect(ix.search('p', 'password')).toEqual([]);
    ix.remove('p'); expect(ix.search('p', 'flamingo')).toEqual([]); ix.clear(); expect(ix.state('p').files).toBe(0); ix.close();
  });
  it('works as a tool and points the model to places', async () => {
    const root = tmp('hearth-proj-'); fs.writeFileSync(path.join(root, 'prices.py'), 'def discount_for(customer):\n    return 5\n'); const s = await start([call('search_project', { query: 'customer discount' }), { content: 'It is in prices.py.' }]);
    const p = await s.engine.api.saveProject({ name: 'Shop', path: root }); const c = await s.engine.api.createConversation({ projectId: p.id }); await s.engine.api.sendMessage(c.id, 'Where is the discount of a customer calculated?'); await s.engine.idle(c.id);
    expect(s.engine.db.messages(c.id)[0].meta.context).toContain('prices.py lines 1-3'); expect(s.engine.db.messages(c.id).find((m) => m.role === 'tool')!.content).toContain('1: def discount_for(customer):');
    const page = await s.engine.api.projectPage(p.id); expect(page.tasks).toHaveLength(1); expect(page.index.files).toBe(1); await s.engine.api.deleteProject(p.id);
  });
});

it('talks honestly with a model that cannot use tools', async () => {
  const { fakeOllama } = await import('./helpers'); const fake = await fakeOllama([{ content: 'Hello.' }], ['completion']); const s = await start([]); s.engine.settings.update({ ollamaUrl: fake.url }); await s.say('Hi'); expect(fake.requests[0].tools).toBeUndefined(); expect(fake.requests[0].messages[0].content).toContain('cannot use tools'); await fake.close();
});
