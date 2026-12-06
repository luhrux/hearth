import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { AppEvent, RemoteAddress, RemoteStatus, TailscaleState } from '@shared/types';
import { isInside } from '../security/paths';
import { checkPassword, deviceName, expired, hashPassword, Limiter, newSession, tokenHash, weakPassword, type StoredSession } from './auth';
import { makeCert, sound, type Cert } from './cert';
import { LOGIN_HTML, LOGIN_JS, MANIFEST, OFFLINE_HTML, SERVICE_WORKER, webIndex } from './pages';
import { check } from './policy';
import { Tailscale } from './tailscale';

// Remote access: the same app in a browser on a phone, a tablet or another computer.
// Two listeners, both off until the user turns remote access on and set a password:
// - one on 127.0.0.1 only, without encryption. Tailscale Funnel forwards the public https address to it.
// - one on the home network, with a certificate Hearth made itself, that answers devices in private address ranges only.
// Every request needs the session cookie, except the sign-in page and what an installed app needs to start.

export interface RemoteConfig { enabled: boolean; lan: boolean; funnel: boolean; port: number; passwordHash: string; sessions: StoredSession[] }
const DEFAULTS: RemoteConfig = { enabled: false, lan: false, funnel: false, port: 7457, passwordHash: '', sessions: [] };
export const MAX_UPLOAD = 100 * 1048576;
const COOKIE = 'hearth';
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.json': 'application/json', '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.wasm': 'application/wasm' };

export interface RemoteOptions {
  dataDir: string;
  /** The folder of the built interface. */
  webRoot: () => string | null;
  call: (method: string, args: unknown[]) => Promise<unknown>;
  on: (fn: (e: AppEvent) => void) => () => void;
  emit: (e: AppEvent) => void;
  version: string;
  /** Files that messages still use, so uploads that were sent are never removed. */
  attached: () => Set<string>;
  tailscale?: Tailscale;
  /** Addresses of this PC in the home network. */
  addresses?: () => string[];
  /** Where the home network listener listens. Tests use 127.0.0.1, so the firewall of the system never asks. */
  lanHost?: string;
}

/** 10.x, 172.16-31.x, 192.168.x, 127.x, 169.254.x, 100.64-127.x (Tailscale), and the same for IPv6. */
export function privateAddress(a: string | undefined): boolean {
  if (!a) return false; const v4 = a.replace(/^::ffff:/i, '');
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(v4);
  if (m) { const [x, y] = [Number(m[1]), Number(m[2])]; return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254) || (x === 100 && y >= 64 && y <= 127); }
  const l = a.toLowerCase(); return l === '::1' || /^f[cd][0-9a-f]{2}:/.test(l) || /^fe[89ab][0-9a-f]:/.test(l);
}
/** Only addresses and Tailscale names: a page on another domain that resolves to this PC is turned away. */
export const goodHost = (h: string | undefined) => !!h && h.length < 300 && /^(\[[0-9a-f:.]+\]|\d{1,3}(\.\d{1,3}){3}|localhost|[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net)(:\d{1,5})?$/i.test(h);
export function homeAddresses(): string[] {
  return Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal && privateAddress(i.address)).map((i) => i!.address);
}
const cookies = (h: string | undefined) => Object.fromEntries((h ?? '').split(';').map((p) => p.trim().split('=')).filter((p) => p.length === 2 && p[0]).map(([k, v]) => [k, decodeURIComponent(v)]));
const safeName = (n: string) => (path.basename(String(n || 'file')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/^\.+/, '').trim().slice(0, 120) || 'file');

interface Client { session: string; alive: boolean }
type Kind = 'local' | 'lan';

export class Remote {
  private cfg: RemoteConfig; private file: string; private dir: string;
  private servers: { local: http.Server | null; lan: https.Server | null } = { local: null, lan: null }; private running = '';
  private wss = new WebSocketServer({ noServer: true, maxPayload: 150 * 1048576, perMessageDeflate: false });
  private clients = new Map<WebSocket, Client>();
  /** Answers of each device by request id, so a request that is sent again after a lost connection does not run twice. */
  private answers = new Map<string, Map<string, { at: number; reply: Promise<string> }>>();
  private limiter = new Limiter(); private hits = new Map<string, { n: number; since: number }>();
  private error = ''; private funnelError = ''; private funnelLink = ''; private funnelOn = false; private cert: Cert | null = null;
  private ts: Tailscale; private tsCache: { at: number; state: Promise<TailscaleState> } | null = null;
  private stopListening: () => void; private boot = randomUUID(); private pinger: NodeJS.Timeout; private saved = 0; private applying: Promise<void> = Promise.resolve();

