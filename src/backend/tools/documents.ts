import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fold } from '../platform/os';
import { chartOf, chartSvg, HEIGHT, WIDTH } from '../documents/chart';
import { editExcel, toExcel, type Cell } from '../documents/excel';
import { scannedPages } from '../documents/scan';
import { toSlides } from '../documents/slides';
import { markdown, picture, pictureNames, toHtml, type Picture, type Pictures } from '../documents/markdown';
import { DOCUMENTS, readDocument } from '../documents/read';
import { editWord, toWord } from '../documents/word';
import { redact } from '../security/redact';
import { HEARD } from '../services/listen';
import { AUDIO, makeImage, transcribe } from '../services/media';
import { clip } from '../services/text';
import { access, show, writeBytes } from './filesystem';
import { fail, ok, type Tool, type ToolContext, type ToolResult } from './types';

const MAX = 60 * 1048576; const ext = (p: string) => path.extname(p).toLowerCase(); const key = fold;
/** Opens a file for a tool, after the same checks as every other file. */
async function load(ctx: ToolContext, input: unknown, tool: string, max = MAX): Promise<{ path: string; bytes: Buffer } | { path?: undefined; error: string }> {
  const r = await access(ctx, input, 'read', tool); if (r.error !== undefined) return { error: r.error };
  if (!fs.existsSync(r.path) || !fs.statSync(r.path).isFile()) return { error: `${input} does not exist.` };
  if (fs.statSync(r.path).size > max) return { error: `${input} is larger than ${max / 1048576} MB.` }; return { path: r.path, bytes: fs.readFileSync(r.path) };
}
/** Pictures named in the text. Only files on this computer are used, with the usual permission checks. */
async function pictures(ctx: ToolContext, text: string, dir: string): Promise<{ pics: Pictures; missing: string[] }> {
  const pics: Pictures = new Map(); const missing: string[] = [];
  for (const u of [...new Set(pictureNames(markdown(text)))].slice(0, 60)) {
    let p: Picture | null = null;
    if (!/^[a-z][a-z0-9+.-]+:/i.test(u)) { let name = u; try { name = decodeURIComponent(u); } catch { /* not encoded */ } for (const f of path.isAbsolute(name) ? [name] : [name, path.join(dir, name)]) { if (!path.isAbsolute(f) && !fs.existsSync(path.resolve(ctx.conversation.workspace, f))) continue; const r = await load(ctx, f, 'create_document', 15 * 1048576); if (r.path) { p = picture(r.bytes); if (p) break; } } }
    pics.set(u, p); if (!p) missing.push(u);
  }
  return { pics, missing };
}
/** Small models often write numbers as text. Codes with leading zeros stay text. */
const value = (v: unknown): Cell => (v === null || v === undefined ? null : typeof v === 'number' || typeof v === 'boolean' ? v : typeof v !== 'string' ? JSON.stringify(v) : /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(v) ? Number(v) : v);
function store(ctx: ToolContext, p: string, bytes: Buffer, note: string): ToolResult { const was = fs.existsSync(p); writeBytes(ctx, p, bytes, true); return ok(`${was ? 'Replaced' : 'Created'} ${show(p, ctx)} (${Math.max(1, Math.round(bytes.length / 1024))} KB). ${note}`.trim(), path.basename(p)); }
/** An existing file may only be replaced when the assistant has seen it or made it. */
const unseen = (ctx: ToolContext, p: string) => fs.existsSync(p) && !ctx.state.seen.has(key(p)) && !ctx.state.created.has(key(p));

