// The built-in speech recognition, with a small script instead of whisper-cli and a tiny model file.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppEvent, Settings } from '@shared/types';
import { Engine } from '../../src/backend/engine';
import { Listener, speechSource, untar, type SpeechSource } from '../../src/backend/services/listen';
import type { Part } from '../../src/backend/services/pictures';
import { call, fakeOllama, tmp } from './helpers';

const EXE = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
/** Behaves like whisper-cli: notes go to stderr, the words to stdout. */
const script = (starts: boolean) => `const a = process.argv.slice(2); const v = (k) => a[a.indexOf(k) + 1];
if (a[0] === '--version') { ${starts ? "console.log('whisper.cpp fake')" : "console.error('cannot load the library'); process.exit(3)"}; return; }
require('fs').appendFileSync(require('path').join(__dirname, 'calls.txt'), JSON.stringify(a) + '\\n'); console.error('whisper_init: loading model');
const heard = require('fs').readFileSync(v('-f'), 'utf8'); if (heard === 'fail') process.exit(2); console.log(' Hello' + '\\n [BLANK_AUDIO]\\n  you said ' + heard + '.');`;

/** A tar archive as the Linux release has it: a folder, programs, and links to libraries. */
function tar(entries: { name: string; body?: string; link?: string }[]): Buffer {
  const blocks = entries.flatMap((e) => {
    const h = Buffer.alloc(512); h.write(e.name, 0); const body = Buffer.from(e.body ?? ''); h.write(body.length.toString(8).padStart(11, '0'), 124); h.write(e.link ? '2' : e.name.endsWith('/') ? '5' : '0', 156); if (e.link) h.write(e.link, 157);
    return [h, body, Buffer.alloc((512 - (body.length % 512)) % 512)];
  });
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}

