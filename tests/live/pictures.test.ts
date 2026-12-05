// Installs the real picture generator and makes a real picture. Downloads about 6.7 GB. Run it with "npm run live:pictures".
// What happens is written to logs/pictures-steps.log. With HEARTH_OLLAMA (the program) and HEARTH_MODEL a real chat model asks for a picture too.
// HEARTH_PICTURES keeps the files in a folder for the next time, HEARTH_MODELS puts the model files into another one, HEARTH_CPU=1 does not use the graphics card.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { picture } from '../../src/backend/documents/markdown';
import { Engine } from '../../src/backend/engine';
import { tmp } from '../unit/helpers';

const keep = process.env.HEARTH_PICTURES; const dataDir = keep || tmp('hearth-pictures-'); fs.mkdirSync(dataDir, { recursive: true }); const small = !!process.env.HEARTH_CPU; let last = ''; const say = (...t: unknown[]) => fs.appendFileSync('logs/pictures-steps.log', `${t.join(' ')}
`); fs.mkdirSync('logs', { recursive: true });
const e = new Engine({ dataDir, emit: (x) => { if (x.type === 'pictures' && x.status.what !== last) { last = x.status.what; if (last) say(last); } }, trash: async () => undefined });
afterAll(async () => { await e.shutdown(); if (!keep) fs.rmSync(dataDir, { recursive: true, force: true }); });

it('installs the picture generator and makes a picture', async () => {
  e.settings.update({ ollamaUrl: 'http://127.0.0.1:11579', modelsDir: process.env.HEARTH_MODELS || path.join(dataDir, 'models'), hardware: { gpuMemoryGb: 0, ramGb: 0, cpuOnly: small } });
  const s = await e.api.installPictures(); expect(s, s.error).toMatchObject({ state: 'ready' }); say(fs.readFileSync(path.join(dataDir, 'runtime', 'pictures', '.version'), 'utf8'));
  const width = small ? 256 : 1024; const t = Date.now(); const b = await e.pictures.make({ prompt: 'A red fox sitting in a snowy pine forest at sunrise, soft golden light, detailed photo', width, height: width }, undefined, (x) => say(Math.round((Date.now() - t) / 1000), x.trim()));
  expect(picture(b)).toMatchObject({ width, height: width }); fs.mkdirSync('logs/shots', { recursive: true }); fs.writeFileSync('logs/shots/real-picture.png', b); expect(b.length).toBeGreaterThan(width * 60); expect(b.includes('snowy pine')).toBe(false);
});

it.runIf(process.env.HEARTH_OLLAMA && process.env.HEARTH_MODEL)('lets a real chat model paint, and gives the memory back', async () => {
  const workspace = tmp('hearth-ws-'); const t = Date.now(); const at = () => Math.round((Date.now() - t) / 1000); e.settings.update({ ollamaExe: process.env.HEARTH_OLLAMA, model: process.env.HEARTH_MODEL, workspaceRoot: workspace, setupDone: true, internet: false }); const st = await e.runtime.start(); expect(st, st.error).toMatchObject({ state: 'running' });
  let loaded = -1; const off = e.on((x) => { if (x.type === 'tool-output') { say(at(), x.chunk.trim()); if (x.chunk.startsWith('Loading')) void e.client.loaded().then((l) => { loaded = l.length; }); } });
  const c = await e.api.createConversation({ workspace }); await e.api.sendMessage(c.id, 'Make a picture of a lighthouse in a storm and save it as lighthouse.png.'); await e.idle(c.id); off(); const all = e.db.messages(c.id); for (const m of all) say(at(), m.role, JSON.stringify(m.toolCalls ?? ''), m.content.slice(0, 400));
  const file = path.join(workspace, 'lighthouse.png'); expect(fs.existsSync(file)).toBe(true); fs.copyFileSync(file, 'logs/shots/real-chat-picture.png'); expect(loaded).toBe(0); expect(all.at(-1)).toMatchObject({ role: 'assistant' }); expect(all.at(-1)!.content.trim().length).toBeGreaterThan(0);
});
