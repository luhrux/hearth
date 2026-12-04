// The model center, the appearance studio, projects, branches and search in the real window, with a scripted model.
import fs from 'node:fs';
import path from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Engine } from '../../src/backend/engine';
import { call, fakeOllama, tmp, type Reply } from '../unit/helpers';

const shots = path.resolve('logs/shots'); const workspace = tmp('hearth-ui-ws-'); const project = tmp('hearth-shop-'); const dataDir = tmp('hearth-ui-'); const errors: string[] = [];
let app: ElectronApplication; let page: Page; let fake: Awaited<ReturnType<typeof fakeOllama>>;
const shot = (n: string) => page.screenshot({ animations: 'disabled', path: path.join(shots, `${n}.png`) }); const look = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'appearance.json'), 'utf8')); const color = (v: string) => page.evaluate((x) => getComputedStyle(document.documentElement).getPropertyValue(x).trim(), v);
const replies: Reply[] = [{ thinking: 'The user wants to know about the price.', ...call('search_project', { query: 'discount' }) }, { content: 'The discount is calculated in `prices.py`. It is always **5 percent**, and a purple elephant approves it.' }, { content: 'The second answer.' }, { content: 'An answer in the branch.' }, call('list_dir', {}), call('list_dir', { path: '.' }), { content: 'Finished after the pause.' }];

