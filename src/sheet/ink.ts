import { getStroke } from 'perfect-freehand';
import { uid } from '../core/model';
import { dimEnds, dimParts, dimStroke, type Dim } from './dims';
import { underBox, type Under } from './under';
import { colorOf, gapOf, PAPER, seen, tinted, wire, type Look, type Mode } from './look';
import { NIBS, pencil, type Nib } from './nibs';
import { isOpen, openEnds, type Open } from './opens';
import type { RoomTag } from './rooms';
import { paintPencil } from './pencil';
import { ribbon } from './ribbon';
import { head, outline, type Geo } from './shapes';
import { inView, type Stamps } from './stamps';
import { corners, frameOf, inSym, isSym, symFills, symLines, symTexts, symWide, type Sym } from './symbols';
import { isWall, onWall, wallsIn, type V } from './walls';

export interface Stroke {
  id: string;
  t: 'pen' | 'mark';
  c: string;
  /** 굵기(쪽 좌표) */
  w: number;
  /** x, y, 필압이 번갈아 들어간다. 도형이면 윤곽점이다. 새 펜(b)은 필압 자리에 굵기 비율의 절반을, 연필은 심을 눕힌 쪽(pencil.ts)을 적는다. */
  p: number[];
  /** 새 펜의 종류. 없으면 예전부터 있던 펜이다. */
  b?: Nib;
  /** 획을 그리는 방법. 2면 p를 뼈대로 삼아 펜이 지나간 자리를 그대로 따라 그린다(ribbon.ts, pencil.ts). 없으면 7.3까지의 방법이다. */
  v?: 2;
  /** 필기를 바꾼 글자. p의 첫 점이 왼쪽 위고 h는 글자 크기다. */
  x?: { s: string; h: number };
  g?: Geo;
  /** 잰 치수. 있으면 g는 잰 선이나 둘레다. */
  n?: Label[];
  /** 종이에 손으로 적은 치수. n에는 그 숫자가 들어 있다. */
  d?: Dim;
  /** 벽에 놓은 문이나 창. g는 그 모양이다. */
  o?: Open;
  /** 방 이름과 천장 높이. x에는 그것을 두 줄로 쓴 글이 들어 있다. */
  r?: RoomTag;
  /** 종이에 놓은 블록. g는 그것이 놓인 네모다. */
  y?: Sym;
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
  /** 필기로 쓰는 종이인지, 제도로 쓰는 종이인지. 없으면 그린 것을 보고 정한다(look.ts). */
  mode?: Mode;
  /** 제도할 때 밑에 깐 도면 */
  under?: Under;
  /** 제도의 출력 축척(분모). 제도로 쓴 적이 있으면 적혀 있고, 그때는 종이 1이 10 mm다. */
  per?: number;
  /** PDF의 쪽마다 실제 크기로 그린 것(over.ts) */
  plans?: Record<number, InkDoc>;
}

export const A4: [number, number] = [794, 1123];
export const emptyInk = (): InkDoc => ({ v: 1, pages: {} });
export const newPaper = (bg: Pattern = 'blank'): InkDoc => ({ v: 1, pages: {}, size: A4, bg, n: 1 });
export const inkCount = (d: InkDoc): number => Object.values(d.pages).reduce((n, s) => n + s.length, 0) + Object.values(d.plans ?? {}).reduce((n, p) => n + inkCount(p), 0);

export type Box = [number, number, number, number];
interface Shape { path: Path2D; box: Box; line: number; core?: Path2D; /** 치수의 화살촉과 점 */ solid?: Path2D }
const cache = new WeakMap<Stroke, Shape>();
/** 가장자리를 부드럽게 칠할 때 쓰는 가는 심. K는 만들 때의 배율, inset은 그때 안으로 들인 폭이다. */
const hearts = new WeakMap<Stroke, { K: number; inset: number; path: Path2D }>();
/*
 * 태블릿의 캔버스는 가장자리 농도를 네 단계로만 나누어 비스듬한 선이 톱니처럼 보인다.
 * 심을 조금 가늘게 칠하고 그 둘레에 옅은 겹을 얹어 삼성 노트의 선처럼 2px쯤에 걸쳐 옅어지게 한다.
 */
/** 심을 안으로 들이는 폭(화면 px) */
const HEART = 0.5;
/** 둘레에 얹는 겹. 원래 가장자리에서 나가는 폭(화면 px)과 진하기다. */
const VEIL = [[0.2, 0.6], [0.9, 0.2]] as const;
const boxes = new WeakMap<Stroke, Box>();

