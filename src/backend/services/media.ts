import path from 'node:path';
import type { Settings } from '@shared/types';
import { isLoopback } from './settings';

// Pictures and speech come from programs the user runs on this computer. Without one, the tools for them do not exist.

const base = (url: string, what: string) => { if (!url) throw new Error(`No local ${what} is set up in Settings, Pictures and speech.`); if (!isLoopback(url)) throw new Error(`The ${what} must be on this computer.`); return url.replace(/\/(v1)?\/?$/, ''); };
async function ask(url: string, init: RequestInit, signal: AbortSignal | undefined, minutes: number): Promise<Response> {
  const limit = AbortSignal.timeout(minutes * 60000); let r: Response;
  // Redirects are not followed, so a local address cannot lead somewhere else.
  try { r = await fetch(url, { ...init, redirect: 'error', signal: signal ? AbortSignal.any([signal, limit]) : limit }); } catch (e) { if (signal?.aborted) throw e; throw new Error(limit.aborted ? `The local service at ${new URL(url).host} did not answer in time.` : `The local service at ${new URL(url).host} cannot be reached. Is it running?`); }
  return r;
}
async function good(r: Response): Promise<any> {
  const t = await r.text(); let j: any = null; try { j = JSON.parse(t); } catch { /* plain text */ }
  if (!r.ok) throw new Error(`The local service answered ${r.status}: ${String(j?.error?.message ?? j?.detail ?? j?.error ?? t).slice(0, 300)}`); return j ?? t;
}
const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export interface ImageRequest { prompt: string; avoid?: string; width?: number; height?: number }
export async function makeImage(s: Settings, q: ImageRequest, signal?: AbortSignal): Promise<Buffer> {
  const url = base(s.imageUrl, 'picture service'); const side = (v: unknown) => Math.min(2048, Math.max(256, Math.round((Number(v) || 1024) / 64) * 64)); const width = side(q.width); const height = side(q.height);
  const r = s.imageApi === 'webui' ? await good(await ask(`${url}/sdapi/v1/txt2img`, json({ prompt: q.prompt, negative_prompt: q.avoid ?? '', width, height, ...(s.imageModel ? { override_settings: { sd_model_checkpoint: s.imageModel } } : {}) }), signal, 20))
    : await good(await ask(`${url}/v1/images/generations`, json({ prompt: q.avoid ? `${q.prompt}. Avoid: ${q.avoid}` : q.prompt, size: `${width}x${height}`, n: 1, response_format: 'b64_json', ...(s.imageModel ? { model: s.imageModel } : {}) }), signal, 20));
  const data: unknown = s.imageApi === 'webui' ? r.images?.[0] : r.data?.[0]?.b64_json; if (typeof data !== 'string') throw new Error('The picture service did not send a picture.');
  const bytes = Buffer.from(data.replace(/^data:image\/\w+;base64,/, ''), 'base64'); if (bytes.length < 60 || !(bytes.readUInt32BE(0) === 0x89504e47 || bytes.readUInt16BE(0) === 0xffd8)) throw new Error('The picture service sent something that is not a PNG or JPEG picture.');
  return bytes;
}

export const AUDIO = /\.(wav|mp3|m4a|ogg|oga|opus|flac|webm|aac|mp4)$/i;
export async function transcribe(s: Settings, bytes: Uint8Array, name: string, signal?: AbortSignal): Promise<string> {
  const url = base(s.speechUrl, 'speech service'); const form = () => { const f = new FormData(); f.append('file', new Blob([bytes as Uint8Array<ArrayBuffer>]), path.basename(name)); if (s.speechModel) f.append('model', s.speechModel); f.append('response_format', 'json'); return { method: 'POST', body: f }; };
  let r = await ask(`${url}/v1/audio/transcriptions`, form(), signal, 30);
  // The small server of whisper.cpp uses its own address.
  if (r.status === 404) r = await ask(`${url}/inference`, form(), signal, 30);
  const j = await good(r); const t = typeof j === 'string' ? j : j.text; if (typeof t !== 'string') throw new Error('The speech service did not send any text.'); return t.trim();
}

/** A short silent recording, for trying the speech service. */
function silence(): Buffer { const n = 16000; const b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); return b; }
export async function testMedia(s: Settings, which: 'image' | 'speech'): Promise<string> {
  if (which === 'speech') { await transcribe(s, silence(), 'test.wav'); return 'The speech service works.'; }
  const b = await makeImage(s, { prompt: 'a small red apple on a table', width: 512, height: 512 }); return `The picture service works. It made a picture of ${Math.round(b.length / 1024)} KB.`;
}