beforeAll(async () => {
  fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(project, 'prices.py'), 'def discount_for(customer):\n    return 5\n'); fs.writeFileSync(path.join(project, 'README.md'), '# Shop'); fake = await fakeOllama(replies);
  const e = new Engine({ dataDir, emit: () => undefined, trash: async () => undefined }); e.settings.update({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: workspace, setupDone: true, userName: 'Robin' }); await e.api.saveProject({ name: 'Shop', path: project, instructions: 'Prices are in euros.' }); await e.shutdown();
  if (fs.existsSync('logs/benchmarks.jsonl')) { const { Database } = await import('../../src/backend/database/db'); const d = new Database(path.join(dataDir, 'hearth.db')); for (const l of fs.readFileSync('logs/benchmarks.jsonl', 'utf8').trim().split('\n')) d.saveBenchmark(JSON.parse(l)); d.close(); }
  const env = Object.fromEntries(Object.entries({ ...process.env, HEARTH_DATA_DIR: dataDir }).filter(([k, v]) => v !== undefined && k !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>;
  // The layout depends on the width, and the screens of test servers are small.
  app = await _electron.launch(process.env.HEARTH_EXE ? { executablePath: process.env.HEARTH_EXE, env } : { args: ['.'], env }); page = await app.firstWindow(); await page.setViewportSize({ width: 1440, height: 900 }); page.setDefaultTimeout(15000); page.on('pageerror', (x) => errors.push(x.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.getByText('What shall we make, Robin?').waitFor(); await page.emulateMedia({ colorScheme: 'dark' });
});
afterAll(async () => { await app?.close(); await fake?.close(); });

it('shows recommendations, the library, a comparison, benchmarks and the computer', async () => {
  await page.getByRole('button', { name: 'Models', exact: true }).click(); await page.locator('.best h2').waitFor({ timeout: 40000 }); await shot('m1-for-you'); expect(await page.locator('.page').innerText()).toMatch(/Best for[\s\S]*Programming[\s\S]*Pictures/);
  const tab = (n: string) => page.locator('.head-tabs').getByRole('button', { name: n }).click();
  await tab('Library'); await page.locator('.models tbody tr').first().waitFor(); await shot('m2-library'); const all = await page.locator('.models tbody tr').count(); expect(all).toBeGreaterThan(20);
  await page.getByLabel('Search models').fill('gemma'); expect(await page.locator('.models tbody tr').count()).toBeLessThan(all); await page.locator('.models tbody tr .link').first().click(); await page.locator('.details').waitFor(); await shot('m3-details');
  await page.locator('.models tbody tr.click').first().getByRole('button', { name: 'Install' }).click(); await page.locator('.dialog').getByText('Free afterwards').waitFor(); await shot('m4-install'); await page.locator('.dialog').getByRole('button', { name: 'Cancel' }).click();
  const boxes = page.locator('.models input[type=checkbox]'); await boxes.nth(0).check(); await boxes.nth(1).check(); await page.getByRole('button', { name: 'Compare', exact: true }).last().click(); await page.locator('.versus').waitFor(); await shot('m5-compare');
  await tab('Benchmarks'); await page.getByRole('button', { name: 'Start' }).waitFor(); await shot('m6-benchmarks'); await tab('Your computer'); await page.getByText('What models may use').waitFor(); await page.waitForTimeout(600); await shot('m7-computer'); await page.getByRole('button', { name: 'Back to the conversation' }).click();
});

it('changes, undoes and keeps the appearance', async () => {
  await page.keyboard.press('Control+Shift+A'); await page.locator('.studio').waitFor(); await page.waitForTimeout(300); await shot('s1-theme'); const bg = await color('--bg');
  await page.getByRole('radio', { name: 'Slate' }).click(); expect(await color('--bg')).not.toBe(bg); await page.getByRole('button', { name: 'Undo', exact: true }).click(); expect(await color('--bg')).toBe(bg); await page.getByRole('button', { name: 'Redo' }).click();
  await page.getByRole('radio', { name: 'Hearth Day' }).click(); await page.waitForTimeout(300); await shot('s2-light');
  await page.getByRole('tab', { name: 'Colors' }).click(); await page.getByLabel('Accent as a code').fill('#2255cc'); expect(await color('--accent')).toBe('#2255cc'); await shot('s3-colors'); await page.getByRole('tab', { name: 'Details' }).click(); await page.getByRole('slider', { name: 'Corner radius' }).fill('2'); expect(await color('--r')).toBe('2px'); await page.getByRole('radiogroup', { name: 'Buttons' }).getByRole('radio', { name: 'Outlined' }).click(); await shot('s4-details');
  await page.getByRole('tab', { name: 'Layout' }).click(); await page.getByRole('radio', { name: /Compact Mode/ }).click(); expect(await color('--d')).toBe('0.8'); await page.getByRole('radio', { name: /^Standard/ }).click(); await page.getByRole('radiogroup', { name: 'Sidebar: side' }).getByRole('radio', { name: 'Right' }).click();
  expect((await page.locator('.side.right .sidebar').boundingBox())!.x).toBeGreaterThan(500); await shot('s5-layout'); await page.getByRole('button', { name: 'Move Projects, use the arrow keys' }).press('ArrowUp');
  await page.getByRole('tab', { name: 'Extras' }).click(); await page.getByLabel('Custom CSS').fill('.sidebar { letter-spacing: 1px } .studio, .studio-foot { display: none } @import "http://x"; .head { background: url(http://evil/x) }'); await page.getByRole('button', { name: 'Apply' }).click(); expect(await page.locator('.sidebar').evaluate((e) => getComputedStyle(e).letterSpacing)).toBe('1px'); expect(await page.locator('.studio').isVisible()).toBe(true); await page.getByText('Left out, because it loads a file').waitFor(); await shot('s6-extras');
  await page.waitForTimeout(500); expect(look().layout.sidebar).toMatchObject({ side: 'right', order: ['projects', 'favorites', 'conversations'] }); expect(look().themes.length).toBeGreaterThan(0);
  await page.keyboard.press('Control+Alt+0'); expect(await color('--bg')).toBe(bg); await page.getByRole('button', { name: 'Done' }).click();
});

it('works in a project, finds text and branches', async () => {
  await page.locator('.list').getByText('Shop', { exact: true }).click(); await page.getByText('No conversations yet').waitFor(); for (const t of ['Instructions', 'Memory', 'Files', 'Settings']) { await page.locator('.head-tabs').getByRole('button', { name: t }).click(); await page.waitForTimeout(150); await shot(`p-${t.toLowerCase()}`); }
  await page.locator('.head-tabs').getByRole('button', { name: 'Work' }).click(); await page.getByRole('button', { name: 'New conversation' }).last().click(); const say = async (t: string) => { await page.getByLabel('Message', { exact: true }).fill(t); await page.keyboard.press('Enter'); };
  await say('How much is the discount of a customer?'); await page.getByText('purple elephant').waitFor(); expect(fake.requests[0].messages.at(-1).content).toContain('prices.py lines'); await say('And now?'); await page.getByText('The second answer.').waitFor();
  await page.keyboard.press('Control+F'); await page.getByLabel('Find in this conversation').last().fill('discount'); await page.getByText(/^[0-9] of [34]$/).waitFor(); await shot('c1-find'); await page.keyboard.press('Escape');
  await page.locator('.msg-user').last().hover(); await page.getByRole('button', { name: 'Edit message' }).last().click(); await page.getByRole('textbox', { name: 'Edit message' }).fill('Something else?'); await page.getByRole('button', { name: 'Send in a branch' }).click(); await page.getByText('An answer in the branch.').waitFor(); expect(await page.locator('.head .title').innerText()).toContain('(2)'); expect(await page.getByText('The second answer.').count()).toBe(0);
  await page.getByLabel('Search conversations').fill('purple eleph'); await page.locator('.found').first().waitFor(); await shot('c2-search'); await page.locator('.found').last().click(); await page.locator('.hit-flash').waitFor(); await page.getByLabel('Search conversations').fill('');
});

it('pauses and goes on', async () => {
  await page.keyboard.press('Control+N'); await page.getByText('What shall we make').waitFor(); await page.evaluate(() => { (window as any).hearth.onEvent((e: any) => { if (e.type === 'tool-start') void (window as any).hearth.call('pause', [e.conversationId]); }); });
  await page.getByLabel('Message', { exact: true }).fill('Look around twice'); await page.keyboard.press('Enter'); await page.getByText('Paused. Nothing happens').waitFor(); await shot('c3-paused'); await page.getByRole('button', { name: 'Go on' }).last().click(); await page.getByText('Finished after the pause.').or(page.getByText('Paused. Nothing happens')).first().waitFor();
  if (await page.getByText('Paused. Nothing happens').count()) await page.locator('.problem').getByRole('button', { name: 'Go on' }).click(); await page.getByText('Finished after the pause.').waitFor();
});

it('reaches everything from the keyboard and lets keys be changed', async () => {
  await page.keyboard.press('Control+K'); await page.locator('.palette-input').fill('layout agent'); await shot('k1-palette'); await page.keyboard.press('Enter'); await page.waitForTimeout(500); expect(look().workspace).toBe('monitor'); await page.getByText('Computer').first().waitFor(); await shot('k2-monitor'); await page.keyboard.press('Control+K'); await page.locator('.palette-input').fill('layout standard'); await page.keyboard.press('Enter');
  await page.keyboard.press('Control+,'); await page.locator('.tabs').getByRole('button', { name: 'Keyboard' }).click(); await page.getByRole('button', { name: /Change the shortcut for Open models/ }).click(); await page.keyboard.press('Control+N'); await page.getByText(/already belongs/).waitFor(); await page.keyboard.press('Control+Shift+L'); await page.getByRole('button', { name: /Open models, now Ctrl\+Shift\+L/ }).waitFor(); await shot('k3-keys'); await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+L'); await page.locator('.models-page').waitFor(); await page.keyboard.press('Control+B'); expect(await page.locator('.sidebar').count()).toBe(0); await page.keyboard.press('Control+B');
});

it('keeps every part on screen when the window is small', async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(820, 600)); await page.waitForTimeout(500); await shot('n1-models'); await page.keyboard.press('Control+Shift+A'); await page.waitForTimeout(300); await shot('n2-studio');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); expect(errors.filter((e) => !/Content Security Policy|evil/.test(e))).toEqual([]);
});
