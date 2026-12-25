import type { Label, Stroke } from './ink';
import { dimParts } from './dims';
import { A4, AREA_ALPHA, boxOf, inkBounds, inkCount, inkOn, lastUsed, MARK_ALPHA, paintInk, paintPattern, penOutline, place, roomOf, trails, type Box, type InkDoc } from './ink';
import type { PageSource } from './source';

/** 필기를 얹은 PDF를 만든다. PDF는 원본 그대로 두고 위에 선으로 그려 넣고, 도면과 사진은 고해상도 그림 위에 얹는다. */
export async function exportPdf(src: PageSource, original: Blob | null, ink: InkDoc): Promise<Blob> {
  const lib = await import('pdf-lib');
  const { PDFDocument } = lib;
  const none = new AbortController().signal;
  let doc: Awaited<ReturnType<typeof PDFDocument.create>> | null = null;
  if (src.kind === 'pdf' && original) {
    if (!inkCount(ink)) return original;
    doc = await PDFDocument.load(await original.arrayBuffer(), { updateMetadata: false }).catch(() => null);
    if (doc && doc.getPageCount() !== src.pages.length) doc = null;
  }
  const keep = !!doc;
  doc ??= await PDFDocument.create();
  const font = Object.values(ink.pages).some((l) => l.some((s) => s.n)) ? await doc.embedFont(lib.StandardFonts.HelveticaBold) : null;
  if (src.kind === 'paper' && ink.size) {
    const [x0, y0, x1] = roomOf(ink);
    if (x0 < 0 || y0 < 0 || x1 > ink.size[0]) {
      await oneSheet(lib, doc, ink, font);
      return new Blob([(await doc.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
    }
  }
  const last = src.kind === 'paper' ? Math.max(0, lastUsed(ink)) : src.pages.length - 1;

  for (let i = 0; i <= last; i++) {
    // 종이는 이어져 있으므로 A4 한 장씩 나누고, 경계에 걸친 획은 양쪽에 그린다
    const list = inkOn(ink, i);
    // 도면에는 멀리 떨어진 부스러기가 있을 수 있어, 도면이 있는 자리와 필기한 자리만 종이에 담는다
    const [x0, y0, x1, y1] = src.home && src.frame ? [src.home, ...list.map(boxOf)].reduce(around) : [0, 0, src.pages[i].w, src.pages[i].h];
    const [w, h] = [x1 - x0, y1 - y0];
    let page;
    /** 쪽 좌표(위가 0)를 PDF 좌표로 */
    let map: Spot;
    if (keep) {
      page = doc.getPage(i);
      if (!list.length) continue;
      map = spotOf(page);
    } else {
      // 도면은 A3에 맞춘다. 종이는 96dpi 기준 크기이므로 pt로 바꾼다.
      const long = src.kind === 'pdf' ? Math.max(w, h) : src.kind === 'paper' ? Math.max(w, h) * 0.75 : 1190.55;
      const f = long / Math.max(w, h);
      page = doc.addPage([w * f, h * f]);
      const k = (src.kind === 'paper' ? 1800 : 5200) / Math.max(w, h);
      const c = document.createElement('canvas');
      c.width = Math.round(w * k);
      c.height = Math.round(h * k);
      await src.render(i, c, { k, x: x0, y: y0 }, 2, none);
      const photo = src.kind === 'image';
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, photo ? 'image/jpeg' : 'image/png', 0.9));
      if (!blob) throw new Error('PDF로 만들지 못했습니다');
      const bytes = await blob.arrayBuffer();
      page.drawImage(photo ? await doc.embedJpg(bytes) : await doc.embedPng(bytes), { x: 0, y: 0, width: w * f, height: h * f });
      c.width = c.height = 0;
      map = (x, y) => [(x - x0) * f, (y1 - y) * f];
    }
    await lay(lib, doc, page, list, map, font);
  }
  return new Blob([(await doc.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

/** 종이 가장자리의 여백(pt). 10 mm */
const EDGE = 28.35;
/** 그대로 넣었을 때의 이만큼까지 줄어드는 것은 A4에, 더 줄여야 하면 A3에 담는다 */
const SMALL = 0.6;
/** A4 폭을 넘긴 종이는 그린 것 전체를 한 장에 맞춘다. 가로와 세로는 그림 모양을 따른다. */
async function oneSheet(lib: Lib, doc: Doc, ink: InkDoc, font: Font | null) {
  const [x0, y0, x1, y1] = inkBounds(ink)!;
  const [w, h] = [x1 - x0, y1 - y0];
  const [s, l] = [Math.min(...A4) * 0.75, Math.max(...A4) * 0.75];
  const fit = (a: number, b: number) => Math.min((a - EDGE * 2) / w, (b - EDGE * 2) / h, 0.75);
  const sizes = ([[s, l], [l, l * Math.SQRT2]] as const).map(([a, b]) => (fit(b, a) > fit(a, b) ? [b, a] : [a, b]) as [number, number]);
  const [W, H] = fit(...sizes[0]) >= 0.75 * SMALL ? sizes[0] : sizes[1];
  const k = fit(W, H);
  const page = doc.addPage([W, H]);
  const [ox, oy] = [(W - w * k) / 2, (H - h * k) / 2];
  const map: Spot = (x, y) => [ox + (x - x0) * k, H - oy - (y - y0) * k];
  if (ink.bg && ink.bg !== 'blank') {
    // 무늬는 그림으로 깔고 획은 선으로 얹는다
    const c = document.createElement('canvas');
    const f = 2200 / Math.max(W, H);
    c.width = Math.round(W * f);
    c.height = Math.round(H * f);
    const g = c.getContext('2d')!;
    const [left, top, right, end] = [x0 - ox / k, y0 - oy / k, x1 + ox / k, y1 + oy / k];
    const ph = ink.size![1];
    for (let i = Math.floor(top / ph); i * ph < end; i++) {
      g.setTransform(k * f, 0, 0, k * f, -left * k * f, (i * ph - top) * k * f);
      paintPattern(g, ink.bg, ink.size![0], ph, false, left, right);
    }
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
    c.width = c.height = 0;
    if (!blob) throw new Error('PDF로 만들지 못했습니다');
    page.drawImage(await doc.embedPng(await blob.arrayBuffer()), { x: 0, y: 0, width: W, height: H });
  }
  const list = Object.keys(ink.pages).map(Number).sort((a, b) => a - b).flatMap((i) => (i ? ink.pages[i].map((q) => place(q, 1, 0, i * ink.size![1])) : ink.pages[i]));
  await lay(lib, doc, page, list, map, font);
}

/** 쪽 좌표(위가 0)를 그 쪽의 PDF 좌표로 */
export function spotOf(page: Page): Spot {
  const b = page.getCropBox();
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  return turn === 90 ? (x, y) => [b.x + y, b.y + x]
    : turn === 180 ? (x, y) => [b.x + b.width - x, b.y + y]
    : turn === 270 ? (x, y) => [b.x + b.width - y, b.y + b.height - x]
    : (x, y) => [b.x + x, b.y + b.height - y];
}
export async function lay(lib: Lib, doc: Doc, page: Page, list: Stroke[], map: Spot, font: Font | null) {
  await stamp(lib, doc, page, list.filter(asPicture), map);
  draw(lib, page, list.filter((s) => !asPicture(s)), map, font);
}

export const around = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** 연필의 결과 한글은 PDF의 선으로 옮길 수 없어 그림으로 얹는다 */
const asPicture = (s: Stroke) => !!s.x || s.b === 'pencil';
async function stamp(lib: Lib, doc: Doc, page: Page, list: Stroke[], map: (x: number, y: number) => [number, number]) {
  if (!list.length) return;
  const [x0, y0, x1, y1] = list.map(boxOf).reduce(around);
  const [w, h] = [x1 - x0, y1 - y0];
  // 1인치에 300점. 아주 넓어도 화면이 감당할 만큼만
  const pt = Math.hypot(map(1, 0)[0] - map(0, 0)[0], map(1, 0)[1] - map(0, 0)[1]);
  const k = Math.min((pt * 300) / 72, 5000 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d')!;
  g.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
  paintInk(g, list);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
  c.width = c.height = 0;
  if (!blob) throw new Error('PDF로 만들지 못했습니다');
  const key = page.node.newXObject('JournalInk', (await doc.embedPng(await blob.arrayBuffer())).ref);
  // 그림의 왼쪽 아래, 오른쪽 아래, 왼쪽 위가 놓일 자리. 돌려 놓은 쪽에서도 필기와 같은 방향이 된다.
  const [o, a, b] = [map(x0, y1), map(x1, y1), map(x0, y0)];
  page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(a[0] - o[0], a[1] - o[1], b[0] - o[0], b[1] - o[1], o[0], o[1]), lib.drawObject(key), lib.popGraphicsState());
}

type Spot = (x: number, y: number) => [number, number];
export type Lib = typeof import('pdf-lib');
export type Doc = Awaited<ReturnType<Lib['PDFDocument']['create']>>;
type Page = ReturnType<Awaited<ReturnType<Lib['PDFDocument']['create']>>['addPage']>;
type Font = Awaited<ReturnType<Awaited<ReturnType<Lib['PDFDocument']['create']>>['embedFont']>>;

function draw(lib: Lib, page: Page, list: Stroke[], map: (x: number, y: number) => [number, number], font: Font | null) {
  if (!list.length) return;
  const { PDFName, pushGraphicsState, popGraphicsState, setFillingRgbColor, setStrokingRgbColor, setLineWidth, setLineCap, setLineJoin, moveTo, lineTo, closePath, fill, stroke, setGraphicsState } = lib;
  const gs = PDFName.of('JournalMark');
  page.node.setExtGState(gs, page.doc.context.obj({ Type: 'ExtGState', CA: MARK_ALPHA, BM: 'Multiply' }));
  const faint = PDFName.of('JournalArea');
  page.node.setExtGState(faint, page.doc.context.obj({ Type: 'ExtGState', ca: AREA_ALPHA }));
  const unit = Math.hypot(...([map(1, 0), map(0, 0)].reduce((a, b) => [a[0] - b[0], a[1] - b[1]]) as [number, number]));
  const ops = [];
  for (const s of list) {
    const n = parseInt(s.c.slice(1), 16);
    const [r, g, b] = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    ops.push(pushGraphicsState());
    if (s.t === 'mark') ops.push(setGraphicsState(gs));
    const line = s.t === 'mark' || s.g;
    const ways = line ? trails(s) : [penOutline(s)];
    if (line) ops.push(setStrokingRgbColor(r, g, b), setLineWidth(s.w * unit), setLineCap(1), setLineJoin(1));
    else ops.push(setFillingRgbColor(r, g, b));
    if (s.n && s.g?.k === 'poly' && s.g.closed) {
      ops.push(pushGraphicsState(), setGraphicsState(faint), setFillingRgbColor(r, g, b));
      ways[0].forEach(([x, y], i) => ops.push(i ? lineTo(...map(x, y)) : moveTo(...map(x, y))));
      ops.push(closePath(), fill(), popGraphicsState());
    }
    for (const t of ways) t.forEach(([x, y], i) => ops.push(i ? lineTo(...map(x, y)) : moveTo(...map(x, y))));
    if (line) ops.push(stroke());
    else ops.push(closePath(), fill());
    if (s.d) for (const o of dimParts(s).solids) {
      o.forEach(([x, y], i) => ops.push(...(i ? [lineTo(...map(x, y))] : [setFillingRgbColor(r, g, b), moveTo(...map(x, y))])));
      ops.push(closePath(), fill());
    }
    ops.push(popGraphicsState());
  }
  page.pushOperators(...ops);
  if (font) for (const s of list) for (const l of s.n ?? []) label(lib, page, l, s.c, map, font, unit);
}

/** 치수 글은 PDF에서도 글자로 남아 찾거나 옮길 수 있다 */
function label(lib: Lib, page: Page, l: Label, color: string, map: (x: number, y: number) => [number, number], font: Font, unit: number) {
  const size = l.h * unit;
  const wide = font.widthOfTextAtSize(l.s, size);
  const [a, b] = [map(l.x, l.y), map(l.x + Math.cos(l.a), l.y + Math.sin(l.a))];
  const t = Math.atan2(b[1] - a[1], b[0] - a[0]);
  // 가운데에서 글의 왼쪽 아래까지
  const at = (dx: number, dy: number) => ({ x: a[0] + Math.cos(t) * dx - Math.sin(t) * dy, y: a[1] + Math.sin(t) * dx + Math.cos(t) * dy });
  const rotate = lib.radians(t);
  const pad = size * 0.14;
  page.drawRectangle({ ...at(-wide / 2 - pad, -size * 0.36 - pad), width: wide + pad * 2, height: size * 0.72 + pad * 2, rotate, color: lib.rgb(1, 1, 1), opacity: 0.8 });
  const n = parseInt(color.slice(1), 16);
  page.drawText(l.s, { ...at(-wide / 2, -size * 0.36), size, font, rotate, color: lib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255) });
}
