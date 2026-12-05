import { strToU8 } from 'fflate';
import type { List, PhrasingContent, RootContent, Table } from 'mdast';
import { common, firstHeading, markdown, pack, rels, safeLink, types, type Picture, type Pictures, type Rel } from './markdown';
import { esc, XML } from './xml';

// A PowerPoint file made from Markdown. Each heading of level 1 or 2, or a line of ---, starts a new slide.
// The text is placed in plain boxes with sizes chosen to fit, so the file looks the same in PowerPoint, LibreOffice and Keynote.

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const W = 12192000; const H = 6858000; const M = 640080; const PT = 12700;
const INK = '1B2430'; const MUTED = '5B6774'; const ACCENT = '2F6FDF'; const LINE = 'D6DCE3'; const SOFT = 'F1F4F8';
const FONT = 'Segoe UI'; const MONO = 'Consolas';

interface Bit { t: string; b?: boolean; i?: boolean; s?: boolean; code?: boolean; link?: string; br?: boolean }
interface Item { bits: Bit[]; level: number; bullet: 'dot' | 'num' | null; start?: number; kind?: 'code' | 'quote' | 'head' }
interface Slide { title: Bit[]; depth: number; items: Item[]; pics: { p: Picture; alt: string }[]; tables: Table[] }

export function toSlides(source: string, pics: Pictures, title?: string): { bytes: Buffer; slides: number } {
  const root = markdown(source); const slides: Slide[] = []; let now: Slide | null = null;
  const fresh = (t: Bit[] = [], depth = 0) => { now = { title: t, depth, items: [], pics: [], tables: [] }; slides.push(now); return now; };
  const cur = () => now ?? fresh();
  const bits = (list: PhrasingContent[], l: Omit<Bit, 't'> = {}): Bit[] => list.flatMap((n): Bit[] => {
    switch (n.type) {
      case 'text': case 'html': return [{ ...l, t: n.value.replace(/\n/g, ' ') }];
      case 'inlineCode': return [{ ...l, t: n.value, code: true }];
      case 'strong': return bits(n.children, { ...l, b: true });
      case 'emphasis': return bits(n.children, { ...l, i: true });
      case 'delete': return bits(n.children, { ...l, s: true });
      case 'break': return [{ t: '', br: true }];
      case 'link': return bits(n.children, safeLink(n.url) ? { ...l, link: n.url } : l);
      case 'image': { const p = pics.get(n.url); if (p) { cur().pics.push({ p, alt: n.alt ?? '' }); return []; } return [{ ...l, i: true, t: `[${n.alt || n.url}]` }]; }
      default: return 'children' in n ? bits(n.children as PhrasingContent[], l) : [];
    }
  });
  const add = (b: Bit[], o: Omit<Item, 'bits'>) => { if (b.some((x) => x.t.trim())) cur().items.push({ bits: b, ...o }); };
  const list = (n: List, level: number) => n.children.forEach((li) => li.children.forEach((c, k) => {
    if (c.type === 'list') return list(c, Math.min(4, level + 1));
    if (c.type === 'paragraph') { const box = typeof li.checked === 'boolean' && !k ? [{ t: li.checked ? '☑ ' : '☐ ' }] : []; return add([...box, ...bits(c.children)], { level, bullet: k ? null : n.ordered ? 'num' : 'dot', start: Number(n.start ?? 1) }); }
    block(c, level);
  }));
  const block = (n: RootContent, level = 0): void => {
    switch (n.type) {
      case 'heading': if (n.depth <= 2) { fresh(bits(n.children), n.depth); return; } return add(bits(n.children, { b: true }), { level, bullet: null, kind: 'head' });
      case 'thematicBreak': fresh(); return;
      case 'paragraph': return add(bits(n.children), { level, bullet: null });
      case 'list': return list(n, level);
      case 'blockquote': return n.children.forEach((c) => (c.type === 'paragraph' ? add(bits(c.children, { i: true }), { level, bullet: null, kind: 'quote' }) : block(c, level)));
      case 'code': return add([{ t: n.value.replace(/\t/g, '  ') }], { level, bullet: null, kind: 'code' });
      case 'table': cur().tables.push(n); return;
      default: if ('children' in n) (n.children as RootContent[]).forEach((c) => block(c, level));
    }
  };
  for (const n of root.children) block(n);
  const kept = slides.filter((s) => s.title.length || s.items.length || s.pics.length || s.tables.length);
  if (!kept.length) throw new Error('The presentation has no text.');
  // Slides with too much text are continued on the next one instead of getting tiny letters.
  const out: Slide[] = []; for (const s of kept) out.push(...split(s));
  const name = title || firstHeading(root);

  const parts: Record<string, Uint8Array> = {}; const ids: Rel[] = [['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'theme', 'theme/theme1.xml'], ['rId3', 'presProps', 'presProps.xml'], ['rId4', 'viewProps', 'viewProps.xml'], ['rId5', 'tableStyles', 'tableStyles.xml']];
  let media = 0;
  out.forEach((s, i) => {
    const links: Rel[] = [['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']]; const link = (url: string) => { const id = `rId${links.length + 1}`; links.push([id, 'hyperlink', url, true]); return id; };
    const image = (p: Picture) => { const f = `image${++media}.${p.type === 'png' ? 'png' : 'jpg'}`; parts[`ppt/media/${f}`] = p.bytes; const id = `rId${links.length + 1}`; links.push([id, 'image', `../media/${f}`]); return id; };
    parts[`ppt/slides/slide${i + 1}.xml`] = strToU8(slide(s, i === 0 && out.length > 1, link, image)); parts[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = rels(links);
    ids.push([`rId${i + 6}`, 'slide', `slides/slide${i + 1}.xml`]);
  });
  Object.assign(parts, common('ppt/presentation.xml', name), {
    '[Content_Types].xml': types([['/ppt/presentation.xml', 'officedocument.presentationml.presentation.main'], ['/ppt/slideMasters/slideMaster1.xml', 'officedocument.presentationml.slideMaster'], ['/ppt/slideLayouts/slideLayout1.xml', 'officedocument.presentationml.slideLayout'], ['/ppt/theme/theme1.xml', 'officedocument.theme'], ['/ppt/presProps.xml', 'officedocument.presentationml.presProps'], ['/ppt/viewProps.xml', 'officedocument.presentationml.viewProps'], ['/ppt/tableStyles.xml', 'officedocument.presentationml.tableStyles'], ...out.map((_, i): [string, string] => [`/ppt/slides/slide${i + 1}.xml`, 'officedocument.presentationml.slide'])], '<Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>'),
    'ppt/presentation.xml': strToU8(`${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${out.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 6}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': rels(ids),
    'ppt/presProps.xml': strToU8(`${XML}<p:presentationPr ${NS}/>`),
    'ppt/viewProps.xml': strToU8(`${XML}<p:viewPr ${NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:slideViewPr><p:cSldViewPr><p:cViewPr varScale="1"><p:scale><a:sx n="100" d="100"/><a:sy n="100" d="100"/></p:scale><p:origin x="0" y="0"/></p:cViewPr><p:guideLst/></p:cSldViewPr></p:slideViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`),
    'ppt/tableStyles.xml': strToU8(`${XML}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`),
    'ppt/slideMasters/slideMaster1.xml': strToU8(`${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml': strToU8(`${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/theme/theme1.xml': strToU8(THEME),
  });
  return { bytes: pack(parts), slides: out.length };
}

const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const len = (b: Bit[]) => b.reduce((n, x) => n + (x.br ? 40 : x.t.length), 0);

/** How tall the text is in EMU at a size, roughly: letters of Segoe UI are about half as wide as they are high. */
function height(items: Item[], size: number, width: number): number {
  return items.reduce((h, it) => {
    const mono = it.kind === 'code'; const s = mono ? size * 0.8 : size; const room = width / PT - 30 - it.level * 27; const per = Math.max(8, Math.floor(room / (s * (mono ? 0.6 : 0.5))));
    const lines = mono ? it.bits[0].t.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / per)), 0) : Math.max(1, Math.ceil(len(it.bits) / per));
    return h + (lines * s * 1.2 + s * 0.4) * PT;
  }, 0);
}
const SIZES = [28, 24, 22, 20, 18, 16, 14];
/** Below this, a slide with several points is continued on the next one. */
const READABLE = 18;
const box = (s: Slide) => { const w = W - 2 * M; return { w: s.pics.length ? Math.round(w * 0.55) : w, h: H - (s.title.length ? 1780000 : M) - M - (s.tables.length ? 2200000 : 0) }; };
function split(s: Slide): Slide[] {
  const b = box(s); if (s.items.length < 2 || height(s.items, READABLE, b.w) <= b.h) return [s];
  const half = Math.ceil(s.items.length / 2); const more = s.title.length ? [...s.title, { t: ' (continued)' }] : [];
  return [...split({ ...s, items: s.items.slice(0, half), tables: [] }), ...split({ title: more, depth: s.depth, items: s.items.slice(half), pics: [], tables: s.tables })];
}

function slide(s: Slide, cover: boolean, link: (u: string) => string, image: (p: Picture) => string): string {
  let id = 1; const shapes: string[] = [];
  const run = (b: Bit, size: number, color: string) => b.br ? `<a:br><a:rPr lang="en-US" sz="${size * 100}"/></a:br>`
    : `<a:r><a:rPr lang="en-US" sz="${(b.code ? Math.round(size * 0.9) : size) * 100}"${b.b ? ' b="1"' : ''}${b.i ? ' i="1"' : ''}${b.s ? ' strike="sngStrike"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${b.link ? ACCENT : color}"/></a:solidFill><a:latin typeface="${b.code ? MONO : FONT}"/>${b.link ? `<a:hlinkClick r:id="${link(b.link)}"/>` : ''}</a:rPr><a:t>${esc(b.t)}</a:t></a:r>`;
  const text = (x: number, y: number, w: number, h: number, paras: string, anchor = 't', fill = '') => shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="${fill ? 'roundRect' : 'rect'}"><a:avLst/></a:prstGeom>${fill ? `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>` : '<a:noFill/>'}</p:spPr><p:txBody><a:bodyPr wrap="square" lIns="${fill ? 182880 : 0}" tIns="${fill ? 137160 : 0}" rIns="${fill ? 182880 : 0}" bIns="${fill ? 137160 : 0}" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`);
  const rect = (x: number, y: number, w: number, h: number, color: string) => shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`);
  const para = (bits: Bit[], size: number, color: string, o: { align?: string; pr?: string } = {}) => `<a:p><a:pPr${o.align ? ` algn="${o.align}"` : ''}${o.pr ?? '>'}</a:pPr>${bits.map((b) => run(b, size, color)).join('')}<a:endParaRPr lang="en-US" sz="${size * 100}" dirty="0"/></a:p>`;
  const plain = ' marL="0" indent="0"><a:buNone/>';

  // A title slide: the first slide when it has a big heading and at most a short line under it.
  const lead = s.items.length === 1 && !s.items[0].bullet && !s.items[0].kind && len(s.items[0].bits) < 200;
  if (cover && s.depth === 1 && !s.pics.length && !s.tables.length && (!s.items.length || lead)) {
    rect(0, 0, W, H, INK); rect(M, 3200000, 1371600, 54864, ACCENT);
    text(M, 1100000, W - 2 * M, 2000000, para(s.title, len(s.title) > 60 ? 36 : 48, 'FFFFFF', { pr: `${plain}` }), 'b');
    if (lead) text(M, 3450000, W - 2 * M, 2400000, para(s.items[0].bits, 22, 'C9D3DE', { pr: plain }));
    return wrap(shapes);
  }
  const top = s.title.length ? 1780000 : M;
  if (s.title.length) { text(M, 420000, W - 2 * M, 1000000, para(s.title, len(s.title) > 55 ? 28 : 36, INK, { pr: `${plain}` }), 'b'); rect(M, 1560000, 914400, 45720, ACCENT); }
  const b = box(s); const size = SIZES.find((z) => height(s.items, z, b.w) <= b.h) ?? SIZES.at(-1)!;
  if (s.items.length) {
    const paras = s.items.map((it) => {
      if (it.kind === 'code') return it.bits[0].t.split('\n').map((l) => para([{ t: l || ' ', code: true }], Math.round(size * 0.8), INK, { pr: `${plain}` })).join('');
      const step = it.bullet === 'num' ? 457200 : 342900; const marL = (it.bullet ? step : 0) + it.level * 342900; const space = `<a:spcBef><a:spcPts val="${size * 40}"/></a:spcBef>`;
      const bullet = it.bullet === 'dot' ? `<a:buClr><a:srgbClr val="${ACCENT}"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/>` : it.bullet === 'num' ? `<a:buClr><a:srgbClr val="${ACCENT}"/></a:buClr><a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod" startAt="${Math.max(1, it.start ?? 1)}"/>` : '<a:buNone/>';
      return para(it.bits, it.kind === 'head' ? size + 2 : size, it.kind === 'quote' ? MUTED : INK, { pr: ` marL="${marL}" indent="${it.bullet ? -step + 57150 : 0}">${space}${bullet}` });
    }).join('');
    const code = s.items.every((it) => it.kind === 'code');
    text(M, top, b.w, Math.min(b.h, Math.round(height(s.items, size, b.w) + 300000)), paras, 't', code ? SOFT : '');
  }
  // Pictures fill the room on the right, or the whole slide when there is no text, side by side and in their own shape.
  if (s.pics.length) {
    const x0 = s.items.length ? M + b.w + 365760 : M; const w = W - M - x0; const h = H - top - M - (s.tables.length && !s.items.length ? 2200000 : 0); const n = Math.min(4, s.pics.length); const each = (w - (n - 1) * 182880) / n;
    s.pics.slice(0, 4).forEach(({ p, alt }, i) => {
      const k = Math.min(each / p.width, h / p.height); const cw = Math.round(p.width * k); const ch = Math.round(p.height * k); const x = Math.round(x0 + i * (each + 182880) + (each - cw) / 2); const y = Math.round(top + (h - ch) / 2);
      shapes.push(`<p:pic><p:nvPicPr><p:cNvPr id="${++id}" name="Picture ${id}" descr="${esc(alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${image(p)}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cw}" cy="${ch}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`);
    });
  }
  // Tables sit at the bottom, under the text, as real tables that can be changed in PowerPoint.
  s.tables.slice(0, 1).forEach((t) => {
    const cols = Math.max(...t.children.map((r) => r.children.length)); const rows = t.children.slice(0, 12); const y = s.items.length || s.pics.length ? H - M - 2100000 : top; const h = s.items.length || s.pics.length ? 2100000 : H - top - M;
    const rh = Math.min(457200, Math.floor(h / rows.length)); const z = rows.length > 8 || cols > 5 ? 12 : 14; const cw = Math.floor((W - 2 * M) / cols); const edge = (e: string) => `<a:${e} w="9525"><a:solidFill><a:srgbClr val="${LINE}"/></a:solidFill></a:${e}>`;
    const tr = rows.map((r, i) => `<a:tr h="${rh}">${Array.from({ length: cols }, (_, k) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para(r.children[k] ? cell(r.children[k].children as PhrasingContent[], i === 0) : [], z, INK, { align: t.align?.[k] === 'right' ? 'r' : t.align?.[k] === 'center' ? 'ctr' : undefined, pr: plain })}</a:txBody><a:tcPr marL="91440" marR="91440" marT="45720" marB="45720" anchor="ctr">${['lnL', 'lnR', 'lnT', 'lnB'].map(edge).join('')}${i === 0 ? `<a:solidFill><a:srgbClr val="${SOFT}"/></a:solidFill>` : '<a:noFill/>'}</a:tcPr></a:tc>`).join('')}</a:tr>`).join('');
    shapes.push(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${++id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${M}" y="${y}"/><a:ext cx="${cw * cols}" cy="${rh * rows.length}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${`<a:gridCol w="${cw}"/>`.repeat(cols)}</a:tblGrid>${tr}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`);
  });
  return wrap(shapes);
}
/** The text of a table cell. Cells hold only phrasing content, so pictures in them are left out. */
function cell(list: PhrasingContent[], bold: boolean): Bit[] {
  return list.flatMap((n): Bit[] => (n.type === 'text' || n.type === 'inlineCode' ? [{ t: n.value, b: bold, code: n.type === 'inlineCode' }] : 'children' in n ? cell(n.children as PhrasingContent[], bold || n.type === 'strong') : []));
}
const wrap = (shapes: string[]) => `${XML}<p:sld ${NS}><p:cSld><p:spTree>${GROUP}${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;

const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Hearth"><a:themeElements><a:clrScheme name="Hearth"><a:dk1><a:srgbClr val="${INK}"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="33404D"/></a:dk2><a:lt2><a:srgbClr val="${SOFT}"/></a:lt2>${['2F6FDF', 'E8833A', '2A9D8F', 'C2408F', '8A63D2', 'D4A72C'].map((c, i) => `<a:accent${i + 1}><a:srgbClr val="${c}"/></a:accent${i + 1}>`).join('')}<a:hlink><a:srgbClr val="${ACCENT}"/></a:hlink><a:folHlink><a:srgbClr val="8A63D2"/></a:folHlink></a:clrScheme><a:fontScheme name="Hearth"><a:majorFont><a:latin typeface="${FONT}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${FONT}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Hearth"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="6350">${fill}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
