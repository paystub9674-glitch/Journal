import { getStroke } from 'perfect-freehand';
import { uid } from '../core/model';
import { NIBS, pencil, type Nib } from './nibs';
import { head, outline, type Geo } from './shapes';

export interface Stroke {
  id: string;
  t: 'pen' | 'mark';
  c: string;
  /** 굵기(쪽 좌표) */
  w: number;
  /** x, y, 필압이 번갈아 들어간다. 도형이면 윤곽점이다. 새 펜(b)은 필압 자리에 굵기 비율의 절반을 적는다. */
  p: number[];
  /** 새 펜의 종류. 없으면 예전부터 있던 펜이다. */
  b?: Nib;
  /** 필기를 바꾼 글자. p의 첫 점이 왼쪽 위고 h는 글자 크기다. */
  x?: { s: string; h: number };
  g?: Geo;
  /** 잰 치수. 있으면 g는 잰 선이나 둘레다. */
  n?: Label[];
  /** 쓰기 시작한 시각과 걸린 시간. 글자 인식에 쓴다. */
  at: number;
  ms: number;
}
/** 치수로 적은 글. (x, y)는 글의 가운데, h는 글자 높이, a는 기울기다. */
export interface Label { s: string; x: number; y: number; h: number; a: number }
export type Pattern = 'blank' | 'grid' | 'lines';

/** 첨부 하나 위의 필기 전체 */
export interface InkDoc {
  v: 1;
  pages: Record<number, Stroke[]>;
  /** 도면 좌표에서 필기 바탕이 된 자리. 필기가 도면과 어긋나지 않게 처음 값을 지킨다. */
  frame?: [number, number, number, number];
  /** 쪽마다 맞춘 축척. 쪽 좌표 1이 실제로 몇 mm인지다. */
  scale?: Record<number, number>;
  /** 종이일 때 */
  size?: [number, number];
  bg?: Pattern;
  n?: number;
}

export const A4: [number, number] = [794, 1123];
export const emptyInk = (): InkDoc => ({ v: 1, pages: {} });
export const newPaper = (bg: Pattern = 'blank'): InkDoc => ({ v: 1, pages: {}, size: A4, bg, n: 1 });
export const inkCount = (d: InkDoc) => Object.values(d.pages).reduce((n, s) => n + s.length, 0);

export type Box = [number, number, number, number];
interface Shape { path: Path2D; box: Box; line: number; core?: Path2D }
const cache = new WeakMap<Stroke, Shape>();
const boxes = new WeakMap<Stroke, Box>();

/** 치수 글 폭의 절반쯤 */
const halfWide = (l: Label) => l.s.length * l.h * 0.31;

/* ---------- 글자 ---------- */
const FONT = "'NanumSquareRound', sans-serif";
/** 줄과 줄 사이(글자 크기의 배수) */
const LEAD = 1.4;
let ruler: CanvasRenderingContext2D | null = null;
function textWide(t: string, h: number): number {
  if (typeof document === 'undefined') return [...t].reduce((n, c) => n + (c.charCodeAt(0) > 0x2000 ? 0.92 : 0.56), 0) * h;
  ruler ??= document.createElement('canvas').getContext('2d')!;
  ruler.font = `100px ${FONT}`;
  return (ruler.measureText(t).width * h) / 100;
}

/** 획이 차지하는 자리. 획은 고치지 않고 새로 만드므로 한 번만 셈한다. */
export function boxOf(s: Stroke): Box {
  let b = boxes.get(s);
  if (!b) boxes.set(s, (b = measureBox(s)));
  return b;
}
function measureBox(s: Stroke): Box {
  if (s.x) {
    const l = s.x.s.split('\n');
    return [s.p[0], s.p[1], s.p[0] + Math.max(...l.map((t) => textWide(t, s.x!.h))), s.p[1] + l.length * s.x.h * LEAD];
  }
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < s.p.length; i += 3) {
    b[0] = Math.min(b[0], s.p[i]);
    b[1] = Math.min(b[1], s.p[i + 1]);
    b[2] = Math.max(b[2], s.p[i]);
    b[3] = Math.max(b[3], s.p[i + 1]);
  }
  const r = s.w * 3;
  for (const l of s.n ?? []) {
    const n = halfWide(l) + l.h * 0.6;
    b[0] = Math.min(b[0], l.x - n);
    b[1] = Math.min(b[1], l.y - n);
    b[2] = Math.max(b[2], l.x + n);
    b[3] = Math.max(b[3], l.y + n);
  }
  return [b[0] - r, b[1] - r, b[2] + r, b[3] + r];
}

