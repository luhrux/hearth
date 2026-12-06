// Hearth in a phone's browser: the real engine and the built interface, Chromium with the sizes and touch of phones.
// WebKit is not installed here, so the iPhone size is tried in Chromium; Safari itself was not tested.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium, devices, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Engine } from '../../src/backend/engine';
import { Tailscale } from '../../src/backend/remote/tailscale';
import { fakeOllama, tmp, type Reply } from '../unit/helpers';

/** The browser that Hearth downloads for its own browser tool, when it is there. Otherwise the one of Playwright. */
const shell = () => { const root = path.resolve('runtime/browsers'); const d = fs.existsSync(root) ? fs.readdirSync(root).find((n) => n.startsWith('chromium_headless_shell-')) : undefined; if (!d) return undefined; const dir = fs.readdirSync(path.join(root, d)).find((n) => n.startsWith('chrome-headless-shell')); const f = dir && path.join(root, d, dir, process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'); return f && fs.existsSync(f) ? f : undefined; };
const PASSWORD = 'a long phone password';
const shots = path.resolve('logs/shots/remote'); const webRoot = path.resolve('out/renderer');
const freePort = () => new Promise<number>((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => done(p)); }); });
const replies: Reply[] = [
  { content: 'Here is a table and some code.\n\n| Part | State |\n| --- | --- |\n| Server | Running on the PC with a long description that should wrap on a phone |\n\n```python\nfor i in range(3):\n    print("a very long line of code that must scroll sideways inside its block and not move the page", i)\n```' },
  { content: 'I read your note. It says hello from the phone.', delay: 40 },
  (body: any) => ({ content: `Answer from ${body.model}.` }),
];

let e: Engine; let fake: Awaited<ReturnType<typeof fakeOllama>>; let browser: Browser; let base = ''; const errors: string[] = [];
beforeAll(async () => {
  if (!fs.existsSync(path.join(webRoot, 'index.html'))) throw new Error('Build the app first: npx electron-vite build');
  fs.rmSync(shots, { recursive: true, force: true }); fs.mkdirSync(shots, { recursive: true });
  fake = await fakeOllama(replies, undefined, ['fake:1b', 'fake:7b']); const dataDir = tmp('hearth-remote-'); const ws = tmp('hearth-remote-ws-');
  e = new Engine({ dataDir, webRoot, emit: () => undefined, trash: async () => undefined, app: { version: '0.7.0', way: 'manual' }, remote: { tailscale: new Tailscale({ exe: () => '' }), addresses: () => [] } });
  e.settings.update({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: ws, setupDone: true, userName: 'Robin' });
  await e.api.setRemotePassword(PASSWORD); const port = await freePort(); await e.api.updateRemote({ enabled: true, port: port - 1 }); base = `http://127.0.0.1:${port}`;
  browser = await chromium.launch({ executablePath: shell() });
});
afterAll(async () => { await browser?.close(); await e?.shutdown(); await fake?.close(); });

async function phone(name: 'Pixel 7' | 'iPhone 14', landscape = false): Promise<{ ctx: BrowserContext; page: Page }> {
  const d = devices[landscape ? `${name} landscape` : name]; const ctx = await browser.newContext({ ...d, defaultBrowserType: undefined } as never); const page = await ctx.newPage();
  page.on('pageerror', (x) => errors.push(x.message)); page.on('console', (m) => { if (m.type() === 'error' && !/401|Failed to load resource/.test(m.text())) errors.push(m.text()); }); page.setDefaultTimeout(15000);
  return { ctx, page };
}
const shot = (page: Page, n: string) => page.screenshot({ path: path.join(shots, `${n}.png`), animations: 'disabled' });
/** Nothing may stick out to the side, which would let the whole page move sideways. */
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
async function signIn(page: Page) {
  await page.goto(`${base}/`); await page.waitForURL('**/login'); await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('What shall we make, Robin?').waitFor();
}