  constructor(private o: RemoteOptions) {
    this.dir = path.join(o.dataDir, 'remote'); this.file = path.join(o.dataDir, 'remote.json'); this.cfg = this.load(); this.ts = o.tailscale ?? new Tailscale();
    this.stopListening = o.on((e) => this.broadcast(e));
    this.pinger = setInterval(() => this.ping(), 25000); this.pinger.unref?.();
  }
  private load(): RemoteConfig {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); const port = Number(j.port);
      return { enabled: j.enabled === true, lan: j.lan === true, funnel: j.funnel === true, port: Number.isInteger(port) && port >= 1024 && port < 65535 ? port : DEFAULTS.port, passwordHash: typeof j.passwordHash === 'string' ? j.passwordHash : '', sessions: Array.isArray(j.sessions) ? j.sessions.filter((s: StoredSession) => s && typeof s.hash === 'string' && !expired(s)) : [] };
    } catch { return { ...DEFAULTS, sessions: [] }; }
  }
  private save() {
    this.saved = Date.now(); fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(this.cfg, null, 1), { mode: 0o600 }); fs.renameSync(tmp, this.file);
  }
  get config(): Readonly<RemoteConfig> { return this.cfg; }
  get localPort() { return this.cfg.port + 1; }
  /** The address Funnel forwards to. Only for tests and the diagnosis. */
  get localUrl() { return `http://127.0.0.1:${this.localPort}`; }

  // ---- Settings of the desktop -------------------------------------------------------------

  async setPassword(password: string) {
    const weak = weakPassword(password); if (weak) throw new Error(weak);
    this.cfg.passwordHash = await hashPassword(password); this.revokeAll(); this.save(); this.o.emit({ type: 'remote' });
  }
  async update(p: { enabled?: boolean; lan?: boolean; funnel?: boolean; port?: number }) {
    if (p.enabled === true && !this.cfg.passwordHash) throw new Error('Set a password first.');
    if (p.port !== undefined && (!Number.isInteger(p.port) || p.port < 1024 || p.port > 65534)) throw new Error('Choose a port between 1024 and 65534.');
    for (const k of ['enabled', 'lan', 'funnel'] as const) if (typeof p[k] === 'boolean') this.cfg[k] = p[k]!;
    if (p.port !== undefined) this.cfg.port = p.port;
    this.save(); await this.apply();
  }
  revoke(id: string) {
    this.cfg.sessions = this.cfg.sessions.filter((s) => s.id !== id); this.drop(id); this.save(); this.o.emit({ type: 'remote' });
  }
  private revokeAll() { for (const s of this.cfg.sessions) this.drop(s.id); this.cfg.sessions = []; }
  private drop(session: string) { for (const [ws, c] of this.clients) if (c.session === session) ws.close(4401, 'Signed out'); this.answers.delete(session); }

  /** Starts or stops the listeners and Funnel, so they match the settings. Calls never overlap. */
  apply(): Promise<void> { return (this.applying = this.applying.then(() => this.reconcile(), () => this.reconcile())); }
  private async reconcile() {
    const on = this.cfg.enabled && !!this.cfg.passwordHash; const want = on ? `${this.cfg.port}/${this.cfg.lan}` : '';
    if (want !== this.running) {
      await this.close(); this.error = '';
      if (on) {
        try {
          this.cleanUploads();
          this.servers.local = await this.listen(http.createServer((q, r) => void this.handle(q, r, 'local')), '127.0.0.1', this.localPort, 'local');
          if (this.cfg.lan) { const cert = this.ensureCert(); this.servers.lan = await this.listen(https.createServer({ key: cert.key, cert: cert.cert }, (q, r) => void this.handle(q, r, 'lan')), this.o.lanHost ?? '0.0.0.0', this.cfg.port, 'lan'); }
          this.running = want;
        } catch (e) { this.error = (e as Error).message; await this.close(); }
      }
    }
    const funnel = on && this.cfg.funnel && !this.error;
    if (funnel || this.funnelOn) {
      const r = await this.ts.funnel(funnel, this.localPort); this.funnelError = r.error; this.funnelLink = r.link; this.funnelOn = funnel && !r.error; this.tsCache = null;
    } else { this.funnelError = ''; this.funnelLink = ''; }
    this.o.emit({ type: 'remote' });
  }
  private listen<T extends http.Server>(server: T, host: string, port: number, kind: Kind): Promise<T> {
    server.on('upgrade', (q, socket, head) => this.upgrade(q, socket, head, kind)); server.headersTimeout = 20000; server.requestTimeout = 0; server.keepAliveTimeout = 65000;
    return new Promise((done, fail) => {
      server.once('error', (e: NodeJS.ErrnoException) => fail(new Error(e.code === 'EADDRINUSE' ? `Port ${port} is used by another program. Choose another port.` : e.code === 'EACCES' ? `Hearth may not use port ${port}. Choose another port.` : e.message)));
      server.listen(port, host, () => done(server));
    });
  }
  private async close() {
    for (const ws of this.clients.keys()) ws.terminate(); this.clients.clear(); this.running = '';
    await Promise.all(Object.values(this.servers).map((s) => s && new Promise<void>((r) => { s.close(() => r()); s.closeAllConnections(); })));
    this.servers = { local: null, lan: null };
  }
  /** When Hearth quits: nothing is left listening, and Funnel does not point to a port that another program could take. */
  async stop() {
    clearInterval(this.pinger); this.stopListening(); await this.applying.catch(() => undefined);
    if (this.funnelOn) await Promise.race([this.ts.funnel(false, this.localPort), new Promise((r) => setTimeout(r, 8000))]).catch(() => undefined);
    this.funnelOn = false; await this.close(); this.wss.close();
  }

  private ensureCert(): Cert {
    const names = [...new Set(['localhost', '127.0.0.1', ...(this.o.addresses ?? homeAddresses)()])]; const f = path.join(this.dir, 'cert.json');
    try { const c = JSON.parse(fs.readFileSync(f, 'utf8')) as Cert; if (sound(c) && names.every((n) => c.names.includes(n)) && c.notAfter > Date.now() + 30 * 86400000) return (this.cert = c); } catch { /* made below */ }
    const old = this.cert?.names ?? []; this.cert = makeCert([...new Set([...names, ...old])].slice(0, 24));
    fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(this.cert), { mode: 0o600 }); return this.cert;
  }
  /** Removes uploads that were never sent with a message, a day after they arrived. */
  private cleanUploads() {
    const root = path.join(this.o.dataDir, 'uploads'); if (!fs.existsSync(root)) return; let used: Set<string> | null = null;
    for (const s of fs.readdirSync(root)) for (const u of (() => { try { return fs.readdirSync(path.join(root, s)); } catch { return []; } })()) {
      const d = path.join(root, s, u); try {
        if (Date.now() - fs.statSync(d).mtimeMs < 86400000) continue; used ??= this.o.attached();
        if (!fs.readdirSync(d).some((f) => used!.has(path.join(d, f)))) fs.rmSync(d, { recursive: true, force: true });
      } catch { /* in use */ }
    }
  }

  async status(): Promise<RemoteStatus> {
    const now = Date.now(); if (!this.tsCache || now - this.tsCache.at > 5000) this.tsCache = { at: now, state: this.ts.state(this.localPort).catch((e) => ({ installed: false, running: false, signedIn: false, name: '', ips: [], funnelAllowed: null, funnelOn: false, otherOn443: '', error: (e as Error).message })) };
    const tailscale = await this.tsCache.state; const up = !!this.running; const addresses: RemoteAddress[] = [];
    if (up && tailscale.funnelOn && tailscale.name) addresses.push({ kind: 'internet', url: `https://${tailscale.name}/`, note: 'From anywhere, in any browser.' });
    if (up && this.cfg.lan) for (const a of (this.o.addresses ?? homeAddresses)().filter((x) => !x.startsWith('100.'))) addresses.push({ kind: 'home', url: `https://${a}:${this.cfg.port}/`, note: 'In your home network. The browser warns once, because the certificate is made by Hearth.' });
    if (up) addresses.push({ kind: 'pc', url: `${this.localUrl}/`, note: 'Only on this PC, to try it.' });
    const online = new Set([...this.clients.values()].map((c) => c.session));
    return {
      enabled: this.cfg.enabled, lan: this.cfg.lan, funnel: this.cfg.funnel, port: this.cfg.port, hasPassword: !!this.cfg.passwordHash, running: up, error: this.error, funnelError: this.funnelError, funnelLink: this.funnelLink,
      addresses, fingerprint: this.cfg.lan && this.cert ? this.cert.fingerprint : '', tailscale,
      devices: this.cfg.sessions.filter((s) => !expired(s)).map(({ hash: _h, ...s }) => ({ ...s, online: online.has(s.id) })).sort((a, b) => b.lastSeen - a.lastSeen),
    };
  }
  /** Tries each way in, as a phone would, and says what works. */
  async diagnose(): Promise<{ name: string; ok: boolean; detail: string }[]> {
    const out: { name: string; ok: boolean; detail: string }[] = []; const st = await this.status();
    out.push({ name: 'Password', ok: st.hasPassword, detail: st.hasPassword ? 'A password is set.' : 'Set a password first.' });
    out.push({ name: 'Remote access', ok: st.running, detail: st.running ? 'Hearth listens for other devices.' : this.error || 'It is turned off.' });
    if (!st.running) return out;
    const health = (url: string, ca?: string) => new Promise<string>((done) => {
      const u = new URL(url); const mod = u.protocol === 'https:' ? https : http;
      const q = mod.get({ host: u.hostname, port: u.port, path: '/api/health', ca, timeout: 8000, headers: { host: u.host } }, (r) => { r.resume(); done(r.statusCode === 200 ? '' : `It answered with ${r.statusCode}.`); });
      q.on('timeout', () => q.destroy(new Error('No answer within 8 seconds.'))); q.on('error', (e) => done(e.message));
    });
    const local = await health(this.localUrl); out.push({ name: 'On this PC', ok: !local, detail: local || `${this.localUrl}/ answers.` });
    if (this.cfg.lan) for (const a of st.addresses.filter((x) => x.kind === 'home')) { const e = await health(a.url, this.cert?.cert); out.push({ name: 'Home network', ok: !e, detail: e ? `${a.url} does not answer: ${e} A firewall may block it: allow Hearth for private networks.` : `${a.url} answers, with the certificate ${this.cert?.fingerprint.slice(0, 23)}...` }); }
    const t = st.tailscale;
    if (this.cfg.funnel) {
      if (!t.installed) out.push({ name: 'Tailscale', ok: false, detail: 'Tailscale is not installed on this PC.' });
      else if (!t.signedIn) out.push({ name: 'Tailscale', ok: false, detail: 'Tailscale is installed, but not signed in.' });
      else if (t.funnelAllowed === false) out.push({ name: 'Tailscale Funnel', ok: false, detail: 'Funnel is not allowed for your Tailscale network yet.' });
      else if (!t.funnelOn) out.push({ name: 'Tailscale Funnel', ok: false, detail: this.funnelError || 'Funnel is not on.' });
      else { const e = await health(`https://${t.name}/`); out.push({ name: 'Internet address', ok: !e, detail: e ? `https://${t.name}/ could not be reached from this PC (${e}). New addresses can take a few minutes to work. Try it on a phone with mobile data.` : `https://${t.name}/ answers.` }); }
    }
    return out;
  }
  get connections() { return new Set([...this.clients.values()].map((c) => c.session)).size; }

  // ---- Requests ----------------------------------------------------------------------------

  private forwarded(q: http.IncomingMessage, kind: Kind) { return kind === 'local' && /^(127\.|::1$|::ffff:127\.)/.test(q.socket.remoteAddress ?? '') && !!q.headers['x-forwarded-for']; }
  private address(q: http.IncomingMessage, kind: Kind) { return this.forwarded(q, kind) ? String(q.headers['x-forwarded-for']).split(',')[0].trim().slice(0, 64) : (q.socket.remoteAddress ?? '?'); }
  /** The name the browser used. Behind Funnel, Tailscale passes it on. */
  private host(q: http.IncomingMessage, kind: Kind) { const f = q.headers['x-forwarded-host']; return this.forwarded(q, kind) && typeof f === 'string' ? f : q.headers.host; }
  private secure(q: http.IncomingMessage, kind: Kind) { return kind === 'lan' || (this.forwarded(q, kind) && q.headers['x-forwarded-proto'] === 'https') || /\.ts\.net(:\d+)?$/i.test(this.host(q, kind) ?? ''); }
  /** The request comes from a page of this same address. Browsers always send Origin with these requests. */
  private sameOrigin(q: http.IncomingMessage, kind: Kind) { const o = q.headers.origin; try { return !!o && new URL(o).host === this.host(q, kind); } catch { return false; } }
  private session(q: http.IncomingMessage): StoredSession | null {
    const t = cookies(q.headers.cookie)[COOKIE]; if (!t || t.length > 100) return null; const h = tokenHash(t);
    const s = this.cfg.sessions.find((x) => x.hash === h); if (!s) return null;
    if (expired(s)) { this.cfg.sessions = this.cfg.sessions.filter((x) => x !== s); this.save(); return null; }
    s.lastSeen = Date.now(); if (Date.now() - this.saved > 60000) this.save(); return s;
  }
  /** At most 600 requests a minute from one address. */
  private flood(address: string) {
    const now = Date.now(); const h = this.hits.get(address); if (!h || now - h.since > 60000) { this.hits.set(address, { n: 1, since: now }); if (this.hits.size > 5000) this.hits.clear(); return false; }
    return ++h.n > 600;
  }
  private headers(r: http.ServerResponse, host: string, secure: boolean) {
    r.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self' ${secure ? 'wss' : 'ws'}://${host}; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`);
    r.setHeader('X-Content-Type-Options', 'nosniff'); r.setHeader('Referrer-Policy', 'no-referrer'); r.setHeader('X-Frame-Options', 'DENY'); r.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    r.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=(), payment=(), usb=()');
    if (secure) r.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }
  private send(r: http.ServerResponse, code: number, body: string | Buffer, type = 'application/json', cache = 'no-store') {
    r.statusCode = code; r.setHeader('Content-Type', type); r.setHeader('Cache-Control', cache); r.end(body);
  }
  private json(r: http.ServerResponse, code: number, v: unknown) { this.send(r, code, JSON.stringify(v)); }
  private body(q: http.IncomingMessage, max: number): Promise<Buffer> {
    return new Promise((done, fail) => { const parts: Buffer[] = []; let n = 0; q.on('data', (c: Buffer) => { n += c.length; if (n > max) { fail(new Error('too large')); q.destroy(); } else parts.push(c); }); q.on('end', () => done(Buffer.concat(parts))); q.on('error', fail); });
  }

  private async handle(q: http.IncomingMessage, r: http.ServerResponse, kind: Kind) {
    try {
      if (kind === 'lan' && !privateAddress(q.socket.remoteAddress)) { r.destroy(); return; }
      const host = this.host(q, kind); if (!goodHost(host)) return this.send(r, 421, 'Open Hearth with the address shown in its settings.', 'text/plain; charset=utf-8');
      const secure = this.secure(q, kind); const address = this.address(q, kind); this.headers(r, host!, secure);
      if (this.flood(address)) { r.setHeader('Retry-After', '60'); return this.json(r, 429, { error: 'Too many requests. Wait a minute.' }); }
      const url = new URL(q.url ?? '/', 'http://x'); const p = url.pathname; const get = q.method === 'GET' || q.method === 'HEAD';
      // A request with a body that is refused before it was read must not leave the connection waiting for the rest.
      if (!get) r.setHeader('Connection', 'close');
      // Pages that are needed before signing in, and to install the app.
      if (get && p === '/login') return this.send(r, 200, LOGIN_HTML, TYPES['.html']);
      if (get && p === '/login.js') return this.send(r, 200, LOGIN_JS, TYPES['.js'], 'no-cache');
      if (get && p === '/offline.html') return this.send(r, 200, OFFLINE_HTML, TYPES['.html'], 'no-cache');
      if (get && p === '/sw.js') return this.send(r, 200, SERVICE_WORKER, TYPES['.js'], 'no-cache');
      if (get && p === '/manifest.webmanifest') return this.send(r, 200, MANIFEST, 'application/manifest+json', 'no-cache');
      if (get && p === '/icon.png') { const f = this.file_(this.o.webRoot(), '/icon.png'); return f ? this.send(r, 200, fs.readFileSync(f), TYPES['.png'], 'public, max-age=86400') : this.send(r, 404, ''); }
      if (get && p === '/api/health') return this.json(r, 200, { ok: true });
      if (p.startsWith('/api/') && !get) {
        if (q.headers['x-hearth'] !== '1' || !this.sameOrigin(q, kind)) return this.json(r, 403, { error: 'This request is not allowed.' });
        if (p === '/api/login' && q.method === 'POST') return await this.login(q, r, address, secure);
        const s = this.session(q); if (!s) return this.json(r, 401, { error: 'Sign in again.' });
        if (p === '/api/logout' && q.method === 'POST') { this.revoke(s.id); r.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`); return this.json(r, 200, { ok: true }); }
        if (p === '/api/upload' && q.method === 'POST') return await this.upload(q, r, s, url.searchParams.get('name') ?? 'file');
        return this.json(r, 404, { error: 'Unknown request.' });
      }
      if (!get) return this.json(r, 405, { error: 'Not allowed.' });
      const s = this.session(q);
      if (p === '/api/me') return s ? this.json(r, 200, { device: s.device, version: this.o.version, platform: process.platform }) : this.json(r, 401, { error: 'Sign in again.' });
      if (!s) { if (p === '/' || p === '/index.html') { r.statusCode = 302; r.setHeader('Location', '/login'); r.setHeader('Cache-Control', 'no-store'); return r.end(); } return this.json(r, 401, { error: 'Sign in again.' }); }
      const root = this.o.webRoot(); if (!root) return this.send(r, 503, 'The interface of Hearth is missing.', 'text/plain; charset=utf-8');
      if (p === '/' || p === '/index.html') return this.send(r, 200, webIndex(fs.readFileSync(path.join(root, 'index.html'), 'utf8')), TYPES['.html']);
      const f = this.file_(root, p); if (!f) return this.send(r, 404, 'Not found', 'text/plain; charset=utf-8');
      return this.send(r, 200, fs.readFileSync(f), TYPES[path.extname(f).toLowerCase()] ?? 'application/octet-stream', p.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'no-cache');
    } catch { if (!r.headersSent) this.json(r, 500, { error: 'Something went wrong.' }); else r.destroy(); }
  }
  /** A file of the interface, never one outside of it. */
  private file_(root: string | null, p: string): string | null {
    if (!root) return null; let rel: string; try { rel = decodeURIComponent(p); } catch { return null; }
    if (rel.includes('\0')) return null; const f = path.resolve(root, `.${rel}`);
    if (!isInside(f, root) || f === path.resolve(root)) return null; try { return fs.statSync(f).isFile() ? f : null; } catch { return null; }
  }
  private async login(q: http.IncomingMessage, r: http.ServerResponse, address: string, secure: boolean) {
    const wait = this.limiter.wait(address); if (wait > 0) { r.setHeader('Retry-After', String(Math.ceil(wait / 1000))); return this.json(r, 429, { error: `Too many tries. Try again in ${Math.ceil(wait / 60000)} min.` }); }
    if (!String(q.headers['content-type']).startsWith('application/json')) return this.json(r, 415, { error: 'This request is not allowed.' });
    let password = ''; try { password = String(JSON.parse((await this.body(q, 4096)).toString('utf8')).password ?? ''); } catch { return this.json(r, 400, { error: 'This request is not allowed.' }); }
    if (!this.cfg.passwordHash || !(await checkPassword(password.slice(0, 200), this.cfg.passwordHash))) { this.limiter.miss(address); return this.json(r, 401, { error: 'This password is not right.' }); }
    this.limiter.success(address); const { token, session } = newSession(deviceName(String(q.headers['user-agent'] ?? '')), address);
    this.cfg.sessions.push(session); if (this.cfg.sessions.length > 50) this.cfg.sessions.sort((a, b) => b.lastSeen - a.lastSeen).splice(50); this.save();
    r.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${30 * 86400}${secure ? '; Secure' : ''}`); this.o.emit({ type: 'remote' }); return this.json(r, 200, { ok: true });
  }
  uploads(session: string) { return path.join(this.o.dataDir, 'uploads', session); }
  private async upload(q: http.IncomingMessage, r: http.ServerResponse, s: StoredSession, name: string) {
    const size = Number(q.headers['content-length']); if (!Number.isFinite(size) || size > MAX_UPLOAD) return this.json(r, 413, { error: 'Files can have at most 100 MB.' });
    const dir = path.join(this.uploads(s.id), randomUUID()); fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, safeName(name));
    try { fs.writeFileSync(f, await this.body(q, MAX_UPLOAD)); } catch { fs.rmSync(dir, { recursive: true, force: true }); return this.json(r, 413, { error: 'Files can have at most 100 MB.' }); }
    return this.json(r, 200, { path: f, name: path.basename(f), size: fs.statSync(f).size });
  }

  // ---- The live connection -----------------------------------------------------------------

  private upgrade(q: http.IncomingMessage, socket: Duplex, head: Buffer, kind: Kind) {
    const no = (code: string) => { socket.write(`HTTP/1.1 ${code}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    if (kind === 'lan' && !privateAddress(q.socket.remoteAddress)) return socket.destroy();
    if (!goodHost(this.host(q, kind)) || new URL(q.url ?? '/', 'http://x').pathname !== '/ws') return no('404 Not Found');
    if (!this.sameOrigin(q, kind)) return no('403 Forbidden');
    if (this.flood(this.address(q, kind))) return no('429 Too Many Requests');
    const s = this.session(q); if (!s) return no('401 Unauthorized');
    this.wss.handleUpgrade(q, socket, head, (ws) => this.connect(ws, s.id));
  }
  private connect(ws: WebSocket, session: string) {
    const c: Client = { session, alive: true }; this.clients.set(ws, c); let count = 0; let since = Date.now();
    ws.on('pong', () => { c.alive = true; });
    ws.on('close', () => { this.clients.delete(ws); this.o.emit({ type: 'remote' }); });
    ws.on('error', () => ws.terminate());
    ws.on('message', (data, binary) => {
      if (binary) return ws.close(1003, 'Text only');
      if (Date.now() - since > 60000) { count = 0; since = Date.now(); } if (++count > 1200) return ws.close(4429, 'Too many requests');
      const s = this.cfg.sessions.find((x) => x.id === session); if (!s || expired(s)) return ws.close(4401, 'Signed out');
      s.lastSeen = Date.now(); if (Date.now() - this.saved > 60000) this.save();
      let m: { id?: unknown; method?: unknown; args?: unknown }; try { m = JSON.parse(data.toString()); } catch { return; }
      if (typeof m.id !== 'string' || m.id.length > 80 || typeof m.method !== 'string') return;
      void this.answer(session, m.id, m.method, m.args).then((text) => { if (ws.readyState === WebSocket.OPEN) ws.send(text); });
    });
    ws.send(JSON.stringify({ hello: { version: this.o.version, boot: this.boot } })); this.o.emit({ type: 'remote' });
  }
  /** Runs a request once. When the same request comes again, because the connection was lost before the answer arrived, the first answer is sent again. */
  private answer(session: string, id: string, method: string, args: unknown): Promise<string> {
    let all = this.answers.get(session); if (!all) this.answers.set(session, (all = new Map()));
    const old = all.get(id); if (old) return old.reply;
    const now = Date.now(); if (all.size > 500) for (const [k, v] of all) if (now - v.at > 300000 || all.size > 2000) all.delete(k);
    const err = check(method, args, this.uploads(session));
    const reply = (err ? Promise.reject(new Error(err)) : this.o.call(method, args as unknown[]))
      .then((value) => JSON.stringify({ id, value: value ?? null }), (e) => JSON.stringify({ id, error: (e as Error)?.message || 'Something went wrong.' }));
    all.set(id, { at: now, reply }); return reply;
  }
  private broadcast(e: AppEvent) {
    if (!this.clients.size) return; const text = JSON.stringify({ event: e });
    // A device that cannot keep up is dropped. It connects again and loads the conversation anew.
    for (const ws of this.clients.keys()) if (ws.readyState === WebSocket.OPEN) { if (ws.bufferedAmount > 16 * 1048576) ws.terminate(); else ws.send(text); }
  }
  private ping() {
    for (const [ws, c] of this.clients) { if (!c.alive) { ws.terminate(); continue; } c.alive = false; ws.ping(); }
    const now = Date.now(); for (const all of this.answers.values()) for (const [k, v] of all) if (now - v.at > 300000) all.delete(k);
  }
}
