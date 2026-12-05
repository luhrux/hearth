// PDF files, pictures in the chat, reading aloud and dictation in the real window, with scripted services.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readDocument } from '../../src/backend/documents/read';
import { Engine } from '../../src/backend/engine';
import { call, fakeOllama, tmp } from '../unit/helpers';

const shots = path.resolve('logs/shots'); const workspace = tmp('hearth-ui-ws-'); const dataDir = tmp('hearth-ui-'); const errors: string[] = []; const heard: number[] = [];
let app: ElectronApplication; let page: Page; let fake: Awaited<ReturnType<typeof fakeOllama>>; let speech: http.Server;
const shot = (n: string) => page.screenshot({ animations: 'disabled', path: path.join(shots, `${n}.png`) });
const REPORT = `# Quarterly report\n\nSales grew by **12 percent**. See [the source](https://example.com).\n\n| Month | Sales |\n| --- | ---: |\n| April | 1,200 |\n| May | 1,344 |\n\n1. First point\n2. Second point\n\n![Our logo](logo.png)\n\n\`\`\`\nnpm test\n\`\`\`\n`;

beforeAll(async () => {
  fs.mkdirSync(shots, { recursive: true }); fs.copyFileSync('build-resources/icon.png', path.join(workspace, 'logo.png'));
  fake = await fakeOllama([call('create_document', { path: 'report.pdf', content: REPORT }), call('view_image', { path: 'logo.png' }), { content: 'I wrote **report.pdf** and looked at the logo.' },
    call('create_chart', { path: 'sales.png', type: 'bar', title: 'Sales', labels: ['April', 'May', 'June'], series: [{ name: 'Shop', values: [1200, 1344, 980] }] }), call('clipboard', { action: 'write', text: 'Copied by Hearth' }), call('screenshot', {}), { content: 'The chart is ready.' }], ['completion', 'tools', 'vision']);
  speech = http.createServer((q, r) => { let n = 0; q.on('data', (d) => (n += d.length)); q.on('end', () => { heard.push(n); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ text: 'Please add a chart.' })); }); }); await new Promise<void>((x) => speech.listen(0, '127.0.0.1', x));
  const e = new Engine({ dataDir, emit: () => undefined, trash: async () => undefined }); e.settings.update({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: workspace, setupDone: true, userName: 'Robin', speechUrl: `http://127.0.0.1:${(speech.address() as any).port}` });
  e.db.saveSchedule({ id: 'sched-1', kind: 'reminder', text: 'Call the bakery', repeat: 'daily', time: '17:00', days: [], at: 0, conversationId: null, workspace, nextRun: Date.now() + 3600000, lastRun: null, createdAt: Date.now() });
  await e.api.saveMcp({ name: 'Notes', transport: 'stdio', command: 'x.exe', args: [], env: { NOTES_KEY: 'plain-secret-value' }, url: '', enabled: false, approvedTools: [] }); await e.shutdown();
  const env = Object.fromEntries(Object.entries({ ...process.env, HEARTH_DATA_DIR: dataDir }).filter(([k, v]) => v !== undefined && k !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>;
  const flags = ['--use-fake-device-for-media-stream']; app = await _electron.launch(process.env.HEARTH_EXE ? { executablePath: process.env.HEARTH_EXE, args: flags, env } : { args: ['.', ...flags], env }); page = await app.firstWindow(); page.setDefaultTimeout(20000); page.on('pageerror', (x) => errors.push(x.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.getByText('What shall we make, Robin?').waitFor(); await page.emulateMedia({ colorScheme: 'dark' });
});
afterAll(async () => { await app?.close(); await fake?.close(); speech?.closeAllConnections(); speech?.close(); });

it('makes a real PDF and shows pictures in the chat', async () => {
  await page.getByLabel('Message', { exact: true }).fill('Write the report as a PDF'); await page.keyboard.press('Enter'); await page.getByText('looked at the logo').waitFor(); await page.locator('.pictures img').first().waitFor(); await page.waitForTimeout(400); await shot('d1-pictures');
  const bytes = fs.readFileSync(path.join(workspace, 'report.pdf')); expect(bytes.subarray(0, 5).toString()).toBe('%PDF-'); const { pages } = await readDocument(bytes, 'report.pdf'); expect(pages.join(' ')).toMatch(/Quarterly report[\s\S]*12 percent[\s\S]*April[\s\S]*1,344/); fs.mkdirSync('logs/documents', { recursive: true }); fs.writeFileSync('logs/documents/report.pdf', bytes);
  const { images } = fake.requests[2].messages.at(-1); expect(images).toHaveLength(1);
});

it('draws a chart, copies a result and looks at the screen inside the real app', async () => {
  const before = await app.evaluate(({ clipboard }) => clipboard.readText());
  try {
    await page.getByLabel('Message', { exact: true }).fill('Draw the sales'); await page.keyboard.press('Enter');
    await page.getByRole('alertdialog').waitFor(); expect(await page.getByRole('alertdialog').innerText()).toContain('Look at your screen'); await page.getByRole('button', { name: 'Allow once' }).click();
    await page.getByText('The chart is ready.').waitFor(); await page.waitForTimeout(400); if (process.env.CI) await shot('d11-chart'); // The chat shows the real screen, which must stay private on a personal computer.
    const png = fs.readFileSync(path.join(workspace, 'sales.png')); expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 720]); expect(png.length).toBeGreaterThan(5000); const corners = await app.evaluate(({ nativeImage }, p) => { const b = nativeImage.createFromPath(p).toBitmap(); return [[1195, 715], [1195, 300], [600, 715]].map(([x, y]) => [...b.subarray((y * 1200 + x) * 4, (y * 1200 + x) * 4 + 3)]); }, path.join(workspace, 'sales.png')); expect(corners).toEqual([[255, 255, 255], [255, 255, 255], [255, 255, 255]]);
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Copied by Hearth');
    const shotOf = fake.requests.at(-1).messages.filter((m: any) => m.images?.length); expect(shotOf.length).toBeGreaterThanOrEqual(2);
  } finally {
    await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), before); fs.rmSync(path.join(dataDir, 'screens'), { recursive: true, force: true });
  }
});