describe('On an Android phone', () => {
  let ctx: BrowserContext; let page: Page;
  beforeAll(async () => ({ ctx, page } = await phone('Pixel 7')));
  afterAll(() => ctx.close());

  it('refuses a wrong password, then signs in and remembers the device', async () => {
    await page.goto(`${base}/`); await page.waitForURL('**/login'); await shot(page, 'a1-login'); await noSideways(page);
    await page.getByLabel('Password').fill('not the password'); await page.getByRole('button', { name: 'Sign in' }).click(); await page.getByText('This password is not right.').waitFor();
    await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click(); await page.getByText('What shall we make, Robin?').waitFor();
    await shot(page, 'a2-start'); await noSideways(page);
    expect((await e.api.remoteStatus()).devices).toMatchObject([{ device: 'Chrome on Android', online: true }]);
    const cookie = (await ctx.cookies())[0]; expect(cookie).toMatchObject({ name: 'hearth', httpOnly: true, sameSite: 'Strict' });
  });
  it('chats with streaming, and shows tables and code without moving the page sideways', async () => {
    const box = page.getByRole('textbox', { name: 'Message', exact: true }); await box.fill('Show me a table'); await page.getByRole('button', { name: 'Send' }).click();
    await page.getByText('Here is a table and some code.').waitFor(); await page.locator('pre').first().waitFor(); await shot(page, 'a3-answer'); await noSideways(page);
    // Enter makes a new line on a phone; the button sends.
    await box.fill('line one'); await box.press('Enter'); expect(await box.inputValue()).toBe('line one\n'); await box.fill('');
  });
  it('sends a file from the phone with a message', async () => {
    const chooser = page.waitForEvent('filechooser'); await page.getByRole('button', { name: 'Attach files' }).click();
    await (await chooser).setFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('hello from the phone') });
    await page.locator('.chip', { hasText: 'note.txt' }).waitFor(); await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Read my note'); await page.getByRole('button', { name: 'Send' }).click();
    await page.getByText('I read your note.').waitFor(); await shot(page, 'a4-upload');
    const sent = fake.requests.at(-1).messages.map((m: { content: string }) => m.content).join('\n'); expect(sent).toContain('hello from the phone');
  });
  it('opens the conversation list over the chat, and closes it with a tap beside it', async () => {
    await page.getByRole('button', { name: 'Show sidebar' }).click(); await page.locator('.side').getByRole('button', { name: 'New conversation' }).waitFor(); await shot(page, 'a5-sidebar'); await noSideways(page);
    await page.getByRole('button', { name: 'Close the side panel' }).click({ position: { x: 400, y: 400 } }); await page.locator('.side').waitFor({ state: 'detached' });
  });
  it('switches the model', async () => {
    await page.locator('.composer .bar').getByText('fake:1b').click(); await page.getByRole('button', { name: /fake:7b/ }).waitFor(); await shot(page, 'a6-models'); await noSideways(page); await page.getByRole('button', { name: /fake:7b/ }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Which model?'); await page.getByRole('button', { name: 'Send' }).click();
    await page.getByText('Answer from fake:7b.').waitFor(); expect(fake.requests.at(-1).model).toBe('fake:7b');
  });
  it('opens settings full screen, with the dashboard of the PC and this device', async () => {
    await page.getByRole('button', { name: 'Show sidebar' }).click(); await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Your PC' }).click(); await page.getByText(/^Online. Hearth 0.7.0/).waitFor(); await page.getByText('Processor').waitFor(); await shot(page, 'a7-dashboard'); await noSideways(page);
    await page.getByRole('button', { name: 'Remote access' }).click(); await page.getByText(/You use Hearth on your PC from Chrome on Android/).waitFor(); await shot(page, 'a8-remote'); await noSideways(page);
    await page.getByRole('button', { name: 'Close settings' }).click();
  });
  it('keeps the conversation when the page is loaded again, after a lost connection and after a restart, even in the middle of an answer', async () => {
    await page.reload(); await page.getByText('Answer from fake:7b.').waitFor();
    // A long answer is being written when the connection breaks. After it is back, the whole answer is there.
    replies.push({ content: `${'A long answer streams in parts. '.repeat(30)}The end.`, delay: 1500 });
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Write a lot'); await page.getByRole('button', { name: 'Send' }).click();
    await page.waitForTimeout(600); for (const ws of (e.remote as any).clients.keys()) ws.terminate();
    await page.getByText('The end.').waitFor({ timeout: 20000 }); expect(await page.getByText('Write a lot').count()).toBe(1);
    // Hearth stops listening and starts again, as after a restart of the PC side.
    await e.api.updateRemote({ enabled: false }); await page.getByText(/cannot be reached/).waitFor(); await shot(page, 'a9-offline'); await e.api.updateRemote({ enabled: true });
    await expect(page.getByText(/cannot be reached/).waitFor({ state: 'detached', timeout: 20000 })).resolves.toBeUndefined(); await page.getByText('The end.').waitFor(); await noSideways(page);
  });
  it('is signed out when the PC signs the device out', async () => {
    const id = (await e.api.remoteStatus()).devices[0].id; await e.api.revokeDevice(id); await page.waitForURL('**/login'); await shot(page, 'a10-signed-out');
  });
});

describe('Other sizes', () => {
  for (const [name, landscape] of [['iPhone 14', false], ['iPhone 14', true], ['Pixel 7', true]] as const) {
    it(`fits ${name}${landscape ? ' turned sideways' : ''}`, async () => {
      const { ctx, page } = await phone(name, landscape); await signIn(page); await noSideways(page);
      const c = (await e.api.listConversations())[0]; await page.evaluate(() => localStorage.setItem('hearth.current', '')); void c;
      await shot(page, `b-${name.replace(' ', '')}${landscape ? '-landscape' : ''}`); await ctx.close();
    });
  }
});

it('had no errors in the page', () => { expect(errors).toEqual([]); });
