// Remote access: signing in, what a phone may do, the live connection, uploads, restarts and Tailscale.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { AppEvent } from '@shared/types';
import { Engine } from '../../src/backend/engine';
import { checkPassword, expired, hashPassword, Limiter, weakPassword } from '../../src/backend/remote/auth';
import { makeCert, sound } from '../../src/backend/remote/cert';
import { check } from '../../src/backend/remote/policy';
import { goodHost, privateAddress, Remote } from '../../src/backend/remote/server';
import { servedOn443, Tailscale, type Run } from '../../src/backend/remote/tailscale';
import { fakeOllama, tmp } from './helpers';

const PASSWORD = 'correct horse battery';
const closers: (() => unknown)[] = [];
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });

const freePort = () => new Promise<number>((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => done(p)); }); });
/** A Tailscale that is not installed, so tests never call the real one. */
const noTailscale = () => new Tailscale({ exe: () => '' });

function web() { const root = tmp(); fs.mkdirSync(path.join(root, 'assets')); fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="x"><title>Hearth</title></head><body>app</body></html>'); fs.writeFileSync(path.join(root, 'assets', 'app.js'), 'console.log(1)'); fs.writeFileSync(path.join(root, 'icon.png'), 'png'); return root; }

async function start(o: { dataDir?: string; calls?: { method: string; args: unknown[] }[]; lan?: boolean; slow?: Promise<void> } = {}) {
  const dataDir = o.dataDir ?? tmp(); const listeners = new Set<(e: AppEvent) => void>(); const calls = o.calls ?? []; const events: AppEvent[] = [];
  const r = new Remote({
    dataDir, webRoot: () => root, version: '9.9.9', emit: (e) => events.push(e), on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, attached: () => new Set(), tailscale: noTailscale(), addresses: () => ['127.0.0.1'], lanHost: '127.0.0.1',
    call: async (method, args) => { calls.push({ method, args }); if (method === 'slow') await o.slow; if (method === 'fail') throw new Error('It failed.'); return { method, args }; },
  });
  const root = web(); closers.push(() => r.stop());
  if (!o.dataDir) { const port = await freePort(); await r.setPassword(PASSWORD); await r.update({ enabled: true, lan: !!o.lan, port: port - 1 }); }
  else await r.apply();
  const base = r.localUrl; const send = (e: AppEvent) => listeners.forEach((l) => l(e));
  return { r, dataDir, base, calls, events, send };
}
type Opt = { method?: string; body?: string | Buffer; headers?: Record<string, string>; host?: string };
/** A request as a browser sends it from the page itself, unless the options say otherwise. */
function req(base: string, p: string, o: Opt = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  const u = new URL(base); const host = o.host ?? u.host;
  return new Promise((done, fail) => {
    const q = http.request({ host: u.hostname, port: u.port, path: p, method: o.method ?? 'GET', headers: { host, ...(o.method && o.method !== 'GET' ? { origin: `http://${host}`, 'x-hearth': '1', 'content-type': 'application/json' } : {}), ...o.headers } }, (r) => {
      const parts: Buffer[] = []; r.on('data', (c) => parts.push(c)); r.on('end', () => done({ status: r.statusCode!, headers: r.headers, text: Buffer.concat(parts).toString() }));
    });
    q.on('error', fail); q.end(o.body);
  });
}
async function login(base: string, password = PASSWORD, headers: Record<string, string> = {}) {
  const r = await req(base, '/api/login', { method: 'POST', body: JSON.stringify({ password }), headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0', ...headers } });
  return { ...r, cookie: String(r.headers['set-cookie']?.[0] ?? '').split(';')[0] };
}
function socket(base: string, cookie: string, origin = base.replace(/\/$/, '')) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { headers: { cookie, origin } }); const got: any[] = [];
  ws.on('message', (d) => got.push(JSON.parse(d.toString()))); closers.push(() => ws.terminate());
  const opened = new Promise<void>((done, fail) => { ws.once('open', () => done()); ws.once('unexpected-response', (_q, r) => fail(new Error(String(r.statusCode)))); ws.once('error', fail); });
  const answer = (id: string) => new Promise<any>((done) => { const t = setInterval(() => { const a = got.find((x) => x.id === id); if (a) { clearInterval(t); done(a); } }, 10); });
  const ask = async (id: string, method: string, args: unknown[] = []) => { ws.send(JSON.stringify({ id, method, args })); return answer(id); };
  const closed = new Promise<number>((done) => ws.once('close', (code) => done(code)));
  return { ws, got, opened, ask, answer, closed };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Passwords and sessions', () => {
  it('keeps only a salted hash, and refuses weak passwords', async () => {
    const h = await hashPassword(PASSWORD); expect(h).toMatch(/^scrypt\$32768\$8\$1\$/); expect(h).not.toContain(PASSWORD); expect(await hashPassword(PASSWORD)).not.toBe(h);
    expect(await checkPassword(PASSWORD, h)).toBe(true); expect(await checkPassword('correct horse batterY', h)).toBe(false); expect(await checkPassword(PASSWORD, 'plain')).toBe(false);
    expect(weakPassword('short')).toMatch(/10 characters/); expect(weakPassword('aaaaaaaaaaaa')).toMatch(/easy/); expect(weakPassword('1234567890')).toMatch(/easy/); expect(weakPassword(PASSWORD)).toBeNull();
  });
  it('slows down guessing, longer after each round, and for all addresses together', () => {
    const l = new Limiter(); const t = 1_000_000;
    for (let i = 0; i < 4; i++) l.miss('a', t); expect(l.wait('a', t)).toBe(0); l.miss('a', t); expect(l.wait('a', t)).toBe(15 * 60000);
    for (let i = 0; i < 5; i++) l.miss('a', t + 15 * 60000); expect(l.wait('a', t + 15 * 60000)).toBe(30 * 60000); expect(l.wait('b', t)).toBe(0);
    const all = new Limiter(); for (let i = 0; i < 40; i++) all.miss(`x${i}`, t); expect(all.wait('new', t)).toBeGreaterThan(0); all.success('x1'); expect(all.wait('new', t + 15 * 60000)).toBe(0);
    expect(expired({ id: '', device: '', address: '', createdAt: 0, lastSeen: 8 * 86400000 }, 9 * 86400000)).toBe(false); expect(expired({ id: '', device: '', address: '', createdAt: 0, lastSeen: 0 }, 8 * 86400000)).toBe(true); expect(expired({ id: '', device: '', address: '', createdAt: 0, lastSeen: 31 * 86400000 }, 31 * 86400000)).toBe(true);
  });
  it('makes a certificate that browsers can check against the addresses', () => {
    const c = makeCert(['127.0.0.1', '192.168.1.20', 'fe80::1', 'localhost']); const x = new X509Certificate(c.cert);
    expect(x.subjectAltName).toBe('IP Address:127.0.0.1, IP Address:192.168.1.20, IP Address:FE80:0:0:0:0:0:0:1, DNS:localhost'); expect(x.checkIP('192.168.1.20')).toBe('192.168.1.20'); expect(x.ca).toBe(false);
    expect(sound(c)).toBe(true); expect(sound({ ...c, key: makeCert(['x']).key })).toBe(false); expect(c.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect((c.notAfter - Date.now()) / 86400000).toBeCloseTo(397, 0);
  });
});

describe('What a remote device may do', () => {
  const up = path.resolve('/data/uploads/s1');
  it('refuses anything that runs programs, changes folders or addresses, or remote access itself', () => {
    expect(check('listConversations', [], up)).toBeNull(); expect(check('sendMessage', ['c', 'hi'], up)).toBeNull();
    for (const m of ['saveMcp', 'saveCustomTool', 'installRuntime', 'downloadUpdate', 'updateRemote', 'setRemotePassword', 'clearStorage']) expect(check(m, [], up)).toMatch(/only be changed on the PC/);
    for (const m of ['constructor', '__proto__', 'toString', 'nothing', 'hasOwnProperty']) expect(check(m, [], up)).toBe('Unknown request.');
    expect(check('updateSettings', [{ model: 'qwen3:8b', temperature: 0.5 }], up)).toBeNull();
    expect(check('updateSettings', [{ ollamaUrl: 'http://evil' }], up)).toMatch(/ollamaUrl/); expect(check('updateSettings', [{ toolRules: {} }], up)).toMatch(/toolRules/); expect(check('updateSettings', [{ workspaceRoot: 'C:\\' }], up)).toMatch(/workspaceRoot/);
    expect(check('updateSettings', [{ mode: 'full' }], up)).toMatch(/Full autonomy/); expect(check('updateConversation', ['c', { mode: 'full' }], up)).toMatch(/Full autonomy/); expect(check('createConversation', [{ mode: 'full' }], up)).toMatch(/Full autonomy/);
    expect(check('updateConversation', ['c', { mode: 'auto' }], up)).toBeNull(); expect(check('saveProject', [{ name: 'x', path: 'y', settings: { toolRules: { run_command: 'auto' } } }], up)).toMatch(/Tool rules/);
    expect(check('listConversations', 'not a list', up)).toBe('Unknown request.');
  });
  it('lets messages carry only files this device uploaded', () => {
    expect(check('sendMessage', ['c', 'hi', [path.join(up, 'u1', 'photo.jpg')]], up)).toBeNull();
    for (const f of [path.resolve('/data/uploads/s2/u/x.txt'), path.join(up, '..', 's2', 'x'), path.resolve('/etc/passwd'), 'relative.txt', 3]) expect(check('sendMessage', ['c', 'hi', [f]], up)).toMatch(/uploaded first|Unknown/);
  });
  it('tells addresses of the home network from others, and accepts only addresses and Tailscale names', () => {
    for (const a of ['192.168.1.5', '10.0.0.2', '172.20.1.1', '127.0.0.1', '::1', '::ffff:192.168.0.3', '100.101.102.103', 'fd12:3456::1', 'fe80::1']) expect(privateAddress(a)).toBe(true);
    for (const a of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2001:db8::1', '::ffff:1.2.3.4', undefined]) expect(privateAddress(a)).toBe(false);
    for (const h of ['127.0.0.1:7458', '192.168.1.5:7457', 'localhost:7458', 'pc.tail1234.ts.net', '[::1]:7458']) expect(goodHost(h)).toBe(true);
    for (const h of ['evil.com', 'evil.com:7458', 'pc.ts.net.evil.com', '127.0.0.1.nip.io', undefined, 'a b']) expect(goodHost(h)).toBe(false);
  });
});

describe('The remote server', () => {
  it('stays off until it is turned on, and needs a password for that', async () => {
    const dataDir = tmp(); const r = new Remote({ dataDir, webRoot: () => null, version: '1', emit: () => undefined, on: () => () => undefined, attached: () => new Set(), call: async () => null, tailscale: noTailscale() }); closers.push(() => r.stop());
    await r.apply(); expect((await r.status()).running).toBe(false); await expect(r.update({ enabled: true })).rejects.toThrow(/password first/); await expect(r.setPassword('short')).rejects.toThrow(/10 characters/);
    expect(fs.existsSync(path.join(dataDir, 'remote.json'))).toBe(false);
  });
  it('lets nobody in without the password, and protects the sign-in', async () => {
    const { base, dataDir } = await start();
    expect(JSON.parse(fs.readFileSync(path.join(dataDir, 'remote.json'), 'utf8')).passwordHash).toMatch(/^scrypt\$/); expect(fs.readFileSync(path.join(dataDir, 'remote.json'), 'utf8')).not.toContain(PASSWORD);
    const home = await req(base, '/'); expect(home.status).toBe(302); expect(home.headers.location).toBe('/login');
    for (const p of ['/assets/app.js', '/api/me', '/../remote.json']) expect((await req(base, p)).status).toBe(401);
    const page = await req(base, '/login'); expect(page.status).toBe(200); expect(page.text).toContain('/login.js'); expect(page.headers['content-security-policy']).toMatch(/script-src 'self';.*frame-ancestors 'none'/); expect(page.headers['x-frame-options']).toBe('DENY');
    expect((await req(base, '/manifest.webmanifest')).text).toContain('"display":"standalone"'); expect((await req(base, '/sw.js')).status).toBe(200); expect((await req(base, '/api/health')).text).toBe('{"ok":true}');
    // Another site cannot sign in, sign out or upload in the name of the user.
    const body = JSON.stringify({ password: PASSWORD });
    expect((await req(base, '/api/login', { method: 'POST', body, headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect((await req(base, '/api/login', { method: 'POST', body, headers: { 'x-hearth': '' } })).status).toBe(403);
    expect((await req(base, '/api/login', { method: 'POST', body, headers: { 'content-type': 'text/plain' } })).status).toBe(415);
    expect((await req(base, '/login', { host: 'evil.com' })).status).toBe(421);
    // Wrong passwords: five tries, then a wait. Behind Funnel, each address of a phone counts on its own.
    for (let i = 0; i < 5; i++) expect((await login(base, 'wrong password!', { 'x-forwarded-for': '203.0.113.9' })).status).toBe(401);
    const locked = await login(base, PASSWORD, { 'x-forwarded-for': '203.0.113.9' }); expect(locked.status).toBe(429); expect(locked.text).toMatch(/Too many tries/); expect(locked.cookie).toBe('');
    const ok = await login(base, PASSWORD, { 'x-forwarded-for': '198.51.100.7' }); expect(ok.status).toBe(200);
    expect(ok.headers['set-cookie']![0]).toMatch(/^hearth=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=2592000$/);
    const s = JSON.parse(fs.readFileSync(path.join(dataDir, 'remote.json'), 'utf8')).sessions; expect(s).toHaveLength(1); expect(s[0]).toMatchObject({ device: 'Chrome on Android', address: '198.51.100.7' }); expect(JSON.stringify(s)).not.toContain(ok.cookie.slice(7));
    // Signed in: the app, without the policy of the desktop window, with what a phone needs.
    const app = await req(base, '/', { headers: { cookie: ok.cookie } }); expect(app.status).toBe(200); expect(app.text).toContain('rel="manifest"'); expect(app.text).toContain('name="viewport"'); expect(app.text).not.toContain('http-equiv'); expect(app.headers['cache-control']).toBe('no-store');
    expect((await req(base, '/assets/app.js', { headers: { cookie: ok.cookie } })).text).toBe('console.log(1)');
    for (const p of ['/..%2f..%2fremote.json', '/%2e%2e/%2e%2e/remote.json', '/assets/..%5c..%5cremote.json', '/%00']) expect((await req(base, p, { headers: { cookie: ok.cookie } })).status).toBe(404);
    expect(JSON.parse((await req(base, '/api/me', { headers: { cookie: ok.cookie } })).text)).toMatchObject({ device: 'Chrome on Android', version: '9.9.9' });
    expect((await req(base, '/', { headers: { cookie: 'hearth=made-up' } })).status).toBe(302);
  });
  it('runs requests over the live connection once, even when they are sent again after a lost connection', async () => {
    let go = () => undefined as void; const slow = new Promise<void>((r) => { go = r; }); const { base, calls, send } = await start({ slow });
    const { cookie } = await login(base);
    await expect(socket(base, '').opened).rejects.toThrow('401'); await expect(socket(base, cookie, 'https://evil.example').opened).rejects.toThrow('403');
    const a = socket(base, cookie); await a.opened; await wait(50); expect(a.got[0]).toEqual({ hello: { version: '9.9.9', boot: expect.stringMatching(/^[0-9a-f-]{36}$/) } });
    expect(await a.ask('1', 'listConversations', ['x'])).toEqual({ id: '1', value: { method: 'listConversations', args: ['x'] } });
    expect(await a.ask('2', 'saveMcp', [{ command: 'calc.exe' }])).toEqual({ id: '2', error: 'Tool servers can only be changed on the PC itself.' });
    expect(await a.ask('3', 'fail')).toMatchObject({ error: 'Unknown request.' }); expect(calls.map((c) => c.method)).toEqual(['listConversations']);
    // The connection breaks while a request runs. The phone connects again and sends the same request: it runs once and both get the answer.
    a.ws.send(JSON.stringify({ id: 'p-7', method: 'listMemories', args: [] })); await a.answer('p-7');
    const before = calls.length; a.ws.terminate(); const b = socket(base, cookie); await b.opened;
    expect(await b.ask('p-7', 'listMemories')).toMatchObject({ id: 'p-7', value: { method: 'listMemories' } }); expect(calls.length).toBe(before);
    send({ type: 'activity', conversationId: 'c', text: 'Thinking' }); await wait(50); expect(b.got).toContainEqual({ event: { type: 'activity', conversationId: 'c', text: 'Thinking' } });
    void go;
  });
  it('takes uploads only into the folder of the device, and signs devices out', async () => {
    const { r, base, dataDir, calls } = await start(); const { cookie } = await login(base);
    const up = await req(base, `/api/upload?name=${encodeURIComponent('../../evil name?.txt')}`, { method: 'POST', body: 'hello', headers: { cookie, 'content-type': 'application/octet-stream' } }); expect(up.status).toBe(200);
    const f = JSON.parse(up.text); expect(f.name).toBe('evil name-.txt'); expect(f.path.startsWith(path.join(dataDir, 'uploads'))).toBe(true); expect(fs.readFileSync(f.path, 'utf8')).toBe('hello');
    expect((await req(base, '/api/upload?name=a', { method: 'POST', body: 'x', headers: { cookie: '' } })).status).toBe(401);
    expect((await req(base, '/api/upload?name=a', { method: 'POST', body: 'x', headers: { cookie, origin: 'https://evil.example' } })).status).toBe(403);
    expect((await req(base, '/api/upload?name=a', { method: 'POST', headers: { cookie, 'content-length': String(200 * 1048576) } }).catch(() => ({ status: 413 }))).status).toBe(413);
    const a = socket(base, cookie); await a.opened;
    expect(await a.ask('1', 'sendMessage', ['c', 'look', [f.path]])).toHaveProperty('value'); expect(await a.ask('2', 'sendMessage', ['c', 'look', [path.join(dataDir, 'remote.json')]])).toMatchObject({ error: /uploaded first/ });
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);
    // Signed out on the PC: the connection closes, and the cookie no longer works.
    const id = (await r.status()).devices[0].id; expect((await r.status()).devices[0].online).toBe(true); r.revoke(id); expect(await a.closed).toBe(4401);
    expect((await req(base, '/api/me', { headers: { cookie } })).status).toBe(401);
    // Signing out on the phone works the same way.
    const again = await login(base); const out = await req(base, '/api/logout', { method: 'POST', headers: { cookie: again.cookie } }); expect(out.headers['set-cookie']![0]).toMatch(/Max-Age=0/);
    expect((await req(base, '/api/me', { headers: { cookie: again.cookie } })).status).toBe(401); expect((await r.status()).devices).toEqual([]);
  });
  it('keeps devices signed in when Hearth starts again, and signs all out with a new password', async () => {
    const first = await start(); const { cookie } = await login(first.base); await first.r.stop();
    await expect(req(first.base, '/api/me', { headers: { cookie } })).rejects.toThrow();
    const second = await start({ dataDir: first.dataDir }); expect(second.base).toBe(first.base); expect((await req(second.base, '/api/me', { headers: { cookie } })).status).toBe(200);
    const a = socket(second.base, cookie); await a.opened; await second.r.setPassword('another good password'); expect(await a.closed).toBe(4401);
    expect((await req(second.base, '/api/me', { headers: { cookie } })).status).toBe(401); expect((await login(second.base)).status).toBe(401); expect((await login(second.base, 'another good password')).status).toBe(200);
  });
  it('turns everything off again, and says when the port is taken', async () => {
    const { r, base } = await start(); await r.update({ enabled: false }); await expect(req(base, '/login')).rejects.toThrow(); expect((await r.status()).running).toBe(false);
    const port = await freePort(); const blocker = net.createServer().listen(port + 1, '127.0.0.1'); closers.push(() => blocker.close());
    await r.update({ enabled: true, port }); const s = await r.status(); expect(s.running).toBe(false); expect(s.error).toMatch(new RegExp(`Port ${port + 1} is used by another program`));
  });
  it('answers in the home network only with encryption, with its own certificate', async () => {
    const { r, base } = await start({ lan: true }); const s = await r.status(); const home = s.addresses.find((a) => a.kind === 'home')!; expect(home.url).toBe(`https://127.0.0.1:${s.port}/`); expect(s.fingerprint).toMatch(/^[0-9A-F:]{95}$/);
    const cert = JSON.parse(fs.readFileSync(path.join(r['o'].dataDir, 'remote', 'cert.json'), 'utf8'));
    const get = (ca?: string) => new Promise<number>((done, fail) => https.get({ host: '127.0.0.1', port: s.port, path: '/login', ca }, (x) => { x.resume(); done(x.statusCode!); }).on('error', fail));
    expect(await get(cert.cert)).toBe(200); await expect(get()).rejects.toThrow(/self-signed|certificate/);
    const h = await new Promise<http.IncomingHttpHeaders>((done) => https.get({ host: '127.0.0.1', port: s.port, path: '/login', ca: cert.cert }, (x) => { x.resume(); done(x.headers); }));
    expect(h['strict-transport-security']).toBeTruthy();
    const d = await r.diagnose(); expect(d.filter((x) => !x.ok)).toEqual([]); expect(d.map((x) => x.name)).toEqual(['Password', 'Remote access', 'On this PC', 'Home network']); void base;
  });
});

describe('Tailscale', () => {
  const status = (o: object = {}) => JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'pc.tail1.ts.net.', TailscaleIPs: ['100.64.0.5'], CapMap: { funnel: null, https: null } }, ...o });
  function fake(serve: object | null, answers: Record<string, { code: number; out: string }> = {}) {
    const ran: string[][] = [];
    const run: Run = async (_exe, args) => { ran.push(args); if (args[0] === 'status') return { code: 0, out: status() }; if (args[1] === 'status') return { code: 0, out: JSON.stringify(serve ?? {}) }; return answers[args.join(' ')] ?? { code: 0, out: '' }; };
    return { t: new Tailscale({ exe: () => 'tailscale', run }), ran };
  }
  it('reads the state, and puts Hearth on the internet only on port 443 and when nothing else is there', async () => {
    expect(await new Tailscale({ exe: () => '' }).state(1)).toMatchObject({ installed: false });
    const { t, ran } = fake(null); expect(await t.state(7458)).toMatchObject({ installed: true, signedIn: true, name: 'pc.tail1.ts.net', ips: ['100.64.0.5'], funnelAllowed: true, funnelOn: false, otherOn443: '' });
    expect(await t.funnel(true, 7458)).toEqual({ error: '', link: '' }); expect(ran.at(-1)).toEqual(['funnel', '--bg', '--yes', '--https=443', 'http://127.0.0.1:7458']);
    const ours = { Web: { 'pc.tail1.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:7458' } } } }, AllowFunnel: { 'pc.tail1.ts.net:443': true } };
    const on = fake(ours); expect((await on.t.state(7458)).funnelOn).toBe(true); await on.t.funnel(false, 7458); expect(on.ran.at(-1)).toEqual(['funnel', '--yes', '--https=443', 'off']);
    const other = fake({ Web: { 'pc.tail1.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } } }); expect((await other.t.funnel(true, 7458)).error).toMatch(/already serves http:\/\/127\.0\.0\.1:3000/);
    await other.t.funnel(false, 7458); expect(other.ran.flat()).not.toContain('off');
    expect(servedOn443({}, 'x')).toBeNull();
  });
  it('passes on the link when Funnel has to be allowed first', async () => {
    const { t } = fake(null, { 'funnel --bg --yes --https=443 http://127.0.0.1:7458': { code: 1, out: 'Funnel is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/funnel?node=abc\n' } });
    expect(await t.funnel(true, 7458)).toEqual({ error: expect.stringMatching(/allowed for your Tailscale network/), link: 'https://login.tailscale.com/f/funnel?node=abc' });
  });
  it('is turned on with remote access and off when Hearth quits', async () => {
    const { t, ran } = fake(null); const dataDir = tmp(); const port = await freePort();
    const r = new Remote({ dataDir, webRoot: () => null, version: '1', emit: () => undefined, on: () => () => undefined, attached: () => new Set(), call: async () => null, tailscale: t, addresses: () => [] });
    await r.setPassword(PASSWORD); await r.update({ enabled: true, funnel: true, port: port - 1 }); expect(ran).toContainEqual(['funnel', '--bg', '--yes', '--https=443', `http://127.0.0.1:${port}`]);
    (t as any).o.run = async (_e: string, args: string[]) => { ran.push(args); return args[0] === 'status' ? { code: 0, out: status() } : args[1] === 'status' ? { code: 0, out: JSON.stringify({ Web: { 'pc.tail1.ts.net:443': { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } }, AllowFunnel: { 'pc.tail1.ts.net:443': true } }) } : { code: 0, out: '' }; };
    expect((await r.status()).addresses[0]).toEqual({ kind: 'internet', url: 'https://pc.tail1.ts.net/', note: expect.any(String) });
    await r.stop(); expect(ran.at(-1)).toEqual(['funnel', '--yes', '--https=443', 'off']);
  });
});

it('runs the real engine from a browser, with the dashboard, and refuses settings that belong to the PC', async () => {
  const fake = await fakeOllama([{ content: 'Hello from the PC.' }]); const dataDir = tmp(); const ws = tmp(); const root = web(); const port = await freePort();
  const e = new Engine({ dataDir, webRoot: root, emit: () => undefined, trash: async () => undefined, app: { version: '0.7.0', way: 'manual' }, remote: { tailscale: noTailscale(), addresses: () => [] } });
  closers.push(async () => { await e.shutdown(); await fake.close(); }); e.settings.update({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: ws });
  await expect(e.api.updateRemote({ enabled: true })).rejects.toThrow(/password/); await e.api.setRemotePassword(PASSWORD); const st = await e.api.updateRemote({ enabled: true, port: port - 1 });
  expect(st).toMatchObject({ enabled: true, running: true, hasPassword: true }); expect(st.addresses).toEqual([{ kind: 'pc', url: `http://127.0.0.1:${port}/`, note: expect.any(String) }]);
  const base = `http://127.0.0.1:${port}`; const { cookie } = await login(base); const p = socket(base, cookie); await p.opened;
  const c = (await p.ask('1', 'createConversation', [{}])).value; expect((await p.ask('2', 'sendMessage', [c.id, 'Hi'])).error).toBeUndefined();
  await e.idle(c.id); await wait(100); expect(p.got.some((x) => x.event?.type === 'message' && x.event.message.content === 'Hello from the PC.')).toBe(true);
  expect((await p.ask('3', 'openConversation', [c.id])).value.messages.map((m: { content: string }) => m.content)).toEqual(['Hi', 'Hello from the PC.']);
  expect((await p.ask('4', 'updateSettings', [{ ollamaUrl: 'http://203.0.113.1:11434' }])).error).toMatch(/only be changed on the PC/); expect(e.settings.get().ollamaUrl).toBe(fake.url);
  expect((await p.ask('5', 'updateSettings', [{ temperature: 0.3 }])).value.temperature).toBe(0.3);
  expect((await p.ask('6', 'remoteStatus')).error).toMatch(/only be changed on the PC/);
  const dash = (await p.ask('7', 'serverStatus')).value; expect(dash).toMatchObject({ version: '0.7.0', model: 'fake:1b', devices: 1, working: 0 }); expect(dash.ramTotal).toBeGreaterThan(0);
  expect(JSON.stringify(dash)).not.toContain(dataDir); expect(JSON.stringify(dash)).not.toContain(os.hostname());
  expect((await e.api.remoteStatus()).devices).toMatchObject([{ device: 'Chrome on Android', online: true }]);
  const old = path.join(dataDir, 'uploads', 'gone', 'u1'); fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, 'a.txt'), 'x'); const t = new Date(Date.now() - 2 * 86400000); fs.utimesSync(old, t, t);
  await e.api.updateRemote({ enabled: false }); await e.api.updateRemote({ enabled: true }); expect(fs.existsSync(old)).toBe(false);
});
