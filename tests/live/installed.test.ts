// The installed app, its real window and the real model, from the first start to a finished project.
// An empty profile is used, so real conversations are never touched.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { tmp } from '../unit/helpers';

const exe = process.env.HEARTH_EXE ?? path.join(process.env.LOCALAPPDATA!, 'Programs', 'Hearth', 'Hearth.exe');
const real = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA!, 'Hearth', 'environment.json'), 'utf8'));
const dataDir = tmp('hearth-installed-'); const workspace = tmp('hearth-installed-ws-'); const shots = path.resolve('logs/shots');
const server = async () => { try { return (await (await fetch('http://127.0.0.1:11500/api/version', { signal: AbortSignal.timeout(1500) })).json()).version as string; } catch { return null; } };
let app: ElectronApplication; let page: Page; const errors: string[] = [];
const shot = (n: string) => page.screenshot({ path: path.join(shots, `installed-${n}.png`) });

async function launch() {
  const env = Object.fromEntries(Object.entries({ ...process.env, HEARTH_DATA_DIR: dataDir }).filter(([k, v]) => v !== undefined && k !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>;
  app = await _electron.launch({ executablePath: exe, env }); page = await app.firstWindow(); page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
}
beforeAll(async () => {
  fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(dataDir, 'environment.json'), JSON.stringify({ ...real, workspaceRoot: workspace }));
  expect(await server(), 'stop the running Ollama server first, so the app has to start its own').toBeNull();
  await launch();
});
afterAll(async () => { await app?.close().catch(() => undefined); });

it('starts Ollama by itself and tests the model in the setup', async () => {
  await page.getByText('Welcome to Hearth').waitFor(); await page.getByRole('button', { name: 'Continue' }).click(); expect(await server()).not.toBeNull();
  await page.getByRole('radio', { name: /Qwen3\.6 35B/ }).click(); await page.getByRole('button', { name: 'Test this model' }).click();
  await page.getByText(/Answers at \d+ tokens per second/).waitFor({ timeout: 300000 }); await page.getByText('Uses tools correctly').waitFor(); await shot('1-model');
  await page.getByRole('button', { name: 'Continue' }).click(); await page.getByRole('button', { name: 'Continue' }).click(); await page.getByRole('button', { name: 'Start' }).click();
});

it('builds a project with a dependency, runs it and reports the result', async () => {
  await page.getByLabel('Message', { exact: true }).fill('Create a small Node.js project in a folder called invoice. node index.js items.json reads a list of {name, price, quantity}, and prints a table of the items made with the npm package "cli-table3", followed by a last line "Total: 123.45" with two decimals. Add an example items.json, install the package, run it and check that the total is right.');
  await page.keyboard.press('Enter'); await page.getByRole('button', { name: 'Stop', exact: true }).waitFor(); await page.waitForTimeout(25000); await shot('2-working');
  const until = Date.now() + 900000; let asked = 0;
  while (Date.now() < until && (await page.getByRole('button', { name: 'Stop', exact: true }).count())) {
    const no = page.getByRole('button', { name: "Don't allow" }); if (await no.count()) { asked++; await shot(`asked-${asked}`); await no.first().click(); }
    await page.waitForTimeout(1000);
  }
  await page.waitForTimeout(500); await shot('3-done');
  const dir = path.join(workspace, 'invoice'); expect(fs.existsSync(path.join(dir, 'node_modules', 'cli-table3'))).toBe(true);
  // Data the model has never seen.
  fs.writeFileSync(path.join(dir, 'check.json'), JSON.stringify([{ name: 'Lamp', price: 19.99, quantity: 3 }, { name: 'Cable', price: 4.5, quantity: 2 }]));
  const out = execFileSync('node', ['index.js', 'check.json'], { cwd: dir, encoding: 'utf8' }); expect(out).toContain('Lamp'); expect(out.trim().split('\n').at(-1)).toContain('Total: 68.97');
  expect(await page.locator('.panel').innerText()).toContain('index.js');
});

it('keeps the conversation after a crash, starts again and stops Ollama when closed', async () => {
  const pid = await app.evaluate(() => process.pid); execFileSync('taskkill', ['/PID', String(pid), '/F']); await new Promise((r) => setTimeout(r, 5000));
  expect(execFileSync('tasklist', { encoding: 'utf8' }), 'the model must not stay in memory').not.toMatch(/llama-server|ollama.exe/i);
  await launch(); await page.locator('.sidebar .item.active, .sidebar .item').filter({ hasText: /\w/ }).first().waitFor();
  await page.locator('.sidebar [role=button][title]').filter({ has: page.locator('.tools') }).first().click(); await page.getByText('cli-table3').first().waitFor(); await shot('4-after-crash');
  await app.close(); await new Promise((r) => setTimeout(r, 3000)); expect(await server(), 'Ollama is still running').toBeNull(); expect(errors).toEqual([]);
});
