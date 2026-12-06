// Remote access through the real Tailscale Funnel of this PC: a public https address, signing in, a chat, and switching it off.
// Needs Tailscale signed in on this PC. It publishes the sign-in page of a test copy of Hearth for a few minutes, so it only runs
// when HEARTH_FUNNEL=1 is set. The copy has its own data folder, a random password and a scripted model.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { Engine } from '../../src/backend/engine';
import { findTailscale } from '../../src/backend/remote/tailscale';
import { fakeOllama, tmp } from '../unit/helpers';

const log = path.resolve('logs/funnel.log');
const say = (t: string) => { fs.appendFileSync(log, `${new Date().toLocaleTimeString()} ${t}\n`); };
const freePort = () => new Promise<number>((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => done(p)); }); });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

it.runIf(process.env.HEARTH_FUNNEL === '1')('is reachable through Tailscale Funnel, and no longer when it is switched off', async () => {
  fs.mkdirSync('logs', { recursive: true }); fs.writeFileSync(log, '');
  const fake = await fakeOllama([{ content: 'Hello through the internet.' }]); const dataDir = tmp('hearth-funnel-'); const password = randomBytes(18).toString('base64url');
  const e = new Engine({ dataDir, webRoot: path.resolve('out/renderer'), emit: () => undefined, trash: async () => undefined, app: { version: 'funnel-test', way: 'manual' } });
  e.settings.update({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: tmp('hearth-funnel-ws-'), setupDone: true });
  try {
    await e.api.setRemotePassword(password); const port = await freePort();
    let s = await e.api.updateRemote({ enabled: true, funnel: true, port: port - 1 });
    say(`Tailscale: ${s.tailscale.signedIn ? s.tailscale.name : 'not signed in'}, Funnel allowed: ${s.tailscale.funnelAllowed}`);
    // The first time, Tailscale asks with a link to allow Funnel for the network. The test waits for that, up to 15 minutes.
    for (let i = 0; !s.tailscale.funnelOn && i < 90; i++) {
      if (s.funnelError) say(`WAITING: ${s.funnelError}${s.funnelLink ? ` LINK: ${s.funnelLink}` : ''}`);
      await wait(10000); s = await e.api.updateRemote({ funnel: true }); await wait(1500); s = await e.api.remoteStatus();
    }
    expect(s.tailscale.funnelOn).toBe(true);
    const url = s.addresses.find((a) => a.kind === 'internet')!.url; say(`Funnel is on: ${url}`);
    // The certificate is made at the first request, which can take a minute.
    let health = ''; for (let i = 0; i < 30 && health !== '{"ok":true}'; i++) { health = await fetch(`${url}api/health`, { signal: AbortSignal.timeout(20000) }).then((r) => r.text(), (x) => `error: ${(x as Error).cause ?? (x as Error).message}`); if (health !== '{"ok":true}') { say(`not yet: ${health}`); await wait(5000); } }
    expect(health).toBe('{"ok":true}'); say('The public address answers with a valid certificate.');
    const home = await fetch(url, { redirect: 'manual' }); expect(home.status).toBe(302); expect(home.headers.get('location')).toBe('/login'); expect(home.headers.get('strict-transport-security')).toBeTruthy();
    const origin = url.slice(0, -1); const post = (p: string, body: string, h: Record<string, string> = {}) => fetch(`${url}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hearth': '1', origin, ...h }, body });
    expect((await post('api/login', JSON.stringify({ password: 'wrong password here' }))).status).toBe(401);
    expect((await post('api/login', JSON.stringify({ password }), { origin: 'https://evil.example' })).status).toBe(403);
    const ok = await post('api/login', JSON.stringify({ password }), { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0' }); expect(ok.status).toBe(200);
    const cookie = ok.headers.get('set-cookie')!; expect(cookie).toMatch(/HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/); say('Signed in through the internet; the cookie is Secure.');
    const dev = (await e.api.remoteStatus()).devices[0]; say(`The device is seen from ${dev.address}`); expect(dev.address).not.toMatch(/^(127\.|::1)/);
    const app = await fetch(url, { headers: { cookie: cookie.split(';')[0] } }); expect(await app.text()).toContain('rel="manifest"');
    // A chat over the live connection.
    const ws = new WebSocket(`${url.replace('https', 'wss')}ws`, { headers: { cookie: cookie.split(';')[0], origin } }); const got: any[] = []; ws.on('message', (d) => got.push(JSON.parse(String(d))));
    await new Promise<void>((done, fail) => { ws.once('open', () => done()); ws.once('error', fail); });
    const ask = async (id: string, method: string, args: unknown[]) => { ws.send(JSON.stringify({ id, method, args })); for (let i = 0; i < 200; i++) { const a = got.find((x) => x.id === id); if (a) return a; await wait(50); } throw new Error(`No answer to ${method}`); };
    const c = (await ask('1', 'createConversation', [{}])).value; await ask('2', 'sendMessage', [c.id, 'Hi from far away']);
    for (let i = 0; i < 200 && !got.some((x) => x.event?.type === 'message' && x.event.message.content === 'Hello through the internet.'); i++) await wait(50);
    expect(got.some((x) => x.event?.type === 'message' && x.event.message.content === 'Hello through the internet.')).toBe(true); say('A chat over the internet works, with streaming events.');
    ws.close();
    // Off again: Tailscale no longer serves the address.
    s = await e.api.updateRemote({ funnel: false }); expect(s.tailscale.funnelOn).toBe(false);
    const served = execFileSync(findTailscale(), ['funnel', 'status', '--json'], { encoding: 'utf8' }); say(`Funnel status after switching off: ${served.trim() || '{}'}`); expect(served).not.toContain(`127.0.0.1:${port}`);
    const after = await fetch(`${url}api/health`, { signal: AbortSignal.timeout(15000) }).then((r) => `${r.status}`, (x) => `error: ${(x as Error).cause ?? (x as Error).message}`); say(`The address after switching off: ${after}`); expect(after).not.toBe('200');
    say('DONE');
  } catch (x) { say(`FAILED: ${(x as Error).message}`); throw x; } finally { await e.shutdown(); await fake.close(); }
}, 1800000);