/** 치수선의 점마다 긋는 빗금 */
function ticks(o: number[][], r: number): number[][][] {
  return o.map(([x, y], i) => {
    const [a, b] = i ? [o[i - 1], o[i]] : [o[0], o[1] ?? o[0]];
    const t = Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.PI / 4;
    return [[x - Math.cos(t) * r, y - Math.sin(t) * r], [x + Math.cos(t) * r, y + Math.sin(t) * r]];
  });
}

/** 선으로 긋는 획(형광펜과 도형)의 꺾인 선들 */
export function trails(s: Stroke): number[][][] {
  if (s.g) {
    const o = outline(s.g);
    if (s.n && s.g.k === 'poly' && !s.g.closed) return [o, ...ticks(o, s.w * 4.5)];
    if (s.g.k !== 'arrow') return [o];
    const [a, b] = head(s.g, s.w);
    return [o, [a, o[1], b]];
  }
  const pts: number[][] = [];
  for (let i = 0; i < s.p.length; i += 3) pts.push([s.p[i], s.p[i + 1]]);
  if (pts.length === 1) pts.push([pts[0][0] + s.w * 0.01, pts[0][1]]);
  return [pts];
}

/** 펜 획의 윤곽 다각형. 누르는 힘에 따라 굵기가 달라진다. live면 쓰는 중이라 끝을 뾰족하게 하지 않는다. thin은 굵기를 줄여 그릴 때 쓴다. */
export function penOutline(s: Stroke, live = false, thin = (p: number) => p): number[][] {
  // 도면처럼 좌표가 아주 작은 곳에서도 모양이 같도록 굵기 4 기준으로 맞춰 계산한다
  const k = 4 / s.w;
  const pts: number[][] = [];
  for (let i = 0; i < s.p.length; i += 3) pts.push([s.p[i] * k, s.p[i + 1] * k, s.p[i + 2]]);
  if (s.b) {
    const n = NIBS[s.b];
    let long = 0;
    for (let i = 1; i < pts.length; i++) long += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    // 짧은 획과 점은 뾰족하게 하면 사라진다
    const tip = (x: number) => (long > 8 ? Math.min(x * 4, long * 0.35) : 0);
    return getStroke(pts.map(([x, y, p]) => [x, y, thin(p)]), {
      size: 4, thinning: 1, smoothing: n.smoothing, streamline: n.streamline, simulatePressure: false, last: true,
      start: { taper: tip(n.tipIn), cap: true }, end: { taper: live ? 0 : tip(n.tipOut), cap: true }
    }).map(([x, y]) => [x / k, y / k]);
  }
  return getStroke(pts, { size: 4 * 1.25, thinning: 0.55, smoothing: 0.5, streamline: 0.35, simulatePressure: false, last: true }).map(([x, y]) => [x / k, y / k]);
}

/** 매끄럽게 이은 윤곽 */
function smooth(path: Path2D, o: number[][]) {
  path.moveTo((o[0][0] + o[o.length - 1][0]) / 2, (o[0][1] + o[o.length - 1][1]) / 2);
  o.forEach(([x, y], i) => {
    const n = o[(i + 1) % o.length];
    path.quadraticCurveTo(x, y, (x + n[0]) / 2, (y + n[1]) / 2);
  });
  path.closePath();
}