const str = (description: string) => ({ type: 'string', description });
export const documentTools: Tool[] = [
  {
    name: 'read_document', description: 'Read a PDF, Word, Excel or PowerPoint file as text, a few pages, parts, sheets or slides at a time. In Excel each row shows its cells as A=value.', readOnly: true,
    parameters: { type: 'object', properties: { path: str('The document'), from_page: { type: 'integer', description: 'First page, part, sheet or slide, default 1' } }, required: ['path'] },
    title: (a) => `Read ${a.path}`,
    run: async (a, ctx) => {
      const r = await load(ctx, a.path, 'read_document', 200 * 1048576); if (r.path === undefined) return fail(r.error);
      const doc = await readDocument(r.bytes, r.path).catch((e: Error) => e); if (doc instanceof Error) return fail(`${doc.message}${/scan/.test(doc.message) ? (ctx.services.host.ocr ? ' Use read_text_in_image to read its pages.' : ' Reading scans needs the app.') : ''}`);
      const { unit, pages } = doc; const from = Math.min(pages.length || 1, Math.max(1, Number(a.from_page) || 1)); let out = ''; let p = from; let cut = false;
      while (p <= pages.length && (p === from || out.length + pages[p - 1].length < 14000)) { cut = pages[p - 1].length > 16000; out += `\n--- ${unit} ${p} ---\n${cut ? pages[p - 1].slice(0, 16000) : pages[p - 1]}`; p++; }
      ctx.state.seen.set(key(r.path), { hash: '', range: 'document', callId: ctx.callId });
      const scanned = /\.pdf$/i.test(r.path) && pages.join('').replace(/\s/g, '').length < 20 * pages.length ? `\n[This PDF has almost no text: its pages are probably scanned pictures.${ctx.services.host.ocr ? ' Use read_text_in_image to read them.' : ''}]` : '';
      const more = (cut ? `\n[This ${unit} is long and ends here. ${unit === 'sheet' ? 'For calculations over all rows use a script.' : ''}]` : '') + scanned; const many = pages.length === 1 ? unit : `${unit}s`;
      return ok(`${path.basename(r.path)}, ${pages.length} ${many}${redact(out)}${more}${p <= pages.length ? `\n[continue with from_page ${p}]` : ''}`, pages.length === 1 ? `1 ${unit}` : `${unit}s ${from}-${p - 1} of ${pages.length}`);
    },
  },
  {
    name: 'create_document', description: 'Create a PDF (.pdf), Word (.docx), PowerPoint (.pptx) or Excel (.xlsx) file. For PDF, Word and PowerPoint give content as Markdown with headings, lists, tables and pictures from the workspace. In a presentation every # or ## heading, or a line of ---, starts a new slide; a # heading with one short line under it at the start becomes the title slide. Keep slides short: a heading and a few points. For Excel give sheets.',
    parameters: {
      type: 'object', required: ['path'], properties: {
        path: str('File to create. The ending decides the kind.'), content: str('For .pdf, .docx and .pptx: the whole text as Markdown'), title: str('Optional title in the file properties'),
        sheets: { type: 'array', description: 'For .xlsx. Numbers as numbers, dates as 2026-01-31, formulas as text like "=SUM(B2:B9)".', items: { type: 'object', properties: { name: { type: 'string' }, rows: { type: 'array', description: 'Rows from top to bottom, the first one with the column names', items: { type: 'array', items: {} } } } } },
      },
    },
    title: (a) => `Create ${a.path}`,
    run: async (a, ctx) => {
      const kind = ext(String(a.path ?? '')); if (!['.pdf', '.docx', '.pptx', '.xlsx'].includes(kind)) return fail('The path must end in .pdf, .docx, .pptx or .xlsx. Use write_file for text files.');
      const r = await access(ctx, a.path, 'write', 'create_document'); if (r.error !== undefined) return fail(r.error);
      if (unseen(ctx, r.path)) return fail(`${a.path} already exists and you have not read it. Read it first so nothing is lost, or choose another name.`);
      if (kind === '.xlsx') {
        const sheets = (Array.isArray(a.sheets) ? a.sheets : []).filter((s: any) => s && Array.isArray(s.rows)).map((s: any, i: number) => ({ name: String(s.name ?? `Sheet ${i + 1}`), rows: s.rows.map((x: unknown) => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : [x]).map(value)) as Cell[][] }));
        if (!sheets.length || !sheets.some((s: { rows: Cell[][] }) => s.rows.length)) return fail('sheets is required for Excel, for example [{"name":"Costs","rows":[["Item","Price"],["Paper",4.5]]}].');
        const formulas = sheets.some((s: { rows: Cell[][] }) => s.rows.some((x) => x.some((c) => typeof c === 'string' && /^=./.test(c))));
        return store(ctx, r.path, toExcel(sheets, a.title), `${sheets.length === 1 ? '1 sheet' : `${sheets.length} sheets`}, ${sheets.reduce((n: number, s: { rows: Cell[][] }) => n + s.rows.length, 0)} rows.${formulas ? ' Formulas are calculated when the file is opened, so their results were not checked.' : ''}`);
      }
      if (typeof a.content !== 'string' || !a.content.trim()) return fail('content is required: the text of the document as Markdown.');
      const { pics, missing } = await pictures(ctx, a.content, path.dirname(r.path)); const note = missing.length ? `These pictures were not found or cannot be used: ${missing.slice(0, 5).join(', ')}. Use PNG or JPEG files from the workspace.` : '';
      if (kind === '.docx') return store(ctx, r.path, toWord(a.content, pics, a.title), note);
      if (kind === '.pptx') { const d = toSlides(a.content, pics, a.title); return store(ctx, r.path, d.bytes, `${d.slides} ${d.slides === 1 ? 'slide' : 'slides'}. ${note}`.trim()); }
      const { pdf } = ctx.services.host; if (!pdf) return fail('PDF files can only be made inside the app. Create a .docx file instead.');
      const bytes = await pdf(toHtml(a.content, pics, a.title)); const pages = await readDocument(bytes, 'x.pdf').then((d) => d.pages.length, () => 0); return store(ctx, r.path, bytes, `${pages ? `${pages} ${pages === 1 ? 'page' : 'pages'}. ` : ''}${note}`);
    },
  },
  {
    name: 'edit_document', description: 'Change an existing Word or Excel file and keep its formatting. Word: replacements of exact text. Excel: values or formulas for single cells. Read the document first.',
    parameters: {
      type: 'object', required: ['path'], properties: {
        path: str('A .docx or .xlsx file'),
        replacements: { type: 'array', description: 'For Word', items: { type: 'object', properties: { find: { type: 'string', description: 'Exact text inside one paragraph, without Markdown signs' }, replace: { type: 'string' } }, required: ['find', 'replace'] } },
        cells: { type: 'array', description: 'For Excel', items: { type: 'object', properties: { sheet: { type: 'string', description: 'Sheet name, default the first' }, cell: { type: 'string', description: 'Such as B4' }, value: { description: 'New value, formula like "=A1*2", or null to empty it' } }, required: ['cell', 'value'] } },
      },
    },
    title: (a) => `Change ${a.path}`,
    run: async (a, ctx) => {
      const r = await access(ctx, a.path, 'write', 'edit_document'); if (r.error !== undefined) return fail(r.error);
      if (!fs.existsSync(r.path)) return fail(`${a.path} does not exist. Use create_document for a new file.`); if (unseen(ctx, r.path)) return fail(`Read ${a.path} with read_document first.`);
      const bytes = fs.readFileSync(r.path); if (bytes.length > MAX) return fail('This file is too large to change.');
      if (ext(r.path) === '.docx') {
        const list = (Array.isArray(a.replacements) ? a.replacements : []).filter((x: any) => typeof x?.find === 'string' && x.find && typeof x.replace === 'string'); if (!list.length) return fail('replacements is required for Word files, for example [{"find":"old","replace":"new"}].');
        const e = editWord(bytes, list); const missed = list.filter((_: unknown, i: number) => !e.counts[i]).map((x: { find: string }) => `"${clip(x.find, 80)}"`); const n = e.counts.reduce((x, y) => x + y, 0);
        if (!n) return fail(`Nothing was changed, because this text is not in the document: ${missed.join(', ')}. Copy it exactly, without ** and #, and only from one paragraph.`);
        return store(ctx, r.path, e.bytes, `${n} ${n === 1 ? 'place' : 'places'} changed.${missed.length ? ` Not found: ${missed.join(', ')}.` : ''}`);
      }
      if (['.xlsx', '.xlsm'].includes(ext(r.path))) {
        const list = (Array.isArray(a.cells) ? a.cells : []).filter((x: any) => x?.cell).map((x: any) => ({ sheet: x.sheet ? String(x.sheet) : undefined, cell: String(x.cell), value: value(x.value) })); if (!list.length) return fail('cells is required for Excel files, for example [{"cell":"B4","value":12}].');
        return store(ctx, r.path, editExcel(bytes, list), `${list.length} ${list.length === 1 ? 'cell' : 'cells'} changed. Formulas are calculated again when the file is opened in Excel.`);
      }
      return fail('Only .docx and .xlsx files can be changed. A PDF has to be created again.');
    },
  },
  {
    name: 'view_image', description: 'Look at a picture file, such as a photo, a chart or a screenshot you made.', readOnly: true, needs: 'vision',
    parameters: { type: 'object', properties: { path: str('A PNG, JPEG or WebP file') }, required: ['path'] },
    title: (a) => `Look at ${a.path}`,
    run: async (a, ctx) => {
      const r = await load(ctx, a.path, 'view_image', 15 * 1048576); if (r.path === undefined) return fail(r.error); if (!/\.(png|jpe?g|webp)$/i.test(r.path)) return fail('Only PNG, JPEG and WebP pictures can be looked at.');
      const p = picture(r.bytes); return { ...ok(`The picture ${path.basename(r.path)}${p ? ` (${p.width} x ${p.height})` : ''} follows.`, p ? `${p.width} x ${p.height}` : undefined), images: [r.path] };
    },
  },
  {
    name: 'read_text_in_image', description: 'Read the text in a picture or in a scanned PDF with OCR, on this computer. For photos of letters, receipts and forms, screenshots, and PDF files whose pages are pictures. More exact than looking at the picture for long text.', readOnly: true,
    hidden: (_s, _c, x) => !x?.host.ocr,
    parameters: { type: 'object', properties: { path: str('A PNG, JPEG, TIFF or BMP picture, or a PDF'), from_page: { type: 'integer', description: 'For a PDF: the first page, default 1. Up to 10 pages are read at a time.' } }, required: ['path'] },
    title: (a) => `Read the text in ${a.path}`,
    run: async (a, ctx) => {
      const read = ctx.services.host.ocr; if (!read) return fail('Reading text in pictures is only possible inside the app.');
      const r = await load(ctx, a.path, 'read_text_in_image', 100 * 1048576); if (r.path === undefined) return fail(r.error);
      const pdf = /\.pdf$/i.test(r.path); if (!pdf && !/\.(png|jpe?g|tiff?|bmp)$/i.test(r.path)) return fail('Only PNG, JPEG, TIFF and BMP pictures and PDF files can be read.');
      ctx.state.seen.set(key(r.path), { hash: '', range: 'document', callId: ctx.callId });
      if (!pdf) { const [x] = await read([r.path], ctx.signal); if ('error' in x) return fail(`The text could not be read: ${x.error}`); return ok(x.text ? redact(clip(x.text, 30000)) : 'No text was found in this picture.', `${x.text.split('\n').filter(Boolean).length} lines`); }
      // The pictures of the pages are written to Hearth's own folder for a moment, because the OCR of the system reads files.
      const from = Math.max(1, Number(a.from_page) || 1); const scan = await scannedPages(r.bytes, from, 10).catch(() => null); if (!scan) return fail('This PDF could not be opened.');
      if (!scan.pages.length) return fail(`The PDF has only ${scan.total} pages.`);
      const dir = path.join(ctx.services.dataDir, 'ocr', randomUUID()); fs.mkdirSync(dir, { recursive: true });
      try {
        const files = scan.pages.filter((p) => p.png).map((p) => { const f = path.join(dir, `${p.page}.png`); fs.writeFileSync(f, p.png!); return f; }); const reads = files.length ? await read(files, ctx.signal) : []; let k = 0;
        const out = scan.pages.map((p) => { if (!p.png) return `--- page ${p.page} ---\n(no scanned picture on this page; read_document shows its text)`; const x = reads[k++]; return `--- page ${p.page} ---\n${'error' in x ? `(could not be read: ${x.error})` : x.text || '(no text found)'}`; }).join('\n');
        const last = scan.pages.at(-1)!.page; return ok(`${path.basename(r.path)}, ${scan.total} pages\n${redact(clip(out, 40000))}${last < scan.total ? `\n[continue with from_page ${last + 1}]` : ''}`, `pages ${from}-${last} of ${scan.total}`);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
  },
  {
    name: 'generate_image', description: 'Create a picture from a description and save it as a file.', hidden: (s, _c, x) => !s.imageUrl && !x?.painter,
    parameters: { type: 'object', required: ['prompt', 'path'], properties: { prompt: str('What the picture shows, in English, with style and light'), path: str('PNG file to save'), avoid: str('What must not be in it'), width: { type: 'integer', description: 'Default 1024' }, height: { type: 'integer', description: 'Default 1024' } } },
    title: (a) => `Create a picture: ${clip(String(a.prompt ?? ''), 80)}`,
    run: async (a, ctx) => {
      if (!String(a.prompt ?? '').trim()) return fail('prompt is required.'); const s = ctx.services.settings(); const own = !s.imageUrl; const name = String(a.path ?? '').trim(); if (!name) return fail('path is required.');
      // The built-in painter always makes PNG files.
      const r = await access(ctx, own ? `${name.replace(/\.(png|jpe?g|webp)$/i, '')}.png` : /\.(png|jpe?g)$/i.test(name) ? name : `${name}.png`, 'write', 'generate_image'); if (r.error !== undefined) return fail(r.error);
      if (fs.existsSync(r.path) && !ctx.state.created.has(key(r.path))) return fail(`${a.path} already exists. Choose another name.`);
      const q = { prompt: String(a.prompt), avoid: a.avoid ? String(a.avoid) : undefined, width: a.width, height: a.height }; const bytes = own ? await ctx.services.pictures.make(q, ctx.signal, ctx.onOutput) : await makeImage(s, q, ctx.signal); const p = picture(bytes); const res = store(ctx, r.path, bytes, p ? `${p.width} x ${p.height}.` : ''); return { ...res, images: [r.path] };
    },
  },
  {
    name: 'create_chart', description: 'Draw a bar, line or pie chart from numbers and save it as a PNG picture (or SVG). The picture can then be put into documents and presentations with ![](chart.png).',
    parameters: {
      type: 'object', required: ['path', 'type', 'labels', 'series'], properties: {
        path: str('File to save, ending in .png or .svg'), type: { type: 'string', enum: ['bar', 'line', 'pie'] }, title: str('Heading above the chart'),
        labels: { type: 'array', items: { type: 'string' }, description: 'The names along the bottom, or the slices of a pie' },
        series: { type: 'array', description: 'One or more rows of numbers, one number for each label. A pie uses only the first.', items: { type: 'object', required: ['values'], properties: { name: { type: 'string' }, values: { type: 'array', items: { type: 'number' } } } } },
        x_label: str('Optional text under the bottom axis'), y_label: str('Optional text beside the side axis'),
      },
    },
    title: (a) => `Draw a chart: ${a.title ?? a.path}`,
    run: async (a, ctx) => {
      const c = chartOf(a); if (typeof c === 'string') return fail(c); const name = String(a.path ?? '').trim(); if (!name) return fail('path is required.');
      const svg = /\.svg$/i.test(name); const r = await access(ctx, svg || /\.png$/i.test(name) ? name : `${name}.png`, 'write', 'create_chart'); if (r.error !== undefined) return fail(r.error);
      if (unseen(ctx, r.path)) return fail(`${a.path} already exists. Choose another name.`);
      const drawing = chartSvg(c); if (svg) return store(ctx, r.path, Buffer.from(drawing), `${WIDTH} x ${HEIGHT}.`);
      const { svgToPng } = ctx.services.host; if (!svgToPng) return fail('PNG charts can only be made inside the app. Use a path ending in .svg.');
      return { ...store(ctx, r.path, await svgToPng(drawing, WIDTH, HEIGHT), `${WIDTH} x ${HEIGHT}. Put it into a document or presentation with ![](${path.basename(r.path)}).`), images: [r.path] };
    },
  },
  {
    name: 'transcribe_audio', description: 'Write down what is said in an audio file.', readOnly: true, hidden: (s, _c, x) => !s.speechUrl && !x?.listener,
    parameters: { type: 'object', properties: { path: str('An audio file such as WAV, MP3 or M4A') }, required: ['path'] },
    title: (a) => `Write down ${a.path}`,
    run: async (a, ctx) => {
      const r = await load(ctx, a.path, 'transcribe_audio', 500 * 1048576); if (r.path === undefined) return fail(r.error); if (!AUDIO.test(r.path)) return fail('This is not an audio file that is supported.');
      const s = ctx.services.settings(); if (!s.speechUrl && !HEARD.test(r.path)) return fail('The built-in speech recognition reads WAV, MP3, OGG and FLAC files. Convert the recording first, for example with ffmpeg.');
      const t = s.speechUrl ? await transcribe(s, r.bytes, r.path, ctx.signal) : await ctx.services.listener.transcribe(r.bytes, r.path, ctx.signal); if (!t) return ok('No speech was recognized in this file.');
      if (t.length < 14000) return ok(redact(t), `${t.split(/\s+/).length} words`); return ok(`${redact(t.slice(0, 14000))}\n[${t.length - 14000} more characters. Cut the recording into parts to get the rest.]`, 'long text');
    },
  },
];
export { DOCUMENTS };
