// The built-in picture generator, with a small script instead of the real program and tiny model files.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppEvent, Settings } from '@shared/types';
import { Engine } from '../../src/backend/engine';
import { Pictures, source, stepOf, whyNot, type Part, type Source } from '../../src/backend/services/pictures';
import { call, fakeOllama, tmp } from './helpers';

const EXE = process.platform === 'win32' ? 'sd-cli.exe' : 'sd-cli'; const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAFElEQVR4nGP8z8DAwMDAxAADCBYAFAkBBYtWW/cAAAAASUVORK5CYII=';
/** Behaves like sd-cli. The description decides what goes wrong. */
const script = (starts: boolean) => `const fs = require('fs'); const a = process.argv.slice(2); const v = (k) => a[a.indexOf(k) + 1];
if (a[0] === '--version') { ${starts ? "console.log('fake 1')" : "console.error('cannot load the graphics driver'); process.exit(3)"}; return; }
const text = fs.readFileSync(v('--prompt-file'), 'utf8'); fs.appendFileSync(require('path').join(__dirname, 'calls.txt'), JSON.stringify({ a, text }) + '\\n');
process.stdout.write('  |=====>      | 7/9 - 120.50MB/s\\r'); for (let i = 1; i <= 9; i++) process.stdout.write('\\r  |===>   | ' + i + '/9 - 1.20s/it');
if (text.includes('wait')) { fs.writeFileSync(require('path').join(__dirname, 'waiting'), ''); setInterval(() => {}, 1000); } else if (text.includes('memory')) { console.error('[ERROR] ggml: ErrorOutOfDeviceMemory'); process.exit(1); } else fs.writeFileSync(v('-o'), Buffer.from('${PNG}', 'base64'));`;
const zip = (starts = true) => Buffer.from(zipSync({ [`build/bin/${EXE}`]: strToU8(script(starts)), '../../outside.txt': strToU8('x'), 'build/lib.txt': strToU8('y') }));

