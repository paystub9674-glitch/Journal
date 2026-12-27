import type { PDFPageProxy } from 'pdfjs-dist';
import type { Plate, Word } from './under';

/*
 * CAD에서 뽑은 PDF 한 쪽에서 선과 글자를 뽑는다.
 */
export interface Ops { [name: string]: number }
/** 숨긴 레이어인지 알려 주는 것 */
export interface Layers { isVisible(group: unknown): boolean }
type M = [number, number, number, number, number, number];
type Box = [number, number, number, number];
const by = (a: M, b: M | number[]): M => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]
];
const meetBox = (a: Box, b: Box): Box => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
/** 굽은 선을 곧은 토막으로 나눌 때 벌어져도 되는 폭(pt) */
const BEND = 0.12;
/** 점이 이보다 많으면 아주 짧은 선부터 뺀다 */
const MOST = 1_200_000;

/** 종이와 같은 흰색으로 덮은 것은 보이지 않는다 */
const white = (c: unknown) => typeof c === 'string' && /^#f[a-f0-9]f[a-f0-9]f[a-f0-9]$/i.test(c);

/** 선 토막에서 네모 안에 드는 부분. 없으면 null */
export function clip([x0, y0, x1, y1]: Box, ax: number, ay: number, bx: number, by: number): [number, number, number, number] | null {
  let [s, e] = [0, 1];
  const [dx, dy] = [bx - ax, by - ay];
  for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
    if (!p) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) s = Math.max(s, t); else e = Math.min(e, t);
    if (s > e) return null;
  }
  return [s ? ax + dx * s : ax, s ? ay + dy * s : ay, e < 1 ? ax + dx * e : bx, e < 1 ? ay + dy * e : by];
}