function shapeOf(s: Stroke, live = false): Shape {
  let c = cache.get(s);
  if (c) return c;
  const path = new Path2D();
  let core: Path2D | undefined;
  const line = s.t === 'mark' || s.g ? s.w : 0;
  if (line)
    for (const t of trails(s)) {
      if (s.g || t.length < 4) t.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
      else {
        path.moveTo(t[0][0], t[0][1]);
        for (let i = 1; i + 1 < t.length; i++) path.quadraticCurveTo(t[i][0], t[i][1], (t[i][0] + t[i + 1][0]) / 2, (t[i][1] + t[i + 1][1]) / 2);
        path.lineTo(t[t.length - 1][0], t[t.length - 1][1]);
      }
    }
  else {
    const o = penOutline(s, live);
    if (o.length < 3) path.arc(s.p[0], s.p[1], s.b ? Math.max(0.3, s.p[2]) * s.w : s.w / 2, 0, 7);
    else smooth(path, o);
    if (s.b === 'pencil') {
      // 세게 누른 곳만 한 번 더 칠해 진하게 한다
      const deep = penOutline(s, live, (p) => Math.max(0.02, p * 1.7 - 0.42));
      if (deep.length > 2) smooth((core = new Path2D()), deep);
    }
  }
  cache.set(s, (c = { path, box: boxOf(s), line, core }));
  return c;
}

export const MARK_ALPHA = 0.38;
/** 잰 넓이를 칠하는 정도 */
export const AREA_ALPHA = 0.13;

/** 치수 글. 도면 선 위에서도 읽히게 흰 테두리를 두른다. */
export function paintLabel(g: CanvasRenderingContext2D, l: Label, color: string) {
  const m = g.getTransform();
  // 읽을 수 없이 작으면 그리지 않는다
  if (l.h * Math.hypot(m.a, m.b) < 3) return;
  g.save();
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.translate(l.x, l.y);
  g.rotate(l.a);
  g.scale(l.h / 100, l.h / 100);
  g.font = "700 100px 'NanumSquareRound', sans-serif";
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 26;
  g.strokeStyle = 'rgb(255 255 255 / 0.92)';
  g.strokeText(l.s, 0, 0);
  g.fillStyle = color;
  g.fillText(l.s, 0, 0);
  g.restore();
}

function paintText(g: CanvasRenderingContext2D, s: Stroke) {
  const h = s.x!.h;
  g.save();
  g.translate(s.p[0], s.p[1]);
  g.scale(h / 100, h / 100);
  g.font = `100px ${FONT}`;
  g.textBaseline = 'middle';
  g.fillStyle = s.c;
  s.x!.s.split('\n').forEach((t, i) => g.fillText(t, 0, (i + 0.5) * LEAD * 100));
  g.restore();
}

/** 쪽 좌표로 맞춰 둔 캔버스에 획을 그린다. view 밖의 획과 skip에 든 획은 건너뛴다. */
export function paintInk(g: CanvasRenderingContext2D, list: readonly Stroke[], view?: Box, { live = false, skip }: { live?: boolean; skip?: ReadonlySet<string> } = {}) {
  g.save();
  g.lineCap = g.lineJoin = 'round';
  for (const s of list) {
    const box = boxOf(s);
    if (view && (box[0] > view[2] || box[2] < view[0] || box[1] > view[3] || box[3] < view[1])) continue;
    if (skip?.has(s.id)) continue;
    if (s.x) {
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      paintText(g, s);
      continue;
    }
    const { path, line, core } = shapeOf(s, live);
    g.globalAlpha = s.t === 'mark' ? MARK_ALPHA : 1;
    g.globalCompositeOperation = s.t === 'mark' ? 'multiply' : 'source-over';
    if (line) {
      g.lineWidth = line;
      g.strokeStyle = s.b === 'pencil' ? pencil(g, s.c, grainOf(s)) : s.c;
      if (s.n && s.g?.k === 'poly' && s.g.closed) {
        g.globalAlpha = AREA_ALPHA;
        g.fillStyle = s.c;
        g.fill(path);
        g.globalAlpha = 1;
      }
      g.stroke(path);
    } else {
      g.fillStyle = s.b === 'pencil' ? pencil(g, s.c, grainOf(s)) : s.c;
      g.fill(path);
      if (core) g.fill(core);
    }
    for (const l of s.n ?? []) paintLabel(g, l, s.c);
  }
  g.restore();
}

/** 연필 결의 크기. 확대한 도면에 쓴 아주 가는 획에서는 결도 함께 작아진다. */
const grainOf = (s: Stroke) => Math.min(0.5, s.w * 0.22);

