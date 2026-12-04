import { strFromU8, strToU8 } from 'fflate';
import { common, pack, REL, rels, types, type Rel } from './markdown';
import { column, letter, sheetParts } from './read';
import { attr, els, esc, kid, kids, local, open, parse, save, unpack, XML, type El } from './xml';

export type Cell = string | number | boolean | null;
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const BAD = /\||\b(WEBSERVICE|CALL|REGISTER(\.ID)?|EXEC|FILTERXML|RTD|DDE)\s*\(/i;
/** Formulas that start programs or load addresses have no place in a table. */
export function checkFormula(f: string) { if (BAD.test(f.replace(/"[^"]*"/g, '""'))) throw new Error(`The formula ${f.slice(0, 80)} could start a program or load something from the internet, so it is not written.`); return f; }

const isDate = (v: Cell): v is string => typeof v === 'string' && /^(19|2\d)\d\d-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v));
const serial = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86400000 + 25569;
function cellXml(ref: string, v: Cell, style: string): string {
  const s = style ? ` s="${style}"` : '';
  if (v === null || v === undefined || v === '' || (typeof v === 'number' && !Number.isFinite(v))) return '';
  if (typeof v === 'number') return `<c r="${ref}"${s}><v>${v}</v></c>`;
  if (typeof v === 'boolean') return `<c r="${ref}"${s} t="b"><v>${v ? 1 : 0}</v></c>`;
  if (/^=./.test(v)) return `<c r="${ref}"${s}><f>${esc(checkFormula(v).slice(1))}</f></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(v.slice(0, 32767))}</t></is></c>`;
}
function sheetName(n: string, used: Set<string>) {
  const base = n.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Sheet'; let x = base;
  for (let i = 2; used.has(x.toLowerCase()); i++) x = `${base.slice(0, 27)} ${i}`; used.add(x.toLowerCase()); return x;
}

function worksheet(rows: Cell[][]): string {
  const cols = rows.reduce((n, r) => Math.max(n, r.length), 1); if (cols > 16384 || rows.length > 1048576) throw new Error('An Excel sheet cannot be that large.');
  // A first row of plain words is a heading: it becomes bold and stays visible while scrolling.
  const head = rows.length > 1 && rows[0].length > 0 && rows[0].every((c) => typeof c === 'string' && c.trim() && !c.startsWith('='));
  const longest = (v: Cell | undefined) => (typeof v === 'string' && v.startsWith('=') ? 12 : String(v ?? '').split('\n').reduce((n, l) => Math.max(n, l.length), 0) + 2);
  const width = Array.from({ length: cols }, (_, k) => rows.slice(0, 500).reduce((n, r) => Math.min(60, Math.max(n, longest(r[k]))), 9));
  return `${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0">${head ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews><cols>${width.map((w, k) => `<col min="${k + 1}" max="${k + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, k) => cellXml(`${letter(k)}${i + 1}`, isDate(v) ? serial(v) : v, head && !i ? '1' : isDate(v) ? '2' : '')).join('')}</row>`).join('')}</sheetData></worksheet>`;
}

export function toExcel(sheets: { name: string; rows: Cell[][] }[], title = 'Table'): Buffer {
  const used = new Set<string>(); const names = sheets.map((s) => sheetName(s.name, used));
  return pack({
    '[Content_Types].xml': types([['/xl/workbook.xml', 'officedocument.spreadsheetml.sheet.main'], ['/xl/styles.xml', 'officedocument.spreadsheetml.styles'], ...names.map((_, i): [string, string] => [`/xl/worksheets/sheet${i + 1}.xml`, 'officedocument.spreadsheetml.worksheet'])]),
    ...common('xl/workbook.xml', title), 'xl/_rels/workbook.xml.rels': rels([...names.map((_, i): Rel => [`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]), [`rId${names.length + 1}`, 'styles', 'styles.xml']]),
    'xl/workbook.xml': strToU8(`${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`),
    'xl/styles.xml': strToU8(`${XML}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1EFEA"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, strToU8(worksheet(s.rows))])),
  });
}

/** Sets single cells and leaves everything else, such as formats, charts and other sheets, as it is. */
export function editExcel(bytes: Uint8Array, changes: { sheet?: string; cell: string; value: Cell }[]): Buffer {
  const p = unpack(bytes); const sheets = sheetParts(p); if (!sheets.length) throw new Error('This is not an Excel file.'); const roots = new Map<string, El>();
  const place = (list: El, e: El, after: (x: El) => boolean) => { const i = list.kids.findIndex((x) => typeof x !== 'string' && after(x)); list.kids.splice(i < 0 ? list.kids.length : i, 0, e); };
  for (const c of changes) {
    const s = c.sheet ? sheets.find((x) => x.name.toLowerCase() === c.sheet!.toLowerCase()) : sheets[0]; if (!s) throw new Error(`There is no sheet "${c.sheet}". Sheets: ${sheets.map((x) => x.name).join(', ')}`);
    const ref = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(String(c.cell).trim()); if (!ref) throw new Error(`"${c.cell}" is not a cell such as B4.`);
    const col = ref[1].toUpperCase(); const row = Number(ref[2]); if (row > 1048576 || column(col) > 16383) throw new Error(`The cell ${c.cell} does not exist in Excel.`);
    const root = roots.get(s.part) ?? open(p, s.part)!; roots.set(s.part, root); const sheet = kid(root, 'worksheet'); const data = kid(sheet, 'sheetData'); if (!sheet || !data) throw new Error(`The sheet "${s.name}" has no cells that can be changed.`);
    const pre = data.tag.slice(0, data.tag.length - 'sheetData'.length); const name = `${col}${row}`;
    let r = kids(data, 'row').find((x) => Number(x.attrs.r) === row); if (!r) { r = { tag: `${pre}row`, attrs: { r: String(row) }, kids: [] }; place(data, r, (x) => Number(x.attrs.r) > row); }
    const was = kids(r, 'c').find((x) => x.attrs.r === name); const f = kid(was, 'f');
    if (f && (f.attrs.t === 'shared' || f.attrs.t === 'array') && f.attrs.ref && f.attrs.ref !== name) throw new Error(`${name} holds a formula that other cells (${f.attrs.ref}) depend on. It has to be changed in Excel.`);
    const style = was?.attrs.s ?? ''; const made = kid(parse(cellXml(name, isDate(c.value) && style ? serial(c.value) : c.value, style)), 'c') ?? { tag: 'c', attrs: { r: name, ...(style ? { s: style } : {}) }, kids: [] };
    const prefix = (e: El) => { e.tag = pre + e.tag; els(e).forEach(prefix); }; if (pre) prefix(made);
    if (was) r.kids[r.kids.indexOf(was)] = made; else place(r, made, (x) => local(x.tag) === 'c' && column((x.attrs.r ?? '').replace(/\d+/g, '')) > column(col));
    const dim = kid(sheet, 'dimension'); if (dim) sheet.kids.splice(sheet.kids.indexOf(dim), 1); // Optional, and would be wrong now.
  }
  for (const [part, root] of roots) p[part] = save(root);
  // Stored results of formulas may be out of date, so Excel calculates them again when it opens the file.
  const book = open(p, 'xl/workbook.xml')!; const wb = kid(book, 'workbook')!; const calc = kid(wb, 'calcPr');
  if (calc) calc.attrs.fullCalcOnLoad = '1'; else { const last = wb.kids.findLastIndex((x) => typeof x !== 'string' && ['sheets', 'definedNames', 'externalReferences', 'functionGroups'].includes(local(x.tag))); wb.kids.splice(last + 1, 0, { tag: `${wb.tag.slice(0, wb.tag.length - 'workbook'.length)}calcPr`, attrs: { fullCalcOnLoad: '1' }, kids: [] }); }
  p['xl/workbook.xml'] = save(book); delete p['xl/calcChain.xml'];
  const drop = (part: string, top: string, gone: (e: El) => boolean) => { const r = parse(strFromU8(p[part])); const t = kid(r, top)!; t.kids = t.kids.filter((x) => typeof x === 'string' || !gone(x)); p[part] = save(r); };
  drop('xl/_rels/workbook.xml.rels', 'Relationships', (e) => /calcChain$/.test(attr(e, 'Type') ?? '')); drop('[Content_Types].xml', 'Types', (e) => e.attrs.PartName === '/xl/calcChain.xml');
  return pack(p);
}
