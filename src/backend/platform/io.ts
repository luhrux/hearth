import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

/** Everything the detection asks the operating system for. Tests replace it with recordings of other computers. */
export interface Io {
  platform: NodeJS.Platform; arch: string; release: string; osVersion: string;
  cpus(): { model: string }[]; totalmem(): number; freemem(): number;
  run(file: string, args: string[], timeoutMs?: number): Promise<string>;
  read(file: string): string; list(dir: string): string[]; exists(file: string): boolean;
  space(dir: string): { total: number; free: number } | null;
}
export const realIo: Io = {
  platform: process.platform, arch: process.arch, release: os.release(), osVersion: os.version(),
  cpus: () => os.cpus(), totalmem: () => os.totalmem(), freemem: () => os.freemem(),
  // A missing tool is normal, for example nvidia-smi on a computer without an NVIDIA card, so failures become empty text.
  run: (file, args, timeoutMs = 6000) => new Promise((done) => { execFile(file, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 4e6 }, (e, out) => done(e ? '' : String(out))); }),
  read: (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } },
  list: (d) => { try { return fs.readdirSync(d); } catch { return []; } },
  exists: (f) => fs.existsSync(f),
  space: (d) => { try { const s = fs.statfsSync(d); return { total: s.blocks * s.bsize, free: s.bavail * s.bsize }; } catch { return null; } },
};
export const json = <T>(text: string, fallback: T): T => { try { return JSON.parse(text) as T; } catch { return fallback; } };
/** PowerShell returns a single object instead of a list when there is only one. */
export const asList = <T>(x: T | T[] | null | undefined): T[] => (x === null || x === undefined ? [] : Array.isArray(x) ? x : [x]);
