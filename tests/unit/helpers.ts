import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AppEvent } from '@shared/types';
import { Engine } from '../../src/backend/engine';

export const tmp = (name = 'hearth-test-') => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), name)));
export type Reply = { content?: string; thinking?: string; tool_calls?: { name: string; arguments: unknown }[]; done_reason?: string; delay?: number } | ((body: any) => Reply);

/** Speaks the Ollama protocol and answers from a script, so the agent loop can be tested exactly. */
export async function fakeOllama(replies: Reply[], capabilities = ['completion', 'tools', 'thinking']) {
  const requests: any[] = [];
  const server = http.createServer((req, res) => {
    let data = ''; req.on('data', (d) => (data += d)); req.on('end', async () => {
      const body = data ? JSON.parse(data) : {}; const json = (x: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
      if (req.url === '/api/version') return json({ version: 'fake' });
      if (req.url === '/api/tags') return json({ models: [{ name: 'fake:1b', size: 1, details: {} }] });
      if (req.url === '/api/ps') return json({ models: [] });
      if (req.url === '/api/show') return json({ capabilities, model_info: { 'fake.context_length': 131072 }, details: {} });
      if (req.url === '/api/chat') {
        requests.push(body); let r = replies.shift() ?? { content: 'Nothing left to do.' }; while (typeof r === 'function') r = r(body); if (r.delay) { const ms = r.delay; await new Promise((x) => setTimeout(x, ms)); }
        const send = (o: object) => res.write(`${JSON.stringify(o)}\n`);
        if (r.thinking) send({ message: { role: 'assistant', content: '', thinking: r.thinking } });
        for (const part of (r.content ?? '').match(/[\s\S]{1,20}/g) ?? []) send({ message: { role: 'assistant', content: part } });
        if (r.tool_calls) send({ message: { role: 'assistant', content: '', tool_calls: r.tool_calls.map((f) => ({ function: f })) } });
        const chars = JSON.stringify(body.messages).length + JSON.stringify(body.tools ?? []).length;
        send({ done: true, done_reason: r.done_reason ?? 'stop', prompt_eval_count: Math.round(chars / 3.6), eval_count: 20, eval_duration: 1e9 }); return res.end();
      }
      res.statusCode = 404; json({ error: 'not found' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as any).port}`, requests, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

export async function setup(replies: Reply[], settings: object = {}) {
  const dataDir = tmp(); const workspace = tmp('hearth-ws-'); const trashDir = tmp('hearth-trash-'); const events: AppEvent[] = []; const fake = await fakeOllama(replies);
  const engine = new Engine({ dataDir, emit: (e) => events.push(e), trash: async (p) => fs.renameSync(p, path.join(trashDir, `${Date.now()}-${path.basename(p)}`)) });
  engine.settings.update({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: workspace, ...settings });
  const c = await engine.api.createConversation({ workspace });
  return {
    engine, events, fake, workspace, dataDir, trashDir, id: c.id, file: (n: string) => path.join(workspace, n), read: (n: string) => fs.readFileSync(path.join(workspace, n), 'utf8'),
    say: async (text: string, files: string[] = []) => { await engine.api.sendMessage(c.id, text, files); await engine.idle(c.id); },
    results: () => engine.db.messages(c.id).filter((m) => m.role === 'tool'), last: () => engine.db.messages(c.id).at(-1)!,
    /** Answers every permission request the same way and records it. */
    answer: (allow: boolean, always = false) => { const asked: any[] = []; engine.on((e) => { if (e.type === 'permission') { asked.push(e.request); setTimeout(() => engine.api.answerPermission(e.request.id, { allow, always }), 5); } }); return asked; },
    close: async () => { await engine.shutdown(); await fake.close(); },
  };
}
/** The same thing in the shell of this system. */
export const sh = (powershell: string, bash: string) => (process.platform === 'win32' ? powershell : bash);
export const call = (name: string, args: unknown) => ({ tool_calls: [{ name, arguments: args }] });
