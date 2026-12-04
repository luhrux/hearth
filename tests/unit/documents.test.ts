import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { checkFormula, editExcel, toExcel } from '../../src/backend/documents/excel';
import { picture, toHtml } from '../../src/backend/documents/markdown';
import { column, letter, readDocument, readExcel, readWord } from '../../src/backend/documents/read';
import { editWord, toWord } from '../../src/backend/documents/word';
import { parse, unpack, write } from '../../src/backend/documents/xml';
import { Engine } from '../../src/backend/engine';
import { packages } from '../../src/backend/models/runtime';
import { call, fakeOllama, setup, tmp } from './helpers';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAFElEQVR4nGP8z8DAwMDAxAADCBYAFAkBBYtWW/cAAAAASUVORK5CYII=', 'base64');
const TEXT = `# Plan & <Budget>

A first paragraph with **bold**, *italic* and \`code\`, and [a link](https://example.com/?a=1&b=2).

- Apples
- Pears
  - Green ones

1. First
2. Second

| Item | Price |
| --- | ---: |
| Paper | 4.50 |
| Ink, "black" | 12 |

> A quote

\`\`\`
x = 1
y = 2
\`\`\`
`;
let closers: (() => Promise<void>)[] = []; afterEach(async () => { for (const c of closers) await c(); closers = []; });
const start = async (...a: Parameters<typeof setup>) => { const t = await setup(...a); closers.push(t.close); return t; };

describe('Word files', () => {
  it('survive writing and reading again', () => {
    const t = readWord(toWord(TEXT, new Map()));
    for (const x of ['# Plan & <Budget>', '**bold**', '*italic*', '[a link](https://example.com/?a=1&b=2)', '- Apples', '  - Green ones', '1. First', '| Item | Price |'.replace('Item', '**Item**').replace('Price', '**Price**'), '| Ink, "black" | 12 |', 'A quote', 'x = 1\ny = 2']) expect(t).toContain(x);
  });
  it('embed pictures and keep their shape', () => {
    const p = unpack(toWord('![A chart](chart.png)\n\n![gone](no.png)', new Map([['chart.png', picture(PNG)!], ['no.png', null]]))); const doc = Buffer.from(p['word/document.xml']).toString();
    expect(Object.keys(p).filter((n) => n.startsWith('word/media/'))).toHaveLength(1); expect(doc).toContain(`cx="${2 * 9525}" cy="${3 * 9525}"`); expect(doc).toContain('[gone]');
  });
  it('can be edited across formatting without losing it', () => {
    const before = toWord('The price is **4.50** euros.\n\nThe price is fixed.', new Map()); const e = editWord(before, [{ find: 'price is 4.50 euros', replace: 'cost is 5 & more' }, { find: 'nowhere', replace: '' }, { find: 'fixed', replace: 'fixed fixed' }]);
    expect(e.counts).toEqual([1, 0, 1]); expect(readWord(e.bytes)).toBe('The cost is 5 & more.\n\nThe price is fixed fixed.'); expect(Object.keys(unpack(e.bytes)).sort()).toEqual(Object.keys(unpack(before)).sort());
  });
});

describe('Excel files', () => {
  const book = toExcel([{ name: 'Costs/2026', rows: [['Item', 'Price', 'Date', 'Paid'], ['Paper & pens', 4.5, '2026-01-31', true], ['Ink', 12, '2026-02-01', false], ['Sum', '=SUM(B2:B3)', null, null]] }, { name: 'costs 2026', rows: [['x']] }]);
  it('survive writing and reading again', () => {
    const [a, b] = readExcel(book); expect(a.name).toBe('Costs 2026'); expect(b.name).toBe('costs 2026 2');
    expect(a.rows.map((r) => r.cells.map((c) => c.formula ?? c.value))).toEqual([['Item', 'Price', 'Date', 'Paid'], ['Paper & pens', '4.5', '2026-01-31', 'TRUE'], ['Ink', '12', '2026-02-01', 'FALSE'], ['Sum', '=SUM(B2:B3)']]);
  });
  it('can be edited cell by cell', () => {
    const r = readExcel(editExcel(book, [{ cell: 'B3', value: 20 }, { cell: 'C2', value: '2027-03-04' }, { cell: 'AB12', value: 'far <away>' }, { cell: 'A3', value: null }, { sheet: 'costs 2026 2', cell: 'A1', value: '=1+1' }])); const at = (s: number, n: number) => Object.fromEntries(r[s].rows.find((x) => x.n === n)!.cells.map((c) => [c.col, c.formula ?? c.value]));
    expect(at(0, 3)).toEqual({ B: '20', C: '2026-02-01', D: 'FALSE' }); expect(at(0, 2).C).toBe('2027-03-04'); expect(at(0, 12)).toEqual({ AB: 'far <away>' }); expect(at(1, 1)).toEqual({ A: '=1+1' });
    expect(() => editExcel(book, [{ sheet: 'none', cell: 'A1', value: 1 }])).toThrow(/Sheets: Costs 2026/); expect(() => editExcel(book, [{ cell: 'A0', value: 1 }])).toThrow(/not a cell/);
  });
  it('never hold formulas that start programs or load addresses', () => {
    for (const f of ["=cmd|' /C calc'!A0", '=WEBSERVICE("http://x")', '=1+call("x")']) expect(() => toExcel([{ name: 'a', rows: [[f]] }])).toThrow(/not written/); expect(checkFormula('=CONCAT("a|b", A1)')).toBeTruthy();
  });
  it('count columns like Excel', () => { for (const [i, l] of [[0, 'A'], [25, 'Z'], [26, 'AA'], [701, 'ZZ'], [702, 'AAA']] as const) { expect(letter(i)).toBe(l); expect(column(l)).toBe(i); } });
});

