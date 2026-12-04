import { createHash } from 'node:crypto';
import fs from 'node:fs';

/** Saves a file from an official address and returns its SHA-256. It must be compared with the published one before the file is used. */
export async function download(url: string, file: string, signal: AbortSignal, progress: (got: number, total: number) => void, maxBytes = Infinity): Promise<string> {
  const r = await fetch(url, { signal }); if (!r.ok || !r.body) throw new Error(`The download server answered ${r.status}.`);
  const total = Number(r.headers.get('content-length')) || 0; const out = fs.createWriteStream(file); const hash = createHash('sha256'); let got = 0; let last = 0; let failed: Error | null = null; out.on('error', (e) => { failed = e; });
  try {
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      if (failed) throw failed; hash.update(chunk); got += chunk.length; if (got > maxBytes) throw new Error('The download is larger than announced.');
      if (!out.write(chunk)) await new Promise<void>((x, no) => { const ok = () => { out.off('error', bad); x(); }; const bad = (e: Error) => { out.off('drain', ok); no(e); }; out.once('drain', ok); out.once('error', bad); });
      if (Date.now() - last > 300) { last = Date.now(); progress(got, total); }
    }
    await new Promise<void>((x, no) => { if (failed) no(failed); out.once('error', no); out.end(() => x()); });
  } catch (e) { out.destroy(); throw e; }
  progress(got, total || got); return hash.digest('hex');
}

export async function sha256(file: string): Promise<string> { const h = createHash('sha256'); for await (const c of fs.createReadStream(file)) h.update(c as Buffer); return h.digest('hex'); }
