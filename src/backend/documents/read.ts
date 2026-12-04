import path from 'node:path';
import { attr, els, find, kid, kids, local, open, relations, text, unpack, type El, type Parts } from './xml';

/** What can be read. `unit` is the word for one entry of `pages`. */
export interface DocumentText { unit: 'page' | 'part' | 'sheet' | 'slide'; pages: string[] }
export const DOCUMENTS = /\.(pdf|docx|xlsx|xlsm|pptx|docm)$/i;

export async function readDocument(bytes: Buffer, name: string): Promise<DocumentText> {
  switch (path.extname(name).toLowerCase()) {
    case '.pdf': {
      const { extractText, getDocumentProxy } = await import('unpdf'); const { text: pages } = await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: false });
      if (!pages.join('').trim()) throw new Error('This PDF has no text. It is probably a scan, and reading scans is not supported.'); return { unit: 'page', pages };
    }
    case '.docx': case '.docm': return { unit: 'part', pages: parts(readWord(bytes)) };
    case '.xlsx': case '.xlsm': return { unit: 'sheet', pages: readExcel(bytes).map(sheetText) };
    case '.pptx': return { unit: 'slide', pages: readSlides(bytes) };
    case '.doc': case '.xls': case '.ppt': throw new Error('This is the old Office format from before 2007. Ask the user to save it as .docx, .xlsx or .pptx first.');
    default: throw new Error('Only PDF, Word, Excel and PowerPoint files are supported here. Use read_file for text files.');
  }
}
/** Cuts a long text between paragraphs. */
function parts(t: string, size = 9000): string[] { const out: string[] = []; let now = ''; for (const p of t.split('\n\n')) { if (now && now.length + p.length > size) { out.push(now); now = ''; } now += (now ? '\n\n' : '') + p; } out.push(now); return out; }

// --- Word, as Markdown

export function readWord(bytes: Uint8Array): string {
  const p = unpack(bytes); const doc = open(p, 'word/document.xml'); if (!doc) throw new Error('This is not a Word document.');
  const links = relations(p, 'word/document.xml'); const headings = new Map<string, number>(); const lists = new Map<string, boolean>();
  for (const s of kids(kid(open(p, 'word/styles.xml'), 'styles'), 'style')) { const n = attr(kid(s, 'name'), 'val') ?? ''; const l = /^heading (\d)/i.exec(n)?.[1] ?? (/^title$/i.test(n) ? '1' : attr(kid(s, 'pPr', 'outlineLvl'), 'val') && String(Number(attr(kid(s, 'pPr', 'outlineLvl'), 'val')) + 1)); if (l && Number(l) < 7) headings.set(attr(s, 'styleId') ?? '', Number(l)); }
  const num = kid(open(p, 'word/numbering.xml'), 'numbering'); const kinds = new Map(kids(num, 'abstractNum').map((a) => [attr(a, 'abstractNumId'), attr(kid(a, 'lvl', 'numFmt'), 'val') !== 'bullet'])); for (const n of kids(num, 'num')) lists.set(attr(n, 'numId') ?? '', kinds.get(attr(kid(n, 'abstractNumId'), 'val')) ?? false);

  const run = (r: El): string => {
    let t = ''; for (const k of els(r)) { const n = local(k.tag); t += n === 't' ? text(k) : n === 'tab' ? '\t' : n === 'br' || n === 'cr' ? '\n' : n === 'noBreakHyphen' ? '-' : n === 'drawing' || n === 'pict' ? `[picture${attr(find(k, 'docPr')[0], 'descr') ? `: ${attr(find(k, 'docPr')[0], 'descr')}` : ''}]` : ''; }
    const on = (n: string) => { const e = kid(r, 'rPr', n); return !!e && !['0', 'false'].includes(attr(e, 'val') ?? ''); }; const mark = `${on('b') ? '**' : ''}${on('i') ? '*' : ''}`; return mark && t.trim() ? t.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, a, b, c) => `${a}${mark}${b}${[...mark].reverse().join('')}${c}`) : t;
  };
  // Deleted text of tracked changes is stored under another name and is left out by itself.
  const inline = (e: El): string => els(e).map((k) => { const n = local(k.tag); if (n === 'r') return run(k); if (n === 'hyperlink') { const t = inline(k); const to = links[attr(k, 'id') ?? '']; return to && /^https?:/.test(to) ? `[${t}](${to})` : t; } return ['ins', 'smartTag', 'sdt', 'sdtContent', 'fldSimple', 'moveTo'].includes(n) ? inline(k) : ''; }).join('');
  const block = (e: El): string[] => els(e).flatMap((k) => {
    const n = local(k.tag); if (['sdt', 'sdtContent', 'ins'].includes(n)) return block(k);
    if (n === 'tbl') { const rows = kids(k, 'tr').map((r) => kids(r, 'tc').map((c) => block(c).join(' ').replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim())); return rows.length ? [[`| ${rows[0].join(' | ')} |`, `|${rows[0].map(() => ' --- |').join('')}`, ...rows.slice(1).map((r) => `| ${r.join(' | ')} |`)].join('\n')] : []; }
    if (n !== 'p') return []; const t = inline(k); if (!t.trim()) return [];
    const h = headings.get(attr(kid(k, 'pPr', 'pStyle'), 'val') ?? ''); if (h) return [`${'#'.repeat(h)} ${t.replace(/\*\*/g, '').trim()}`];
    const id = attr(kid(k, 'pPr', 'numPr', 'numId'), 'val'); if (id && id !== '0') return [`${'  '.repeat(Number(attr(kid(k, 'pPr', 'numPr', 'ilvl'), 'val')) || 0)}${lists.get(id) ? '1.' : '-'} ${t.trim()}`];
    return [t];
  });
  const item = /^ *(-|1\.) /; return block(kid(doc, 'document', 'body') ?? doc).reduce((out, b, i, all) => out + (i ? (item.test(b) && item.test(all[i - 1]) ? '\n' : '\n\n') : '') + b, '');
}

