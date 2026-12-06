import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AppEvent } from '@shared/types';
import { Engine } from '../../src/backend/engine';

export const tmp = (name = 'hearth-test-') => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), name)));
export type Reply = { content?: string; thinking?: string; tool_calls?: { name: string; arguments: unknown }[]; done_reason?: string; delay?: number } | ((body: any) => Reply);

/** Speaks the Ollama protocol and answers from a script, so the agent loop can be tested exactly. */
export async function fakeOllama(replies: Reply[], capabilities = ['completion', 'tools', 'thinking'], models = ['fake:1b']) {
  const requests: any[] = [];
  const server = http.createServer((req, res) => {
    let data = ''; req.on('data', (d) => (data += d)); req.on('end', async () => {
      const body = data ? JSON.parse(data) : {}; const json = (x: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
      if (req.url === '/api/version') return json({ version: 'fake' });
      if (req.url === '/api/tags') return json({ models: models.map((name) => ({ name, size: 1, details: {} })) });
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

/** A PNG of a size, in one gray. */
export function grayPng(w: number, h: number): Buffer {
  const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t), d]); const out = Buffer.alloc(b.length + 8); out.writeUInt32BE(d.length, 0); b.copy(out, 4); out.writeUInt32BE(crc(b), b.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 200); for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A PDF whose pages are RGB PNG pictures, like a scan. PDF reads the data of PNG files directly with a predictor. */
export function scannedPdf(pngs: Buffer[]): Buffer {
  const objs: Buffer[] = []; const add = (b: Buffer | string) => { objs.push(Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1')); return objs.length; };
  const pages: number[] = []; const kids: string[] = []; add(''); add('');
  for (const png of pngs) {
    const w = png.readUInt32BE(16); const h = png.readUInt32BE(20); const idat: Buffer[] = []; for (let i = 8; i < png.length;) { const n = png.readUInt32BE(i); if (png.toString('latin1', i + 4, i + 8) === 'IDAT') idat.push(png.subarray(i + 8, i + 8 + n)); i += n + 12; }
    const data = Buffer.concat(idat); const im = add(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${w} >> /Length ${data.length} >>\nstream\n`, 'latin1'), data, Buffer.from('\nendstream', 'latin1')]));
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`; const c = add(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    pages.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${c} 0 R >>`)); kids.push(`${pages.at(-1)} 0 R`);
  }
  objs[0] = Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'); objs[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`);
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')]; const at: number[] = []; let size = parts[0].length;
  objs.forEach((o, i) => { const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]); at.push(size); size += b.length; parts.push(b); });
  parts.push(Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((x) => `${String(x).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${size}\n%%EOF\n`));
  return Buffer.concat(parts);
}
