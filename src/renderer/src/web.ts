import type { AppEvent } from '@shared/types';
import type { Bridge } from '../../preload/index';

// The same interface in a browser on a phone or another computer. Instead of the preload script of the desktop window,
// requests travel over one WebSocket to the PC. Everything the desktop does with files of the PC
// (choosing them, showing them in their folder) works differently here or only on the PC itself.

export type LinkState = 'connecting' | 'open' | 'offline';
export interface WebBridge extends Bridge {
  remote: true;
  /** Sends files of this device to the PC and returns where they are kept there. */
  upload: (files: File[], progress?: (done: number, total: number) => void) => Promise<string[]>;
  /** Lets the user choose files on this device. */
  chooseFiles: () => Promise<File[]>;
  onState: (fn: (s: LinkState) => void) => () => void;
  readonly state: LinkState;
  /** Called after the connection came back, so the interface can load what it missed. */
  onReconnect: (fn: () => void) => () => void;
  logout: () => Promise<void>;
  device: string;
}
interface Pending { method: string; args: unknown[]; resolve: (v: unknown) => void; reject: (e: Error) => void }

const ONLY_PC = 'This works only on the PC itself.';
const toLogin = () => location.replace('/login');

class Link {
  private ws: WebSocket | null = null; private pending = new Map<string, Pending>(); private n = 0; private prefix = crypto.randomUUID().slice(0, 8);
  private events = new Set<(e: AppEvent) => void>(); private states = new Set<(s: LinkState) => void>(); private reconnects = new Set<() => void>();
  private tries = 0; private timer = 0; private boot = ''; private everOpen = false; state: LinkState = 'connecting';

