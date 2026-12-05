import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import type { AppEvent, Settings, SpeechStatus } from '@shared/types';
import { WINDOWS } from '../platform/os';
import { safeEnv } from '../security/redact';
import { killTree } from '../tools/processes';
import { download } from './download';
import { move, whyNot, type Part } from './pictures';

// whisper.cpp by ggml-org with OpenAI's Whisper model "small", both with the MIT license. Only the processor is used:
// the small model is quick enough there, and the builds for graphics cards are about 700 MB.
const TAG = 'b5907'; const engine = (name: string, size: number, sha256: string): Part => ({ name, size, sha256, url: `https://github.com/ggml-org/whisper.cpp/releases/download/${TAG}/${name}` });
export interface SpeechSource { version: string; engine: Part | null; model: Part }
export const speechSource = (platform: NodeJS.Platform = process.platform, arch: string = process.arch): SpeechSource => ({
  version: TAG,
  engine: arch !== 'x64' ? null : platform === 'win32' ? engine('whisper-bin-x64.zip', 9168428, 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b')
    : platform === 'linux' ? engine('whisper-bin-ubuntu-x64.tar.gz', 10413708, 'a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd') : null,
  model: { name: 'ggml-small-q5_1.bin', size: 190085487, sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb', url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin' },
});
/** The kinds of recordings the program reads. */
export const HEARD = /\.(wav|mp3|ogg|flac)$/i;

const size = (f: string) => { try { return fs.statSync(f).size; } catch { return -1; } };

/** The files of a tar archive. Links point to a file of the same archive and become copies of it. */
export function untar(bytes: Buffer): Record<string, Buffer> {
  const files: Record<string, Buffer> = {}; const links: [string, string][] = [];
  for (let at = 0; at + 512 <= bytes.length;) {
    const head = bytes.subarray(at, at + 512); if (head.every((b) => b === 0)) break;
    const field = (from: number, len: number) => head.toString('utf8', from, from + len).replace(/\0.*$/s, '');
    const name = path.posix.basename(field(0, 100)); const n = parseInt(field(124, 12).trim() || '0', 8); const type = field(156, 1) || '0';
    if (type === '0') files[name] = Buffer.from(bytes.subarray(at + 512, at + 512 + n)); else if (type === '2') links.push([name, path.posix.basename(field(157, 100))]);
    at += 512 + Math.ceil(n / 512) * 512;
  }
  for (let i = 0; i < 4; i++) for (const [name, to] of links) if (files[to] && !files[name]) files[name] = files[to];
  return files;
}

interface Options { dataDir: string; settings: () => Settings; emit: (e: AppEvent) => void; free: (dir: string) => number; source?: SpeechSource; launcher?: string }

/** Built-in speech recognition. It is installed on request and runs only while it listens. */
export class Listener {
  private status: SpeechStatus = { state: 'missing', what: '', completed: 0, total: 0, size: 0, error: '' }; private abort: AbortController | null = null; private readonly src: SpeechSource; private readonly running = new Set<number>();
  constructor(private o: Options) { this.src = o.source ?? speechSource(); }
  private get dir() { return path.join(this.o.dataDir, 'runtime', 'speech'); }
  private get models() { return path.join(this.o.settings().modelsDir, 'speech'); }
  private exe(dir = this.dir) { return path.join(dir, WINDOWS ? 'whisper-cli.exe' : 'whisper-cli'); }
  private get model() { return path.join(this.models, this.src.model.name); }

  ready() { return fs.existsSync(this.exe()) && size(this.model) === this.src.model.size; }
  get(): SpeechStatus {
    const state = this.abort ? 'installing' : !this.src.engine ? 'unsupported' : this.ready() ? 'ready' : 'missing';
    return { ...this.status, state, size: (size(this.model) === this.src.model.size ? 0 : this.src.model.size) + (fs.existsSync(this.exe()) ? 0 : this.src.engine?.size ?? 0) };
  }
  private set(p: Partial<SpeechStatus>) { this.status = { ...this.status, ...p }; this.o.emit({ type: 'speech', status: this.get() }); }

  async install(): Promise<SpeechStatus> {
    if (this.abort) return this.get(); const src = this.src.engine; if (!src) throw new Error('There is no built-in speech recognition for this kind of computer yet.');
    this.abort = new AbortController(); const { signal } = this.abort; let error = '';
    try {
      const need = this.get().size; const free = this.o.free(this.models); if (free >= 0 && need + 2e8 > free) throw new Error(`There is not enough space. The download needs ${(need / 1e6).toFixed(0)} MB.`);
      let before = 0; this.set({ completed: 0, total: need, error: '', what: 'Preparing' });
      const fetchPart = async (p: Part, to: string, what: string) => {
        const part = `${to}.part`;
        try { if (await download(p.url, part, signal, (got) => this.set({ what, completed: before + got, total: need }), p.size, true) !== p.sha256) throw new Error(`${p.name} does not match its checksum, so it was not installed.`); fs.renameSync(part, to); before += p.size; } finally { fs.rmSync(part, { force: true }); }
      };
      if (!fs.existsSync(this.exe())) {
        const tmp = `${this.dir}.new`; fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
        try {
          const file = path.join(tmp, src.name); await fetchPart(src, file, 'Downloading the speech program'); const raw = fs.readFileSync(file); fs.rmSync(file);
          // Only plain names are used, so nothing can end up outside of the folder.
          const all = src.name.endsWith('.zip') ? Object.fromEntries(Object.entries(unzipSync(raw)).map(([n, b]) => [path.posix.basename(n.replace(/\\/g, '/')), Buffer.from(b)])) : untar(gunzipSync(raw));
          for (const [name, bytes] of Object.entries(all)) if (name && bytes.length && (/^whisper-cli(\.exe)?$/.test(name) || /\.(dll|so)(\.[\d.]+)?$/.test(name))) fs.writeFileSync(path.join(tmp, name), bytes, { mode: 0o755 });
          fs.writeFileSync(path.join(tmp, '.version'), this.src.version);
          const r = await this.run(this.exe(tmp), ['--version'], AbortSignal.any([signal, AbortSignal.timeout(30000)])).catch((e) => ({ code: -1, text: (e as Error).message })); signal.throwIfAborted();
          if (r.code !== 0) throw new Error(`The speech program does not start on this computer. ${whyNot(r.code, r.text)}`);
          fs.rmSync(this.dir, { recursive: true, force: true }); await move(tmp, this.dir);
        } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
      }
      fs.mkdirSync(this.models, { recursive: true }); if (size(this.model) !== this.src.model.size) await fetchPart(this.src.model, this.model, 'Downloading the speech model');
    } catch (e) { const t = (e as Error).message; error = signal.aborted ? '' : /fetch failed|terminated|aborted|socket|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|ENETUNREACH/i.test(t) ? 'The download was interrupted. Check your internet connection and try again.' : t; }
    this.abort = null; this.set({ what: '', completed: 0, total: 0, error }); return this.get();
  }
  cancel() { this.abort?.abort(); }
  async remove(): Promise<SpeechStatus> {
    if (this.abort || this.running.size) throw new Error('Wait until the speech recognition is finished.');
    fs.rmSync(this.dir, { recursive: true, force: true }); fs.rmSync(this.model, { force: true }); try { fs.rmdirSync(this.models); } catch { /* something of the user is in it, or it is gone */ }
    this.set({ error: '' }); return this.get();
  }

  /** Writes down a recording in WAV, MP3, OGG or FLAC. The language is found by itself. */
  async transcribe(bytes: Uint8Array, name: string, signal?: AbortSignal): Promise<string> {
    if (!this.ready()) throw new Error('The built-in speech recognition is not installed. It is in Settings, Pictures and speech.');
    const ext = HEARD.exec(name)?.[0].toLowerCase(); if (!ext) throw new Error('The built-in speech recognition reads WAV, MP3, OGG and FLAC files.');
    const dir = path.join(this.o.dataDir, 'tmp', randomUUID()); fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, `audio${ext}`); fs.writeFileSync(file, bytes);
    try {
      const threads = String(Math.max(1, Math.min(8, os.availableParallelism() - 2)));
      const limit = AbortSignal.timeout(30 * 60000); const r = await this.run(this.exe(), ['-m', this.model, '-f', file, '-l', 'auto', '-nt', '-np', '-t', threads, '-bs', '1', '-bo', '1'], signal ? AbortSignal.any([signal, limit]) : limit, true);
      signal?.throwIfAborted(); if (limit.aborted) throw new Error('The recording took longer than 30 minutes to write down, so it was stopped.');
      if (r.code !== 0) throw new Error(`The speech recognition failed. ${whyNot(r.code, r.text)}`);
      return r.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(' ').replace(/\s*\[(BLANK_AUDIO|MUSIC|Music)\]\s*/g, ' ').trim();
    } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  }

  /** stdout only holds the words; the program writes its notes to stderr. */
  private run(exe: string, args: string[], signal: AbortSignal, onlyOut = false): Promise<{ code: number | null; text: string }> {
    return new Promise((done, no) => {
      const c = spawn(this.o.launcher ?? exe, this.o.launcher ? [exe, ...args] : args, { cwd: path.dirname(exe), windowsHide: true, detached: !WINDOWS, stdio: ['ignore', 'pipe', 'pipe'], env: { ...safeEnv(), ...(WINDOWS ? {} : { LD_LIBRARY_PATH: [path.dirname(exe), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') }) } }); const { pid } = c; let out = ''; let err = ''; if (pid) this.running.add(pid);
      const stop = () => { if (pid) void killTree(pid); }; if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
      c.stdout.on('data', (d: Buffer) => { out = (out + d.toString('utf8')).slice(-2_000_000); }); c.stderr.on('data', (d: Buffer) => { err = (err + d.toString('utf8')).slice(-20000); });
      const end = () => { if (pid) this.running.delete(pid); signal.removeEventListener('abort', stop); };
      c.on('error', (e) => { end(); no(e); }); c.on('close', (code) => { end(); done({ code, text: onlyOut && code === 0 ? out : `${out}\n${err}` }); });
    });
  }
  async stop() { this.cancel(); await Promise.all([...this.running].map((pid) => killTree(pid))); }
}
