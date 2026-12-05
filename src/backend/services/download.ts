import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { setTimeout as pause } from 'node:timers/promises';

interface Answer { body: AsyncIterable<Uint8Array>; total: number }
/** When a connection counts as lost: no data for `silence` ms, or over `window` ms of waiting fewer than `floor` bytes a second or a tenth of the best speed. */
export const LIMITS = { silence: 30000, window: 30000, floor: 30000, tries: 6, pause: 1000 };
class Refused extends Error {}
/** Large files come about ten times faster this way than through fetch, which reads a fast connection too slowly. */
function direct(url: string, signal: AbortSignal, from = 0, hops = 5): Promise<{ body: http.IncomingMessage; total: number }> {
  return new Promise((done, no) => {
    const q = (url.startsWith('https:') ? https : http).get(url, { signal, headers: { 'user-agent': 'Hearth', ...(from ? { range: `bytes=${from}-` } : {}) } }, (r) => {
      const status = r.statusCode ?? 0; const to = r.headers.location;
      if (status >= 300 && status < 400 && to) {
        r.resume(); const next = new URL(to, url).href;
        if (!hops || (url.startsWith('https:') && !next.startsWith('https:'))) return no(new Refused('The download server leads to an address that is not safe.')); return void direct(next, signal, from, hops - 1).then(done, no);
      }
      const length = Number(r.headers['content-length']) || 0;
      if (from ? status === 206 && r.headers['content-range']?.startsWith(`bytes ${from}-`) : status === 200) return done({ body: r, total: length && from + length });
      r.destroy(); no(status === 200 || status === 206 ? new Refused('The connection was interrupted, and the download server cannot continue.') : new (status >= 500 || status === 429 ? Error : Refused)(`The download server answered ${status}.`));
    });
    q.setTimeout(LIMITS.silence, () => q.destroy(new Error('terminated'))); q.on('error', no);
  });
}
/** Connects again when the connection is lost or becomes extremely slow, and goes on where it stopped. */
async function steady(url: string, signal: AbortSignal): Promise<Answer> {
  let got = 0; let failures = 0; let best = 0;
  const connect = async () => { for (;;) { try { return await direct(url, signal, got); } catch (e) { if (signal.aborted || e instanceof Refused || ++failures >= LIMITS.tries) throw e; await pause(LIMITS.pause * 2 ** (failures - 1), undefined, { signal }); } } };
  const first = await connect(); const { total } = first;
  async function* body() {
    for (let r = first.body; ; r = (await connect()).body) {
      let waited = 0; let bytes = 0; let error: Error | null = null; const it = r[Symbol.asyncIterator]() as AsyncIterator<Uint8Array>;
      try {
        for (;;) {
          // Only the time spent waiting for the network counts, not the time for the disk.
          const t = performance.now(); const x = await it.next(); waited += performance.now() - t; if (x.done) break; got += x.value.length; bytes += x.value.length; failures = 0; yield x.value;
          if (waited >= LIMITS.window) { const speed = (bytes * 1000) / waited; if (speed < Math.max(LIMITS.floor, best / 10)) { best = speed; break; } best = Math.max(best, speed); waited = 0; bytes = 0; }
        }
      } catch (e) { error = e as Error; } finally { r.destroy(); }
      signal.throwIfAborted(); if (total ? got >= total : r.complete) return;
      if (error) { if (++failures >= LIMITS.tries) throw error; await pause(LIMITS.pause, undefined, { signal }); }
    }
  }
  return { body: body(), total };
}
async function viaFetch(url: string, signal: AbortSignal): Promise<Answer> {
  const r = await fetch(url, { signal }); if (!r.ok || !r.body) throw new Error(`The download server answered ${r.status}.`); return { body: r.body as unknown as AsyncIterable<Uint8Array>, total: Number(r.headers.get('content-length')) || 0 };
}

/** Saves a file from an official address and returns its SHA-256. It must be compared with the published one before the file is used. */
export async function download(url: string, file: string, signal: AbortSignal, progress: (got: number, total: number) => void, maxBytes = Infinity, large = false): Promise<string> {
  const { body, total } = await (large ? steady : viaFetch)(url, signal); const out = fs.createWriteStream(file); const hash = createHash('sha256'); let got = 0; let last = 0; let failed: Error | null = null; out.on('error', (e) => { failed = e; });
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
