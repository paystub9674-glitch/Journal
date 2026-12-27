import type { JSONContent } from '@tiptap/core';
import { strToU8, zipSync, type Zippable } from 'fflate';

/*
 * 메모의 본문을 Word 문서(.docx)로 만든다. 구글 드라이브가 이것을 받아 구글 문서로 바꾼다.
 * 구글 문서가 알아듣는 것만 쓴다: 글자 모양, 제목, 목록, 표, 그림, 링크. 체크 목록은 옮기면 모양이 달라질 수 있어 글자(☐ ☑)로 적는다.
 */
export interface Pic { data: Uint8Array; type: 'png' | 'jpeg' | 'gif'; w: number; h: number }
/** 본문에 들어 있던 첨부. 이름은 적을 때만 있고, 원본이 있는 주소로 이어진다. */
export interface Shown { name?: string; href?: string; pics: Pic[] }
export interface DocIn {
  title: string;
  /** 제목 아래에 작게 적는 줄들 */
  facts: string[];
  body: JSONContent | null;
  shown: (attId: string) => Shown | null;
  created: number;
  edited: number;
}

/** 줄 하나가 놓일 자리 */
interface At { /** 왼쪽에서 들여 쓴 정도(1/20pt) */ left: number; /** 놓을 수 있는 너비 */ width: number; quote?: boolean; bold?: boolean; /** 마친 체크 */ done?: boolean }

const PAGE = 9638; // A4에서 양쪽 2cm를 뺀 너비
const STEP = 360;
const EMU = 635; // 1/20pt 하나
const FONT = 'Nanum Gothic';
const MONO = 'Roboto Mono';
const LEVELS = 9;

