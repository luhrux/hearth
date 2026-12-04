// Updates a really installed Hearth to a newer build by clicking through its window. GitHub is replaced by files on this computer.
// It replaces the installed app, so it only runs on test servers. HEARTH_EXE is the installed program, HEARTH_UPDATE the newer file with version 99.0.0.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { extractFile } from '@electron/asar';
import { _electron } from 'playwright';
import { expect, it } from 'vitest';
import { Engine } from '../../src/backend/engine';
import { fakeOllama, tmp } from '../unit/helpers';

const exe = process.env.HEARTH_EXE ?? ''; const file = process.env.HEARTH_UPDATE ?? ''; const windows = process.platform === 'win32'; const V = '99.0.0'; const sum = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const installed = () => { try { return windows ? JSON.parse(extractFile(path.join(path.dirname(exe), 'resources', 'app.asar'), 'package.json').toString()).version === V : sum(exe) === sum(file); } catch { return false; } };
const running = () => { try { return windows ? /Hearth\.exe/i.test(execFileSync('tasklist', ['/FI', 'IMAGENAME eq Hearth.exe', '/NH'], { encoding: 'utf8' })) : !!execFileSync('pgrep', ['-f', 'hearth --type=renderer|hearth .*--type=renderer'], { encoding: 'utf8' }).trim(); } catch { return false; } };
const until = async (what: string, f: () => boolean, s = 120) => { for (let i = 0; i < s * 2; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 500)); } throw new Error(`Waited too long until ${what}.`); };

it.runIf(process.env.CI && exe && file)('updates itself and starts again', async () => {
  const dataDir = tmp('hearth-update-'); const fake = await fakeOllama([]); const e = new Engine({ dataDir, emit: () => undefined, trash: async () => undefined }); e.settings.update({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: tmp(), setupDone: true, userName: 'Robin' }); await e.shutdown();
  const env = Object.fromEntries(Object.entries({ ...process.env, HEARTH_DATA_DIR: dataDir }).filter(([k, v]) => v !== undefined && k !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>; const app = await _electron.launch({ executablePath: exe, env }); const page = await app.firstWindow(); page.setDefaultTimeout(60000);
  const name = windows ? `Hearth-Setup-${V}.exe` : `Hearth-${V}-linux-x86_64.AppImage`; const url = `https://github.com/luhrux/hearth/releases/download/v${V}/${name}`;
  await app.evaluate((_electronApp, x) => {
    const disk = process.getBuiltinModule('node:fs'); const { Readable } = process.getBuiltinModule('node:stream'); const real = globalThis.fetch;
    globalThis.fetch = (async (u: string, init?: RequestInit) => (String(u).startsWith('https://api.github.com/') ? Response.json([{ tag_name: `v${x.V}`, body: 'A **test**', assets: [{ name: x.name, size: x.size, digest: `sha256:${x.sum}`, browser_download_url: x.url }] }]) : u === x.url ? new Response(Readable.toWeb(disk.createReadStream(x.file)) as ReadableStream) : real(u, init))) as typeof fetch;
  }, { V, name, url, file, size: fs.statSync(file).size, sum: sum(file) });
  await page.getByText('What shall we make, Robin?').waitFor(); expect(installed()).toBe(false); await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.locator('.tabs').getByRole('button', { name: 'About', exact: true }).click();
  await page.locator('.updates').getByRole('button', { name: 'Check for updates' }).click(); await page.locator('.updates').getByRole('button', { name: /^Download/ }).click(); const closed = app.waitForEvent('close', { timeout: 60000 }); await page.getByRole('button', { name: 'Install and restart' }).click(); await closed;
  await until('the new version is installed', installed); await until('it runs', running); await new Promise((r) => setTimeout(r, 5000)); expect(running()).toBe(true); expect(fs.existsSync(path.join(dataDir, 'hearth.db'))).toBe(true);
  if (windows) execFileSync('taskkill', ['/F', '/T', '/IM', 'Hearth.exe']); else execFileSync('pkill', ['-f', 'type=renderer|AppImage']); await fake.close();
});
