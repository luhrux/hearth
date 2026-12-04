import { strFromU8, strToU8 } from 'fflate';
import type { List, PhrasingContent, RootContent } from 'mdast';
import { common, firstHeading, markdown, pack, REL, rels, safeLink, types, type Picture, type Pictures, type Rel } from './markdown';
import { esc, find, parse, save, text, unpack, XML } from './xml';

const W = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${REL}"`;
const DRAW = 'http://schemas.openxmlformats.org/drawingml/2006';
interface Look { b?: boolean; i?: boolean; s?: boolean; code?: boolean; link?: boolean }

/** Turns Markdown into a Word file with real headings, lists, tables and styles. */
export function toWord(source: string, pics: Pictures, title?: string): Buffer {
  const root = markdown(source); const links: Rel[] = [['rId1', 'styles', 'styles.xml'], ['rId2', 'numbering', 'numbering.xml']]; const media: Record<string, Uint8Array> = {}; const nums: string[] = []; let id = 10;
  const run = (t: string, l: Look) => {
    const pr = `${l.link ? '<w:rStyle w:val="Hyperlink"/>' : l.code ? '<w:rStyle w:val="CodeChar"/>' : ''}${l.b ? '<w:b/>' : ''}${l.i ? '<w:i/>' : ''}${l.s ? '<w:strike/>' : ''}`;
    return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${t.split('\n').map((x) => `<w:t xml:space="preserve">${esc(x)}</w:t>`).join('<w:br/>')}</w:r>`;
  };
  const draw = (p: Picture, alt: string) => {
    const n = ++id; const ext = p.type === 'png' ? 'png' : 'jpg'; media[`word/media/image${n}.${ext}`] = p.bytes; links.push([`rId${n}`, 'image', `media/image${n}.${ext}`]);
    const k = Math.min(1, 600 / p.width, 820 / p.height); const cx = Math.round(p.width * k * 9525); const cy = Math.round(p.height * k * 9525);
    return `<w:r><w:drawing><wp:inline xmlns:wp="${DRAW}/wordprocessingDrawing"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}" descr="${esc(alt)}"/><a:graphic xmlns:a="${DRAW}/main"><a:graphicData uri="${DRAW}/picture"><pic:pic xmlns:pic="${DRAW}/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="Picture ${n}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  };
  const inline = (list: PhrasingContent[], l: Look = {}): string => list.map((n) => {
    switch (n.type) {
      case 'text': case 'html': return run(n.value.replace(/\n/g, ' '), l);
      case 'inlineCode': return run(n.value, { ...l, code: true });
      case 'strong': return inline(n.children, { ...l, b: true });
      case 'emphasis': return inline(n.children, { ...l, i: true });
      case 'delete': return inline(n.children, { ...l, s: true });
      case 'break': return '<w:r><w:br/></w:r>';
      case 'link': { if (!safeLink(n.url)) return inline(n.children, l); const r = `rId${++id}`; links.push([r, 'hyperlink', n.url, true]); return `<w:hyperlink r:id="${r}">${inline(n.children, { ...l, link: true })}</w:hyperlink>`; }
      case 'image': { const p = pics.get(n.url); return p ? draw(p, n.alt ?? '') : run(`[${n.alt || n.url}]`, { ...l, i: true }); }
      default: return 'children' in n ? inline(n.children as PhrasingContent[], l) : '';
    }
  }).join('');
  const para = (body: string, style = '', more = '') => `<w:p>${style || more ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${more}</w:pPr>` : ''}${body}</w:p>`;
  const list = (n: List, depth: number): string => {
    // Every list has its own number, so each one starts counting again.
    const num = nums.length + 1; nums.push(`<w:num w:numId="${num}"><w:abstractNumId w:val="${n.ordered ? 1 : 0}"/>${n.ordered ? `<w:lvlOverride w:ilvl="${depth}"><w:startOverride w:val="${Number(n.start ?? 1)}"/></w:lvlOverride>` : ''}</w:num>`);
    return n.children.map((i) => i.children.map((c, k) => {
      if (c.type === 'list') return list(c, Math.min(8, depth + 1)); if (c.type !== 'paragraph') return block(c);
      const box = k === 0 && typeof i.checked === 'boolean' ? run(i.checked ? '☑ ' : '☐ ', {}) : '';
      return para(box + inline(c.children), 'ListParagraph', k ? `<w:ind w:left="${720 * (depth + 1)}"/>` : `<w:numPr><w:ilvl w:val="${depth}"/><w:numId w:val="${num}"/></w:numPr>`);
    }).join('')).join('');
  };
  const block = (n: RootContent, style = ''): string => {
    switch (n.type) {
      case 'heading': return para(inline(n.children), `Heading${n.depth}`);
      case 'paragraph': return para(inline(n.children), style);
      case 'html': return para(run(n.value, {}), style);
      case 'code': return para(run(n.value, {}), 'Code');
      case 'list': return list(n, 0);
      case 'blockquote': return n.children.map((c) => block(c, 'Quote')).join('');
      case 'thematicBreak': return para('', '', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="C8C4BC"/></w:pBdr>');
      case 'table': {
        const cols = n.children[0]?.children.length ?? 0; if (!cols) return ''; const w = Math.floor(9026 / cols);
        const cell = (i: number, k: number) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${i ? '' : '<w:shd w:val="clear" w:color="auto" w:fill="F1EFEA"/>'}</w:tcPr>${para(inline(n.children[i].children[k]?.children ?? [], { b: !i }), 'TableText', n.align?.[k] && n.align[k] !== 'left' ? `<w:jc w:val="${n.align[k]}"/>` : '')}</w:tc>`;
        return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/><w:tblLook w:val="0420"/></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${w}"/>`.repeat(cols)}</w:tblGrid>${n.children.map((_, i) => `<w:tr>${i ? '' : '<w:trPr><w:tblHeader/></w:trPr>'}${Array.from({ length: cols }, (_x, k) => cell(i, k)).join('')}</w:tr>`).join('')}</w:tbl>${para('')}`;
      }
      default: return '';
    }
  };
  const body = root.children.map((c) => block(c)).join('');
  return pack({
    '[Content_Types].xml': types([['/word/document.xml', 'officedocument.wordprocessingml.document.main'], ['/word/styles.xml', 'officedocument.wordprocessingml.styles'], ['/word/numbering.xml', 'officedocument.wordprocessingml.numbering']], '<Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>'),
    ...common('word/document.xml', title || firstHeading(root)), 'word/_rels/document.xml.rels': rels(links), ...media,
    'word/document.xml': strToU8(`${XML}<w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`),
    'word/numbering.xml': strToU8(`${XML}<w:numbering ${W}>${[0, 1].map((a) => `<w:abstractNum w:abstractNumId="${a}"><w:multiLevelType w:val="hybridMultilevel"/>${levels(a)}</w:abstractNum>`).join('')}${nums.join('')}</w:numbering>`),
    'word/styles.xml': strToU8(STYLES),
  });
}
const levels = (ordered: number) => Array.from({ length: 9 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? ['decimal', 'lowerLetter', 'lowerRoman'][i % 3] : 'bullet'}"/><w:lvlText w:val="${ordered ? `%${i + 1}.` : ['•', '◦', '▪'][i % 3]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`).join('');
const style = (id: string, name: string, p: string, r: string, kind = 'paragraph') => `<w:style w:type="${kind}" w:styleId="${id}"><w:name w:val="${name}"/>${kind === 'paragraph' ? '<w:basedOn w:val="Normal"/><w:qFormat/>' : ''}${p ? `<w:pPr>${p}</w:pPr>` : ''}${r ? `<w:rPr>${r}</w:rPr>` : ''}</w:style>`;
const MONO = '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>';
const STYLES = `${XML}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
${[36, 28, 24, 22, 22, 22].map((sz, i) => style(`Heading${i + 1}`, `heading ${i + 1}`, `<w:keepNext/><w:spacing w:before="${i ? 280 : 120}" w:after="100"/><w:outlineLvl w:val="${i}"/>`, `<w:b/><w:sz w:val="${sz}"/>`)).join('')}
${style('ListParagraph', 'List Paragraph', '<w:spacing w:after="60"/>', '')}${style('Quote', 'Quote', '<w:ind w:left="480" w:right="480"/>', '<w:i/><w:color w:val="57534C"/>')}
${style('Code', 'Code', '<w:shd w:val="clear" w:color="auto" w:fill="F5F3EF"/><w:spacing w:line="250" w:lineRule="auto"/>', `${MONO}<w:sz w:val="18"/>`)}${style('TableText', 'Table Text', '<w:spacing w:before="40" w:after="40" w:line="250" w:lineRule="auto"/>', '')}
${style('CodeChar', 'Code Char', '', `${MONO}<w:sz w:val="20"/>`, 'character')}${style('Hyperlink', 'Hyperlink', '', '<w:color w:val="1A56A8"/><w:u w:val="single"/>', 'character')}
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="C8C4BC"/>`).join('')}</w:tblBorders></w:tblPr></w:style></w:styles>`;

/** Replaces text and keeps the formatting. Word often splits one sentence into several pieces, so the text is searched across them. */
export function editWord(bytes: Uint8Array, changes: { find: string; replace: string }[]): { bytes: Buffer; counts: number[] } {
  const p = unpack(bytes); if (!p['word/document.xml']) throw new Error('This is not a Word document.'); const counts = changes.map(() => 0);
  for (const name of Object.keys(p).filter((n) => /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(n))) {
    const root = parse(strFromU8(p[name])); let touched = false;
    for (const para of find(root, 'p')) changes.forEach((c, i) => {
      if (!c.find) return;
      for (let from = 0; ;) {
        const pieces = find(para, 't'); const all = pieces.map(text); const at = all.join('').indexOf(c.find, from); if (at < 0) break;
        const end = at + c.find.length; let pos = 0; let first = true;
        pieces.forEach((t, k) => {
          const a = pos; const b = (pos += all[k].length); if (b <= at || a >= end) return;
          t.kids = [all[k].slice(0, Math.max(0, at - a)) + (first ? c.replace : '') + all[k].slice(Math.min(all[k].length, end - a))]; t.attrs['xml:space'] = 'preserve'; first = false;
        });
        counts[i]++; touched = true; from = at + c.replace.length;
      }
    });
    if (touched) p[name] = save(root);
  }
  return { bytes: pack(p), counts };
}
