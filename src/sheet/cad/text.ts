import { AcGiMTextAttachmentPoint as At, AcGiMTextFlowDirection as Flow, type AcGiMTextData, type AcGiTextStyle } from '@mlightcad/data-model';
import { MTextContext, MTextParagraphAlignment as Align, MTextParser, TokenType } from '@mlightcad/mtext-parser';

/** 글꼴 크기 100px일 때의 폭 */
export type Measure = (s: string, font: string) => number;

export interface Run {
  s: string;
  /** 글자 크기 1, 왼쪽 아래 기준선이 원점인 좌표를 도면으로 옮긴다 */
  m: [number, number, number, number, number, number];
  w: number;
  font: string;
  rgb: number | null;
  under: boolean;
  /** 줄의 마지막 조각 */
  end: boolean;
}

/** 글꼴을 재지 못하는 곳(시험)에서 쓰는 어림값 */
export const roughMeasure: Measure = (s) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x1100 ? 92 : /[ilI.,:;'|! ]/.test(c) ? 28 : 56), 0);

const FAMILY = `"Malgun Gothic","맑은 고딕","Noto Sans KR","Noto Sans CJK KR",sans-serif`;
const isShx = (s: AcGiTextStyle) => !/\.(ttf|ttc|otf)$/i.test(s.font) && (!s.font || /\.shx$/i.test(s.font) || !!s.bigFont);

/** %%c, %%d, %%p와 %%nnn, \U+XXXX을 글자로 바꾼다 */
export function plainCodes(s: string): string {
  return s
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%(\d{3}|[cdpCDPuUoOkK%])/g, (_, c: string) =>
      /^\d/.test(c) ? String.fromCharCode(+c) : ({ c: 'Ø', d: '°', p: '±', '%': '%' } as Record<string, string>)[c.toLowerCase()] ?? '');
}

interface Bit { s: string; h: number; wf: number; font: string; rgb: number | null; under: boolean; space?: boolean; brk?: boolean; align?: Align; adv: number }