  constructor() {
    this.connect();
    // Phones stop connections in the background. When the page is seen again, it connects at once.
    const now = () => { if (this.state !== 'open') { clearTimeout(this.timer); this.tries = 0; this.connect(); } };
    window.addEventListener('online', now); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') now(); }); window.addEventListener('pageshow', now);
  }
  private set(s: LinkState) { if (this.state !== s) { this.state = s; this.states.forEach((f) => f(s)); } }
  private connect() {
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) return;
    this.set(this.everOpen ? 'offline' : 'connecting');
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`); this.ws = ws;
    ws.onmessage = (m) => {
      let x: { id?: string; value?: unknown; error?: string; event?: AppEvent; hello?: { version: string; boot?: string } }; try { x = JSON.parse(String(m.data)); } catch { return; }
      if (x.hello) return this.opened(x.hello.boot ?? '');
      if (x.event) { this.events.forEach((f) => f(x.event!)); return; }
      const p = x.id ? this.pending.get(x.id) : undefined; if (!p) return; this.pending.delete(x.id!);
      if (x.error !== undefined) p.reject(new Error(x.error)); else p.resolve(x.value ?? undefined);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return; this.ws = null;
      if (e.code === 4401) { this.rejectAll('You were signed out.'); toLogin(); return; }
      this.set('offline');
      // Signed out or the session ended while the phone was away: the server refuses the connection before it opens.
      if (!this.everOpen || this.tries > 2) void fetch('/api/me', { credentials: 'same-origin' }).then((r) => { if (r.status === 401) toLogin(); }).catch(() => undefined);
      const delay = Math.min(15000, 1000 * 2 ** this.tries++); this.timer = window.setTimeout(() => this.connect(), delay);
    };
  }
  private opened(boot: string) {
    const restarted = this.boot && boot && boot !== this.boot; this.boot = boot; this.tries = 0;
    // Hearth on the PC started again: it no longer knows what was asked before, so a request is not repeated in case it was already carried out.
    if (restarted) this.rejectAll('Hearth on your PC was restarted. Check whether your last action was carried out.');
    else for (const [id, p] of this.pending) this.ws?.send(JSON.stringify({ id, method: p.method, args: p.args }));
    const again = this.everOpen; this.everOpen = true; this.set('open'); if (again) this.reconnects.forEach((f) => f());
  }
  private rejectAll(text: string) { for (const p of this.pending.values()) p.reject(new Error(text)); this.pending.clear(); }
  call(method: string, args: unknown[]) {
    const id = `${this.prefix}-${++this.n}`;
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { method, args, resolve, reject });
      if (this.state === 'open') this.ws?.send(JSON.stringify({ id, method, args }));
    });
  }
  onEvent(fn: (e: AppEvent) => void) { this.events.add(fn); return () => { this.events.delete(fn); }; }
  onState(fn: (s: LinkState) => void) { this.states.add(fn); return () => { this.states.delete(fn); }; }
  onReconnect(fn: () => void) { this.reconnects.add(fn); return () => { this.reconnects.delete(fn); }; }
}

const post = (url: string, body?: BodyInit, type = 'application/json') => fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': type, 'x-hearth': '1' }, body });
/** Lets the user choose files on this device. Resolves with nothing when the choice is cancelled. */
function choose(accept = '', multiple = true): Promise<File[]> {
  return new Promise((done) => {
    const i = document.createElement('input'); i.type = 'file'; i.multiple = multiple; if (accept) i.accept = accept; i.style.display = 'none';
    i.addEventListener('change', () => { done([...(i.files ?? [])]); i.remove(); }); i.addEventListener('cancel', () => { done([]); i.remove(); });
    document.body.append(i); i.click();
  });
}

/** Signs in is checked first: without a session the browser goes to the sign-in page. */
export async function webBridge(): Promise<WebBridge> {
  const r = await fetch('/api/me', { credentials: 'same-origin' }); if (r.status === 401) { toLogin(); await new Promise(() => undefined); }
  if (!r.ok) throw new Error('Hearth cannot be reached.');
  const me = (await r.json()) as { device: string; version: string; platform: NodeJS.Platform };
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  const link = new Link();
  const upload: WebBridge['upload'] = async (files, progress) => {
    const out: string[] = [];
    for (const [i, f] of files.entries()) {
      progress?.(i, files.length);
      const res = await post(`/api/upload?name=${encodeURIComponent(f.name)}`, f, 'application/octet-stream');
      const j = (await res.json().catch(() => ({}))) as { path?: string; error?: string }; if (res.status === 401) toLogin();
      if (!res.ok || !j.path) throw new Error(j.error || `${f.name} could not be sent to your PC.`); out.push(j.path);
    }
    progress?.(files.length, files.length); return out;
  };
  return {
    remote: true, device: me.device, platform: me.platform, get state() { return link.state; },
    call: (name, args) => link.call(name, args) as Promise<any>,
    onEvent: (fn) => link.onEvent(fn), onState: (fn) => link.onState(fn), onReconnect: (fn) => link.onReconnect(fn),
    upload, chooseFiles: () => choose(),
    pickFolder: async (title) => { const p = window.prompt(`${title}\n\nType the full path of a folder on your PC.`); return p?.trim() || null; },
    pickFiles: async () => upload(await choose()),
    pathOf: () => '',
    showPath: async () => { throw new Error(ONLY_PC); },
    openFolder: async () => { throw new Error(ONLY_PC); },
    openLink: async (u) => { if (/^https?:\/\//.test(u)) window.open(u, '_blank', 'noopener,noreferrer'); },
    setChrome: async (_symbol, bg) => { document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', bg)); },
    saveText: async (name, text) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); return name; },
    openText: async (_kind, ext, large = false) => { const [f] = await choose(`.${ext}`, false); if (!f) return null; if (f.size > (large ? 300 : 2) * 1048576) throw new Error('This file is too large.'); return f.text(); },
    pickAsset: async () => { throw new Error(ONLY_PC); },
    copy: async (t) => {
      try { await navigator.clipboard.writeText(t); } catch {
        const x = document.createElement('textarea'); x.value = t; x.setAttribute('readonly', ''); x.style.position = 'fixed'; x.style.opacity = '0'; document.body.append(x); x.select(); document.execCommand('copy'); x.remove();
      }
    },
    installUpdate: async () => { throw new Error(ONLY_PC); },
    info: async () => ({ version: me.version, electron: '', dataDir: '' }),
    logout: async () => { await post('/api/logout').catch(() => undefined); toLogin(); },
  };
}
