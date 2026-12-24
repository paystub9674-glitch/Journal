import type { Stroke } from './ink';
import { boxOf, inkCount, MARK_ALPHA, penOutline, trails, type Box, type InkDoc } from './ink';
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
  const last = src.kind === 'paper' ? Math.max(0, ...Object.keys(ink.pages).map(Number)) : src.pages.length - 1;

  for (let i = 0; i <= last; i++) {
    // 도면에는 멀리 떨어진 부스러기가 있을 수 있어, 도면이 있는 자리와 필기한 자리만 종이에 담는다
    const [x0, y0, x1, y1] = src.home && src.frame ? [src.home, ...(ink.pages[i] ?? []).map(boxOf)].reduce(around) : [0, 0, src.pages[i].w, src.pages[i].h];
    const [w, h] = [x1 - x0, y1 - y0];
    let page;
    /** 쪽 좌표(위가 0)를 PDF 좌표로 */
    let map: (x: number, y: number) => [number, number];
    if (keep) {
      page = doc.getPage(i);
      const list = ink.pages[i];
      if (!list?.length) continue;
      const b = page.getCropBox();
      const turn = ((page.getRotation().angle % 360) + 360) % 360;
      map =
        turn === 90 ? (x, y) => [b.x + y, b.y + x]
        : turn === 180 ? (x, y) => [b.x + b.width - x, b.y + y]
        : turn === 270 ? (x, y) => [b.x + b.width - y, b.y + b.height - x]
        : (x, y) => [b.x + x, b.y + b.height - y];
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
    draw(lib, page, ink.pages[i] ?? [], map);
  }
  return new Blob([(await doc.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

const around = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

type Lib = typeof import('pdf-lib');
type Page = ReturnType<Awaited<ReturnType<Lib['PDFDocument']['create']>>['addPage']>;

function draw(lib: Lib, page: Page, list: Stroke[], map: (x: number, y: number) => [number, number]) {
  if (!list.length) return;
  const { PDFName, pushGraphicsState, popGraphicsState, setFillingRgbColor, setStrokingRgbColor, setLineWidth, setLineCap, setLineJoin, moveTo, lineTo, closePath, fill, stroke, setGraphicsState } = lib;
  const gs = PDFName.of('JournalMark');
  page.node.setExtGState(gs, page.doc.context.obj({ Type: 'ExtGState', CA: MARK_ALPHA, BM: 'Multiply' }));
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
    for (const t of ways) t.forEach(([x, y], i) => ops.push(i ? lineTo(...map(x, y)) : moveTo(...map(x, y))));
    if (line) ops.push(stroke());
    else ops.push(closePath(), fill());
    ops.push(popGraphicsState());
  }
  page.pushOperators(...ops);
}