describe('Reading', () => {
  it('reads PowerPoint slides in their order, with notes', async () => {
    const rel = (l: [string, string][]) => strToU8(`<Relationships>${l.map(([i, t]) => `<Relationship Id="${i}" Target="${t}"/>`).join('')}</Relationships>`); const slide = (t: string) => strToU8(`<p:sld xmlns:p="p" xmlns:a="a"><p:sp><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sp></p:sld>`);
    const f = Buffer.from(zipSync({ 'ppt/presentation.xml': strToU8('<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/></p:sldIdLst></p:presentation>'), 'ppt/_rels/presentation.xml.rels': rel([['rId1', 'slides/slide1.xml'], ['rId2', 'slides/slide2.xml']]), 'ppt/slides/slide1.xml': slide('Later'), 'ppt/slides/slide2.xml': slide('First &amp; best'), 'ppt/slides/_rels/slide2.xml.rels': rel([['rId1', '../notesSlides/notesSlide1.xml']]), 'ppt/notesSlides/notesSlide1.xml': slide('Smile') }));
    expect(await readDocument(f, 'x.pptx')).toEqual({ unit: 'slide', pages: ['First & best\nNotes: Smile', 'Later'] });
  });
  it('refuses broken, old and dangerous files with a clear reason', async () => {
    await expect(readDocument(Buffer.from('not a zip'), 'x.docx')).rejects.toThrow(/damaged/); await expect(readDocument(Buffer.from(''), 'x.doc')).rejects.toThrow(/before 2007/); await expect(readDocument(Buffer.from(zipSync({ 'a.txt': strToU8('x') })), 'x.xlsx')).rejects.toThrow(/not an Excel/);
    const bomb = zipSync({ 'word/document.xml': new Uint8Array(260 * 1048576) }, { level: 9 }); expect(bomb.length).toBeLessThan(2e6); expect(() => unpack(bomb)).toThrow(/too large/);
  });
  it('keeps XML the same and never resolves entities', () => {
    const x = '<a:b xmlns:a="u" t="1 &amp; 2"><c/>x &lt; y<d e="&quot;"> </d></a:b>'; expect(write(parse(x))).toBe(x); expect(write(parse('<!DOCTYPE a [<!ENTITY e SYSTEM "file:///c:/x">]><a>&e;</a>'))).not.toContain('c:/x<');
  });
  it('makes PDF pages that cannot load or run anything', () => {
    const h = toHtml('# Hi\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1)) ![p](http://evil/x.png)', new Map()); expect(h).not.toMatch(/<script|javascript:|src="http/); expect(h).toContain("default-src 'none'");
  });
});

describe('The assistant', () => {
  it('creates, reads and changes documents, and undo brings the old one back', async () => {
    const t = await start([call('create_document', { path: 'out/costs.xlsx', sheets: '[{"name":"Costs","rows":[["Item","Price"],["Paper","4.5"],["Code","007"]]}]' }), call('create_document', { path: 'plan.docx', content: TEXT }), call('edit_document', { path: 'plan.docx', replacements: [{ find: 'A quote', replace: 'A new quote' }] }), call('read_document', { path: 'plan.docx' }), call('edit_document', { path: 'out/costs.xlsx', cells: [{ cell: 'B2', value: 5 }] }), { content: 'Done.' }]);
    await t.say('Make documents'); const r = t.results(); expect(r.map((m) => m.meta.ok)).toEqual([true, true, true, true, true]); expect(r[3].content).toContain('A new quote'); expect(readExcel(fs.readFileSync(t.file('out/costs.xlsx')))[0].rows.map((x) => x.cells.map((c) => c.value))).toEqual([['Item', 'Price'], ['Paper', '5'], ['Code', '007']]);
    const change = (await t.engine.api.openConversation(t.id)).changes.find((c) => c.path.endsWith('plan.docx') && c.kind === 'modified')!; const d = await t.engine.api.changeDiff(change.id); expect(d.before).toContain('A quote'); expect(d.after).toContain('A new quote'); await t.engine.api.revertChange(change.id); expect(readWord(fs.readFileSync(t.file('plan.docx')))).toContain('\nA quote');
  });
  it('does not replace documents it has not read, and stays inside the workspace', async () => {
    const t = await start([call('create_document', { path: 'old.docx', content: 'new' }), call('edit_document', { path: 'old.docx', replacements: [{ find: 'a', replace: 'b' }] }), call('create_document', { path: '../../escape.docx', content: 'x' }), call('create_document', { path: 'a.pdf', content: 'x' }), { content: 'Ok.' }]); t.answer(false);
    const was = toWord('old text', new Map()); fs.writeFileSync(t.file('old.docx'), was); await t.say('Go'); const r = t.results(); expect(r.map((m) => m.meta.ok)).toEqual([false, false, false, false]); expect(r[0].content).toContain('not read it'); expect(r[3].content).toContain('only be made inside the app'); expect(fs.readFileSync(t.file('old.docx')).equals(was)).toBe(true);
  });
  it('shows pictures from tools to models that can see, after the results', async () => {
    const fake = await fakeOllama([{ tool_calls: [{ name: 'view_image', arguments: { path: 'a.png' } }, { name: 'list_dir', arguments: {} }] }, { content: 'A tiny picture.' }], ['completion', 'tools', 'vision']); const dataDir = tmp(); const ws = tmp(); fs.writeFileSync(path.join(ws, 'a.png'), PNG); const seen: number[] = [];
    const e = new Engine({ dataDir, emit: () => undefined, trash: async () => undefined, host: { shrink: (b) => { seen.push(b.length); return b; } } }); closers.push(async () => { await e.shutdown(); await fake.close(); }); e.settings.update({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: ws });
    const c = await e.api.createConversation({ workspace: ws }); await e.api.sendMessage(c.id, 'What is in a.png?'); await e.idle(c.id); const m = fake.requests[1].messages; expect(m.map((x: any) => x.role).slice(-4)).toEqual(['assistant', 'tool', 'tool', 'user']); expect(m.at(-1).images).toEqual([PNG.toString('base64')]); expect(seen).toEqual([PNG.length]);
  });
  it('does not offer pictures, speech or painting without a model or service for it', async () => {
    const t = await start([{ content: 'Hi.' }]); await t.say('Hello'); const names = t.fake.requests[0].tools.map((x: any) => x.function.name); expect(names).toContain('create_document'); for (const n of ['view_image', 'generate_image', 'transcribe_audio']) expect(names).not.toContain(n);
  });
  it('uses local services for pictures and speech, and refuses services elsewhere', async () => {
    const got: { url: string; body: string }[] = []; const server = http.createServer((q, r) => { let b = ''; q.setEncoding('latin1'); q.on('data', (d) => (b += d)); q.on('end', () => { got.push({ url: q.url!, body: b }); r.setHeader('content-type', 'application/json'); if (q.url === '/v1/images/generations') r.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] })); else if (q.url === '/sdapi/v1/txt2img') r.end(JSON.stringify({ images: [PNG.toString('base64')] })); else if (q.url === '/inference') r.end(JSON.stringify({ text: ' Hello world. ' })); else { r.statusCode = 404; r.end('{}'); } }); });
    await new Promise<void>((x) => server.listen(0, '127.0.0.1', x)); closers.push(() => new Promise((x) => { server.closeAllConnections(); server.close(() => x()); })); const url = `http://127.0.0.1:${(server.address() as any).port}`;
    const t = await start([call('generate_image', { prompt: 'a cat', path: 'cat' }), call('transcribe_audio', { path: 'talk.wav' }), { content: 'Done.' }], { imageUrl: `${url}/v1`, speechUrl: url, speechModel: 'whisper' }); fs.writeFileSync(t.file('talk.wav'), 'RIFF'); await t.say('Paint and listen'); const r = t.results();
    expect(r.map((m) => m.meta.ok)).toEqual([true, true]); expect(fs.readFileSync(t.file('cat.png')).equals(PNG)).toBe(true); expect(r[1].content).toBe('Hello world.'); expect(got.map((g) => g.url)).toEqual(['/v1/images/generations', '/v1/audio/transcriptions', '/inference']); expect(got[2].body).toContain('talk.wav');
    await t.engine.api.updateSettings({ imageApi: 'webui' }); expect(await t.engine.api.testMedia('image')).toContain('works'); expect(got.at(-1)!.url).toBe('/sdapi/v1/txt2img'); expect(await t.engine.api.testMedia('speech')).toContain('works');
    for (const k of ['imageUrl', 'speechUrl']) await expect(t.engine.api.updateSettings({ [k]: 'https://api.example.com' })).rejects.toThrow(/on this computer/);
  });
});

