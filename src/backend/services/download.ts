import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';

interface Answer { body: AsyncIterable<Uint8Array>; total: number }
/** Large files come about ten times faster this way than through fetch, which reads a fast connection too slowly. */
function direct(url: string, signal: AbortSignal, hops = 5): Promise<Answer> {
  return new Promise((done, no) => {
    const q = (url.startsWith('https:') ? https : http).get(url, { signal, headers: { 'user-agent': 'Hearth' } }, (r) => {
      const status = r.statusCode ?? 0; const to = r.headers.location;
      if (status >= 300 && status < 400 && to) {
        r.resume(); const next = new URL(to, url).href;
        if (!hops || (url.startsWith('https:') && !next.startsWith('https:'))) return no(new Error('The download server leads to an address that is not safe.')); return void direct(next, signal, hops - 1).then(done, no);
      }
      if (status !== 200) { r.resume(); return no(new Error(`The download server answered ${status}.`)); } done({ body: r, total: Number(r.headers['content-length']) || 0 });
    });
    q.setTimeout(60000, () => q.destroy(new Error('terminated'))); q.on('error', no);
  });
}
async function viaFetch(url: string, signal: AbortSignal): Promise<Answer> {
  const r = await fetch(url, { signal }); if (!r.ok || !r.body) throw new Error(`The download server answered ${r.status}.`); return { body: r.body as unknown as AsyncIterable<Uint8Array>, total: Number(r.headers.get('content-length')) || 0 };
}

/** Saves a file from an official address and returns its SHA-256. It must be compared with the published one before the file is used. */
export async function download(url: string, file: string, signal: AbortSignal, progress: (got: number, total: number) => void, maxBytes = Infinity, large = false): Promise<string> {
  const { body, total } = await (large ? direct : viaFetch)(url, signal); const out = fs.createWriteStream(file); const hash = createHash('sha256'); let got = 0; let last = 0; let failed: Error | null = null; out.on('error', (e) => { failed = e; });
  try {
    for await (const chunk of body) {
      if (failed) throw failed; hash.update(chunk); got += chunk.length; if (got > maxBytes) throw new Error('The download is larger than announced.');
      if (!out.write(chunk)) await new Promise<void>((x, no) => { const ok = () => { out.off('error', bad); x(); }; const bad = (e: Error) => { out.off('drain', ok); no(e); }; out.once('drain', ok); out.once('error', bad); });
      if (Date.now() - last > 300) { last = Date.now(); progress(got, total); }
    }
    await new Promise<void>((x, no) => { if (failed) no(failed); out.once('error', no); out.end(() => x()); });
  } catch (e) { out.destroy(); throw e; }
  progress(got, total || got); return hash.digest('hex');
}

export async function sha256(file: string): Promise<string> { const h = createHash('sha256'); for await (const c of fs.createReadStream(file)) h.update(c as Buffer); return h.digest('hex'); }