/** 종이 무늬. 쪽이 이어져도 끊기지 않게 간격을 쪽 높이에 맞춘다. 첫 쪽(first)의 줄은 위를 조금 비운다. */
export function paintPattern(g: CanvasRenderingContext2D, bg: Pattern, w: number, h: number, first = true) {
  if (bg === 'blank') return;
  const rough = bg === 'grid' ? 26 : 34;
  const rows = Math.max(1, Math.round(h / rough));
  const gap = h / rows;
  g.save();
  g.strokeStyle = '#d5dde4';
  g.lineWidth = 0.8;
  g.beginPath();
  for (let i = first ? (bg === 'grid' ? 1 : 2) : 0; i < rows; i++) { g.moveTo(0, i * gap); g.lineTo(w, i * gap); }
  if (bg === 'grid') for (let x = gap; x < w; x += gap) { g.moveTo(x, 0); g.lineTo(x, h); }
  g.stroke();
  g.restore();
}

const near = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
  const l = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / l)) : 0;
  return Math.hypot(px - ax - (bx - ax) * t, py - ay - (by - ay) * t);
};

/** 지우개가 지나간 자리(x, y, 반지름)에 닿은 획을 지운다. whole이면 획을 통째로, 아니면 닿은 부분만. 바뀐 것이 없으면 받은 목록 그대로 돌려준다. */
export function erase(list: readonly Stroke[], x: number, y: number, r: number, whole: boolean): readonly Stroke[] {
  let hit = false;
  const out: Stroke[] = [];
  for (const s of list) {
    const reach = r + (s.g || s.t === 'mark' || s.b ? s.w / 2 : s.w * 0.4);
    const b = boxOf(s);
    if (x < b[0] - r || x > b[2] + r || y < b[1] - r || y > b[3] + r) { out.push(s); continue; }
    if (s.x) { hit = true; continue; }
    const ways = trails(s);
    const touched = ways.some((t) => t.some(([ax, ay], i) => near(x, y, ax, ay, ...((t[i + 1] ?? t[i]) as [number, number])) <= reach))
      || !!s.n?.some((l) => near(x, y, l.x - Math.cos(l.a) * halfWide(l), l.y - Math.sin(l.a) * halfWide(l), l.x + Math.cos(l.a) * halfWide(l), l.y + Math.sin(l.a) * halfWide(l)) <= r + l.h / 2);
    if (!touched) { out.push(s); continue; }
    hit = true;
    // 일부만 지운 치수는 값이 맞지 않으므로 통째로 지운다
    if (whole || s.n) continue;
    // 도형은 점이 듬성듬성하므로 잘게 나눈 뒤 닿은 점을 뺀다
    const lines = s.g ? ways.map((t) => t.flatMap(([px, py]) => [px, py, 0.5])) : [s.p];
    for (const p of lines) {
      let part: number[] = [];
      const cut = () => {
        if (part.length >= 6) out.push({ ...s, id: uid(), g: undefined, p: part, ...(s.g ? { t: s.t } : {}) });
        part = [];
      };
      for (let i = 0; i < p.length; i += 3) {
        const n = i ? Math.max(1, Math.min(400, Math.ceil(Math.hypot(p[i] - p[i - 3], p[i + 1] - p[i - 2]) / (reach / 2)))) : 1;
        for (let k = 1; k <= n; k++) {
          const f = i ? k / n : 1;
          const q = i ? [0, 1, 2].map((j) => p[i - 3 + j] + (p[i + j] - p[i - 3 + j]) * f) : [p[0], p[1], p[2]];
          if (Math.hypot(q[0] - x, q[1] - y) <= reach) cut();
          else part.push(...q);
        }
      }
      cut();
    }
  }
  return hit ? out : list;
}

/** 저장 크기를 줄인다. 눈에 띄지 않을 만큼 가까운 점은 빼고 소수점을 자른다. */
export function tidy(p: number[], unit: number): number[] {
  const digits = Math.max(1, Math.min(6, Math.ceil(-Math.log10(unit)) + 1));
  const f = (n: number) => +n.toFixed(digits);
  const out: number[] = [];
  for (let i = 0; i < p.length; i += 3) {
    const last = out.length - 3;
    const end = i + 3 >= p.length;
    if (last >= 0 && !end && Math.hypot(p[i] - out[last], p[i + 1] - out[last + 1]) < unit * 0.7) continue;
    out.push(f(p[i]), f(p[i + 1]), +p[i + 2].toFixed(2));
  }
  return out;
}