let files: Record<string, Buffer>; let asked: string[]; let server: http.Server; let url: string; const closers: (() => Promise<unknown>)[] = [];
beforeEach(async () => {
  files = { 'win.zip': Buffer.from(zipSync({ [`Release/${EXE}`]: strToU8(script(true)), 'Release/ggml.dll': strToU8('lib'), 'Release/other.exe': strToU8('not needed'), '../../outside.dll': strToU8('x') })), 'model.bin': Buffer.from('a tiny model') };
  asked = []; server = http.createServer((q, r) => { const n = path.basename(q.url!); asked.push(n); if (!files[n]) { r.statusCode = 404; return r.end(); } r.setHeader('content-length', files[n].length); r.end(files[n]); });
  await new Promise<void>((x) => server.listen(0, '127.0.0.1', x)); url = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterEach(async () => { for (const c of closers.splice(0)) await c(); server.closeAllConnections(); await new Promise<void>((x) => server.close(() => x())); });

const part = (name: string): Part => ({ name, url: `${url}/${name}`, size: files[name].length, sha256: createHash('sha256').update(files[name]).digest('hex') });
const src = (engine = 'win.zip'): SpeechSource => ({ version: 'v1', engine: part(engine), model: { ...part('model.bin'), name: 'ggml-small-q5_1.bin' } });
function start(source = src()) {
  const dataDir = tmp(); const modelsDir = tmp(); const events: AppEvent[] = [];
  const l = new Listener({ dataDir, settings: () => ({ modelsDir }) as Settings, emit: (e) => events.push(e), free: () => 1e12, source, launcher: process.execPath }); closers.push(() => l.stop());
  return { l, dataDir, modelsDir, events, dir: path.join(dataDir, 'runtime', 'speech') };
}

describe('Built-in speech recognition', () => {
  it('only takes fixed files from official addresses', () => {
    for (const os of ['win32', 'linux'] as const) { const s = speechSource(os, 'x64'); for (const p of [s.engine!, s.model]) { expect(p.url).toMatch(/^https:\/\/(github\.com\/ggml-org\/whisper\.cpp\/releases\/download\/b5907\/|huggingface\.co\/ggerganov\/whisper\.cpp\/resolve\/[0-9a-f]{40}\/)/); expect(p.sha256).toMatch(/^[0-9a-f]{64}$/); } }
    expect(speechSource('darwin', 'x64').engine).toBeNull(); expect(speechSource('win32', 'arm64').engine).toBeNull();
  });
  it('downloads only when asked, keeps only what it needs, and writes down recordings', async () => {
    const t = start(); expect(t.l.get()).toMatchObject({ state: 'missing', size: files['win.zip'].length + files['model.bin'].length }); expect(asked).toEqual([]);
    expect(await t.l.install()).toMatchObject({ state: 'ready', size: 0, error: '' }); expect(asked).toEqual(['win.zip', 'model.bin']);
    expect(fs.readdirSync(t.dir).sort()).toEqual(['.version', EXE, 'ggml.dll', 'outside.dll'].sort()); expect(fs.existsSync(path.join(t.dataDir, 'outside.dll'))).toBe(false);
    expect(await t.l.transcribe(Buffer.from('the words'), 'note.WAV')).toBe('Hello you said the words.');
    const args = JSON.parse(fs.readFileSync(path.join(t.dir, 'calls.txt'), 'utf8')); expect(args).toEqual(expect.arrayContaining(['-l', 'auto', '-nt', '-np'])); expect(args[args.indexOf('-m') + 1]).toBe(path.join(t.modelsDir, 'speech', 'ggml-small-q5_1.bin'));
    expect(fs.readdirSync(path.join(t.dataDir, 'tmp'))).toEqual([]);
    await expect(t.l.transcribe(Buffer.from('x'), 'note.m4a')).rejects.toThrow(/WAV, MP3, OGG and FLAC/); await expect(t.l.transcribe(Buffer.from('fail'), 'a.ogg')).rejects.toThrow(/failed/);
    expect((await t.l.remove()).state).toBe('missing'); expect(fs.existsSync(path.join(t.modelsDir, 'speech'))).toBe(false);
  });
  it('refuses a changed file, and says why the program does not start before the model is loaded', async () => {
    const good = src(); files['win.zip'] = Buffer.from(zipSync({ [`Release/${EXE}`]: strToU8(script(false)) })); const t = start(good); const s = await t.l.install(); expect(s.error).toMatch(/checksum/); expect(asked).toEqual(['win.zip']);
    asked = []; const u = start(src()); expect((await u.l.install()).error).toMatch(/does not start on this computer.*cannot load the library/); expect(asked).toEqual(['win.zip']);
  });
  it('reads the Linux archive with its links', async () => {
    const t = tar([{ name: 'whisper-bin-ubuntu-x64/' }, { name: 'whisper-bin-ubuntu-x64/libwhisper.so.1.9.6', body: 'the library' }, { name: 'whisper-bin-ubuntu-x64/libwhisper.so.1', link: 'libwhisper.so.1.9.6' }, { name: 'whisper-bin-ubuntu-x64/libwhisper.so', link: 'libwhisper.so.1' }, { name: '../evil', body: 'x' }]);
    const all = untar(t); expect(Object.keys(all).sort()).toEqual(['evil', 'libwhisper.so', 'libwhisper.so.1', 'libwhisper.so.1.9.6']); expect(all['libwhisper.so'].toString()).toBe('the library');
    files['linux.tar.gz'] = gzipSync(tar([{ name: `bin/${EXE}`, body: script(true) }, { name: 'bin/libggml.so.1.0.0', body: 'lib' }, { name: 'bin/libggml.so.1', link: 'libggml.so.1.0.0' }]));
    const u = start(src('linux.tar.gz')); expect((await u.l.install()).state).toBe('ready'); expect(fs.readdirSync(u.dir).sort()).toEqual(['.version', EXE, 'libggml.so.1', 'libggml.so.1.0.0'].sort());
  });
});

it('lets the assistant and the microphone use it once it is installed', async () => {
  const fake = await fakeOllama([{ content: 'Not yet.' }, call('transcribe_audio', { path: 'memo.mp3' }), call('transcribe_audio', { path: 'memo.m4a' }), { content: 'Done.' }]); const dataDir = tmp(); const ws = tmp(); const modelsDir = tmp();
  const e = new Engine({ dataDir, emit: () => undefined, trash: async () => undefined }); closers.push(async () => { await e.shutdown(); await fake.close(); }); e.settings.update({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: ws, modelsDir });
  const inner = new Listener({ dataDir, settings: () => e.settings.get(), emit: () => undefined, free: () => -1, source: src(), launcher: process.execPath }); Object.assign(e.listener, { src: (inner as any).src, o: (inner as any).o });
  const c = await e.api.createConversation({ workspace: ws }); const say = async (t: string) => { await e.api.sendMessage(c.id, t); await e.idle(c.id); }; const names = () => fake.requests.at(-1).tools.map((x: any) => x.function.name) as string[];
  await say('Write down memo.mp3'); expect(names()).not.toContain('transcribe_audio'); await expect(e.api.transcribe(Buffer.from('hi').toString('base64'))).rejects.toThrow(/not installed/);
  expect((await e.api.installSpeech()).state).toBe('ready'); fs.writeFileSync(path.join(ws, 'memo.mp3'), 'the memo'); fs.writeFileSync(path.join(ws, 'memo.m4a'), 'x');
  await say('Now'); expect(names()).toContain('transcribe_audio'); const r = e.db.messages(c.id).filter((m) => m.role === 'tool'); expect(r[0].content).toBe('Hello you said the memo.'); expect(r[1].content).toMatch(/ffmpeg/);
  expect(await e.api.transcribe(Buffer.from('my dictation').toString('base64'))).toBe('Hello you said my dictation.');
});