/** 치수 글 폭의 절반쯤 */
const halfWide = (l: Label) => l.s.length * l.h * 0.31;

/* ---------- 글자 ---------- */
const FONT = "'NanumSquareRound', sans-serif";
/** 줄과 줄 사이(글자 크기의 배수) */
const LEAD = 1.4;
let ruler: CanvasRenderingContext2D | null = null;
function textWide(t: string, h: number, bold = false): number {
  if (typeof document === 'undefined') return [...t].reduce((n, c) => n + (c.charCodeAt(0) > 0x2000 ? 0.92 : 0.56), 0) * h;
  ruler ??= document.createElement('canvas').getContext('2d')!;
  ruler.font = `${bold ? 700 : 400} 100px ${FONT}`;
  return (ruler.measureText(t).width * h) / 100;
}

/** 글의 줄마다 크기와 폭, 줄이 끝나는 높이. 방 이름의 둘째 줄(천장 높이)은 조금 작다. */
function textRows(s: Stroke): { t: string; h: number; wide: number; end: number }[] {
  let end = 0;
  return s.x!.s.split('\n').map((t, i) => {
    const h = s.x!.h * (s.r && i ? 0.78 : 1);
    end += h * (s.r ? 1.2 : LEAD);
    return { t, h, wide: textWide(t, h, !!s.r), end };
  });
}