/** 글자 인식에 넘길 줄 단위로 획을 묶는다. 세로로 겹치는 정도를 보고 위에서 아래로 정렬한다. */
export function inkLines(list: readonly Stroke[]): Stroke[][] {
  const ink = list.filter((s) => s.t === 'pen' && !s.g && !s.x && s.p.length >= 3).map((s) => {
    const b = boxOf(s);
    const r = s.w * 3;
    return { s, x0: b[0] + r, y0: b[1] + r, x1: b[2] - r, y1: b[3] - r };
  });
  if (!ink.length) return [];
  const tall = ink.map((q) => Math.max(q.y1 - q.y0, q.x1 - q.x0)).filter((n) => n > 0).sort((a, b) => a - b);
  // 글자 한 획의 흔한 크기. 이보다 훨씬 큰 획은 그림이나 도형으로 본다.
  const mid = tall[Math.floor(tall.length * 0.6)] ?? 1;
  const text = ink.filter((q) => Math.max(q.y1 - q.y0, q.x1 - q.x0) < mid * 7);
  interface L { items: typeof text; y0: number; y1: number }
  const lines: L[] = [];
  for (const q of [...text].sort((a, b) => a.s.at - b.s.at)) {
    const cy = (q.y0 + q.y1) / 2;
    let best: L | null = null;
    let gain = 0;
    for (const l of lines) {
      const h = Math.max(l.y1 - l.y0, mid);
      const over = Math.min(q.y1, l.y1) - Math.max(q.y0, l.y0);
      const c = (l.y0 + l.y1) / 2;
      const close = 1 - Math.abs(cy - c) / (h * 0.75);
      // 가로로 아주 멀면(옆 칸 메모 등) 다른 줄로 본다
      const gap = Math.max(q.x0 - Math.max(...l.items.map((i) => i.x1)), Math.min(...l.items.map((i) => i.x0)) - q.x1);
      if ((over > 0 || close > 0) && close > gain && gap < mid * 7) [best, gain] = [l, close];
    }
    if (best) {
      best.items.push(q);
      // 글자가 쌓이며 줄이 끝없이 두꺼워지지 않게 한다
      best.y0 = Math.max(Math.min(best.y0, q.y0), best.y1 - mid * 3.2);
      best.y1 = Math.min(Math.max(best.y1, q.y1), best.y0 + mid * 3.2);
    } else lines.push({ items: [q], y0: q.y0, y1: q.y1 });
  }
  return lines
    .sort((a, b) => a.y0 - b.y0 || Math.min(...a.items.map((i) => i.x0)) - Math.min(...b.items.map((i) => i.x0)))
    .map((l) => l.items.sort((a, b) => a.s.at - b.s.at).map((q) => q.s));
}

/* ---------- 이어진 종이 ---------- */
/** 획을 k배로 늘린 뒤 (dx, dy)만큼 옮긴 새 획 */
export function place(s: Stroke, k: number, dx: number, dy: number): Stroke {
  const out: Stroke = { ...s, w: s.w * k, p: s.p.map((n, i) => (i % 3 === 0 ? n * k + dx : i % 3 === 1 ? n * k + dy : n)) };
  if (s.g) {
    const { p } = s.g;
    const moved = s.g.k === 'ellipse' ? [p[0] * k + dx, p[1] * k + dy, p[2] * k, p[3]! * k, p[4]!]
      : s.g.k === 'arc' ? [p[0] * k + dx, p[1] * k + dy, p[2] * k, p[3]!, p[4]!]
      : p.map((n, i) => n * k + (i % 2 ? dy : dx));
    out.g = { ...s.g, p: moved } as Geo;
  }
  if (s.n) out.n = s.n.map((l) => ({ ...l, x: l.x * k + dx, y: l.y * k + dy, h: l.h * k }));
  if (s.x) out.x = { ...s.x, h: s.x.h * k };
  return out;
}