// --- Excel

export interface Sheet { name: string; rows: { n: number; cells: { col: string; value: string; formula?: string }[] }[] }
/** Days since 1899-12-30, which is how Excel stores dates. */
const day = (v: number, old: boolean) => { const d = new Date(Math.round((v + (old ? 1462 : 0) - 25569) * 86400000)); if (!Number.isFinite(d.getTime())) return String(v); const s = d.toISOString(); return v < 1 ? s.slice(11, 19) : v % 1 ? s.slice(0, 19).replace('T', ' ') : s.slice(0, 10); };

export function sheetParts(p: Parts): { name: string; part: string }[] { const rel = relations(p, 'xl/workbook.xml'); return kids(kid(open(p, 'xl/workbook.xml'), 'workbook', 'sheets'), 'sheet').map((s) => ({ name: s.attrs.name ?? '', part: rel[attr(s, 'id') ?? ''] ?? '' })).filter((s) => p[s.part]); }
export const rich = (e: El | undefined) => (e ? [...kids(e, 't'), ...kids(e, 'r').flatMap((r) => kids(r, 't'))].map(text).join('') : '');
export function readExcel(bytes: Uint8Array): Sheet[] {
  const p = unpack(bytes); const book = kid(open(p, 'xl/workbook.xml'), 'workbook'); if (!book) throw new Error('This is not an Excel file.');
  const shared = kids(kid(open(p, 'xl/sharedStrings.xml'), 'sst'), 'si').map(rich); const old = ['1', 'true'].includes(kid(book, 'workbookPr')?.attrs.date1904 ?? '');
  const styles = kid(open(p, 'xl/styles.xml'), 'styleSheet'); const own = new Map(kids(kid(styles, 'numFmts'), 'numFmt').map((f) => [Number(f.attrs.numFmtId), f.attrs.formatCode ?? '']));
  const dates = kids(kid(styles, 'cellXfs'), 'xf').map((x) => { const id = Number(x.attrs.numFmtId); return (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || /[ymdhs]/i.test((own.get(id) ?? '').replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '')); });
  return sheetParts(p).map((s) => ({
    name: s.name, rows: kids(kid(open(p, s.part), 'worksheet', 'sheetData'), 'row').map((r, i) => ({
      n: Number(r.attrs.r) || i + 1, cells: kids(r, 'c').flatMap((c, k) => {
        const v = kid(c, 'v'); const raw = v ? text(v) : ''; const t = c.attrs.t; const f = kid(c, 'f'); let value = raw;
        if (t === 's') value = shared[Number(raw)] ?? ''; else if (t === 'inlineStr') value = rich(kid(c, 'is')); else if (t === 'b') value = raw === '1' ? 'TRUE' : 'FALSE'; else if (!t || t === 'n') value = raw && dates[Number(c.attrs.s)] ? day(Number(raw), old) : raw;
        const formula = f && text(f) ? `=${text(f)}` : undefined; return value || formula ? [{ col: (c.attrs.r ?? letter(k)).replace(/\d+/g, ''), value, formula }] : [];
      }),
    })).filter((r) => r.cells.length),
  }));
}
export const letter = (i: number): string => (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
export const column = (s: string) => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const sheetText = (s: Sheet) => `Sheet "${s.name}", ${s.rows.length} rows\n${s.rows.map((r) => `${r.n}: ${r.cells.map((c) => `${c.col}=${c.value.replace(/\s*\n\s*/g, ' ')}${c.formula ? ` {${c.formula}}` : ''}`).join(' | ')}`).join('\n')}`;

// --- PowerPoint

export function readSlides(bytes: Uint8Array): string[] {
  const p = unpack(bytes); const main = 'ppt/presentation.xml'; const doc = open(p, main); if (!doc) throw new Error('This is not a PowerPoint file.'); const rel = relations(p, main);
  const lines = (e: El) => find(e, 'p').map((x) => find(x, 't').map(text).join('')).filter((x) => x.trim());
  return kids(kid(doc, 'presentation', 'sldIdLst'), 'sldId').map((s) => Object.entries(s.attrs).find(([k]) => k.includes(':') && local(k) === 'id')?.[1] ?? '').map((id) => rel[id]).filter((x) => p[x]).map((part) => {
    const note = Object.values(relations(p, part)).find((x) => x.startsWith('ppt/notesSlides/')); const n = note && p[note] ? lines(open(p, note)!).filter((x) => !/^\d+$/.test(x)) : [];
    return `${lines(open(p, part)!).join('\n') || '(no text)'}${n.length ? `\nNotes: ${n.join(' ')}` : ''}`;
  });
}