describe('Safe storage', () => {
  const host = { seal: (t: string) => Buffer.from(t).reverse().toString('base64'), unseal: (t: string) => { if (t === 'broken') throw new Error(); return Buffer.from(t, 'base64').reverse().toString(); } };
  const server = { name: 'Files', transport: 'stdio' as const, command: 'x.exe', args: [], env: { KEY: 'my-secret', EMPTY: '' }, url: '', enabled: false, approvedTools: [] };
  it('encrypts values of MCP servers, also those saved earlier', async () => {
    const dataDir = tmp(); const open = (h?: typeof host) => new Engine({ dataDir, emit: () => undefined, trash: async () => undefined, host: h });
    const a = open(); await a.api.saveMcp(server); expect(a.db.mcpServers()[0].env.KEY).toBe('my-secret'); await a.shutdown();
    const b = open(host); expect(b.db.mcpServers()[0].env.KEY).toMatch(/^sealed:1:/); expect((await b.api.listMcp())[0].env).toEqual(server.env); const id = b.db.mcpServers()[0].id; await b.api.approveMcpTool(id, 'read', true); expect(JSON.stringify(b.db.mcpServers())).not.toContain('my-secret');
    b.db.saveMcpServer({ ...b.db.mcpServers()[0], env: { KEY: 'sealed:1:broken' } }); await b.shutdown(); const c = open(host); const s = (await c.api.listMcp())[0]; expect(s.env.KEY).toBe(''); expect(s.error).toContain('KEY'); await c.shutdown();
  });
  it('refuses such values when nothing can be encrypted', async () => {
    const e = new Engine({ dataDir: tmp(), emit: () => undefined, trash: async () => undefined, host: { noSeal: 'No password store.' } }); await expect(e.api.saveMcp(server)).rejects.toThrow('No password store.'); expect(e.db.mcpServers()).toEqual([]);
    await e.api.saveMcp({ ...server, env: {} }); expect(e.db.mcpServers()).toHaveLength(1); await e.shutdown();
  });
});