let files: Record<string, Buffer>; let asked: string[]; let hold: string; let server: http.Server; let url: string; const closers: (() => Promise<unknown>)[] = [];
beforeEach(async () => {
  files = { 'gpu.zip': zip(), 'cpu.zip': zip(), 'a.bin': Buffer.from('decoder'), 'b.bin': Buffer.from('the reader'), 'c.bin': Buffer.from('the painter itself') }; asked = []; hold = '';
  server = http.createServer((q, r) => { const n = path.basename(q.url!); if (q.url!.startsWith('/moved/')) { r.statusCode = 302; r.setHeader('location', `/${n}`); return r.end(); } asked.push(n); if (n === hold) { r.write(files[n].subarray(0, 3)); return; } if (files[n]) r.end(files[n]); else { r.statusCode = 404; r.end(); } });
  await new Promise<void>((x) => server.listen(0, '127.0.0.1', x)); url = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterEach(async () => { for (const c of closers.splice(0)) await c(); server.closeAllConnections(); await new Promise<void>((x) => server.close(() => x())); });

const part = (name: string): Part => ({ name, url: `${url}/moved/${name}`, size: files[name].length, sha256: createHash('sha256').update(files[name]).digest('hex') });
const src = (): Source => ({ version: 'v1', engines: { gpu: part('gpu.zip'), cpu: part('cpu.zip') }, models: [part('a.bin'), part('b.bin'), part('c.bin')] });
function start(o: { source?: Source; gpu?: boolean; vramGb?: number; free?: number } = {}) {
  const dataDir = tmp(); const modelsDir = tmp(); const events: AppEvent[] = []; let rooms = 0;
  const p = new Pictures({ dataDir, settings: () => ({ modelsDir }) as Settings, emit: (e) => events.push(e), hardware: async () => ({ gpu: o.gpu ?? true, vramGb: o.vramGb ?? 12 }), free: () => o.free ?? 1e12, makeRoom: async () => { rooms++; }, source: o.source ?? src(), launcher: process.execPath });
  closers.push(() => p.stop()); const dir = path.join(dataDir, 'runtime', 'pictures');
  return { p, dataDir, modelsDir, events, dir, rooms: () => rooms, calls: () => fs.readFileSync(path.join(dir, 'calls.txt'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { a: string[]; text: string }) };
}
const until = async (f: () => boolean) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('Waited too long.'); };

describe('Installing the picture generator', () => {
  it('only takes fixed files from official addresses', () => {
    for (const os of ['win32', 'linux'] as const) { const s = source(os, 'x64'); for (const p of [s.engines.gpu!, s.engines.cpu!, ...s.models]) { expect(p.url).toMatch(/^https:\/\/(github\.com\/leejet\/stable-diffusion\.cpp\/releases\/download\/|huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\/)/); expect(p.sha256).toMatch(/^[0-9a-f]{64}$/); expect(p.size).toBeGreaterThan(1e6); } }
    expect(source('darwin', 'x64').engines).toEqual({}); expect(source('win32', 'arm64').engines).toEqual({});
  });
  it('downloads nothing before it is asked, then everything, and keeps files inside its folder', async () => {
    const t = start(); expect(t.p.get()).toMatchObject({ state: 'missing' }); expect(t.p.get().size).toBe(files['gpu.zip'].length + 35); expect(asked).toEqual([]);
    expect(await t.p.install()).toMatchObject({ state: 'ready', size: 0, error: '' }); expect(asked).toEqual(['gpu.zip', 'a.bin', 'b.bin', 'c.bin']); expect(fs.readdirSync(t.dir).sort()).toEqual(['.version', 'lib.txt', 'outside.txt', EXE].sort()); expect(fs.existsSync(path.join(t.dataDir, 'outside.txt'))).toBe(false); expect(fs.readdirSync(path.join(t.modelsDir, 'pictures'))).toEqual(['a.bin', 'b.bin', 'c.bin']);
    expect(t.events.some((e) => e.type === 'pictures' && e.status.state === 'installing' && e.status.total > 0)).toBe(true); expect(t.events.at(-1)).toMatchObject({ status: { state: 'ready' } });
  });
  it('uses the processor when the graphics version does not start, or without a graphics card', async () => {
    files['gpu.zip'] = zip(false); const t = start(); expect((await t.p.install()).state).toBe('ready'); expect(asked.slice(0, 2)).toEqual(['gpu.zip', 'cpu.zip']); await t.p.make({ prompt: 'x' }); expect(t.calls()[0].a).toContain('cpu'); expect(t.calls()[0].a).not.toContain('--offload-to-cpu');
    asked = []; await start({ gpu: false }).p.install(); expect(asked[0]).toBe('cpu.zip');
  });
  it('says why when the program cannot start, before the large files are loaded', async () => {
    files['gpu.zip'] = zip(false); files['cpu.zip'] = zip(false); const t = start(); const s = await t.p.install(); expect(s.state).toBe('missing'); expect(s.error).toMatch(/does not start on this computer.*graphics driver/); expect(asked).toEqual(['gpu.zip', 'cpu.zip']); expect(fs.existsSync(t.dir)).toBe(false);
  });
  it('names what is missing', () => {
    expect(whyNot(3221225781, '')).toContain('Visual C++'); expect(whyNot(-1073741515, '')).toContain('Visual C++'); expect(whyNot(127, 'sd-cli: error while loading shared libraries: libgomp.so.1: cannot open shared object file')).toMatch(/libgomp\.so\.1 is missing.*libgomp1/);
    expect(whyNot(1, "sd-cli: /lib/libm.so.6: version `GLIBC_2.43' not found")).toContain('too old'); expect(whyNot(5, '')).toBe('(code 5)');
  });
  it('refuses changed files and continues after that', async () => {
    const good = src(); const real = files['b.bin']; files['b.bin'] = Buffer.from('THE READER'); const t = start({ source: good }); const s = await t.p.install(); expect(s).toMatchObject({ state: 'missing' }); expect(s.error).toMatch(/checksum/); expect(fs.readdirSync(path.join(t.modelsDir, 'pictures'))).toEqual(['a.bin']);
    files['b.bin'] = real; asked = []; expect((await t.p.install()).state).toBe('ready'); expect(asked).toEqual(['b.bin', 'c.bin']);
  });
  it('can be cancelled, and does not start without enough space', async () => {
    const t = start(); hold = 'c.bin'; const run = t.p.install(); await until(() => asked.includes('c.bin')); expect((await t.p.install()).state).toBe('installing'); t.p.cancel(); expect(await run).toMatchObject({ state: 'missing', error: '', size: 18 }); expect(fs.readdirSync(path.join(t.modelsDir, 'pictures'))).toEqual(['a.bin', 'b.bin']);
    asked = []; const full = start({ free: 1000 }); expect((await full.p.install()).error).toMatch(/not enough space/); expect(asked).toEqual([]);
    const none = start({ source: { ...src(), engines: {} } }); expect(none.p.get().state).toBe('unsupported'); await expect(none.p.install()).rejects.toThrow(/no picture program/);
  });
  it('explains a lost connection', async () => {
    const t = start(); hold = 'c.bin'; const run = t.p.install(); await until(() => asked.includes('c.bin')); await new Promise((r) => setTimeout(r, 100)); server.closeAllConnections(); expect((await run).error).toMatch(/interrupted/); hold = ''; expect((await t.p.install()).state).toBe('ready');
  });
  it('removes only what it has installed', async () => {
    const t = start(); await t.p.install(); const mine = path.join(t.modelsDir, 'pictures', 'mine.txt'); fs.writeFileSync(mine, 'x'); expect((await t.p.remove()).state).toBe('missing'); expect(fs.existsSync(t.dir)).toBe(false); expect(fs.readdirSync(path.join(t.modelsDir, 'pictures'))).toEqual(['mine.txt']);
    fs.rmSync(mine); await t.p.install(); await t.p.remove(); expect(fs.existsSync(path.join(t.modelsDir, 'pictures'))).toBe(false); await expect(t.p.make({ prompt: 'x' })).rejects.toThrow(/not installed/);
  });
});

describe('Making pictures', () => {
  it('passes the description as a file, frees the memory and reports the steps', async () => {
    const t = start({ vramGb: 8 }); await t.p.install(); const said: string[] = []; const b = await t.p.make({ prompt: '--output C:\\x "é" <lora:evil:1> cat', avoid: 'dogs', width: 700, height: 9000 }, undefined, (x) => said.push(x)); expect(b.toString('base64')).toBe(PNG); expect(t.rooms()).toBe(1);
    const { a, text } = t.calls()[0]; expect(text).toMatch(/^--output C:\\x "é"\s+cat\. Without dogs\.$/); expect(a.join(' ')).not.toContain('cat'); expect(a[a.indexOf('-W') + 1]).toBe('704'); expect(a[a.indexOf('-H') + 1]).toBe('1536'); for (const o of ['--offload-to-cpu', '--vae-tiling', '--disable-image-metadata']) expect(a).toContain(o);
    expect(said[0]).toContain('Making room'); expect(said.at(-1)).toContain('Finishing'); expect(fs.readdirSync(path.join(t.dataDir, 'tmp'))).toEqual([]);
  });
  it('reads the steps, not the progress of loading files', () => { expect(stepOf('| 7/9 - 120.50MB/s')).toBe(0); expect(stepOf('| 900/1095 - 2.00it/s')).toBe(0); expect(stepOf('| 2/9 - 1.20s/it\r| 3/9 - 2.20it/s')).toBe(3); });
  it('explains a lack of memory, stops on request and goes on with the next picture', async () => {
    const t = start(); await t.p.install(); await expect(t.p.make({ prompt: 'memory' })).rejects.toThrow(/not enough memory/);
    const stop = new AbortController(); const one = t.p.make({ prompt: 'wait' }, stop.signal); const two = t.p.make({ prompt: 'next' }); one.catch(() => undefined); await until(() => fs.existsSync(path.join(t.dir, 'waiting'))); expect(t.calls()).toHaveLength(2); await expect(t.p.remove()).rejects.toThrow(/Wait/);
    stop.abort(); await expect(one).rejects.toThrow(/abort/i); expect((await two).length).toBeGreaterThan(50); expect(fs.readdirSync(path.join(t.dataDir, 'tmp'))).toEqual([]);
  });
  it('ends the program when the app closes', async () => {
    const t = start(); await t.p.install(); const one = t.p.make({ prompt: 'wait' }); const two = t.p.make({ prompt: 'next' }); const ends = Promise.allSettled([one, two]); await until(() => fs.existsSync(path.join(t.dir, 'waiting'))); await t.p.stop(); expect((await ends).map((r) => r.status)).toEqual(['rejected', 'rejected']); expect(t.calls()).toHaveLength(1);
  });
});

it('lets the assistant paint once the generator is installed', async () => {
  const fake = await fakeOllama([{ content: 'You can add it in the settings.' }, call('generate_image', { prompt: 'a cat', path: 'art/cat.jpg' }), { content: 'Here it is.' }]); const dataDir = tmp(); const ws = tmp(); const modelsDir = tmp(); const events: AppEvent[] = [];
  const e = new Engine({ dataDir, emit: (x) => events.push(x), trash: async () => undefined }); closers.push(async () => { await e.shutdown(); await fake.close(); }); e.settings.update({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: ws, modelsDir });
  const inner = new Pictures({ dataDir, settings: () => e.settings.get(), emit: () => undefined, hardware: async () => ({ gpu: false, vramGb: 0 }), free: () => -1, makeRoom: async () => undefined, source: src(), launcher: process.execPath }); Object.assign(e.pictures, { src: (inner as any).src, o: (inner as any).o });
  const c = await e.api.createConversation({ workspace: ws }); const say = async (t: string) => { await e.api.sendMessage(c.id, t); await e.idle(c.id); }; const names = () => fake.requests.at(-1).tools.map((x: any) => x.function.name) as string[];
  await say('Paint a cat'); expect(names()).not.toContain('generate_image'); expect(fake.requests[0].messages[0].content).toContain('can be added under Settings, Pictures and speech');
  expect((await e.api.installPictures()).state).toBe('ready'); await say('Now paint it'); expect(names()).toContain('generate_image'); expect(fake.requests.at(-1).messages[0].content).toContain('generate_image paints');
  expect(fs.readFileSync(path.join(ws, 'art', 'cat.png')).toString('base64')).toBe(PNG); expect(events.some((x) => x.type === 'tool-output' && x.chunk.includes('Finishing the picture'))).toBe(true);
  expect(await e.api.tryPictures()).toBe(`data:image/png;base64,${PNG}`); expect((await e.api.removePictures()).state).toBe('missing'); expect(e.tools().some((t) => t.name === 'generate_image')).toBe(false);
});
