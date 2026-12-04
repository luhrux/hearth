import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createZstdDecompress } from 'node:zlib';
import type { AppEvent, RuntimeStatus, Settings } from '@shared/types';
import { safeEnv } from '../security/redact';
import { killTree } from '../tools/processes';
import { ollamaIn, WINDOWS } from '../platform/os';
import type { OllamaClient } from './ollama';

const RELEASE = 'v0.40.19';
/** The official files this computer needs. Cards from AMD need an extra part. */
export const packages = (arch: string, amd: boolean, platform: NodeJS.Platform = process.platform): [file: string, label: string][] => (platform === 'linux' ? [[`ollama-linux-${arch === 'arm64' ? 'arm64' : 'amd64'}.tar.zst`, 'Ollama'], ...(amd && arch !== 'arm64' ? [['ollama-linux-amd64-rocm.tar.zst', 'the part for AMD graphics cards'] as [string, string]] : [])] : arch === 'arm64' ? [['ollama-windows-arm64.zip', 'Ollama']] : [['ollama-windows-amd64.zip', 'Ollama'], ...(amd ? [['ollama-windows-amd64-rocm.zip', 'the part for AMD graphics cards'] as [string, string]] : [])]);

/** Uses the tar of the system. The Linux files are packed with zstd, which not every tar can read, so that is undone here. */
async function unpack(file: string, dir: string, signal: AbortSignal) {
  const zst = file.endsWith('.zst'); const t = spawn(WINDOWS ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar', ['-xf', zst ? '-' : file, '-C', dir], { windowsHide: true, signal, stdio: [zst ? 'pipe' : 'ignore', 'ignore', 'ignore'] });
  const done = new Promise<void>((x, no) => { t.on('error', no); t.on('close', (c) => (c === 0 ? x() : no(new Error('The download could not be unpacked.')))); });
  await Promise.all([done, zst ? pipeline(fs.createReadStream(file), createZstdDecompress(), t.stdin!, { signal }) : undefined]);
}

/** Starts, stops and installs the private Ollama server. It only listens on this computer. */
export class OllamaRuntime {
  private child: ChildProcess | null = null;
  private status: RuntimeStatus = { state: 'stopped', version: '', error: '', url: '', exe: '' };
  private starting: Promise<RuntimeStatus> | null = null;
  private installing = false;
  constructor(private settings: () => Settings, private client: OllamaClient, private emit: (e: AppEvent) => void, private logFile: string) {}

  private set(p: Partial<RuntimeStatus>) { const s = this.settings(); this.status = { ...this.status, url: s.ollamaUrl, exe: s.ollamaExe, ...p }; this.emit({ type: 'runtime', status: this.status }); return this.status; }
  get() { return this.status; }
  start(): Promise<RuntimeStatus> { return (this.starting ??= this.doStart().finally(() => { this.starting = null; })); }

  private async doStart(): Promise<RuntimeStatus> {
    const running = await this.client.version();
    if (running) return this.set({ state: 'running', version: running, error: '' });
    const s = this.settings();
    if (!fs.existsSync(s.ollamaExe)) return this.set({ state: 'missing', version: '', error: '' });
    this.set({ state: 'starting', error: '' });
    fs.mkdirSync(s.modelsDir, { recursive: true }); fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
    const log = fs.openSync(this.logFile, 'w');
    this.child = spawn(s.ollamaExe, ['serve'], {
      windowsHide: true, detached: !WINDOWS, stdio: ['ignore', log, log],
      env: safeEnv({ OLLAMA_HOST: new URL(s.ollamaUrl).host, OLLAMA_MODELS: s.modelsDir, OLLAMA_FLASH_ATTENTION: '1', OLLAMA_KV_CACHE_TYPE: 'q8_0', OLLAMA_NUM_PARALLEL: '1', OLLAMA_MAX_LOADED_MODELS: '1', OLLAMA_NO_CLOUD: '1', ...(s.integratedGpu ? { OLLAMA_IGPU_ENABLE: '1' } : {}), ...(s.spreadGpus ? { OLLAMA_SCHED_SPREAD: '1' } : {}) }),
    });
    fs.closeSync(log);
    const me = this.child; let gone = false;
    me.on('error', () => { gone = true; });
    me.on('exit', () => { gone = true; if (this.child === me) { this.child = null; this.set({ state: 'stopped' }); } });
    for (let i = 0; i < 120 && !gone; i++) {
      const version = await this.client.version();
      if (version) return this.set({ state: 'running', version });
      await new Promise((r) => setTimeout(r, 500));
    }
    return this.set({ state: 'error', error: `Ollama did not start. Details are in ${this.logFile}` });
  }
  async stop() { const c = this.child; this.child = null; if (c?.pid) await killTree(c.pid); this.set({ state: 'stopped' }); }
  async restart() { await this.stop(); await new Promise((r) => setTimeout(r, 800)); return this.start(); }

  /** Downloads the official standalone build, checks its published checksum and unpacks it. Needs no administrator rights. */
  async install(target: string, signal: AbortSignal, amd = false): Promise<void> {
    if (this.installing) throw new Error('The installation is already running.');
    this.installing = true;
    const say = (status: string, completed = 0, total = 0) => this.emit({ type: 'install', status, completed, total, done: false, error: '' });
    const tmp = `${target}.download`;
    try {
      const base = `https://github.com/ollama/ollama/releases/download/${RELEASE}`;
      say('Checking the official release');
      const sums = await (await this.fetchOk(`${base}/sha256sum.txt`, signal)).text();
      fs.rmSync(tmp, { recursive: true, force: true }); const dir = path.join(tmp, 'files'); fs.mkdirSync(dir, { recursive: true }); let got = 0;
      for (const [name, label] of packages(process.arch, amd)) {
        const want = sums.split('\n').find((l) => l.trim().endsWith(`/${name}`))?.trim().split(/\s+/)[0]?.toLowerCase(); if (!want) throw new Error('The official checksum could not be found.');
        const r = await this.fetchOk(`${base}/${name}`, signal); const total = Number(r.headers.get('content-length')) || 0;
        const zip = path.join(tmp, name); const out = fs.createWriteStream(zip); const hash = createHash('sha256'); got = 0; let last = 0;
        for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
          hash.update(chunk); got += chunk.length;
          if (!out.write(chunk)) await new Promise<void>((x) => out.once('drain', () => x()));
          if (Date.now() - last > 300) { last = Date.now(); say(`Downloading ${label}`, got, total); }
        }
        await new Promise<void>((x, no) => out.end((e?: Error | null) => (e ? no(e) : x())));
        if (hash.digest('hex') !== want) throw new Error('The download does not match the official checksum, so it was not installed.');
        say(`Unpacking ${label}`, got, total);
        await unpack(zip, dir, signal);
        fs.rmSync(zip, { force: true });
      }
      if (!fs.existsSync(ollamaIn(dir))) throw new Error('The download does not contain Ollama.');
      fs.writeFileSync(path.join(dir, '.version'), RELEASE);
      await this.stop();
      // Only ever replace a folder that holds an earlier Ollama, never some other folder the user picked.
      if (fs.existsSync(target)) { if (fs.readdirSync(target).length && !fs.existsSync(ollamaIn(target))) throw new Error(`${target} is not empty and does not hold Ollama.`); fs.rmSync(target, { recursive: true, force: true }); }
      fs.renameSync(dir, target);
      this.emit({ type: 'install', status: 'Installed', completed: got, total: got, done: true, error: '' });
    } catch (e) {
      this.emit({ type: 'install', status: '', completed: 0, total: 0, done: true, error: signal.aborted ? 'Cancelled' : (e as Error).message });
      throw e;
    } finally { this.installing = false; fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  private async fetchOk(url: string, signal: AbortSignal) { const r = await fetch(url, { signal }); if (!r.ok) throw new Error(`The download server answered ${r.status}.`); return r; }
}