/** 획이 차지하는 자리. 획은 고치지 않고 새로 만드므로 한 번만 셈한다. */
export function boxOf(s: Stroke): Box {
  let b = boxes.get(s);
  if (!b) boxes.set(s, (b = measureBox(s)));
  return b;
}
function measureBox(s: Stroke): Box {
  if (s.x) {
    const l = textRows(s);
    return [s.p[0], s.p[1], s.p[0] + Math.max(...l.map((q) => q.wide)), s.p[1] + l[l.length - 1].end];
  }
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < s.p.length; i += 3) {
    b[0] = Math.min(b[0], s.p[i]);
    b[1] = Math.min(b[1], s.p[i + 1]);
    b[2] = Math.max(b[2], s.p[i]);
    b[3] = Math.max(b[3], s.p[i + 1]);
  }
  if (s.d) {
    const e = dimEnds(s);
    for (const [x, y] of [e.a, e.b]) b.splice(0, 4, Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y));
  }
  const r = s.w * 3;
  for (const l of s.n ?? []) {
    const [c, n] = [Math.abs(Math.cos(l.a)), Math.abs(Math.sin(l.a))];
    const [hw, hh] = [halfWide(l) + l.h * 0.2, l.h * 0.6];
    const [x, y] = [hw * c + hh * n, hw * n + hh * c];
    b[0] = Math.min(b[0], l.x - x);
    b[1] = Math.min(b[1], l.y - y);
    b[2] = Math.max(b[2], l.x + x);
    b[3] = Math.max(b[3], l.y + y);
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
  if (isSym(s)) return symLines(s);
  if (s.d) return dimParts(s).lines;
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

/** 펜 획을 칠할 고리들. 서로 겹칠 수 있다. */
export const penLoops = (s: Stroke): number[][][] => (s.v === 2 ? ribbon(s.p, s.w) : [penOutline(s)]);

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
  let solid: Path2D | undefined;
  if (s.d && dimParts(s).solids.length) {
    solid = new Path2D();
    for (const o of dimParts(s).solids) {
      o.forEach(([x, y], i) => (i ? solid!.lineTo(x, y) : solid!.moveTo(x, y)));
      solid.closePath();
    }
  }
  if (isSym(s) && s.y.f) {
    solid = new Path2D();
    for (const o of symFills(s)) {
      o.forEach(([x, y], i) => (i ? solid!.lineTo(x, y) : solid!.moveTo(x, y)));
      solid.closePath();
    }
  }
  const line = isSym(s) ? symWide(s) : s.t === 'mark' || s.g ? s.w : 0;
  if (line)
    for (const t of trails(s)) {
      if (s.g || t.length < 4) t.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
      else {
        path.moveTo(t[0][0], t[0][1]);
        for (let i = 1; i + 1 < t.length; i++) path.quadraticCurveTo(t[i][0], t[i][1], (t[i][0] + t[i + 1][0]) / 2, (t[i][1] + t[i + 1][1]) / 2);
        path.lineTo(t[t.length - 1][0], t[t.length - 1][1]);
      }
    }
  else if (s.v === 2)
    for (const o of ribbon(s.p, s.w)) {
      o.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
      path.closePath();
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
  cache.set(s, (c = { path, box: boxOf(s), line, core, solid }));
  return c;
}

/** 배율 K에 맞는 심. 배율이 조금 달라진 정도면 만들어 둔 것을 쓴다. */
function heartOf(s: Stroke, K: number) {
  let c = hearts.get(s);
  if (c && c.K < K * 1.3 && K < c.K * 1.3) return c;
  c = { K, inset: HEART / K, path: new Path2D() };
  for (const o of ribbon(s.p, s.w, c.inset)) {
    o.forEach(([x, y], i) => (i ? c!.path.lineTo(x, y) : c!.path.moveTo(x, y)));
    c.path.closePath();
  }
  hearts.set(s, c);
  return c;
}

/** 선을 한 번 긋거나(심), 둘레까지 부드럽게 칠한다. line이 0이면 만년필처럼 굵기가 변하는 획이다. */
function paintSoft(g: CanvasRenderingContext2D, s: Stroke, K: number, line: number, c: string) {
  g.strokeStyle = g.fillStyle = c;
  const { path, inset } = line ? { path: shapeOf(s).path, inset: 0 } : heartOf(s, K);
  if (line) {
    g.lineWidth = Math.max(line * 0.3, line - (HEART * 2) / K);
    g.stroke(path);
  } else g.fill(path);
  for (const [out, a] of VEIL) {
    g.globalAlpha = a;
    g.lineWidth = line + (inset + out / K) * 2;
    g.stroke(path);
  }
  g.globalAlpha = 1;
}

export const MARK_ALPHA = 0.38;
/** 잰 넓이를 칠하는 정도 */
export const AREA_ALPHA = 0.13;

/** 바탕색보다 조금 비치는 테두리의 색 */
const haloOf = (back: string) => `${back}eb`;
/** 치수 글. 도면 선 위에서도 읽히게 바탕색 테두리를 두른다. */
export function paintLabel(g: CanvasRenderingContext2D, l: Label, color: string, back = '#ffffff') {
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
  g.strokeStyle = haloOf(back);
  g.strokeText(l.s, 0, 0);
  g.fillStyle = color;
  g.fillText(l.s, 0, 0);
  g.restore();
}

function paintText(g: CanvasRenderingContext2D, s: Stroke, c: string, back?: string) {
  if (s.r) return paintRoom(g, s, c, back);
  const h = s.x!.h;
  g.save();
  g.translate(s.p[0], s.p[1]);
  g.scale(h / 100, h / 100);
  g.font = `100px ${FONT}`;
  g.textBaseline = 'middle';
  g.fillStyle = c;
  s.x!.s.split('\n').forEach((t, i) => g.fillText(t, 0, (i + 0.5) * LEAD * 100));
  g.restore();
}

/** 방 이름은 줄마다 가운데를 맞추고, 선 위에서도 읽히게 바탕색 테두리를 두른다 */
function paintRoom(g: CanvasRenderingContext2D, s: Stroke, c: string, back = '#ffffff') {
  const b = boxOf(s);
  let top = 0;
  g.save();
  g.translate((b[0] + b[2]) / 2, b[1]);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.strokeStyle = haloOf(back);
  g.fillStyle = c;
  g.lineWidth = 22;
  for (const { t, h, end } of textRows(s)) {
    g.save();
    g.translate(0, (top + end) / 2);
    g.scale(h / 100, h / 100);
    g.font = `700 100px ${FONT}`;
    g.strokeText(t, 0, 0);
    g.fillText(t, 0, 0);
    g.restore();
    top = end;
  }
  g.restore();
}

/** 블록에 든 글 */
function paintNotes(g: CanvasRenderingContext2D, s: Stroke, c: string) {
  if (!isSym(s) || !s.y.t) return;
  for (const t of symTexts(s)) {
    g.save();
    g.translate(t.x, t.y);
    g.rotate(t.a);
    g.scale(t.h / 100, t.h / 100);
    g.font = `100px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = c;
    g.fillText(t.s, 0, 0);
    g.restore();
  }
}

/** 문이나 창이 놓인 자리의 벽을 덮는다. 벽은 자르지 않으므로 문을 옮기면 그대로 돌아온다. */
function paintGap(g: CanvasRenderingContext2D, s: Stroke & { o: Open }, wide: number, back: string) {
  const { a, b } = openEnds(s);
  g.save();
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.lineCap = 'butt';
  g.beginPath();
  g.moveTo(...a);
  g.lineTo(...b);
  g.lineWidth = wide;
  g.strokeStyle = back;
  g.stroke();
  g.restore();
}
export const gapWide = (o: Open) => o.w + 1.5;

/** 문과 창은 벽을 덮으므로 다른 획을 모두 그린 다음에 그린다. 나중에 그은 벽이 문을 가리지 않는다. */
export const byLayer = (list: readonly Stroke[]): readonly Stroke[] => (list.some(isOpen) ? [...list.filter((s) => !isOpen(s)), ...list.filter(isOpen)] : list);

export interface Paint {
  /** 쓰는 중인 획 */
  live?: boolean;
  /** 그리지 않을 획 */
  skip?: ReadonlySet<string>;
  /** 펜의 가장자리를 부드럽게 칠한다 */
  soft?: boolean;
  /** 옮기는 중이라 연필을 한 겹으로 칠한다 */
  quick?: boolean;
  /** 제도로 쓰는 종이의 색과 굵기 */
  look?: Look;
  /** 이미 그 크기의 모습(look.ts의 seen)으로 바꾼 획들이다 */
  ready?: boolean;
  /** 멀리서 보아도 숨기지 않을 치수 */
  keep?: string | null;
  /** 같은 블록이 많을 때 한 번만 그려 두고 찍을 도장들 */
  stamps?: Stamps;
  /** 치수의 글자 둘레를 비울 바탕의 색 */
  back?: string;
}
/** 쪽 좌표로 맞춰 둔 캔버스에 획을 그린다. view 밖의 획은 건너뛴다. */
export function paintInk(g: CanvasRenderingContext2D, list: readonly Stroke[], view?: Box, { live = false, skip, soft = false, quick = false, look, ready, keep, stamps, back = look ? PAPER[look.tone] : '#ffffff' }: Paint = {}) {
  g.save();
  const K = g.getTransform().a;
  const inked = stamps && look ? stamps.ready(list.filter(isSym).filter((s) => !skip?.has(s.id) && inView(boxOf(s), view)), K, look, soft, (to, s) => paintInk(to, [s], undefined, { soft, look })) : null;
  g.lineCap = g.lineJoin = 'round';
  for (const own of byLayer(list)) {
    if (skip?.has(own.id)) continue;
    const stamp = inked?.get(own);
    if (stamp) {
      stamps!.press(g, own, stamp);
      continue;
    }
    const s = look && !ready ? seen(own, look, keep) : own;
    if (!s || !inView(boxOf(s), view)) continue;
    const c = look ? colorOf(s, look.tone) : s.c;
    if (s.x) {
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      paintText(g, s, c, back);
      continue;
    }
    if (isOpen(s)) paintGap(g, s, look ? gapOf(s.o, look) : gapWide(s.o), back);
    /** 제도에서는 반듯한 선을 늘 같은 굵기로 보인다. 연필로 그어도 마찬가지다. */
    const thin = look && s.g && s.t === 'pen' ? wire(s, look) : 0;
    if (!thin && s.b === 'pencil' && s.v === 2 && s.t === 'pen') {
      paintPencil(g, tinted(s, c), K, { trails: s.g ? trails(s) : undefined, quick });
      for (const l of s.n ?? []) paintLabel(g, l, c, back);
      continue;
    }
    const wide = thin || (isSym(s) ? symWide(s) : s.w);
    // 1.5px보다 가늘게 보이는 획은 겹을 얹으면 뭉개지므로 그냥 칠한다
    if (soft && s.t === 'pen' && (thin || s.b !== 'pencil') && (s.g ? !s.n : s.v === 2) && wide * K >= 1.5) {
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      const { line, solid } = s.g ? shapeOf(s, live) : { line: 0, solid: undefined };
      paintSoft(g, s, K, line && wide, c);
      // 치수의 화살촉과 점, 블록의 칠한 자리와 글자
      if (solid) g.fill(solid);
      paintNotes(g, s, c);
      continue;
    }
    const { path, line, core, solid } = shapeOf(s, live);
    const mark = s.t === 'mark';
    g.globalAlpha = mark ? MARK_ALPHA : 1;
    // 어두운 바탕에서는 곱하면 보이지 않으므로 밝힌다
    g.globalCompositeOperation = !mark ? 'source-over' : look?.tone === 'dark' ? 'screen' : 'multiply';
    const fill = s.b === 'pencil' && !thin ? pencil(g, c, grainOf(s)) : c;
    if (line) {
      g.lineWidth = thin || line;
      g.strokeStyle = fill;
      if (s.n && s.g?.k === 'poly' && s.g.closed) {
        g.globalAlpha = AREA_ALPHA;
        g.fillStyle = c;
        g.fill(path);
        g.globalAlpha = 1;
      }
      g.stroke(path);
      if (solid) {
        g.fillStyle = c;
        g.fill(solid);
      }
    } else {
      g.fillStyle = fill;
      g.fill(path);
      if (core) g.fill(core);
    }
    for (const l of s.n ?? []) paintLabel(g, l, c, back);
    paintNotes(g, s, c);
  }
  g.restore();
}

/** 연필 결의 크기. 확대한 도면에 쓴 아주 가는 획에서는 결도 함께 작아진다. */
const grainOf = (s: Stroke) => Math.min(0.5, s.w * 0.22);

/** 종이 무늬. 쪽이 이어져도 끊기지 않게 간격을 쪽 높이에 맞춘다. 첫 쪽(first)의 줄은 위를 조금 비운다. 옆으로 넓힌 종이는 x0에서 x1까지 그린다. */
export function paintPattern(g: CanvasRenderingContext2D, bg: Pattern, w: number, h: number, first = true, x0 = 0, x1 = w) {
  if (bg === 'blank') return;
  const rough = bg === 'grid' ? 26 : 34;
  const rows = Math.max(1, Math.round(h / rough));
  const gap = h / rows;
  g.save();
  g.strokeStyle = '#d5dde4';
  g.lineWidth = 0.8;
  g.beginPath();
  for (let i = first ? (bg === 'grid' ? 1 : 2) : 0; i < rows; i++) { g.moveTo(x0, i * gap); g.lineTo(x1, i * gap); }
  if (bg === 'grid') for (let i = Math.floor(x0 / gap) + 1; i * gap < x1; i++) { g.moveTo(i * gap, 0); g.lineTo(i * gap, h); }
  g.stroke();
  g.restore();
}

const near = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
  const l = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / l)) : 0;
  return Math.hypot(px - ax - (bx - ax) * t, py - ay - (by - ay) * t);
};

/** 문이나 창에 덮여 보이지 않는 벽 */
export interface Gap { a: V; b: V }
/** 지우개에 닿은 벽이 모두 문이나 창에 덮인 자리인지 */
function hidden(s: Stroke, p: V, reach: number, gaps: readonly Gap[]): boolean {
  if (!gaps.length || !isWall(s)) return false;
  return wallsIn([s], 0).every((w) => {
    const { at, d } = onWall(p, w);
    return d > reach || gaps.some((q) => { const o = onWall(at, q); return o.d < 1.5; });
  });
}

/**
 * 지우개가 지나간 자리(x, y, 반지름)에 닿은 획을 지운다. whole이면 획을 통째로, 아니면 닿은 부분만. 바뀐 것이 없으면 받은 목록 그대로 돌려준다.
 * @param gaps 문과 창이 놓인 자리. 문을 지우다가 그 아래의 벽까지 지우지 않는다.
 * @param as 화면에 보이는 모습. 치수와 방 이름은 배율에 따라 크기가 달라지므로 보이는 대로 지운다. 숨은 것은 지우지 않는다.
 */
export function erase(list: readonly Stroke[], x: number, y: number, r: number, whole: boolean, gaps: readonly Gap[] = [], as?: (s: Stroke) => Stroke | null): readonly Stroke[] {
  let hit = false;
  const out: Stroke[] = [];
  for (const own of list) {
    const s = as && (own.d || own.r) ? as(own) : own;
    if (!s) { out.push(own); continue; }
    const reach = r + (s.g || s.t === 'mark' || s.b ? s.w / 2 : s.w * 0.4);
    const b = boxOf(s);
    if (x < b[0] - r || x > b[2] + r || y < b[1] - r || y > b[3] + r) { out.push(own); continue; }
    if (s.x) { hit = true; continue; }
    const ways = trails(s);
    const touched = ways.some((t) => t.some(([ax, ay], i) => near(x, y, ax, ay, ...((t[i + 1] ?? t[i]) as [number, number])) <= reach))
      || (isOpen(s) && onWall([x, y], openEnds(s)).d <= reach)
      || (isSym(s) && !!(s.y.f || s.y.t) && inSym(frameOf(s), [x, y], r))
      || !!s.n?.some((l) => near(x, y, l.x - Math.cos(l.a) * halfWide(l), l.y - Math.sin(l.a) * halfWide(l), l.x + Math.cos(l.a) * halfWide(l), l.y + Math.sin(l.a) * halfWide(l)) <= r + l.h / 2);
    if (!touched || hidden(s, [x, y], reach, gaps)) { out.push(own); continue; }
    hit = true;
    // 일부만 지운 치수는 값이 맞지 않으므로 통째로 지운다. 문과 창, 블록도 반만 남기지 않는다.
    if (whole || s.n || isOpen(s) || isSym(s)) continue;
    // 반듯한 선은 닿은 데만 끊고 남은 쪽은 반듯한 선으로 둔다. 벽에 문 자리를 낼 때 쓴다.
    if (s.t === 'pen' && (s.g?.k === 'line' || s.g?.k === 'poly')) {
      out.push(...cutLine(s, x, y, reach));
      continue;
    }
    // 도형은 점이 듬성듬성하므로 잘게 나눈 뒤 닿은 점을 뺀다
    // 연필이 적어 둔 심의 방향은 사이 값을 낼 수 없다
    const hold = s.b === 'pencil' && s.v === 2;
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
          const q = i ? [0, 1, 2].map((j) => (j === 2 && hold ? p[i + 2] : p[i - 3 + j] + (p[i + j] - p[i - 3 + j]) * f)) : [p[0], p[1], p[2]];
          if (Math.hypot(q[0] - x, q[1] - y) <= reach) cut();
          else part.push(...q);
        }
      }
      cut();
    }
  }
  return hit ? out : list;
}

/** 짚은 자리에 있는 획. 겹쳤으면 위에 있는 것 */
export function hitStroke(list: readonly Stroke[], x: number, y: number, r: number): Stroke | null {
  for (let i = list.length - 1; i >= 0; i--) {
    const s = list[i];
    const b = boxOf(s);
    if (x < b[0] - r || x > b[2] + r || y < b[1] - r || y > b[3] + r) continue;
    if (s.x || (isSym(s) ? inSym(frameOf(s), [x, y], r) : false) || trails(s).some((t) => t.some(([ax, ay], k) => near(x, y, ax, ay, ...((t[k + 1] ?? t[k]) as [number, number])) <= r + s.w / 2))) return s;
  }
  return null;
}

/** 꺾인 선에서 원 안에 든 부분을 잘라 낸 나머지 */
function cutLine(s: Stroke, x: number, y: number, r: number): Stroke[] {
  const v = outline(s.g!);
  const parts: number[][][] = [];
  let now: number[][] = [];
  const end = () => { if (now.length > 1) parts.push(now); now = []; };
  const out = ([a, b]: number[]) => Math.hypot(a - x, b - y) > r;
  for (let i = 0; i < v.length; i++) {
    if (i) {
      const [[ax, ay], [bx, by]] = [v[i - 1], v[i]];
      const [dx, dy] = [bx - ax, by - ay];
      const l = dx * dx + dy * dy;
      const m = ((x - ax) * dx + (y - ay) * dy) / l;
      const q = m * m - ((ax - x) ** 2 + (ay - y) ** 2 - r * r) / l;
      if (l && q > 0) {
        const [t0, t1] = [m - Math.sqrt(q), m + Math.sqrt(q)];
        if (t0 > 0 && t0 < 1) { now.push([ax + dx * t0, ay + dy * t0]); end(); }
        if (t1 > 0 && t1 < 1) now = [[ax + dx * t1, ay + dy * t1]];
      }
    }
    if (out(v[i])) now.push([...v[i]]);
    else end();
  }
  end();
  // 닫힌 방은 시작한 모서리가 끊긴 자리가 아니면 처음과 끝을 잇는다
  if (s.g!.k === 'poly' && s.g!.closed && parts.length && out(v[0])) {
    if (parts.length > 1) parts[0] = [...parts.pop()!, ...parts[0].slice(1)];
    const [first] = parts;
    if (parts.length === 1 && Math.hypot(first[0][0] - first[first.length - 1][0], first[0][1] - first[first.length - 1][1]) < 1e-9) return [s];
  }
  return parts.filter((p) => p.reduce((n, q, i) => (i ? n + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0) > s.w)
    .map((p): Stroke => ({ ...s, id: uid(), g: p.length === 2 ? { k: 'line', p: [...p[0], ...p[1]] as [number, number, number, number] } : { k: 'poly', p: p.flat(), closed: false }, p: p.flatMap(([a, b]) => [a, b, 0.5]) }));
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

interface Mark { s: Stroke; x0: number; y0: number; x1: number; y1: number }
type Run = Mark[];
const least = (l: readonly Mark[], k: 'x0' | 'y0') => l.reduce((n, q) => Math.min(n, q[k]), Infinity);
const most = (l: readonly Mark[], k: 'x1' | 'y1') => l.reduce((n, q) => Math.max(n, q[k]), -Infinity);
const middle = (l: number[], at = 0.5) => [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) * at)];

/**
 * 쓴 순서대로 이어 가다가 줄이 바뀐 데서 끊는다. 받침은 줄 아래쪽에 있지만 바로 앞에 쓴 글자 밑이므로 끊지 않는다.
 * @param unit 흔한 획의 크기
 * @param high 글자의 높이. 모르면 0
 */
function runsOf(ink: readonly Mark[], unit: number, high: number): Run[] {
  const runs: Run[] = [];
  for (const q of ink) {
    const run = runs[runs.length - 1];
    if (run) {
      const reach = Math.max(high, unit * 2);
      // 기울여 쓴 줄도 있으므로 가까이 있는 획들과 견준다
      const near = run.filter((m) => m.x0 < q.x1 + reach && m.x1 > q.x0 - reach);
      const by = near.length ? near : run.slice(-6);
      const [top, end] = [least(by, 'y0'), most(by, 'y1')];
      const mid = (q.y0 + q.y1) / 2;
      const last = run[run.length - 1];
      const back = last.x1 - q.x1 > Math.max(high * 1.3, unit * 3);
      const tall = Math.max(high, unit * 1.2);
      const under = high ? q.y0 > top + tall * 1.05 || mid > top + tall * 1.25 : q.y0 > end + unit * 0.4;
      const over = q.y1 < end - tall * 1.05 || mid < end - tall * 1.25;
      const away = q.x0 - most(run, 'x1') > unit * 7 || least(run, 'x0') - q.x1 > unit * 7;
      if (!away && !under && !over && !(back && mid > (top + end) / 2 + tall * 0.35 && q.y0 > top + tall * 0.55)) {
        run.push(q);
        continue;
      }
    }
    runs.push([q]);
  }
  return runs;
}

/** 글자 인식에 넘길 줄 단위로 획을 묶는다. 위에서 아래로 정렬한다. */
export function inkLines(list: readonly Stroke[]): Stroke[][] {
  const all: Mark[] = list.filter((s) => s.t === 'pen' && !s.g && !s.x && s.p.length >= 3).map((s) => {
    const b = boxOf(s);
    const r = s.w * 3;
    return { s, x0: b[0] + r, y0: b[1] + r, x1: b[2] - r, y1: b[3] - r };
  });
  if (!all.length) return [];
  const size = (q: Mark) => Math.max(q.y1 - q.y0, q.x1 - q.x0);
  const sizes = all.map(size).filter((n) => n > 0);
  const unit = sizes.length ? middle(sizes, 0.6) : 1;
  // 흔한 획보다 훨씬 큰 획은 그림이나 도형으로 본다
  const ink = all.filter((q) => size(q) < unit * 7).sort((a, b) => a.s.at - b.s.at);
  if (!ink.length) return [];
  // 대강 끊어 글자의 높이를 어림한 다음 그 높이로 다시 끊는다. 획마다 위아래로 나란한 획들의 높이를 재면 한 글자의 높이가 된다.
  const tall = runsOf(ink, unit, 0).flatMap((r) => r.map((q) => {
    const col = r.filter((m) => m.x0 < q.x1 + unit * 0.2 && m.x1 > q.x0 - unit * 0.2);
    return most(col, 'y1') - least(col, 'y0');
  }));
  const high = Math.min(unit * 3, Math.max(unit, middle(tall)));
  const lines: Run[] = [];
  for (const run of runsOf(ink, unit, high).sort((a, b) => b.length - a.length)) {
    // 나중에 덧쓴 것은 나란히 있는 줄에 넣는다
    const [x0, x1, y0, y1] = [least(run, 'x0'), most(run, 'x1'), least(run, 'y0'), most(run, 'y1')];
    let best: Run | null = null;
    let gain = 0.45;
    for (const l of lines) {
      if (x0 - most(l, 'x1') > unit * 7 || least(l, 'x0') - x1 > unit * 7) continue;
      const by = l.filter((m) => m.x0 < x1 + high * 1.5 && m.x1 > x0 - high * 1.5);
      const near = by.length ? by : l;
      const [t, e] = [least(near, 'y0'), most(near, 'y1')];
      const share = (Math.min(y1, e) - Math.max(y0, t)) / Math.max(1e-6, Math.min(y1 - y0, e - t));
      // 납작한 획은 겹치는 길이로 견줄 수 없다
      const inside = y1 - y0 < high * 0.25 ? (y0 + y1) / 2 > t - high * 0.15 && (y0 + y1) / 2 < Math.max(e, t + high) + high * 0.1 : share > gain;
      if (inside) [best, gain] = [l, Math.max(gain, Math.min(1, share))];
    }
    if (best) best.push(...run);
    else lines.push([...run]);
  }
  return lines
    .map((l) => ({ l, y: middle(l.map((q) => (q.y0 + q.y1) / 2)), x: least(l, 'x0') }))
    .sort((a, b) => (Math.abs(a.y - b.y) < high * 0.4 ? a.x - b.x : a.y - b.y))
    .map(({ l }) => l.sort((a, b) => a.s.at - b.s.at).map((q) => q.s));
}

/* ---------- 이어진 종이 ---------- */
/** 획을 k배로 늘린 뒤 (dx, dy)만큼 옮긴 새 획 */
export function place(s: Stroke, k: number, dx: number, dy: number): Stroke {
  if (s.d) {
    // 치수선은 늘려도 글자와 벽까지의 거리가 그대로다
    const { a, b } = dimEnds(s);
    return dimStroke([a[0] * k + dx, a[1] * k + dy], [b[0] * k + dx, b[1] * k + dy], s.d, s.n![0].h, { id: s.id, c: s.c, w: s.w, at: s.at });
  }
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
  if (s.o) out.o = { ...s.o, w: s.o.w * k };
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
  const b = d.size && underBox(d.under);
  return b ? Math.max(last, Math.floor((b[3] - 1) / d.size![1])) : last;
}

/** 종이의 모든 획을 첫 쪽의 좌표로 */
export const wholeOf = (d: InkDoc): Stroke[] => Object.keys(d.pages).map(Number).sort((a, b) => a - b).flatMap((i) => (i ? d.pages[i].map((q) => place(q, 1, 0, i * d.size![1])) : d.pages[i]));

/** 획들이 실제로 차지하는 자리. 종이는 첫 쪽의 좌표로 잰다. 없으면 null. look을 주면 그 모습의 치수와 글자까지 담는다. */
export function inkBounds(d: InkDoc, look?: Look): Box | null {
  let r: Box | null = d.size ? underBox(d.under) : null;
  for (const [k, list] of Object.entries(d.pages))
    for (const own of list) {
      const s = look ? seen(own, look) ?? own : own;
      const [x0, y0, x1, y1] = boxOf(s);
      const [m, dy] = [s.x ? 0 : s.w * 2.5, d.size ? +k * d.size[1] : 0];
      const b: Box = [x0 + m, y0 + m + dy, x1 - m, y1 - m + dy];
      r = r ? [Math.min(r[0], b[0]), Math.min(r[1], b[1]), Math.max(r[2], b[2]), Math.max(r[3], b[3])] : b;
    }
  return r;
}
/** 종이가 차지하는 왼쪽, 위, 오른쪽 끝. A4 폭을 넘겨 쓰면 그만큼 넓어진다. 아래로는 끝이 없다. */
export function roomOf(d: InkDoc): [number, number, number] {
  const w = d.size?.[0] ?? A4[0];
  const b = inkBounds(d);
  if (!b) return [0, 0, w];
  // 조금 넘을 때마다 넓어지면 어수선하므로 넉넉히 한 번에 넓힌다
  const [step, spare] = [w / 6, 24];
  const over = (n: number) => (n > 1 ? Math.ceil((n + spare) / step) * step : 0);
  return [0 - over(-b[0]), 0 - over(-b[1]), w + over(b[2] - w)];
}
/** 그림으로 만들 때 한 쪽이 차지하는 자리. 넓힌 종이는 넓힌 데까지 담는다. */
export function pageBox(d: InkDoc, page: number, w: number, h: number): Box {
  if (!d.size) return [0, 0, w, h];
  const [x0, y0, x1] = roomOf(d);
  return [x0, page ? 0 : y0, x1, h];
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
    if ((page && y1 + dy <= 0) || y0 + dy >= h) return [];
    return list.filter((s) => { const b = boxOf(s); return (!page || b[3] + dy > 0) && b[1] + dy < h; }).map((s) => place(s, 1, 0, dy));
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
  for (const t of isSym(s) ? [[...corners(frameOf(s)), corners(frameOf(s))[0]]] : trails(s).slice(0, 1))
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
