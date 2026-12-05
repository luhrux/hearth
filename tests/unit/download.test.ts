// Large downloads have to survive lost and very slow connections.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { download, LIMITS } from '../../src/backend/services/download';
import { tmp } from './helpers';

const DATA = randomBytes(3_000_000); const SUM = createHash('sha256').update(DATA).digest('hex'); const standard = { ...LIMITS };
type Act = (r: http.ServerResponse, rest: Buffer, n: number) => void;
let server: http.Server; let ranges: string[]; let act: Act; let ignoreRange: boolean;
const all: Act = (r, rest) => void r.end(rest);
beforeEach(async () => {
  Object.assign(LIMITS, { silence: 400, window: 400, floor: 30000, tries: 4, pause: 10 }); ranges = []; act = all; ignoreRange = false;
  server = http.createServer((q, r) => { const from = ignoreRange ? 0 : Number(/bytes=(\d+)-/.exec(q.headers.range ?? '')?.[1] ?? 0); ranges.push(q.headers.range ?? ''); if (from) { r.statusCode = 206; r.setHeader('content-range', `bytes ${from}-${DATA.length - 1}/${DATA.length}`); } r.setHeader('content-length', DATA.length - from); act(r, DATA.subarray(from), ranges.length); });
  await new Promise<void>((x) => server.listen(0, '127.0.0.1', x));
});
afterEach(async () => { Object.assign(LIMITS, standard); server.closeAllConnections(); await new Promise<void>((x) => server.close(() => x())); });
const file = () => path.join(tmp(), 'big'); const get = (f: string, signal = new AbortController().signal, seen: number[] = []) => download(`http://127.0.0.1:${(server.address() as any).port}/big`, f, signal, (n, total) => { seen.push(n); expect(total).toBe(DATA.length); }, DATA.length, true);

it('goes on where a lost connection stopped', async () => {
  act = (r, rest, n) => { if (n > 3) return void r.end(rest); r.write(rest.subarray(0, 700_000)); setTimeout(() => r.destroy(), 60); };
  const f = file(); const seen: number[] = []; expect(await get(f, undefined, seen)).toBe(SUM); expect(fs.readFileSync(f).equals(DATA)).toBe(true); expect(ranges).toHaveLength(4); expect(ranges[0]).toBe(''); expect(ranges[3]).toMatch(/^bytes=[1-9]\d+-$/); expect(seen.at(-1)).toBe(DATA.length);
});
it('connects again when nothing arrives, or only a trickle', async () => {
  act = (r, rest, n) => { if (n > 2) return void r.end(rest); r.write(rest.subarray(0, 500_000)); if (n === 2) { let at = 500_000; const t = setInterval(() => r.write(rest.subarray(at, ++at)), 20); r.on('close', () => clearInterval(t)); } };
  const f = file(); expect(await get(f)).toBe(SUM); expect(ranges).toHaveLength(3); expect(fs.readFileSync(f).equals(DATA)).toBe(true);
});
it('does not give up on a connection that is always slow', async () => {
  // Below the limit the whole time: it connects again now and then, but loses nothing.
  LIMITS.floor = 1e12; act = (r, rest) => { let at = 0; const t = setInterval(() => { if (at >= rest.length) { clearInterval(t); r.end(); } else r.write(rest.subarray(at, (at += 50_000))); }, 20); r.on('close', () => clearInterval(t)); };
  expect(await get(file())).toBe(SUM); expect(ranges.length).toBeGreaterThan(1);
});
it('gives up after several tries without any data, and at once when it makes no sense', async () => {
  act = (r) => void r.destroy(); await expect(get(file())).rejects.toThrow(); expect(ranges).toHaveLength(4);
  ranges = []; act = (r) => { r.statusCode = 404; r.removeHeader('content-length'); r.end(); }; await expect(get(file())).rejects.toThrow(/404/); expect(ranges).toHaveLength(1);
  ranges = []; ignoreRange = true; act = (r, rest) => { r.write(rest.subarray(0, 500_000)); setTimeout(() => r.destroy(), 60); }; await expect(get(file())).rejects.toThrow(/cannot continue/); expect(ranges).toHaveLength(2);
});
it('stops at once when it is cancelled', async () => {
  act = (r, rest) => void r.write(rest.subarray(0, 500_000)); LIMITS.silence = 60000; const stop = new AbortController(); setTimeout(() => stop.abort(), 100); const t = Date.now(); await expect(get(file(), stop.signal)).rejects.toThrow(); expect(Date.now() - t).toBeLessThan(2000); expect(ranges).toHaveLength(1);
});
