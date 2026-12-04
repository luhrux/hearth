import fs from 'node:fs';
import path from 'node:path';
import type { AppEvent, UpdateStatus, UpdateWay } from '@shared/types';
import { download, sha256 } from './download';

const REPO = 'luhrux/hearth';
const FEED = `https://api.github.com/repos/${REPO}/releases?per_page=20`;
const FILES = `https://github.com/${REPO}/releases/download/`;
const PAGE = `https://github.com/${REPO}/releases`;

const parts = (v: string) => /^v?(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/.exec(v)?.slice(1).map(Number);
export function isNewer(a: string, b: string): boolean { const x = parts(a); const y = parts(b); if (!x || !y) return false; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; }

/** The file of a release that replaces this copy of Hearth. */
export const fileFor = (way: UpdateWay, version: string, arch: string) => (way === 'installer' ? `Hearth-Setup-${version}.exe` : way === 'appimage' ? `Hearth-${version}-linux-${arch === 'arm64' ? 'arm64' : 'x86_64'}.AppImage` : '');

interface Asset { name: string; size: number; url: string; sha256: string }
interface Found { version: string; notes: string; asset: Asset | null }

/**
 * Finds, downloads and checks new versions of Hearth. The request says nothing about the user, only that some copy of Hearth asks.
 * Nothing is downloaded or installed until the user clicks.
 */
export class Updates {
  private status: UpdateStatus; private found: Found | null = null; private abort: AbortController | null = null; private checking: Promise<UpdateStatus> | null = null;
  private readonly dir: string;
  constructor(private o: { version: string; way: UpdateWay; dataDir: string; emit: (e: AppEvent) => void; arch?: string }) {
    this.dir = path.join(o.dataDir, 'updates'); this.status = { state: 'idle', current: o.version, version: '', notes: '', page: PAGE, way: o.way, completed: 0, total: 0, error: '', checkedAt: 0 };
  }
  get() { return this.status; }
  private set(p: Partial<UpdateStatus>) { this.status = { ...this.status, ...p }; this.o.emit({ type: 'update', status: this.status }); return this.status; }

  check(): Promise<UpdateStatus> {
    if (this.abort || this.status.state === 'ready') return Promise.resolve(this.status);
    return (this.checking ??= this.look().finally(() => { this.checking = null; }));
  }
  private async look(): Promise<UpdateStatus> {
    this.set({ state: 'checking', error: '' });
    try {
      const r = await fetch(FEED, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Hearth' }, signal: AbortSignal.timeout(20000) });
      if (r.status === 403 || r.status === 429) throw new Error('GitHub gets too many requests from your network right now. Try again in an hour.'); if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
      this.found = pick(await r.json(), this.o.version, this.o.way, this.o.arch ?? process.arch); this.clean();
      return this.set(this.found ? { state: 'available', version: this.found.version, notes: this.found.notes, page: `${PAGE}/tag/v${this.found.version}`, way: this.found.asset ? this.o.way : 'manual', total: this.found.asset?.size ?? 0, completed: 0, checkedAt: Date.now() } : { state: 'current', version: '', notes: '', page: PAGE, way: this.o.way, checkedAt: Date.now() });
    } catch (e) { const t = (e as Error).message; return this.set({ state: 'error', error: /fetch failed|timeout|aborted/i.test(t) ? 'GitHub cannot be reached. Check your internet connection.' : t }); }
  }
  /** Removes what earlier updates left behind. */
  private clean() { try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch { /* an installer may still be open */ } }

  async download(): Promise<UpdateStatus> {
    const a = this.found?.asset; if (!a || this.abort) return this.status; const abort = (this.abort = new AbortController()); const file = path.join(this.dir, a.name);
    this.set({ state: 'downloading', completed: 0, total: a.size, error: '' });
    try {
      fs.mkdirSync(this.dir, { recursive: true }); const sum = await download(a.url, `${file}.part`, abort.signal, (completed) => this.set({ completed }), a.size);
      if (sum !== a.sha256) throw new Error('The download does not match the published checksum, so it was thrown away.');
      fs.renameSync(`${file}.part`, file); return this.set({ state: 'ready', completed: a.size });
    } catch (e) { this.clean(); return this.set({ state: 'available', completed: 0, error: abort.signal.aborted ? '' : /fetch failed|terminated/i.test((e as Error).message) ? 'The download was interrupted. Try again.' : (e as Error).message }); } finally { this.abort = null; }
  }
  cancel() { this.abort?.abort(); }

  /** The finished download. It is checked once more, because it may have been lying there for a while. */
  async ready(): Promise<string> {
    const a = this.found?.asset; if (this.status.state !== 'ready' || !a) throw new Error('There is no finished download.'); const file = path.join(this.dir, a.name); let ok = false;
    try { ok = (await sha256(file)) === a.sha256; } catch { /* it is gone */ }
    if (!ok) { this.clean(); const error = 'The downloaded file was changed or removed. Download it again.'; this.set({ state: 'available', completed: 0, error }); throw new Error(error); }
    return file;
  }
}

/** The newest release above the running version. Only files with a published checksum and an address of this project count. */
export function pick(releases: unknown, current: string, way: UpdateWay, arch: string): Found | null {
  let best: Found | null = null;
  for (const r of Array.isArray(releases) ? releases : []) {
    const version = String(r?.tag_name ?? '').replace(/^v/, ''); if (r?.draft || !isNewer(version, best?.version ?? current)) continue;
    const name = fileFor(way, version, arch); const a = name ? (Array.isArray(r.assets) ? r.assets : []).find((x: any) => x?.name === name) : undefined; const sum = /^sha256:([0-9a-f]{64})$/i.exec(String(a?.digest ?? ''))?.[1].toLowerCase();
    const good = a && sum && a.state !== 'starter' && Number(a.size) > 0 && a.browser_download_url === `${FILES}v${version}/${name}`;
    best = { version, notes: String(r.body ?? '').slice(0, 20000), asset: good ? { name, size: Number(a.size), url: a.browser_download_url, sha256: sum } : null };
  }
  return best;
}