it('encrypts secrets of MCP servers, and takes none where that is impossible', async () => {
  // Windows can always do it. A Linux without a password store cannot, and then no new secret may be stored.
  const can = process.platform === 'win32' || await app.evaluate(({ safeStorage }) => safeStorage.isEncryptionAvailable() && !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend()));
  if (!can) { expect(await page.evaluate(() => (window as any).hearth.call('saveMcp', [{ name: 'Other', transport: 'stdio', command: 'x', args: [], env: { KEY: 'new-secret-value' }, url: '', enabled: false, approvedTools: [] }]).then(() => 'saved', (e: Error) => e.message))).toMatch(/password|keyring/i); expect(await page.evaluate(async () => (await (window as any).hearth.call('listMcp', [])).length)).toBe(1); return; }
  const db = fs.readFileSync(path.join(dataDir, 'hearth.db')).toString('latin1') + (fs.existsSync(path.join(dataDir, 'hearth.db-wal')) ? fs.readFileSync(path.join(dataDir, 'hearth.db-wal')).toString('latin1') : ''); expect(db.includes('sealed:1:')).toBe(true);
  expect(await page.evaluate(async () => (await (window as any).hearth.call('listMcp', []))[0].env.NOTES_KEY)).toBe('plain-secret-value');
});

it('writes down what is said, and only when a service is set up', async () => {
  await page.getByRole('button', { name: 'Dictate' }).click(); await page.getByRole('button', { name: 'Finish dictation' }).waitFor(); await page.waitForTimeout(1300); await shot('d2-dictate'); await page.getByRole('button', { name: 'Finish dictation' }).click();
  await expect.poll(() => page.getByLabel('Message', { exact: true }).inputValue()).toBe('Please add a chart.'); expect(heard[0]).toBeGreaterThan(20000); await page.getByRole('button', { name: 'Dictate' }).click(); await page.getByRole('button', { name: 'Cancel dictation' }).click(); expect(heard).toHaveLength(1);
  expect(await page.evaluate(() => navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'allowed', (e) => e.name))).toBe('NotAllowedError');
});

it('offers the picture generator with its size, and downloads nothing before the click', async () => {
  await page.keyboard.press('Control+n'); const card = page.locator('.idea', { hasText: 'Make a picture' }); await card.waitFor(); await page.waitForTimeout(300); await shot('d4-ideas'); await card.click();
  const box = page.getByRole('region', { name: 'Create pictures' }); await box.getByRole('button', { name: /^Download \(6\.\d GB\)$/ }).waitFor(); await box.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await shot('d5-generator'); expect(fs.existsSync(path.join(dataDir, 'runtime'))).toBe(false);
  // The states of a download, without downloading 6 GB.
  const show = (status: object) => app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].webContents.send('event', { type: 'pictures', status: s }), { state: 'missing', what: '', completed: 0, total: 0, size: 0, error: '', ...status });
  await show({ state: 'installing', what: 'Downloading the picture model', completed: 3e9, total: 6.7e9 }); await box.getByText(/Downloading the picture model, /).waitFor(); await box.getByRole('button', { name: 'Cancel' }).waitFor(); await shot('d6-generator-loading');
  await show({ state: 'ready' }); await box.getByRole('button', { name: 'Make a test picture' }).waitFor(); await shot('d7-generator-ready'); await box.getByRole('button', { name: 'Remove' }).click(); await page.getByRole('button', { name: 'Keep it' }).click(); await show({ size: 6.7e9, error: 'There is not enough space.' }); await box.getByRole('alert').waitFor(); await page.keyboard.press('Escape');
});

