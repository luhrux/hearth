// Downloads the real Ollama for this system, starts it and lets a tiny model answer. Needs about 5 GB for a while. Run it with "npm run live:runtime".
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { Engine } from '../../src/backend/engine';
import { ollamaIn } from '../../src/backend/platform/os';
import { tmp } from '../unit/helpers';

const dataDir = tmp('hearth-runtime-'); const workspace = tmp('hearth-ws-'); const MODEL = 'qwen3:0.6b';
const e = new Engine({ dataDir, emit: () => undefined, trash: async () => undefined });
afterAll(async () => { await e.shutdown(); fs.rmSync(dataDir, { recursive: true, force: true }); });

it('installs Ollama, downloads a model and answers', async () => {
  e.settings.update({ ollamaUrl: 'http://127.0.0.1:11577', modelsDir: path.join(dataDir, 'models'), workspaceRoot: workspace });
  const dir = path.join(dataDir, 'runtime', 'ollama'); const exe = ollamaIn(dir); await e.runtime.install(dir, new AbortController().signal);
  e.settings.update({ ollamaExe: exe }); const st = await e.runtime.start(); expect(st, st.error).toMatchObject({ state: 'running' }); const { pid } = (e.runtime as unknown as { child: { pid: number } }).child;
  const r = await fetch('http://127.0.0.1:11577/api/pull', { method: 'POST', body: JSON.stringify({ model: MODEL, stream: false }) }); expect(await r.json()).toMatchObject({ status: 'success' });
  e.settings.update({ model: MODEL, setupDone: true }); const c = await e.api.createConversation({ workspace }); await e.api.sendMessage(c.id, 'Say hello in one short sentence.', []); await e.idle(c.id);
  const last = e.db.messages(c.id).at(-1)!; expect(last.role).toBe('assistant'); expect(last.content.trim().length).toBeGreaterThan(0); console.log(`${st.version}: ${last.content.trim().slice(0, 200)}`);
  await e.runtime.stop(); await new Promise((x) => setTimeout(x, 500)); expect(() => process.kill(pid, 0)).toThrow();
});
