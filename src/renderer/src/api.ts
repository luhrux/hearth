import type { Api } from '../../backend/engine';
import type { Bridge } from '../../preload/index';
import type { WebBridge } from './web';

declare global { interface Window { hearth: Bridge } }
/** Typed access to the engine: every call travels over the one checked channel of the preload script. */
export const api = new Proxy({}, { get: (_t, name: string) => (...args: unknown[]) => window.hearth.call(name, args) }) as Api;
export const native = window.hearth;
/** True in a browser on a phone or another computer, false in the desktop window. */
export const REMOTE = 'remote' in native;
export const web = REMOTE ? (native as WebBridge) : null;
/** Paths of dropped, pasted or chosen files on the PC. From a phone, the files are sent to the PC first. */
export const filesOf = async (files: File[]): Promise<string[]> => (web ? (files.length ? web.upload(files) : []) : files.map((f) => native.pathOf(f)).filter(Boolean));
export const WINDOWS = native.platform === 'win32';
export const LINUX = native.platform === 'linux';
export const SYSTEM = WINDOWS ? 'Windows' : LINUX ? 'Linux' : 'macOS';
export const SHELL = WINDOWS ? 'PowerShell' : 'Bash';

export const bytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`);
export const gib = (n: number) => `${(n / 1073741824).toFixed(1)} GB`;
export const tokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
export const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
export function ago(t: number) {
  const m = Math.floor((Date.now() - t) / 60000);
  return m < 1 ? 'now' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : m < 10080 ? `${Math.floor(m / 1440)} d` : new Date(t).toLocaleDateString();
}
/** "10 min ago", "just now" or a date. */
export const since = (t: number) => { const a = ago(t); return a === 'now' ? 'just now' : /^\d+ (min|h|d)$/.test(a) ? `${a} ago` : a; };