it('offers the built-in speech recognition with its size, and downloads nothing before the click', async () => {
  await page.keyboard.press('Control+,'); await page.locator('.tabs').getByRole('button', { name: 'Pictures and speech' }).click();
  const box = page.getByRole('region', { name: 'Speech recognition' }); await box.getByRole('button', { name: /^Download \(\d{3} MB\)$/ }).waitFor(); await box.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await shot('d8-speech'); expect(fs.existsSync(path.join(dataDir, 'runtime', 'speech'))).toBe(false);
  await page.getByText('Another speech program').waitFor(); await page.keyboard.press('Escape');
});

it('lists what is scheduled, removes it, and shows reminders', async () => {
  await page.keyboard.press('Control+,'); await page.locator('.tabs').getByRole('button', { name: 'Scheduled' }).click(); await page.getByText('Reminder every day at 17:00: Call the bakery').waitFor(); await page.waitForTimeout(300); await shot('d9-scheduled');
  await page.getByRole('button', { name: 'Remove schedule' }).click(); await page.getByText('Nothing is scheduled.').waitFor(); await page.keyboard.press('Escape');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('event', { type: 'reminder', text: 'Water the tomatoes', conversationId: null })); await page.getByText('Reminder: Water the tomatoes').waitFor(); await shot('d10-reminder');
});

it('opens the Ko-fi page from the support button, which can be switched off', async () => {
  await app.evaluate(({ shell }) => { (globalThis as any).opened = []; shell.openExternal = async (u: string) => { (globalThis as any).opened.push(u); }; });
  const button = page.getByRole('button', { name: 'Help me buy a fursuit' }); await button.click(); expect(await app.evaluate(() => (globalThis as any).opened)).toEqual(['https://ko-fi.com/luhrux']); await shot('d10-support');
  await page.keyboard.press('Control+,'); await page.getByText('Show "Help me buy a fursuit"').click(); await page.keyboard.press('Escape'); await button.waitFor({ state: 'detached' }); expect(await page.locator('.idea', { hasText: 'fursuit' }).count()).toBe(0);
  await page.keyboard.press('Control+,'); await page.getByText('Show "Help me buy a fursuit"').click(); await page.keyboard.press('Escape'); await button.waitFor();
});

it('asks once before full autonomy is switched on', async () => {
  const menu = () => page.getByRole('button', { name: 'What the assistant may do' }); await menu().click(); await page.getByRole('button', { name: /^Full autonomy/ }).click();
  const sure = page.getByRole('dialog', { name: 'Switch on full autonomy?' }); await sure.waitFor(); await page.waitForTimeout(300); await shot('d11-full-autonomy'); await sure.getByRole('button', { name: 'Cancel' }).click(); await expect.poll(() => menu().innerText()).toContain('Work freely');
  await menu().click(); await page.getByRole('button', { name: /^Full autonomy/ }).click(); await sure.getByRole('button', { name: 'Switch it on' }).click(); await expect.poll(() => menu().innerText()).toContain('Full autonomy');
  await menu().click(); await page.getByRole('button', { name: /^Work freely/ }).click(); await expect.poll(() => menu().innerText()).toContain('Work freely'); expect(await sure.count()).toBe(0);
});

it('can hide suggestions of the start page', async () => {
  await page.keyboard.press('Control+,'); const box = page.getByRole('region', { name: 'Suggestions on the start page' }); await box.scrollIntoViewIfNeeded(); await shot('d8-suggestions');
  for (const n of ['Research', 'Make a picture']) await box.locator('label', { hasText: n }).locator('input').uncheck(); await page.keyboard.press('Escape');
  await page.locator('.idea', { hasText: 'Build something' }).waitFor(); for (const n of ['Research', 'Make a picture']) expect(await page.locator('.idea', { hasText: n }).count()).toBe(0); await shot('d9-fewer-ideas');
  await page.keyboard.press('Control+,'); await box.locator('label', { hasText: 'Research' }).locator('input').check(); await page.keyboard.press('Escape'); await page.locator('.idea', { hasText: 'Research' }).waitFor();
});

it('has settings for voices and local services', async () => {
  await page.keyboard.press('Control+,'); await page.locator('.tabs').getByRole('button', { name: 'Pictures and speech' }).click(); await page.waitForTimeout(400); await shot('d3-media'); await page.getByRole('button', { name: 'Try it' }).first().click(); await page.getByText('The speech service works').waitFor();
  const address = page.getByLabel('Address of a speech service'); await address.fill('https://speech.example.com'); await address.blur(); await page.getByText('only use programs on this computer').waitFor(); await address.fill(''); await address.blur(); await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Dictate' }).waitFor({ state: 'detached' });
  expect(await page.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'allowed', (e) => e.name))).toBe('NotAllowedError'); expect(errors).toEqual([]);
});
