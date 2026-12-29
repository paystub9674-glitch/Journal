import type { Label, Stroke } from './ink';
import { dimParts } from './dims';
import { A4, AREA_ALPHA, boxOf, byLayer, gapWide, inkBounds, inkCount, inkOn, lastUsed, MARK_ALPHA, paintInk, paintPattern, penLoops, roomOf, trails, wholeOf, type Box, type InkDoc } from './ink';
import { offDims } from './align';
import { fieldOf } from './field';
import { colorOf, frameOf, gapOf, isPlan, MM, PER, PERS, printLook, seen, SHEET, wire, type Look } from './look';
import { isOpen, openEnds } from './opens';
import { planLook, planOn, toPt } from './over';
import type { PageSource } from './source';
import { isSym, symFills, symWide } from './symbols';
import { paintUnder, type Under } from './under';

/** 벽의 치수나 문, 창, 방 이름, 블록이 있는 종이의 PDF 아래에 적을 한 줄. 글만 쓴 종이면 적지 않는다. 날짜는 처음 그린 날이다. */
function footOf(ink: InkDoc, name: string, scale = '축척 없음'): string | null {
  const all = Object.values(ink.pages).flat();
  if (!ink.under && !all.some((s) => s.d || s.o || s.r || s.y)) return null;
  const at = all.map((s) => s.at).filter((n) => n > 0);
  const day = new Date(at.length ? Math.min(...at) : NaN);
  return [name, ...(Number.isNaN(+day) ? [] : [day.toLocaleDateString('ko-KR')]), `${scale}, 치수는 mm`].join('  ·  ');
}

/** 사진의 여백(쪽 좌표)과, 쪽 좌표 1을 몇 점으로 그릴지. 아주 넓게 그렸으면 긴 쪽을 MOST에 맞춘다. */
const [AROUND, DOTS, MOST] = [28, 3, 4096];
/** 그 축척으로 A4 한 장에 다 들어가는지 */
function fitsA4(ink: InkDoc, per: number): boolean {
  const b = inkBounds(ink, printLook(per));
  if (!b) return true;
  const [w, h] = [b[2] - b[0], b[3] - b[1]].map((n) => (n * MM) / per);
  return Math.max(w, h) <= SHEET[0] && Math.min(w, h) <= SHEET[1];
}
/** 종이에서 그린 부분만 잘라 사진으로 만든다 */
export async function exportPhoto(ink: InkDoc): Promise<Blob> {
  // 제도는 PDF와 같은 모습(흰 바탕에 검은 선)으로 1인치에 300점을 찍는다. 작은 방 하나면 글자가 방을 덮지 않게 더 큰 축척으로 본다.
  const want = ink.per ?? PER;
  const look = isPlan(ink) ? printLook([20, ...PERS].find((n) => n >= want || fitsA4(ink, n)) ?? want) : undefined;
  const px = look?.px ?? 1;
  const b = inkBounds(ink, look);
  if (!b) throw new Error('종이에 그린 것이 없습니다');
  const [x0, y0, x1, y1] = [b[0] - AROUND * px, b[1] - AROUND * px, b[2] + AROUND * px, b[3] + AROUND * px];
  const k = Math.min((look ? 2.4 : DOTS) / px, MOST / Math.max(x1 - x0, y1 - y0));
  const c = document.createElement('canvas');
  c.width = Math.round((x1 - x0) * k);
  c.height = Math.round((y1 - y0) * k);
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  const [w, h] = ink.size ?? A4;
  if (!look && ink.bg && ink.bg !== 'blank') for (let i = Math.floor(y0 / h); i * h < y1; i++) {
    g.setTransform(k, 0, 0, k, -x0 * k, (i * h - y0) * k);
    paintPattern(g, ink.bg, w, h, false, x0, x1);
  }
  g.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
  if (look && ink.under && !ink.under.off) paintUnder(g, ink.under, look.px, 'black');
  paintInk(g, wholeOf(ink), undefined, { look });
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
  c.width = c.height = 0;
  if (!blob) throw new Error('사진으로 만들지 못했습니다');
  return blob;
}
/**
 * 필기를 얹은 PDF를 만든다. PDF는 원본 그대로 두고 위에 선으로 그려 넣고, 도면과 사진은 고해상도 그림 위에 얹는다.
 * @param title 메모 제목. 도면을 그린 종이면 아래에 제목과 그린 날을 적는다.
 */