it('gets the right runtime files for each kind of computer', () => { expect(packages('x64', false, 'win32').map((p) => p[0])).toEqual(['ollama-windows-amd64.zip']); expect(packages('x64', true, 'win32').map((p) => p[0])).toEqual(['ollama-windows-amd64.zip', 'ollama-windows-amd64-rocm.zip']); expect(packages('arm64', true, 'win32')).toHaveLength(1); expect(packages('x64', true, 'linux').map((p) => p[0])).toEqual(['ollama-linux-amd64.tar.zst', 'ollama-linux-amd64-rocm.tar.zst']); expect(packages('arm64', true, 'linux').map((p) => p[0])).toEqual(['ollama-linux-arm64.tar.zst']); });
it('writes archives other programs can open', () => { const f = unzipSync(toExcel([{ name: 'a', rows: [[1]] }])); expect(Object.keys(f)).toContain('[Content_Types].xml'); fs.mkdirSync('logs/documents', { recursive: true }); fs.writeFileSync('logs/documents/test.docx', toWord(`${TEXT}\n\n![dot](a.png)`, new Map([['a.png', picture(PNG)]]))); fs.writeFileSync('logs/documents/test.xlsx', editExcel(toExcel([{ name: 'Costs', rows: [['Item', 'Price', 'Date'], ['Paper', 4.5, '2026-01-31'], ['Sum', '=SUM(B2:B2)', null]] }]), [{ cell: 'B2', value: 5 }])); });