const spans = new WeakMap<readonly Stroke[], [number, number]>();
/** 한 쪽에서 쓰기 시작한 획들이 위아래로 닿는 데까지(쪽 좌표). 종이는 쪽이 이어져 있어 쪽 밖으로 나갈 수 있다. */
export function spanOf(list: readonly Stroke[]): [number, number] {
  let r = spans.get(list);
  if (!r) {
    r = [Infinity, -Infinity];
    for (const s of list) {
      const b = boxOf(s);
      r = [Math.min(r[0], b[1]), Math.max(r[1], b[3])];
    }
    spans.set(list, r);
  }
  return r;
}

/** 필기가 있는 마지막 쪽. 없으면 -1 */
export function lastUsed(d: InkDoc): number {
  let last = -1;
  for (const [k, list] of Object.entries(d.pages)) {
    if (!list.length) continue;
    // 굵기만큼 둔 여유는 빼고 본다
    const over = d.size ? Math.floor((spanOf(list)[1] - Math.max(...list.map((s) => s.w)) * 3) / d.size[1]) : 0;
    last = Math.max(last, +k + Math.max(0, over));
  }
  return last;
}

/** 한 쪽에 보이는 획. 종이에서는 앞뒤 쪽에서 넘어온 획도 이 쪽의 좌표로 옮겨 넣는다. */
export function inkOn(d: InkDoc, page: number): Stroke[] {
  if (!d.size) return d.pages[page] ?? [];
  const h = d.size[1];
  return Object.keys(d.pages).map(Number).sort((a, b) => a - b).flatMap((i) => {
    const list = d.pages[i];
    if (i === page) return list;
    const dy = (i - page) * h;
    const [y0, y1] = spanOf(list);
    if (y1 + dy <= 0 || y0 + dy >= h) return [];
    return list.filter((s) => { const b = boxOf(s); return b[3] + dy > 0 && b[1] + dy < h; }).map((s) => place(s, 1, 0, dy));
  });
}

/* ---------- 올가미 ---------- */
function within(poly: readonly number[][], x: number, y: number): boolean {
  let on = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) on = !on;
  }
  return on;
}
/** 둘러싼 선 안에 절반 넘게 든 획인지. 길이로 따지므로 점이 듬성듬성한 도형도 맞게 고른다. */
export function enclosed(s: Stroke, poly: readonly number[][]): boolean {
  if (poly.length < 3) return false;
  const b = boxOf(s);
  if (s.x) return within(poly, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
  let all = 0;
  let inside = 0;
  for (const t of trails(s).slice(0, 1))
    for (let i = 1; i < t.length; i++) {
      const [ax, ay] = t[i - 1];
      const [bx, by] = t[i];
      const l = Math.hypot(bx - ax, by - ay);
      const n = Math.max(1, Math.min(40, Math.ceil(l / (Math.max(b[2] - b[0], b[3] - b[1]) / 40 || 1))));
      for (let q = 0; q < n; q++) {
        const f = (q + 0.5) / n;
        all += l / n;
        if (within(poly, ax + (bx - ax) * f, ay + (by - ay) * f)) inside += l / n;
      }
    }
  return all ? inside * 2 > all : within(poly, s.p[0], s.p[1]);
}

/** 1.0의 그리기 형식 */
export interface OldDrawing {
  w: number;
  h: number;
  s: { t: 'pen' | 'mark' | 'erase'; c: string; w: number; p: number[] }[];
}
export function fromDrawing(d: OldDrawing): InkDoc {
  let list: readonly Stroke[] = [];
  d.s.forEach((s, i) => {
    if (s.t !== 'erase') list = [...list, { id: uid(), t: s.t, c: s.c, w: s.t === 'mark' ? s.w * 4 : s.w, p: s.p, at: i * 1000, ms: 500 }];
    else for (let k = 0; k < s.p.length; k += 3) list = erase(list, s.p[k], s.p[k + 1], s.w * 2.5, false);
  });
  return { v: 1, size: [d.w, d.h], bg: 'blank', n: 1, pages: { 0: list as Stroke[] } };
}
