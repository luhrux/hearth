import { spawn } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import type { AppEvent, PicturesStatus, Settings } from '@shared/types';
import { WINDOWS } from '../platform/os';
import { safeEnv } from '../security/redact';
import { killTree } from '../tools/processes';
import { download } from './download';
import type { ImageRequest } from './media';

/** One file from an official address. The checksum is fixed here, so nothing else can ever be installed. */
export interface Part { name: string; url: string; size: number; sha256: string }
type Kind = 'gpu' | 'cpu';
export interface Source { version: string; engines: Partial<Record<Kind, Part>>; models: Part[] }

// stable-diffusion.cpp, MIT license.
const TAG = 'master-1195-f036d77'; const engine = (name: string, size: number, sha256: string): Part => ({ name, size, sha256, url: `https://github.com/leejet/stable-diffusion.cpp/releases/download/${TAG}/${name}` });
// Z-Image-Turbo by Tongyi-MAI with Qwen3 4B to read the description. All of it has the Apache 2.0 license.
const hf = (repo: string, commit: string, file: string, size: number, sha256: string): Part => ({ name: path.posix.basename(file), size, sha256, url: `https://huggingface.co/${repo}/resolve/${commit}/${file}` });
export const source = (platform: NodeJS.Platform = process.platform, arch: string = process.arch): Source => ({
  version: TAG,
  engines: arch !== 'x64' ? {} : platform === 'win32' ? {
    gpu: engine('sd-master-f036d77-bin-win-vulkan-x64.zip', 32496514, '2f5baa151464545569d28b6c930aae47af92354aa0089e988151b1659279cfd2'),
    cpu: engine('sd-master-f036d77-bin-win-cpu-x64.zip', 20468168, '8b6446e99c00d800a109c2d47ef3ffb2b9ac8c9478a219ddef4e67770bc00c23'),
  } : platform === 'linux' ? {
    gpu: engine('sd-master-f036d77-bin-Linux-Ubuntu-26.04-x86_64-vulkan.zip', 50837322, '68418cb70653af6d5e191d34d2b1cc1a3c442653bf35013ad4ef59edd9461f85'),
    cpu: engine('sd-master-f036d77-bin-Linux-Ubuntu-26.04-x86_64.zip', 37628296, '2c8dc4f5484a65fd569d32bc498701abb46653d03d7c0093bcb6d7c1edb5d375'),
  } : {},
  models: [
    hf('Comfy-Org/z_image_turbo', '6fc90a3b1b653e935a0d175e260736de25b84df5', 'split_files/vae/ae.safetensors', 335304388, 'afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38'),
    hf('unsloth/Qwen3-4B-Instruct-2507-GGUF', 'a06e946bb6b655725eafa393f4a9745d460374c9', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf', 2497281120, '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597'),
    hf('leejet/Z-Image-Turbo-GGUF', 'c61c0e422dc8b541b7548cf33a4ef8302b0f8085', 'z_image_turbo-Q4_K.gguf', 3864250304, '14b375ab4f226bc5378f68f37e899ef3c2242b8541e61e2bc1aff40976086fbd'),
  ],
});

const STEPS = 9;
const size = (f: string) => { try { return fs.statSync(f).size; } catch { return -1; } };
const side = (v: unknown) => Math.min(1536, Math.max(256, Math.round((Number(v) || 1024) / 64) * 64));
/** The number of the finished step in a progress line of the program. The same kind of line is also used while files are loaded. */
export const stepOf = (text: string) => { const all = [...text.matchAll(/(\d+)\/(\d+) - +[\d.]+(?:s\/it|it\/s)/g)].filter((m) => Number(m[2]) === STEPS); return all.length ? Number(all.at(-1)![1]) : 0; };

/** Says what is missing when the program does not start. */
export function whyNot(code: number | null, text: string): string {
  // The code of Windows for a missing library.
  if (code === 0xc0000135 || code === 0xc0000135 - 2 ** 32) return 'It needs the Visual C++ runtime, which is free. Install it from Microsoft (https://aka.ms/vs/17/release/vc_redist.x64.exe) and try again.';
  if (/GLIBC(XX)?_[\d.]+' not found/.test(text)) return 'This Linux is too old for it. It needs a system about as new as Ubuntu 26.04.';
  const lib = /error while loading shared libraries: ([\w.+-]+)/.exec(text)?.[1]; if (lib) return `The library ${lib} is missing. Install it with the package manager of your system and try again.${lib.startsWith('libgomp') ? ' On Ubuntu and Debian the package is called libgomp1.' : ''}`;
  return `(${text.trim().split('\n').at(-1)?.slice(0, 200) || `code ${code}`})`;
}
/** A virus scanner can hold new programs for a moment. */
export async function move(from: string, to: string) { for (let i = 0; ; i++) { try { return fs.renameSync(from, to); } catch (e) { if (i >= 20) throw e; await new Promise((r) => setTimeout(r, 250)); } } }

interface Options {
  dataDir: string; settings: () => Settings; emit: (e: AppEvent) => void;
  /** What the computer has: whether a graphics card may be used, and its memory in GB. */
  hardware: () => Promise<{ gpu: boolean; vramGb: number }>;
  free: (dir: string) => number;
  /** Makes room by taking the chat model out of the memory. It is loaded again with the next answer. */
  makeRoom: () => Promise<void>;
  source?: Source;
  /** For tests, whose program is a script for Node. */
  launcher?: string;
}

/** The built-in painter. It is installed on request, runs only while it paints, and needs no server. */
export class Pictures {
  private status: PicturesStatus; private abort: AbortController | null = null; private last: Promise<unknown> = Promise.resolve(); private readonly src: Source; private readonly running = new Set<number>(); private readonly closing = new AbortController(); private waiting = 0;
  constructor(private o: Options) { this.src = o.source ?? source(); this.status = { state: 'missing', what: '', completed: 0, total: 0, size: 0, error: '' }; }
  private get dir() { return path.join(this.o.dataDir, 'runtime', 'pictures'); }
  private get models() { return path.join(this.o.settings().modelsDir, 'pictures'); }
  private exe(dir = this.dir) { return path.join(dir, WINDOWS ? 'sd-cli.exe' : 'sd-cli'); }
  private model(p: Part) { return path.join(this.models, p.name); }

  ready() { return fs.existsSync(this.exe()) && this.src.models.every((p) => size(this.model(p)) === p.size); }
  get(): PicturesStatus {
    const state = this.abort ? 'installing' : !this.src.engines.gpu && !this.src.engines.cpu ? 'unsupported' : this.ready() ? 'ready' : 'missing';
    return { ...this.status, state, size: this.missing().reduce((n, p) => n + p.size, 0) + (fs.existsSync(this.exe()) ? 0 : this.src.engines.gpu?.size ?? 0) };
  }
  private set(p: Partial<PicturesStatus>) { this.status = { ...this.status, ...p }; this.o.emit({ type: 'pictures', status: this.get() }); }
  private missing() { return this.src.models.filter((p) => size(this.model(p)) !== p.size); }

  /** Files that are complete stay when it is cancelled, so the next try goes on from there. */
  async install(): Promise<PicturesStatus> {
    if (this.abort) return this.get(); if (this.get().state === 'unsupported') throw new Error('There is no picture program for this kind of computer yet.');
    this.abort = new AbortController(); const { signal } = this.abort; let error = ''; const models = this.models;
    try {
      const need = this.get().size; const free = this.o.free(models); if (free >= 0 && need + 1e9 > free) throw new Error(`There is not enough space. The download needs ${(need / 1e9).toFixed(1)} GB, but the drive with the models has only ${(free / 1e9).toFixed(1)} GB free.`);
      let before = 0; this.set({ completed: 0, total: need, error: '', what: 'Preparing' });
      const fetchPart = async (p: Part, to: string, what: string) => {
        const part = `${to}.part`;
        try {
          if (await download(p.url, part, signal, (got) => this.set({ what, completed: before + got, total: need }), p.size, true) !== p.sha256) throw new Error(`${p.name} does not match its checksum, so it was not installed.`);
          fs.renameSync(part, to); before += p.size;
        } finally { fs.rmSync(part, { force: true }); }
      };
      // The small program comes first, so nobody downloads the large files when it cannot run here.
      if (!fs.existsSync(this.exe())) await this.installEngine(signal, fetchPart);
      fs.mkdirSync(models, { recursive: true });
      for (const p of this.missing()) await fetchPart(p, path.join(models, p.name), p.size > 3e9 ? 'Downloading the picture model' : p.size > 1e9 ? 'Downloading the model that reads descriptions' : 'Downloading the decoder');
    } catch (e) { const t = (e as Error).message; error = signal.aborted ? '' : /fetch failed|terminated|aborted|socket|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|ENETUNREACH/i.test(t) ? 'The download was interrupted. Check your internet connection and try again.' : t; }
    this.abort = null; this.set({ what: '', completed: 0, total: 0, error }); return this.get();
  }
  private async installEngine(signal: AbortSignal, fetchPart: (p: Part, to: string, what: string) => Promise<void>) {
    const tmp = `${this.dir}.new`; const { gpu } = await this.o.hardware(); let reason = '';
    for (const kind of gpu ? ['gpu', 'cpu'] as const : ['cpu'] as const) {
      const p = this.src.engines[kind]; if (!p) continue;
      fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
      try {
        const zip = path.join(tmp, 'program.zip'); await fetchPart(p, zip, 'Downloading the picture program');
        // Only the plain names are used, so a file can never end up outside of the folder.
        for (const [name, bytes] of Object.entries(unzipSync(fs.readFileSync(zip)))) if (bytes.length) fs.writeFileSync(path.join(tmp, path.basename(name.replace(/\\/g, '/'))), bytes, { mode: 0o755 });
        fs.rmSync(zip, { force: true }); fs.writeFileSync(path.join(tmp, '.version'), `${this.src.version} ${kind}`); reason = await this.tryEngine(tmp, signal);
        if (!reason) { fs.rmSync(this.dir, { recursive: true, force: true }); await move(tmp, this.dir); return; }
      } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    }
    throw new Error(`The picture program does not start on this computer. ${reason}`.trim());
  }
  private async tryEngine(dir: string, signal: AbortSignal): Promise<string> {
    if (!fs.existsSync(this.exe(dir))) return 'The download does not contain it.';
    const r = await this.run(this.exe(dir), ['--version'], dir, AbortSignal.any([signal, AbortSignal.timeout(30000)])).catch((e) => ({ code: -1, text: (e as Error).message })); signal.throwIfAborted(); return r.code === 0 ? '' : whyNot(r.code, r.text);
  }
  cancel() { this.abort?.abort(); }

  async remove(): Promise<PicturesStatus> {
    if (this.abort || this.waiting) throw new Error('Wait until the picture program is finished.');
    fs.rmSync(this.dir, { recursive: true, force: true }); for (const p of this.src.models) fs.rmSync(this.model(p), { force: true });
    try { fs.rmdirSync(this.models); } catch { /* there is something of the user in it, or it is gone */ }
    this.set({ error: '' }); return this.get();
  }

  /** One picture after the other, because two would not fit into the memory. */
  make(q: ImageRequest, signal?: AbortSignal, progress?: (text: string) => void): Promise<Buffer> {
    this.waiting++; const all = signal ? AbortSignal.any([signal, this.closing.signal]) : this.closing.signal;
    const mine = this.last.then(() => this.paint(q, all, progress)).finally(() => { this.waiting--; }); this.last = mine.catch(() => undefined); return mine;
  }
  private async paint(q: ImageRequest, signal: AbortSignal, progress: (text: string) => void = () => undefined): Promise<Buffer> {
    signal.throwIfAborted(); if (!this.ready()) throw new Error('The picture generator is not installed. It is in Settings, Pictures and speech.');
    const { gpu, vramGb } = await this.o.hardware(); const cpu = !gpu || this.engineKind() === 'cpu'; const dir = path.join(this.o.dataDir, 'tmp', randomUUID()); fs.mkdirSync(dir, { recursive: true });
    try {
      progress('Making room in the memory\n'); await this.o.makeRoom().catch(() => undefined); signal.throwIfAborted();
      // The description goes through a file: it can be long, and it can never be mistaken for an option.
      const text = (t: string) => t.replace(/<[^<>]*>/g, ' ').slice(0, 4000); const out = path.join(dir, 'picture.png'); fs.writeFileSync(path.join(dir, 'prompt.txt'), text(q.avoid ? `${q.prompt}. Without ${q.avoid}.` : q.prompt));
      const [decoder, reader, painter] = this.src.models.map((p) => this.model(p));
      const args = ['--diffusion-model', painter, '--llm', reader, '--vae', decoder, '--prompt-file', path.join(dir, 'prompt.txt'), '-o', out, '-W', String(side(q.width)), '-H', String(side(q.height)), '--steps', String(STEPS), '--cfg-scale', '1', '--sampling-method', 'euler', '--seed', String(randomInt(1, 2 ** 31 - 1)), '--disable-image-metadata',
        ...(cpu ? ['--backend', 'cpu'] : ['--offload-to-cpu']), ...(!cpu && vramGb > 0 && vramGb < 10 ? ['--vae-tiling'] : [])];
      progress('Loading the picture model\n'); let shown = 0; const limit = AbortSignal.timeout(60 * 60000);
      const r = await this.run(this.exe(), args, dir, AbortSignal.any([signal, limit]), (all) => { const n = stepOf(all); if (n > shown) { shown = n; progress(n === STEPS ? 'Finishing the picture\n' : `Painting, step ${n} of ${STEPS}\n`); } }); signal.throwIfAborted();
      if (limit.aborted) throw new Error('The picture took longer than an hour, so it was stopped.');
      if (r.code !== 0 || !fs.existsSync(out)) { const why = r.text.replace(/\x1b\[[\d;]*[A-Za-z]/g, '').split(/[\r\n]+/).filter((l) => /error|fail|memory/i.test(l)).slice(-3).join(' ').slice(0, 400); throw new Error(/out of memory|OutOfDeviceMemory|failed to alloc/i.test(r.text) ? 'There was not enough memory for this picture. Try a smaller one, or close other programs that use the graphics card.' : `The picture program stopped with an error. ${why || `Code ${r.code}`}`); }
      return fs.readFileSync(out);
    } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  }
  private engineKind(): Kind { try { return fs.readFileSync(path.join(this.dir, '.version'), 'utf8').endsWith('cpu') ? 'cpu' : 'gpu'; } catch { return 'gpu'; } }

  private run(exe: string, args: string[], cwd: string, signal: AbortSignal, seen?: (text: string) => void): Promise<{ code: number | null; text: string }> {
    return new Promise((done, no) => {
      const c = spawn(this.o.launcher ?? exe, this.o.launcher ? [exe, ...args] : args, { cwd, windowsHide: true, detached: !WINDOWS, stdio: ['ignore', 'pipe', 'pipe'], env: safeEnv() }); const { pid } = c; let text = ''; if (pid) this.running.add(pid);
      const stop = () => { if (pid) void killTree(pid); }; if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
      for (const s of [c.stdout, c.stderr]) s.on('data', (d: Buffer) => { text = (text + d.toString('utf8')).slice(-20000); seen?.(text); });
      const end = () => { if (pid) this.running.delete(pid); signal.removeEventListener('abort', stop); };
      c.on('error', (e) => { end(); no(e); }); c.on('close', (code) => { end(); done({ code, text }); });
    });
  }
  async stop() { this.cancel(); this.closing.abort(); await Promise.all([...this.running].map((pid) => killTree(pid))); await this.last; }
}
