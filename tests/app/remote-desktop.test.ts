// The Remote access page in the real desktop window. The home network part is left off here, because it would make
// the firewall of the system ask on the test computer; the unit tests try it on 127.0.0.1. Funnel is never switched on.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Engine } from '../../src/backend/engine';
import { fakeOllama, tmp } from '../unit/helpers';

const shots = path.resolve('logs/shots'); const dataDir = tmp('hearth-remote-ui-'); const errors: string[] = [];
let app: ElectronApplication; let page: Page; let fake: Awaited<ReturnType<typeof fakeOllama>>; let port = 0;
const freePort = () => new Promise<number>((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => done(p)); }); });

beforeAll(async () => {
  fs.mkdirSync(shots, { recursive: true }); fake = await fakeOllama([]); port = await freePort();
  const e = new Engine({ dataDir, emit: () => undefined, trash: async () => undefined }); e.settings.update({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: tmp('hearth-remote-ws-'), setupDone: true, userName: 'Robin' }); await e.shutdown();
  fs.writeFileSync(path.join(dataDir, 'remote.json'), JSON.stringify({ port: port - 1 }));
  const env = Object.fromEntries(Object.entries({ ...process.env, HEARTH_DATA_DIR: dataDir }).filter(([k, v]) => v !== undefined && k !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>;
  app = await _electron.launch(process.env.HEARTH_EXE ? { executablePath: process.env.HEARTH_EXE, env } : { args: ['.'], env }); page = await app.firstWindow(); await page.setViewportSize({ width: 1440, height: 900 }); page.setDefaultTimeout(15000);
  page.on('pageerror', (x) => errors.push(x.message)); await page.getByText('What shall we make, Robin?').waitFor();
});
afterAll(async () => { await app?.close(); await fake?.close(); });

it('sets a password, turns remote access on, lists the device that signs in, and signs it out', async () => {
  await page.keyboard.press('Control+,'); await page.getByRole('button', { name: 'Remote access' }).click(); await page.getByText('1. A password for other devices').waitFor();
  const allow = page.getByRole('switch', { name: 'Allow other devices' }).or(page.getByRole('checkbox', { name: 'Allow other devices' })).first();
  await allow.click(); await page.getByText('Set a password first.').first().waitFor();
  await page.locator('#rp1').fill('short'); await page.locator('#rp2').fill('short'); await page.getByRole('button', { name: 'Set the password' }).click(); await page.getByText(/at least 10 characters/).last().waitFor();
  await page.locator('#rp1').fill('a good long password'); await page.locator('#rp2').fill('a good long password'); await page.getByRole('button', { name: 'Set the password' }).click();
  await page.getByText('A password is set. A new one signs out every device.').waitFor();
  expect(fs.readFileSync(path.join(dataDir, 'remote.json'), 'utf8')).not.toContain('a good long password');
  await allow.click(); const url = `http://127.0.0.1:${port}/`; await page.getByText(url, { exact: true }).waitFor();
  const r = await fetch(`${url}api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hearth': '1', origin: url.slice(0, -1), 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1' }, body: JSON.stringify({ password: 'a good long password' }) });
  expect(r.status).toBe(200); await page.getByText('Safari on iPhone').waitFor(); await page.screenshot({ path: path.join(shots, 'r1-remote-settings.png') });
  await page.getByRole('button', { name: 'Check now' }).click(); await page.getByText(`${url} answers.`).waitFor();
  await page.locator('.rows').filter({ hasText: 'Safari on iPhone' }).getByRole('button', { name: 'Sign out' }).click(); await page.getByText('No device has signed in yet.').waitFor();
  const me = await fetch(`${url}api/me`, { headers: { cookie: String(r.headers.get('set-cookie')).split(';')[0] } }); expect(me.status).toBe(401);
  await allow.click(); await expect(fetch(`${url}login`)).rejects.toThrow();
  await page.getByRole('button', { name: 'Your PC' }).click(); await page.getByText('Processor').waitFor(); await page.screenshot({ path: path.join(shots, 'r2-your-pc.png') });
  expect(errors).toEqual([]);
});
