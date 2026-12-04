import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppEvent, UpdateWay } from '../../src/shared/types';
import { isNewer, pick, Updates } from '../../src/backend/services/updates';
import { tmp } from './helpers';

const body = Buffer.from('the new version'); const sum = createHash('sha256').update(body).digest('hex'); const at = (v: string, n: string) => `https://github.com/luhrux/hearth/releases/download/v${v}/${n}`;
const asset = (v: string, over: object = {}) => { const name = `Hearth-Setup-${v}.exe`; return { name, size: body.length, digest: `sha256:${sum}`, browser_download_url: at(v, name), state: 'uploaded', ...over }; };
const release = (v: string, over: object = {}) => ({ tag_name: `v${v}`, draft: false, prerelease: true, body: `News of ${v}`, assets: [asset(v)], ...over });
afterEach(() => vi.unstubAllGlobals());

const start = (releases: unknown, file: () => Response = () => new Response(body), way: UpdateWay = 'installer') => {
  const asked: { url: string; init?: RequestInit }[] = []; vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => { asked.push({ url, init }); return url.startsWith('https://api.github.com/') ? (releases instanceof Response ? releases : Response.json(releases)) : file(); });
  const dataDir = tmp(); const events: AppEvent[] = []; return { u: new Updates({ version: '0.4.0', way, dataDir, emit: (e) => events.push(e), arch: 'x64' }), asked, events, files: () => { try { return fs.readdirSync(path.join(dataDir, 'updates')); } catch { return []; } } };
};

describe('updates', () => {
  it('compares versions by number', () => {
    for (const [a, b] of [['0.10.0', '0.9.9'], ['1.0.0', '0.99.99'], ['v0.4.1', '0.4.0']]) expect(isNewer(a, b), `${a} ${b}`).toBe(true);
    for (const [a, b] of [['0.4.0', '0.4.0'], ['0.3.9', '0.4.0'], ['abc', '0.4.0'], ['0.5.0-beta', '0.4.0'], ['', '0.4.0'], ['1.2', '0.4.0']]) expect(isNewer(a, b), `${a} ${b}`).toBe(false);
  });
  it('takes the newest release and only files of this project with a checksum', () => {
    const p = (l: unknown, way: UpdateWay = 'installer') => pick(l, '0.4.0', way, 'x64');
    expect(p([release('0.5.0'), release('0.10.0'), release('0.9.0')])).toMatchObject({ version: '0.10.0', notes: 'News of 0.10.0', asset: { sha256: sum } }); expect(p([release('0.9.0', { draft: true }), release('0.3.0'), release('0.4.0')])).toBeNull();
    for (const bad of [{ digest: null }, { digest: 'sha256:12' }, { browser_download_url: 'https://evil.test/Hearth-Setup-0.5.0.exe' }, { browser_download_url: at('0.4.9', 'Hearth-Setup-0.5.0.exe') }, { size: 0 }, { name: 'Other.exe' }]) expect(p([release('0.5.0', { assets: [asset('0.5.0', bad)] })]), JSON.stringify(bad)).toMatchObject({ version: '0.5.0', asset: null });
    const image = 'Hearth-0.5.0-linux-x86_64.AppImage'; expect(p([release('0.5.0', { assets: [asset('0.5.0', { name: image, browser_download_url: at('0.5.0', image) })] })], 'appimage')?.asset?.name).toBe(image); expect(p([release('0.5.0')], 'manual')?.asset).toBeNull(); for (const x of [null, {}, [null], [{}], 'x']) expect(p(x)).toBeNull();
  });
  it('finds, downloads and checks a new version, and says nothing about the user', async () => {
    const t = start([release('0.5.0')]); expect(await t.u.check()).toMatchObject({ state: 'available', version: '0.5.0', way: 'installer', total: body.length }); expect(t.files()).toEqual([]);
    expect(t.asked).toHaveLength(1); expect(t.asked[0].init?.headers).toEqual({ accept: 'application/vnd.github+json', 'user-agent': 'Hearth' }); expect(t.asked[0].init?.body).toBeUndefined();
    expect(await t.u.download()).toMatchObject({ state: 'ready', error: '' }); expect(t.files()).toEqual(['Hearth-Setup-0.5.0.exe']); expect(fs.readFileSync(await t.u.ready())).toEqual(body); expect((await t.u.check()).state).toBe('ready'); expect(t.events.some((e) => e.type === 'update' && e.status.state === 'downloading')).toBe(true);
  });
  it('throws away a file that is wrong, too large or changed later', async () => {
    for (const bad of ['the bad version', 'x'.repeat(50)]) { const t = start([release('0.5.0')], () => new Response(bad)); await t.u.check(); const s = await t.u.download(); expect(s.state).toBe('available'); expect(s.error).toMatch(/checksum|larger/); expect(t.files()).toEqual([]); await expect(t.u.ready()).rejects.toThrow('no finished download'); }
    const t = start([release('0.5.0')]); await t.u.check(); await t.u.download(); fs.writeFileSync(await t.u.ready(), 'something else'); await expect(t.u.ready()).rejects.toThrow('changed or removed'); expect(t.files()).toEqual([]); expect(t.u.get().state).toBe('available');
  });
  it('can be cancelled and tried again', async () => {
    let n = 0; const t = start([release('0.5.0')], () => new Response(new ReadableStream({ start: (c) => { c.enqueue(body.subarray(0, 3)); if (n++) { c.enqueue(body.subarray(3)); c.close(); } else setTimeout(() => { t.u.cancel(); c.error(new Error('aborted')); }, 50); } })));
    await t.u.check(); expect(await t.u.download()).toMatchObject({ state: 'available', error: '' }); expect(t.files()).toEqual([]); expect((await t.u.download()).state).toBe('ready');
  });
  it('explains what went wrong', async () => {
    expect(await start([release('0.4.0')]).u.check()).toMatchObject({ state: 'current', error: '' }); expect((await start(new Response('', { status: 403 })).u.check()).error).toContain('too many requests'); expect((await start(new Response('', { status: 500 })).u.check()).error).toContain('500');
    const t = start([]); vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed'); }); expect(await t.u.check()).toMatchObject({ state: 'error', error: 'GitHub cannot be reached. Check your internet connection.' });
  });
  it('sends a copy that cannot replace itself to the download page', async () => { const t = start([release('0.5.0')], undefined, 'manual'); expect(await t.u.check()).toMatchObject({ state: 'available', way: 'manual', page: 'https://github.com/luhrux/hearth/releases/tag/v0.5.0' }); await t.u.download(); expect(t.asked).toHaveLength(1); });
});
