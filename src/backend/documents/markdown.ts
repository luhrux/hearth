import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import type { Nodes, Root, Table } from 'mdast';
import { strToU8, zipSync } from 'fflate';
import { esc, XML } from './xml';

/** A picture for a document. */
export interface Picture { bytes: Buffer; type: 'png' | 'jpeg'; width: number; height: number }
/** Pictures by the address used in the Markdown text. Missing or refused ones are null. */
export type Pictures = Map<string, Picture | null>;
export function picture(bytes: Buffer): Picture | null {
  if (bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47) return { bytes, type: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (bytes.length > 4 && bytes.readUInt16BE(0) === 0xffd8) for (let i = 2; i + 9 < bytes.length && bytes[i] === 0xff;) {
    const m = bytes[i + 1]; if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { bytes, type: 'jpeg', width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) };
    i += 2 + Math.max(2, bytes.readUInt16BE(i + 2));
  }
  return null;
}

export const markdown = (s: string): Root => fromMarkdown(s, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
export function pictureNames(n: Nodes, out: string[] = []): string[] { if (n.type === 'image') out.push(n.url); if ('children' in n) for (const c of n.children) pictureNames(c, out); return out; }
export const safeLink = (u: string) => /^(https?:|mailto:)/i.test(u);
const plain = (n: Nodes): string => ('value' in n ? n.value : 'children' in n ? n.children.map(plain).join('') : n.type === 'image' ? n.alt ?? '' : '');
export const firstHeading = (r: Root) => { const h = r.children.find((c) => c.type === 'heading'); return h ? plain(h) : 'Document'; };

/** The page that becomes a PDF. It has no scripts, and its own rules forbid loading anything. */
export function toHtml(source: string, pics: Pictures, title?: string): string {
  const root = markdown(source);
  const all = (n: { children: Nodes[] }) => n.children.map(html).join('');
  const row = (t: Table, i: number, tag: string) => `<tr>${t.children[i].children.map((c, k) => `<${tag}${t.align?.[k] ? ` style="text-align:${t.align[k]}"` : ''}>${all(c)}</${tag}>`).join('')}</tr>`;
  const html = (n: Nodes): string => {
    switch (n.type) {
      case 'text': case 'html': return esc(n.value);
      case 'paragraph': return `<p>${all(n)}</p>`;
      case 'heading': return `<h${n.depth}>${all(n)}</h${n.depth}>`;
      case 'strong': return `<b>${all(n)}</b>`;
      case 'emphasis': return `<i>${all(n)}</i>`;
      case 'delete': return `<s>${all(n)}</s>`;
      case 'inlineCode': return `<code>${esc(n.value)}</code>`;
      case 'code': return `<pre>${esc(n.value)}</pre>`;
      case 'break': return '<br>';
      case 'thematicBreak': return '<hr>';
      case 'blockquote': return `<blockquote>${all(n)}</blockquote>`;
      case 'link': return safeLink(n.url) ? `<a href="${esc(n.url)}">${all(n)}</a>` : all(n);
      case 'list': return n.ordered ? `<ol start="${Number(n.start ?? 1)}">${all(n)}</ol>` : `<ul>${all(n)}</ul>`;
      case 'listItem': {
        const box = typeof n.checked === 'boolean';
        return `<li${box ? ' class="check"' : ''}>${box ? (n.checked ? '☑ ' : '☐ ') : ''}${n.spread ? all(n) : n.children.map((c) => (c.type === 'paragraph' ? all(c) : html(c))).join('')}</li>`;
      }
      case 'table': return `<table><thead>${row(n, 0, 'th')}</thead><tbody>${n.children.slice(1).map((_, i) => row(n, i + 1, 'td')).join('')}</tbody></table>`;
      case 'image': { const p = pics.get(n.url); return p ? `<img alt="${esc(n.alt ?? '')}" src="data:image/${p.type};base64,${p.bytes.toString('base64')}">` : `<i>[${esc(n.alt || n.url)}]</i>`; }
      default: return 'children' in n ? all(n as { children: Nodes[] }) : '';
    }
  };
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><title>${esc(title || firstHeading(root))}</title><style>${STYLE}</style></head><body>${all(root)}</body></html>`;
}
const STYLE = `
body{font:10.5pt/1.55 "Segoe UI",system-ui,sans-serif;color:#1c1b19;margin:0}
h1,h2,h3,h4,h5,h6{line-height:1.25;break-after:avoid;margin:1.5em 0 .5em}h1{font-size:21pt;letter-spacing:-.01em}h2{font-size:15pt}h3{font-size:12.5pt}h4,h5,h6{font-size:10.5pt}
body>:first-child{margin-top:0}p{margin:.6em 0;orphans:3;widows:3}ul,ol{padding-left:1.6em;margin:.6em 0}li{margin:.2em 0}li.check{list-style:none;margin-left:-1.3em}a{color:#1a56a8}
code{font:.92em Consolas,monospace;background:#f1efea;padding:.1em .3em;border-radius:3px}
pre{font:9pt/1.45 Consolas,monospace;background:#f5f3ef;border:1px solid #e2dfd8;border-radius:5px;padding:.8em 1em;white-space:pre-wrap;overflow-wrap:anywhere}
blockquote{margin:.8em 0;padding:.1em 1.2em;color:#57534c;background:#f7f5f1;border-radius:5px}
table{border-collapse:collapse;width:100%;margin:1em 0}th,td{border:1px solid #d6d2ca;padding:.4em .65em;text-align:left;vertical-align:top}th{background:#f1efea}tr{break-inside:avoid}thead{display:table-header-group}
img{max-width:100%;max-height:22cm}hr{border:0;border-top:1px solid #d6d2ca;margin:1.6em 0}`;

// --- Shared parts of Word and Excel files

export const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'; export const PKG = 'http://schemas.openxmlformats.org/package/2006';
export type Rel = [id: string, type: string, target: string, external?: boolean];
export const rels = (l: Rel[]) => strToU8(`${XML}<Relationships xmlns="${PKG}/relationships">${l.map(([id, type, to, out]) => `<Relationship Id="${id}" Type="${type.includes('/') ? type : `${REL}/${type}`}" Target="${esc(to)}"${out ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`);
export const types = (l: [part: string, type: string][], extra = '') => strToU8(`${XML}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${extra}${[...l, ['/docProps/core.xml', 'package.core-properties']].map(([p, t]) => `<Override PartName="${p}" ContentType="application/vnd.openxmlformats-${t}+xml"/>`).join('')}</Types>`);
/** The parts every file has: which part is the main one, and the title. */
export const common = (main: string, title: string) => ({
  '_rels/.rels': rels([['rId1', 'officeDocument', main], ['rId2', `${PKG}/relationships/metadata/core-properties`, 'docProps/core.xml']]),
  'docProps/core.xml': strToU8(`${XML}<cp:coreProperties xmlns:cp="${PKG}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`),
});
export const pack = (p: Record<string, Uint8Array>) => Buffer.from(zipSync(p, { level: 6 }));