export function layoutText(d: AcGiMTextData, style: AcGiTextStyle, measure: Measure): Run[] {
  const shx = isShx(style);
  // 글자 높이는 대문자 높이다. 트루타입은 전체 크기가 그 1.39배쯤이고, SHX 한글은 높이와 거의 같다.
  const em = shx ? 1.22 : 1.39;
  const single = !(Number.isFinite(d.width) && d.width > 0);
  const wf0 = d.widthFactor ?? style.widthFactor ?? 1;
  const face = (family: string, bold: boolean, italic: boolean) => {
    const f = family.replace(/\.(ttf|ttc|otf|shx)$/i, '').replace(/["\\]/g, '');
    return `${italic ? 'italic ' : ''}${bold ? '700 ' : ''}100px ${f && !shx ? `"${f}",` : ''}${FAMILY}`;
  };
  const base = face(style.extendedFont || style.font || '', false, false);
  const bits: Bit[] = [];
  const add = (s: string, b: Partial<Bit> = {}) => {
    const x: Bit = { s, h: d.height, wf: wf0, font: base, rgb: null, under: false, adv: 0, ...b };
    x.adv = s ? (measure(s, x.font) / 100) * x.h * em * Math.abs(x.wf) : 0;
    bits.push(x);
  };

  if (d.drawingDirection === Flow.BOTTOM_TO_TOP) {
    // 한 줄 문자(TEXT)는 서식 코드를 풀지 않고 그대로 보여 준다
    add(plainCodes(d.text), { under: /%%u/i.test(d.text) });
  } else {
    // 따로 정하지 않은 높이와 폭은 1배로 두고, 정한 값은 절대 크기로 읽는다
    const ctx = new MTextContext();
    ctx.capHeight = { value: 1, isRelative: true };
    ctx.widthFactor = { value: 1, isRelative: true };
    for (const t of new MTextParser(d.text, ctx, { resetParagraphParameters: true }).parse()) {
      const c = t.ctx;
      const h = c.capHeight.isRelative ? d.height * c.capHeight.value : c.capHeight.value || d.height;
      const w = c.widthFactor.isRelative ? wf0 * c.widthFactor.value : c.widthFactor.value || wf0;
      const b: Partial<Bit> = {
        h, wf: w, under: c.underline,
        font: c.fontFace.family ? face(c.fontFace.family, c.bold, c.italic) : base,
        rgb: c.rgb ? (c.rgb[0] << 16) | (c.rgb[1] << 8) | c.rgb[2] : c.aci && c.aci > 0 && c.aci < 256 && c.aci !== 7 ? aci(c.aci) : null,
        align: c.paragraph.align
      };
      if (t.type === TokenType.WORD) add(t.data as string, b);
      else if (t.type === TokenType.SPACE || t.type === TokenType.NBSP) add(' ', { ...b, space: true });
      else if (t.type === TokenType.TABULATOR) add('    ', { ...b, space: true });
      else if (t.type === TokenType.STACK) {
        const [u, l] = t.data as [string, string, string];
        add(u && l ? `${u}/${l}` : u || l, b);
      } else if (t.type === TokenType.NEW_PARAGRAPH || t.type === TokenType.NEW_COLUMN) add('', { ...b, brk: true });
    }
  }

  const lines: Bit[][] = [[]];
  let x = 0;
  const wrap = () => { lines.push([]); x = 0; };
  for (const b of bits) {
    if (b.brk) { wrap(); continue; }
    if (!single && x > 0 && !b.space && x + b.adv > d.width * 1.02) wrap();
    if (!single && b.adv > d.width * 1.02 && b.s.length > 1) {
      // 띄어쓰기 없이 긴 글은 글자 단위로 나눈다
      let part = '';
      for (const ch of b.s) {
        const adv = (measure(part + ch, b.font) / 100) * b.h * em * Math.abs(b.wf);
        if (part && x + adv > d.width) {
          lines[lines.length - 1].push({ ...b, s: part, adv: (measure(part, b.font) / 100) * b.h * em * Math.abs(b.wf) });
          wrap();
          part = '';
        }
        part += ch;
      }
      const adv = (measure(part, b.font) / 100) * b.h * em * Math.abs(b.wf);
      lines[lines.length - 1].push({ ...b, s: part, adv });
      x += adv;
      continue;
    }
    lines[lines.length - 1].push(b);
    x += b.adv;
  }

  const at = d.attachmentPoint ?? At.TopLeft;
  const col = (at - 1) % 3;
  const row = Math.floor((at - 1) / 3);
  const gap = (5 / 3) * (d.lineSpaceFactor || 1);
  const tall = lines.map((l) => Math.max(...l.map((b) => b.h), l.length ? 0 : d.height));
  const downs: number[] = [];
  let y = 0;
  tall.forEach((h, i) => {
    y -= i ? h * gap : h;
    downs.push(y);
  });
  const height = -y;
  const lift = row === 0 ? 0 : row === 1 ? height / 2 : height;

  let [ux, uy] = [Math.cos(d.rotation ?? 0), Math.sin(d.rotation ?? 0)];
  if (d.directionVector) {
    const n = Math.hypot(d.directionVector.x, d.directionVector.y);
    if (n > 1e-9) [ux, uy] = [d.directionVector.x / n, d.directionVector.y / n];
  }
  const slant = Math.tan(((style.obliqueAngle || 0) * Math.PI) / 180);
  const out: Run[] = [];
  lines.forEach((l, i) => {
    while (l.length && l[l.length - 1].space) l.pop();
    const w = l.reduce((n, b) => n + b.adv, 0);
    const al = l.find((b) => b.align)?.align;
    // 여러 줄 상자에서는 문단 정렬이 우선한다
    const box = single ? Math.max(...lines.map((q) => q.reduce((n, b) => n + b.adv, 0))) : d.width;
    const left = -(col / 2) * box;
    const side = al === Align.CENTER ? 0.5 : al === Align.RIGHT ? 1 : al === Align.LEFT ? 0 : col / 2;
    let px = left + (box - w) * side;
    const py = downs[i] + lift;
    // 이어진 같은 모양의 조각은 하나로 묶어 그린다
    for (let j = 0; j < l.length; ) {
      const b = l[j];
      let s = b.s;
      let adv = b.adv;
      let e = j + 1;
      while (e < l.length && l[e].font === b.font && l[e].h === b.h && l[e].wf === b.wf && l[e].rgb === b.rgb && l[e].under === b.under) {
        s += l[e].s;
        adv += l[e++].adv;
      }
      const size = b.h * em;
      const sx = size * b.wf;
      if (s.trim())
        out.push({
          s, font: b.font, rgb: b.rgb, under: b.under, w: adv / (Math.abs(sx) || 1), end: e >= l.length,
          m: [ux * sx, uy * sx, -uy * size + ux * size * slant, ux * size + uy * size * slant, d.position.x + ux * px - uy * py, d.position.y + uy * px + ux * py]
        });
      px += adv;
      j = e;
    }
  });
  return out;
}

const BASE = [0, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0, 0x808080, 0xc0c0c0];
/** 오토캐드 색 번호를 RGB로 */
export function aci(n: number): number {
  if (n < 10) return BASE[n];
  if (n >= 250) return [0x333333, 0x505050, 0x696969, 0x828282, 0xbebebe, 0xffffff][n - 250] ?? 0;
  const hue = ((Math.floor(n / 10) - 1) * 15) / 60;
  const v = [1, 0.8, 0.6, 0.5, 0.3][Math.floor((n % 10) / 2)];
  const s = n % 2 ? 0.5 : 1;
  const f = (k: number) => {
    const t = (k + hue) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(t, 4 - t, 1))));
  };
  return (f(5) << 16) | (f(3) << 8) | f(1);
}