export async function exportPdf(src: PageSource, original: Blob | null, ink: InkDoc, title = ''): Promise<Blob> {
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
  const foot = src.kind === 'paper' ? footOf(ink, title || '스케치') : null;
  doc ??= await PDFDocument.create();
  const font = [ink, ...Object.values(ink.plans ?? {})].some(labeled) ? await doc.embedFont(lib.StandardFonts.HelveticaBold) : null;
  if (src.kind === 'paper' && isPlan(ink) && inkBounds(ink)) {
    await planSheet(lib, doc, ink, font, title || '스케치');
    return new Blob([(await doc.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
  }
  if (src.kind === 'paper' && ink.size) {
    const [x0, y0, x1] = roomOf(ink);
    if (x0 < 0 || y0 < 0 || x1 > ink.size[0]) {
      await oneSheet(lib, doc, ink, font);
      if (foot) await footer(doc, foot);
      return new Blob([(await doc.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
    }
  }
  const last = src.kind === 'paper' ? Math.max(0, lastUsed(ink)) : src.pages.length - 1;

  for (let i = 0; i <= last; i++) {
    // 종이는 이어져 있으므로 A4 한 장씩 나누고, 경계에 걸친 획은 양쪽에 그린다
    const list = inkOn(ink, i);
    const plan = src.kind === 'pdf' ? planOn(ink, i) : null;
    // 도면에는 멀리 떨어진 부스러기가 있을 수 있어, 도면이 있는 자리와 필기한 자리만 종이에 담는다
    const [x0, y0, x1, y1] = src.home && src.frame ? [src.home, ...list.map(boxOf)].reduce(around) : [0, 0, src.pages[i].w, src.pages[i].h];
    const [w, h] = [x1 - x0, y1 - y0];
    let page;
    /** 쪽 좌표(위가 0)를 PDF 좌표로 */
    let map: Spot;
    if (keep) {
      page = doc.getPage(i);
      if (!list.length && !plan) continue;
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
    if (plan) await layPlan(lib, doc, page, plan, w, map, font);
  }
  if (foot) await footer(doc, foot);
  return new Blob([(await doc.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

/** 1 mm가 몇 pt인지 */
const PT = 72 / 25.4;
/** 제도는 정한 축척 그대로 한 장에 담는다. A4에 넘치면 A3, 그래도 넘치면 다음 축척으로 줄인다. */
async function planSheet(lib: Lib, doc: Doc, ink: InkDoc, font: Font | null, name: string) {
  const want = ink.per ?? PER;
  const [L, S] = SHEET;
  /** 여백. 아래에는 제목 줄이 들어간다. */
  const [side, foot] = [8, 12];
  let page: { per: number; w: number; h: number; name: string } | null = null;
  let box: Box = [0, 0, 0, 0];
  for (const per of [want, ...PERS.filter((n) => n > want), 1000, 2000, 5000, 10_000, 50_000]) {
    const b = inkBounds(ink, printLook(per))!;
    const mm = MM / per;
    const [w, h] = [(b[2] - b[0]) * mm, (b[3] - b[1]) * mm];
    // 화면의 A4 테두리 안에 모두 그렸으면 테두리 그대로 인쇄한다
    const f = frameOf(ink);
    if (per === want && b[0] >= f[0] && b[1] >= f[1] && b[2] <= f[2] && b[3] <= f[3]) [page, box] = [{ per, w: L, h: S, name: 'A4' }, f];
    else {
      const fits = ([[L, S, 'A4'], [S, L, 'A4'], [L * Math.SQRT2, S * Math.SQRT2, 'A3'], [S * Math.SQRT2, L * Math.SQRT2, 'A3']] as const).find(([W, H]) => w <= W - side * 2 && h <= H - side - foot && (per === want || W * H > L * S * 1.5));
      if (fits) [page, box] = [{ per, w: Math.round(fits[0]), h: Math.round(fits[1]), name: fits[2] }, b];
    }
    if (page) break;
  }
  if (!page) throw new Error('너무 넓게 그려 종이에 담을 수 없습니다');
  const { per, w: W, h: H } = page;
  const k = (MM / per) * PT;
  const [ox, oy] = box[2] - box[0] === (L * per) / MM && box[0] === 0 ? [0, 0] : [(W * PT - (box[2] - box[0]) * k) / 2, ((H - foot + side) * PT - (box[3] - box[1]) * k) / 2];
  const map: Spot = (x, y) => [ox + (x - box[0]) * k, H * PT - oy - (y - box[1]) * k];
  const sheet = doc.addPage([W * PT, H * PT]);
  if (ink.under && !ink.under.off) await underlay(doc, sheet, ink.under, map, printLook(per).px);
  await lay(lib, doc, sheet, wholeOf(ink), map, font, printLook(per));
  // 치수대로 맞추지 않은 벽이 있으면 재어 쓰지 않도록 어림이라고 적는다
  const off = offDims(fieldOf(ink.pages, ink.size![1]).dims);
  const text = footOf(ink, name, `${off ? '약 ' : ''}1/${per} (${page.name})`);
  if (text) await footer(doc, text);
}

/** 밑에 깐 도면은 1인치에 400점인 그림으로 넣는다. 선이 아주 많아 선으로 옮기면 파일이 몹시 커진다. */
async function underlay(doc: Doc, page: Page, u: Under, map: Spot, px: number) {
  const [a, b] = [map(...u.at), map(u.at[0] + u.w * u.k, u.at[1] + u.h * u.k)];
  const [w, h] = [b[0] - a[0], a[1] - b[1]];
  const f = Math.min(400 / 72, 7000 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * f);
  c.height = Math.round(h * f);
  const g = c.getContext('2d')!;
  const k = (w * f) / (u.w * u.k);
  g.setTransform(k, 0, 0, k, -u.at[0] * k, -u.at[1] * k);
  paintUnder(g, u, px, 'black');
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
  c.width = c.height = 0;
  if (!blob) throw new Error('PDF로 만들지 못했습니다');
  page.drawImage(await doc.embedPng(await blob.arrayBuffer()), { x: a[0], y: b[1], width: w, height: h });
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
  await lay(lib, doc, page, wholeOf(ink), map, font);
}

/** 쪽마다 맨 아래 가운데에 작은 글씨 한 줄을 적는다. PDF의 기본 글꼴에는 한글이 없어 그림으로 넣는다. */
async function footer(doc: Doc, text: string) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  /** 글자 크기(pt)와 1pt에 찍는 점 */
  const [size, k] = [8.5, 5];
  const font = `${size * k}px 'NanumSquareRound', sans-serif`;
  const pages = doc.getPages();
  for (const [i, page] of pages.entries()) {
    const line = pages.length > 1 ? `${text}  ·  ${i + 1}/${pages.length}` : text;
    g.font = font;
    const [w, h] = [g.measureText(line).width / k + 6, size * 1.7];
    c.width = Math.ceil(w * k);
    c.height = Math.ceil(h * k);
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 2.4 * k;
    g.strokeStyle = 'rgb(255 255 255 / 0.9)';
    g.fillStyle = '#555c59';
    g.strokeText(line, c.width / 2, c.height / 2);
    g.fillText(line, c.width / 2, c.height / 2);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
    if (!blob) throw new Error('PDF로 만들지 못했습니다');
    // 제목이 아주 길면 종이 폭에 맞춘다
    const f = Math.min(1, (page.getWidth() - EDGE * 2) / w);
    page.drawImage(await doc.embedPng(await blob.arrayBuffer()), { x: (page.getWidth() - w * f) / 2, y: 9, width: w * f, height: h * f });
  }
  c.width = c.height = 0;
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
export const labeled = (d: InkDoc) => Object.values(d.pages).some((l) => l.some((s) => s.n));
/** PDF의 쪽 위에 제도한 것을 얹는다. w는 쪽의 폭(pt) */
export function layPlan(lib: Lib, doc: Doc, page: Page, plan: InkDoc, w: number, map: Spot, font: Font | null) {
  const f = toPt(plan, w);
  return lay(lib, doc, page, wholeOf(plan), (x, y) => map(x * f, y * f), font, planLook(plan));
}
export async function lay(lib: Lib, doc: Doc, page: Page, all: Stroke[], map: Spot, font: Font | null, look?: Look) {
  // 제도는 인쇄할 크기의 치수와 글자로 바꾸고, 반듯한 선은 연필로 그은 것도 선으로 옮긴다
  const list = look ? all.flatMap((s) => seen(s, look) ?? []) : all;
  const picture = (s: Stroke) => asPicture(s) && !(look && s.g && !s.x);
  await stamp(lib, doc, page, list.flatMap((s) => (picture(s) ? [s] : isSym(s) && s.y.t ? [{ ...s, y: { ...s.y, l: [], f: undefined } }] : [])), map, look);
  draw(lib, page, list.filter((s) => !picture(s)), map, font, look);
}

export const around = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** 연필의 결과 한글은 PDF의 선으로 옮길 수 없어 그림으로 얹는다. 블록은 글만 그림이고 선은 선이다. */
const asPicture = (s: Stroke) => !!s.x || s.b === 'pencil';
async function stamp(lib: Lib, doc: Doc, page: Page, list: Stroke[], map: (x: number, y: number) => [number, number], look?: Look) {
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
  paintInk(g, list, undefined, { look, ready: true });
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
  c.width = c.height = 0;
  if (!blob) throw new Error('PDF로 만들지 못했습니다');
  const key = page.node.newXObject('JournalInk', (await doc.embedPng(await blob.arrayBuffer())).ref);
  // 그림의 왼쪽 아래, 오른쪽 아래, 왼쪽 위가 놓일 자리. 돌려 놓은 쪽에서도 필기와 같은 방향이 된다.
  const [o, a, b] = [map(x0, y1), map(x1, y1), map(x0, y0)];
  page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(a[0] - o[0], a[1] - o[1], b[0] - o[0], b[1] - o[1], o[0], o[1]), lib.drawObject(key), lib.popGraphicsState());
}

export type Spot = (x: number, y: number) => [number, number];
export type Lib = typeof import('pdf-lib');
export type Doc = Awaited<ReturnType<Lib['PDFDocument']['create']>>;
type Page = ReturnType<Awaited<ReturnType<Lib['PDFDocument']['create']>>['addPage']>;
type Font = Awaited<ReturnType<Awaited<ReturnType<Lib['PDFDocument']['create']>>['embedFont']>>;

function draw(lib: Lib, page: Page, all: Stroke[], map: (x: number, y: number) => [number, number], font: Font | null, look?: Look) {
  const list = byLayer(all);
  const color = (s: Stroke) => (look ? colorOf(s, look.tone) : s.c);
  if (!list.length) return;
  const { PDFName, pushGraphicsState, popGraphicsState, setFillingRgbColor, setStrokingRgbColor, setLineWidth, setLineCap, setLineJoin, moveTo, lineTo, closePath, fill, stroke, setGraphicsState } = lib;
  const gs = PDFName.of('JournalMark');
  page.node.setExtGState(gs, page.doc.context.obj({ Type: 'ExtGState', CA: MARK_ALPHA, BM: 'Multiply' }));
  const faint = PDFName.of('JournalArea');
  page.node.setExtGState(faint, page.doc.context.obj({ Type: 'ExtGState', ca: AREA_ALPHA }));
  const unit = Math.hypot(...([map(1, 0), map(0, 0)].reduce((a, b) => [a[0] - b[0], a[1] - b[1]]) as [number, number]));
  const ops = [];
  for (const s of list) {
    const n = parseInt(color(s).slice(1), 16);
    const [r, g, b] = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    ops.push(pushGraphicsState());
    if (s.t === 'mark') ops.push(setGraphicsState(gs));
    if (isOpen(s)) {
      // 문이나 창이 놓인 자리의 벽을 희게 덮는다
      const { a, b } = openEnds(s);
      ops.push(setStrokingRgbColor(1, 1, 1), setLineWidth((look ? gapOf(s.o, look) : gapWide(s.o)) * unit), setLineCap(0), moveTo(...map(...a)), lineTo(...map(...b)), stroke());
    }
    const line = s.t === 'mark' || s.g;
    const ways = line ? trails(s) : penLoops(s);
    if (line) ops.push(setStrokingRgbColor(r, g, b), setLineWidth((look && s.g && s.t === 'pen' ? wire(s, look) : isSym(s) ? symWide(s) : s.w) * unit), setLineCap(1), setLineJoin(1));
    else ops.push(setFillingRgbColor(r, g, b));
    if (s.n && s.g?.k === 'poly' && s.g.closed) {
      ops.push(pushGraphicsState(), setGraphicsState(faint), setFillingRgbColor(r, g, b));
      ways[0].forEach(([x, y], i) => ops.push(i ? lineTo(...map(x, y)) : moveTo(...map(x, y))));
      ops.push(closePath(), fill(), popGraphicsState());
    }
    for (const t of ways) t.forEach(([x, y], i) => ops.push(i ? lineTo(...map(x, y)) : moveTo(...map(x, y))));
    if (line) ops.push(stroke());
    else ops.push(closePath(), fill());
    for (const o of s.d ? dimParts(s).solids : isSym(s) ? symFills(s) : []) {
      o.forEach(([x, y], i) => ops.push(...(i ? [lineTo(...map(x, y))] : [setFillingRgbColor(r, g, b), moveTo(...map(x, y))])));
      ops.push(closePath(), fill());
    }
    ops.push(popGraphicsState());
  }
  page.pushOperators(...ops);
  if (font) for (const s of list) for (const l of s.n ?? []) label(lib, page, l, color(s), map, font, unit);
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
