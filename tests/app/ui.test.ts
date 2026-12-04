// Drives the real Electron window against a scripted model. Set HEARTH_EXE to test the installed app instead of the build.
import fs from 'node:fs';
import path from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, fakeOllama, tmp, type Reply } from '../unit/helpers';

const shots = path.resolve('logs/shots'); const workspace = tmp('hearth-ui-ws-'); const dataDir = tmp('hearth-ui-');
let app: ElectronApplication; let page: Page; let fake: Awaited<ReturnType<typeof fakeOllama>>; const errors: string[] = [];
const shot = (n: string) => page.screenshot({ animations: 'disabled', path: path.join(shots, `${n}.png`) });
const replies: Reply[] = [
  { thinking: 'The user wants a small tool. I will plan it first.', ...call('update_plan', { steps: [{ title: 'Create the script', status: 'in_progress' }, { title: 'Run it and check the output', status: 'pending' }] }) },
  call('write_file', { path: 'greet/greet.mjs', content: "const name = process.argv[2] ?? 'world';\nconsole.log(`Hello, ${name}!`);\n" }),
  call('run_command', { command: 'node greet/greet.mjs Ann' }),
  call('run_command', { command: process.platform === 'win32' ? 'Remove-Item -Recurse old-files' : 'rm -r old-files' }),
  call('ask_user', { questions: [{ question: 'Which language should the greeting use?', options: ['English', 'German', 'Both'] }] }),
  call('update_plan', { steps: [{ title: 'Create the script', status: 'done' }, { title: 'Run it and check the output', status: 'done' }] }),
  { content: 'All steps are done.' },
  { content: 'The tool is ready in `greet/greet.mjs`.\n\n```js\nconst name = "Ann";\nconsole.log(name);\n```\n\n| Check | Result |\n| --- | --- |\n| Run with a name | Works |\n\nStart it with `node greet/greet.mjs Ann`.' },
  { content: 'Second answer.' },
];

beforeAll(async () => {
  fs.mkdirSync(shots, { recursive: true }); fs.mkdirSync(path.join(workspace, 'old-files')); fs.writeFileSync(path.join(workspace, 'old-files', 'keep.txt'), 'x');
  fake = await fakeOllama(replies);
  fs.writeFileSync(path.join(dataDir, 'environment.json'), JSON.stringify({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: workspace }));
  const env = Object.fromEntries(Object.entries({ ...process.env, HEARTH_DATA_DIR: dataDir }).filter(([k, v]) => v !== undefined && k !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>;
  app = await _electron.launch(process.env.HEARTH_EXE ? { executablePath: process.env.HEARTH_EXE, env } : { args: ['.'], env });
  page = await app.firstWindow(); page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.setDefaultTimeout(20000);
});
afterAll(async () => { await app?.close(); await fake?.close(); });

it('walks through the setup wizard', async () => {
  await page.getByText('Welcome to Hearth').waitFor(); await page.getByRole('button', { name: 'Continue' }).waitFor(); await shot('1-wizard');
  await page.getByRole('button', { name: 'Continue' }).click(); await page.getByRole('radio', { name: /fake/i }).first().click(); await shot('2-wizard-model');
  await page.getByRole('button', { name: 'Continue' }).click(); await shot('3-wizard-folder'); expect(await page.getByLabel('Workspace folder').inputValue()).toBe(workspace);
  await page.getByRole('button', { name: 'Continue' }).click(); await page.getByLabel('Your name').fill('Robin'); await page.getByRole('button', { name: 'Start' }).click();
  await page.getByText('What shall we make, Robin?').waitFor(); await shot('4-welcome');
});

it('runs a task with approval, a question, live progress and a formatted answer', async () => {
  await page.getByLabel('Message', { exact: true }).fill('Make a greeting tool'); await page.keyboard.press('Enter');
  await page.getByRole('alertdialog').waitFor(); await shot('5-permission'); expect(await page.getByRole('alertdialog').innerText()).toContain('permanently deletes');
  await page.getByRole('button', { name: "Don't allow" }).click(); await page.getByRole('button', { name: 'German' }).click(); await shot('6-question'); await page.getByRole('button', { name: 'Send answers' }).click();
  await page.getByText('The tool is ready in').waitFor(); await page.waitForTimeout(400); await shot('7-answer');
  expect(fs.existsSync(path.join(workspace, 'old-files', 'keep.txt'))).toBe(true); expect(fs.existsSync(path.join(workspace, 'greet', 'greet.mjs'))).toBe(true);
  expect(await page.locator('.panel').innerText()).toMatch(/2 of 2[\s\S]*greet\.mjs/);
  await page.getByRole('button', { name: /node greet\/greet\.mjs Ann/ }).click(); await page.getByText('Hello, Ann!').waitFor();
});

it('answers again, undoes a file change and shows the diff', async () => {
  await page.locator('.msg-ai').last().hover(); await page.getByRole('button', { name: 'Answer again' }).click(); await page.getByText('Second answer.').waitFor(); expect(await page.getByText('The tool is ready in').count()).toBe(0);
  await page.locator('.file button.clip').first().click(); await page.getByText('Before').waitFor(); await shot('8-diff'); await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Undo the last change/ }).click(); await page.getByText('undone').waitFor(); expect(fs.existsSync(path.join(workspace, 'greet', 'greet.mjs'))).toBe(false);
});

it('opens every settings page', async () => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  for (const t of ['Answers', 'Permissions', 'Memory', 'Tools and MCP', 'Keyboard', 'Data', 'Activity log', 'About', 'General']) { await page.locator('.tabs').getByRole('button', { name: t }).click(); await page.locator('.tab-body h2', { hasText: t }).waitFor(); await page.waitForTimeout(500); await shot(`settings-${t.split(' ')[0].toLowerCase()}`); }
  await page.locator('.tabs').getByRole('button', { name: 'Memory' }).click(); await page.getByRole('button', { name: 'Add a memory' }).click(); await page.getByRole('textbox', { name: 'Memory' }).fill('Prefers short answers'); await page.getByRole('button', { name: 'Save' }).click(); await page.getByText('Prefers short answers').waitFor();
  await page.getByRole('button', { name: 'Close settings' }).click(); expect(await page.locator('.modal').count()).toBe(0);
});

it('searches, renames, stars and deletes conversations', async () => {
  const item = page.locator('.list .item', { hasText: 'Make a greeting tool' }); await item.hover(); await item.getByRole('button', { name: 'Add to favorites' }).click(); await page.getByText('Favorites').waitFor();
  await page.getByLabel('Search conversations').fill('zzz'); await page.getByText('Nothing found for').waitFor(); await page.getByLabel('Search conversations').fill('greeting'); await item.waitFor(); await page.getByLabel('Search conversations').fill('');
  await item.hover(); await item.getByRole('button', { name: 'More' }).click(); await page.locator('.menu').getByRole('button', { name: 'Rename' }).click(); await page.getByLabel('Conversation name').fill('Greeter'); await page.keyboard.press('Enter'); const renamed = page.locator('.list .item', { hasText: 'Greeter' });
  await renamed.hover(); await renamed.getByRole('button', { name: 'More' }).click(); await page.locator('.menu').getByRole('button', { name: 'Delete' }).click(); await page.locator('.dialog').getByRole('button', { name: 'Delete' }).click(); await page.getByText('What shall we make, Robin?').waitFor(); expect(await renamed.count()).toBe(0);
});

it('stays usable in a small window and reports no errors', async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(820, 600)); await page.waitForTimeout(400); await shot('9-small');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); expect(errors).toEqual([]);
});