/** XML에 넣을 수 없는 글자를 뺀다 */
// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
const esc = (s: string) => clean(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function address(href: unknown): string | null {
  try {
    const u = new URL(String(href));
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}
const xml = (s: string) => strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${s}`);

class Maker {
  private rels: string[] = [];
  private links = new Map<string, string>();
  private media = new Map<Uint8Array, string>();
  readonly files: Zippable = {};
  /** 번호 목록마다 하나씩. 앞의 셋은 정해져 있다. */
  private nums: number[] = [];
  private pics = 0;

  constructor(private shown: DocIn['shown']) {}

  private rel(type: string, target: string, out = false): string {
    this.rels.push(`<Relationship Id="r${this.rels.length + 10}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${esc(target)}"${out ? ' TargetMode="External"' : ''}/>`);
    return `r${this.rels.length + 9}`;
  }
  private link(href: string): string {
    if (!this.links.has(href)) this.links.set(href, this.rel('hyperlink', href, true));
    return this.links.get(href)!;
  }

  /** 글자들. 줄바꿈과 탭은 Word의 것으로 바꾼다. */
  private run(text: string, props = ''): string {
    const parts = clean(text).split(/(\n|\t)/).filter(Boolean).map((t) => (t === '\n' ? '<w:br/>' : t === '\t' ? '<w:tab/>' : `<w:t xml:space="preserve">${esc(t)}</w:t>`));
    return parts.length ? `<w:r>${props && `<w:rPr>${props}</w:rPr>`}${parts.join('')}</w:r>` : '';
  }

  private inline(nodes: JSONContent[] | undefined, at: At): string {
    return (nodes ?? []).map((n) => {
      if (n.type === 'hardBreak') return '<w:r><w:br/></w:r>';
      if (n.type !== 'text') return this.inline(n.content, at);
      const has = (t: string) => n.marks?.some((m) => m.type === t);
      const href = address(n.marks?.find((m) => m.type === 'link')?.attrs?.href);
      // 스키마가 정한 차례대로 적어야 한다
      const props = [
        has('code') && `<w:rFonts w:ascii="${MONO}" w:hAnsi="${MONO}" w:cs="${MONO}"/>`,
        (has('bold') || at.bold) && '<w:b/>',
        has('italic') && '<w:i/>',
        (has('strike') || at.done) && '<w:strike/>',
        href ? '<w:color w:val="1155CC"/>' : at.done ? '<w:color w:val="888888"/>' : at.quote && '<w:color w:val="666666"/>',
        (has('underline') || href) && '<w:u w:val="single"/>',
        has('highlight') ? '<w:shd w:val="clear" w:color="auto" w:fill="FFF2A8"/>' : has('code') && '<w:shd w:val="clear" w:color="auto" w:fill="F1F1F1"/>'
      ].filter(Boolean).join('');
      const r = this.run(n.text ?? '', props);
      return href && r ? `<w:hyperlink r:id="${this.link(href)}">${r}</w:hyperlink>` : r;
    }).join('');
  }

  private para(inner: string, at: At, o: { style?: string; num?: [number, number]; hang?: number; more?: string } = {}): string {
    const ind = o.num ? '' : at.left || o.hang ? `<w:ind w:left="${at.left}"${o.hang ? ` w:hanging="${o.hang}"` : ''}/>` : '';
    const border = at.quote ? '<w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="CCCCCC"/></w:pBdr>' : '';
    const props = [o.style && `<w:pStyle w:val="${o.style}"/>`, o.num && `<w:numPr><w:ilvl w:val="${o.num[0]}"/><w:numId w:val="${o.num[1]}"/></w:numPr>`, o.more?.startsWith('<w:pBdr>') ? '' : border, o.more, ind].filter(Boolean).join('');
    return `<w:p>${props && `<w:pPr>${props}</w:pPr>`}${inner}</w:p>`;
  }

  private picture(p: Pic, at: At): string {
    let path = this.media.get(p.data);
    if (!path) {
      path = `media/p${this.media.size + 1}.${p.type}`;
      this.media.set(p.data, path);
      this.files[`word/${path}`] = [p.data, { level: 0 }];
    }
    const k = Math.min(1, (at.width * EMU) / (p.w * 9525), 8_600_000 / (p.h * 9525));
    const [cx, cy] = [Math.max(1, Math.round(p.w * 9525 * k)), Math.max(1, Math.round(p.h * 9525 * k))];
    const id = ++this.pics;
    return this.para(
      `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="그림 ${id}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="그림 ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${this.rel('image', path)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
      at
    );
  }

  /** 첨부 하나: 이름과 그림 */
  attachment(s: Shown | null, at: At): string {
    if (!s) return '';
    const href = address(s.href);
    const name = s.name && (href ? `<w:hyperlink r:id="${this.link(href)}">${this.run(s.name, '<w:color w:val="1155CC"/><w:u w:val="single"/>')}</w:hyperlink>` : this.run(s.name));
    return (name ? this.para(this.run('첨부: ') + name, at) : '') + s.pics.map((p) => this.picture(p, at)).join('');
  }

  private list(n: JSONContent, at: At, level: number): string {
    const deep = Math.min(level, LEVELS - 1);
    const ordered = n.type === 'orderedList';
    // 번호 목록은 저마다 처음부터 센다
    const num = ordered ? this.nums.push(Number(n.attrs?.start) || 1) + 1 : 1;
    const inside = { ...at, left: at.left + STEP, width: at.width - STEP };
    return (n.content ?? []).map((li) => {
      let first = true;
      return (li.content ?? []).map((b) => {
        const lead = first && b.type === 'paragraph';
        first = false;
        const done = n.type === 'taskList' && !!li.attrs?.checked;
        if (!lead) return this.block(b, b.type === 'paragraph' ? { ...inside, done } : inside, level + 1);
        const text = this.inline(b.content, { ...at, done });
        return n.type === 'taskList' ? this.para(this.run(done ? '☑ ' : '☐ ') + text, inside, { hang: 280 }) : this.para(text, at, { style: 'ListParagraph', num: [deep, num] });
      }).join('');
    }).join('');
  }

  private table(n: JSONContent, at: At): string {
    // 합친 칸까지 풀어 어느 칸이 어느 세로줄에 놓이는지 본다
    interface Slot { cell: JSONContent; col: number; cols: number; rows: number; /** 위 칸에서 이어지는 자리 */ on?: boolean }
    const rows: Slot[][] = [];
    const down = new Map<number, Slot>();
    for (const tr of n.content ?? []) {
      const row: Slot[] = [];
      let col = 0;
      const fill = () => {
        for (let s = down.get(col); s; s = down.get(col)) {
          row.push({ ...s, on: true });
          if (--s.rows <= 1) down.delete(col);
          col += s.cols;
        }
      };
      for (const cell of tr.content ?? []) {
        fill();
        const s = { cell, col, cols: Math.max(1, Number(cell.attrs?.colspan) || 1), rows: Math.max(1, Number(cell.attrs?.rowspan) || 1) };
        row.push(s);
        if (s.rows > 1) down.set(col, { ...s });
        col += s.cols;
      }
      fill();
      rows.push(row);
    }
    const count = Math.max(1, ...rows.map((r) => r.reduce((k, s) => Math.max(k, s.col + s.cols), 0)));
    const want: number[] = Array<number>(count).fill(0);
    for (const s of rows.flat()) (s.cell.attrs?.colwidth as (number | null)[] | null)?.forEach((w, i) => { if (w && !want[s.col + i]) want[s.col + i] = w * 15; });
    // 너비를 정하지 않은 줄은 남은 자리를 고르게 나눈다
    const free = want.filter((w) => !w).length;
    const spare = Math.max(at.width - want.reduce((a, b) => a + b, 0), free * 900);
    const wide = want.map((w) => w || spare / free);
    const k = Math.min(1, at.width / wide.reduce((a, b) => a + b, 0));
    const w = wide.map((x) => Math.max(200, Math.round(x * k)));
    const across = (s: Slot) => w.slice(s.col, s.col + s.cols).reduce((a, b) => a + b, 0);
    const body = rows.map((r) => `<w:tr>${r.map((s) => {
      const head = s.cell.type === 'tableHeader';
      const props = [`<w:tcW w:w="${across(s)}" w:type="dxa"/>`, s.cols > 1 && `<w:gridSpan w:val="${s.cols}"/>`, (s.on || s.rows > 1) && `<w:vMerge${s.on ? '' : ' w:val="restart"'}/>`, head && '<w:shd w:val="clear" w:color="auto" w:fill="F3F3F3"/>'].filter(Boolean).join('');
      // 칸은 언제나 문단으로 끝나야 한다
      const inner = s.on ? '' : this.blocks(s.cell.content, { left: 0, width: across(s) - 220, bold: head });
      return `<w:tc><w:tcPr>${props}</w:tcPr>${inner.endsWith('</w:p>') ? inner : `${inner}<w:p/>`}</w:tc>`;
    }).join('')}</w:tr>`).join('');
    const line = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((e) => `<w:${e} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="${w.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${at.left ? `<w:tblInd w:w="${at.left}" w:type="dxa"/>` : ''}<w:tblBorders>${line}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${w.map((x) => `<w:gridCol w:w="${x}"/>`).join('')}</w:tblGrid>${body}</w:tbl><w:p/>`;
  }

  private block(n: JSONContent, at: At, level = 0): string {
    switch (n.type) {
      case 'heading':
        return this.para(this.inline(n.content, at), at, { style: `Heading${Math.min(3, Math.max(1, Number(n.attrs?.level) || 1))}` });
      case 'bulletList':
      case 'orderedList':
      case 'taskList':
        return this.list(n, at, level);
      case 'blockquote':
        return this.blocks(n.content, { ...at, left: at.left + STEP, width: at.width - STEP, quote: true });
      case 'codeBlock':
        return this.para(this.run((n.content ?? []).map((t) => t.text ?? '').join(''), `<w:rFonts w:ascii="${MONO}" w:hAnsi="${MONO}" w:cs="${MONO}"/><w:sz w:val="19"/>`), at, { more: '<w:shd w:val="clear" w:color="auto" w:fill="F5F5F5"/>' });
      case 'horizontalRule':
        return this.para('', at, { more: '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr>' });
      case 'table':
        return this.table(n, at);
      case 'photo':
      case 'fileChip':
      case 'sheet':
        return this.attachment(this.shown(String(n.attrs?.attId ?? '')) ?? (n.attrs?.name ? { name: String(n.attrs.name), pics: [] } : null), at);
      case 'paragraph':
        return this.para(this.inline(n.content, at), at);
      default:
        return n.content?.some((x) => x.type === 'text') ? this.para(this.inline(n.content, at), at) : this.blocks(n.content, at, level);
    }
  }
  blocks(nodes: JSONContent[] | undefined, at: At, level = 0): string {
    return (nodes ?? []).map((n) => this.block(n, at, level)).join('');
  }
  title = (t: string) => this.para(this.run(t), { left: 0, width: PAGE }, { style: 'Title' });
  fact = (t: string) => this.para(this.run(t), { left: 0, width: PAGE }, { style: 'Subtitle' });

  relations = () => xml(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="r2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${this.rels.join('')}</Relationships>`);
  numbering() {
    const level = (i: number, fmt: string, text: string) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${STEP * (i + 1)}" w:hanging="280"/></w:pPr></w:lvl>`;
    const nine = (f: (i: number) => string) => Array.from({ length: LEVELS }, (_, i) => f(i)).join('');
    const dots = `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${nine((i) => level(i, 'bullet', ['•', '◦', '▪'][i % 3]))}</w:abstractNum>`;
    const counts = `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${nine((i) => level(i, 'decimal', `%${i + 1}.`))}</w:abstractNum>`;
    const own = this.nums.map((start, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/>${nine((l) => `<w:lvlOverride w:ilvl="${l}"><w:startOverride w:val="${start}"/></w:lvlOverride>`)}</w:num>`).join('');
    return xml(`<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${dots}${counts}<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${own}</w:numbering>`);
  }
}

const style = (id: string, name: string, p: string, r: string, next = '<w:next w:val="Normal"/>') =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${next}<w:qFormat/>${p && `<w:pPr>${p}</w:pPr>`}${r && `<w:rPr>${r}</w:rPr>`}</w:style>`;
const STYLES = `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT}" w:eastAsia="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${
  style('Title', 'Title', '<w:spacing w:after="60"/>', '<w:b/><w:sz w:val="36"/><w:szCs w:val="36"/>')
}${style('Subtitle', 'Subtitle', '<w:spacing w:after="20"/>', '<w:color w:val="777777"/><w:sz w:val="18"/><w:szCs w:val="18"/>')
}${style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="0"/>', '<w:b/><w:sz w:val="32"/><w:szCs w:val="32"/>')
}${style('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="1"/>', '<w:b/><w:sz w:val="28"/><w:szCs w:val="28"/>')
}${style('Heading3', 'heading 3', '<w:keepNext/><w:spacing w:before="160" w:after="60"/><w:outlineLvl w:val="2"/>', '<w:b/><w:sz w:val="24"/><w:szCs w:val="24"/>')
}${style('ListParagraph', 'List Paragraph', '', '', '')}</w:styles>`;

/** @returns .docx 파일의 내용 */
export function docx(o: DocIn): Uint8Array {
  const m = new Maker(o.shown);
  const at = { left: 0, width: PAGE };
  const body = (o.title ? m.title(o.title) : '') + o.facts.map(m.fact).join('') + '<w:p/>' + m.blocks(o.body?.content, at);
  const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  const when = (t: number) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');
  const out: Zippable = {
    '[Content_Types].xml': xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'),
    '_rels/.rels': xml('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="r2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'),
    'word/document.xml': xml(`<w:document ${ns}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`),
    'word/styles.xml': xml(STYLES),
    'word/numbering.xml': m.numbering(),
    'word/_rels/document.xml.rels': m.relations(),
    'docProps/core.xml': xml(`<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(o.title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${when(o.created)}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${when(o.edited)}</dcterms:modified></cp:coreProperties>`),
    ...m.files
  };
  return zipSync(out, { level: 6 });
}
