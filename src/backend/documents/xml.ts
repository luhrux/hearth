import { strFromU8, strToU8, unzipSync } from 'fflate';

/** Word, Excel and PowerPoint files are zip archives with XML inside. This is the small part of XML they need. */
export interface El { tag: string; attrs: Record<string, string>; kids: (El | string)[] }
export type Parts = Record<string, Uint8Array>;

const MAX_UNPACKED = 250 * 1048576;
export function unpack(bytes: Uint8Array): Parts {
  let total = 0; let n = 0;
  try {
    return unzipSync(bytes, { filter: (f) => { total += f.originalSize; if (total > MAX_UNPACKED || ++n > 20000) throw new Error('LARGE'); return !f.name.endsWith('/'); } });
  } catch (e) { throw new Error((e as Error).message === 'LARGE' ? 'This document is too large when it is unpacked.' : 'This file is damaged, protected with a password, or not what its name says.'); }
}
const NAMES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const point = (n: number) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : '');
const decode = (s: string) => (s.includes('&') ? s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, h, d, n) => (h ? point(parseInt(h, 16)) : d ? point(Number(d)) : NAMES[n] ?? all)) : s);
// Control characters are not allowed in XML, and Word refuses files that contain them.
export const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const local = (t: string) => t.slice(t.indexOf(':') + 1);

export function parse(xml: string): El {
  const root: El = { tag: '', attrs: {}, kids: [] }; const stack = [root]; const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const m of xml.matchAll(token)) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.kids.push(m[1]); else if (m[6] !== undefined) top.kids.push(decode(m[6]));
    else if (m[2]) { if (stack.length > 1) stack.pop(); } else if (m[3]) {
      const attrs: Record<string, string> = {}; for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decode(a[2] ?? a[3]);
      const e: El = { tag: m[3], attrs, kids: [] }; top.kids.push(e); if (!m[5]) { stack.push(e); if (stack.length > 400) throw new Error('This document is nested too deeply.'); }
    }
  }
  return root;
}
export const write = (e: El | string): string => (typeof e === 'string' ? esc(e) : !e.tag ? e.kids.map(write).join('') : `<${e.tag}${Object.entries(e.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}${e.kids.length ? `>${e.kids.map(write).join('')}</${e.tag}>` : '/>'}`);
export const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const save = (root: El) => strToU8(XML + write(root).trimStart());

export const els = (e: El | undefined) => (e?.kids.filter((k) => typeof k !== 'string') ?? []) as El[];
export const kids = (e: El | undefined, name: string) => els(e).filter((k) => local(k.tag) === name);
export const kid = (e: El | undefined, ...path: string[]): El | undefined => path.reduce<El | undefined>((x, n) => els(x).find((k) => local(k.tag) === n), e);
export const attr = (e: El | undefined, name: string) => { if (!e) return undefined; for (const k in e.attrs) if (local(k) === name) return e.attrs[k]; return undefined; };
export const text = (e: El | string): string => (typeof e === 'string' ? e : e.kids.map(text).join(''));
/** Every element with this name at any depth, in order. Does not look inside a match. */
export function find(e: El, name: string, out: El[] = []): El[] { for (const k of els(e)) if (local(k.tag) === name) out.push(k); else find(k, name, out); return out; }

export const open = (p: Parts, name: string): El | undefined => (p[name] ? parse(strFromU8(p[name])) : undefined);
/** The relations of a part: id to the full name of the target inside the archive, or its web address. */
export function relations(p: Parts, part: string): Record<string, string> {
  const dir = part.slice(0, part.lastIndexOf('/') + 1); const r = open(p, `${dir}_rels/${part.slice(dir.length)}.rels`); const out: Record<string, string> = {};
  for (const x of kids(kid(r, 'Relationships'), 'Relationship')) {
    const t = x.attrs.Target ?? ''; if (x.attrs.TargetMode === 'External') { out[x.attrs.Id] = t; continue; }
    const path: string[] = []; for (const s of (t.startsWith('/') ? t.slice(1) : dir + t).split('/')) if (s === '..') path.pop(); else if (s && s !== '.') path.push(s); out[x.attrs.Id] = path.join('/');
  }
  return out;
}