export async function plateOf(page: PDFPageProxy, OPS: Ops, layers: Layers | null): Promise<Plate & { cut: boolean }> {
  const view = page.getViewport({ scale: 1 });
  const { fnArray, argsArray } = await page.getOperatorList();
  const xy: number[] = [];
  const from: number[] = [];
  const fill: number[] = [];

  let m = view.transform as M;
  let [stroke, inner] = ['#000000', '#000000'] as unknown[];
  let area: Box = [0, 0, view.width, view.height];
  let clipping = false;
  const stack: [M, unknown, unknown, Box][] = [];
  /** 숨긴 레이어 안에 있으면 true가 하나라도 있다 */
  const hidden: boolean[] = [];

  /** 이어진 점들을 보이는 데만 잘라 넣는다 */
  const put = (pts: number[], full: boolean) => {
    if (pts.length < 4) return;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
    if (x0 > area[2] || x1 < area[0] || y0 > area[3] || y1 < area[1]) return;
    const inside = x0 >= area[0] - 0.01 && y0 >= area[1] - 0.01 && x1 <= area[2] + 0.01 && y1 <= area[3] + 0.01;
    if (inside) { from.push(xy.length / 2); fill.push(+full); for (const n of pts) xy.push(n); return; }
    // 쪽보다 넓게 칠한 것은 바탕이다
    if (full) return;
    let open = false;
    for (let i = 2; i < pts.length; i += 2) {
      const c = clip(area, pts[i - 2], pts[i - 1], pts[i], pts[i + 1]);
      if (!c) { open = false; continue; }
      if (!open) { from.push(xy.length / 2); fill.push(0); xy.push(c[0], c[1]); }
      xy.push(c[2], c[3]);
      open = c[2] === pts[i] && c[3] === pts[i + 1];
    }
  };
  /** 길의 토막들을 쪽의 좌표로 편다 */
  const spread = (d: ArrayLike<number>, close: boolean, take: (pts: number[]) => void) => {
    let pts: number[] = [];
    let [cx, cy, sx, sy] = [0, 0, 0, 0];
    const X = (x: number, y: number) => m[0] * x + m[2] * y + m[4];
    const Y = (x: number, y: number) => m[1] * x + m[3] * y + m[5];
    const end = () => { if (pts.length > 2) take(pts); pts = []; };
    const curve = (p: number[]) => {
      const [x0, y0] = pts.slice(-2);
      const [x1, y1, x2, y2, x3, y3] = p;
      const bend = Math.max(Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2), Math.hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3));
      const n = Math.min(48, Math.max(1, Math.ceil(Math.sqrt((bend * 0.75) / BEND))));
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const u = 1 - t;
        pts.push(u ** 3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3, u ** 3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3);
      }
    };
    for (let i = 0; i < d.length;) {
      const op = d[i++];
      if (op === 0) { end(); [cx, cy] = [d[i], d[i + 1]]; [sx, sy] = [cx, cy]; pts = [X(cx, cy), Y(cx, cy)]; i += 2; }
      else if (op === 1) { if (!pts.length) pts = [X(cx, cy), Y(cx, cy)]; [cx, cy] = [d[i], d[i + 1]]; pts.push(X(cx, cy), Y(cx, cy)); i += 2; }
      else if (op === 2 || op === 3) {
        if (!pts.length) pts = [X(cx, cy), Y(cx, cy)];
        const q = op === 2 ? [d[i], d[i + 1], d[i + 2], d[i + 3], d[i + 4], d[i + 5]]
          : [cx + (d[i] - cx) * (2 / 3), cy + (d[i + 1] - cy) * (2 / 3), d[i + 2] + (d[i] - d[i + 2]) * (2 / 3), d[i + 3] + (d[i + 1] - d[i + 3]) * (2 / 3), d[i + 2], d[i + 3]];
        curve([X(q[0], q[1]), Y(q[0], q[1]), X(q[2], q[3]), Y(q[2], q[3]), X(q[4], q[5]), Y(q[4], q[5])]);
        [cx, cy] = [q[4], q[5]];
        i += op === 2 ? 6 : 4;
      } else { pts.push(X(sx, sy), Y(sx, sy)); [cx, cy] = [sx, sy]; end(); }
    }
    if (close && pts.length > 4) pts.push(pts[0], pts[1]);
    end();
  };

  const [STROKE, FILL] = [new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]), new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke])];
  const CLOSED = new Set([OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  for (let i = 0; i < fnArray.length; i++) {
    const a = argsArray[i] as unknown[];
    switch (fnArray[i]) {
      case OPS.save: stack.push([m, stroke, inner, area]); break;
      case OPS.restore: { const s = stack.pop(); if (s) [m, stroke, inner, area] = s; break; }
      case OPS.transform: m = by(m, a as number[]); break;
      case OPS.paintFormXObjectBegin: {
        stack.push([m, stroke, inner, area]);
        const [t, b] = a as [ArrayLike<number> | null, ArrayLike<number> | null];
        if (t) m = by(m, Array.from(t));
        if (b) {
          const c = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
          area = meetBox(area, [Math.min(...c.map((q) => q[0])), Math.min(...c.map((q) => q[1])), Math.max(...c.map((q) => q[0])), Math.max(...c.map((q) => q[1]))]);
        }
        break;
      }
      case OPS.paintFormXObjectEnd: { const s = stack.pop(); if (s) [m, stroke, inner, area] = s; break; }
      case OPS.setStrokeRGBColor: stroke = a[0]; break;
      case OPS.setFillRGBColor: inner = a[0]; break;
      case OPS.setFillColorN: inner = null; break;
      case OPS.setStrokeColorN: stroke = null; break;
      case OPS.beginMarkedContent: hidden.push(false); break;
      case OPS.beginMarkedContentProps: hidden.push(a[0] === 'OC' && !!a[1] && !!layers && !layers.isVisible(a[1])); break;
      case OPS.endMarkedContent: hidden.pop(); break;
      case OPS.clip: case OPS.eoClip: clipping = true; break;
      case OPS.constructPath: {
        const [op, data] = a as [number, [ArrayLike<number> | null]];
        const d = data?.[0];
        if (!d) { clipping = false; break; }
        if (!hidden.some(Boolean)) {
          if (FILL.has(op) && !white(inner)) spread(d, true, (p) => put(p, true));
          if (STROKE.has(op) && !white(stroke)) spread(d, CLOSED.has(op), (p) => put(p, false));
        }
        if (clipping) {
          let b: Box = [Infinity, Infinity, -Infinity, -Infinity];
          spread(d, false, (p) => { for (let j = 0; j < p.length; j += 2) b = [Math.min(b[0], p[j]), Math.min(b[1], p[j + 1]), Math.max(b[2], p[j]), Math.max(b[3], p[j + 1])]; });
          if (b[0] <= b[2]) area = meetBox(area, b);
          clipping = false;
        }
        break;
      }
    }
  }
  from.push(xy.length / 2);

  const words: Word[] = [];
  const text = await page.getTextContent();
  for (const t of text.items) {
    if (!('str' in t) || !t.str.trim()) continue;
    const q = by(view.transform as M, t.transform as number[]);
    const h = Math.hypot(q[2], q[3]) || t.height;
    // 앞뒤의 빈칸은 떼고 그만큼 자리를 옮긴다
    const s = t.str.trim();
    const lead = (t.str.length - t.str.trimStart().length) / t.str.length;
    const a = Math.atan2(q[1], q[0]);
    words.push({ s, x: q[4] + Math.cos(a) * t.width * lead, y: q[5] + Math.sin(a) * t.width * lead, h: h * 0.96, a, w: (t.width * s.length) / t.str.length });
  }
  // AutoCAD는 SHX 글꼴의 글자를 선으로 그리고, 그 글을 주석으로 달아 둔다
  for (const n of (await page.getAnnotations().catch(() => [])) as { rect?: number[]; titleObj?: { str?: string }; contentsObj?: { str?: string }; rotation?: number }[]) {
    const s = n.contentsObj?.str?.trim();
    if (!s || !n.rect || !/SHX/i.test(n.titleObj?.str ?? '')) continue;
    const [p, q] = [by(view.transform as M, [1, 0, 0, 1, n.rect[0], n.rect[1]]), by(view.transform as M, [1, 0, 0, 1, n.rect[2], n.rect[3]])];
    const [x0, y0, x1, y1] = [Math.min(p[4], q[4]), Math.min(p[5], q[5]), Math.max(p[4], q[4]), Math.max(p[5], q[5])];
    // 두 글자가 넘는데 세로로 길면 세워 쓴 글이다
    const up = s.length > 1 && y1 - y0 > x1 - x0;
    words.push(up ? { s, x: x1, y: y1, h: x1 - x0, a: -Math.PI / 2, w: y1 - y0, shx: true } : { s, x: x0, y: y1, h: y1 - y0, a: 0, w: x1 - x0, shx: true });
  }
  return { w: view.width, h: view.height, ...thin(xy, from, fill), words };
}
/** 점이 너무 많으면 짧은 선부터 뺀다 */
function thin(xy: number[], from: number[], fill: number[]) {
  const all = { xy: Float32Array.from(xy), from: Uint32Array.from(from), fill: Uint8Array.from(fill), cut: false };
  if (xy.length / 2 <= MOST) return all;
  const long = (i: number) => { let n = 0; for (let j = from[i] + 1; j < from[i + 1]; j++) n += Math.abs(xy[j * 2] - xy[j * 2 - 2]) + Math.abs(xy[j * 2 + 1] - xy[j * 2 - 1]); return n; };
  const order = fill.map((_, i) => [i, long(i)] as const).sort((a, b) => b[1] - a[1]);
  const keep: number[] = [];
  let n = 0;
  for (const [i] of order) { n += from[i + 1] - from[i]; if (n > MOST) break; keep.push(i); }
  keep.sort((a, b) => a - b);
  const out = { xy: [] as number[], from: [0], fill: [] as number[] };
  for (const i of keep) { for (let j = from[i] * 2; j < from[i + 1] * 2; j++) out.xy.push(xy[j]); out.from.push(out.xy.length / 2); out.fill.push(fill[i]); }
  return { xy: Float32Array.from(out.xy), from: Uint32Array.from(out.from), fill: Uint8Array.from(out.fill), cut: true };
}
