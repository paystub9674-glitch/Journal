import type { Stroke } from './ink';

/*
 * 연필(ink.ts의 v: 2). 삼성 노트의 연필로 그은 선을 재서 같은 모양이 나오게 새로 만들었다.
 * 심이 지나간 만큼 종이의 결에 흑연이 쌓이고, 진하기는 1 - exp(-쌓인 양 × 결)이다. 그래서 겹쳐 그을수록 진해지며 빈틈이 메워진다.
 * 힘과 빠르기는 보지 않는다. 펜을 많이 눕히면 심의 옆면이 닿아 넓고 옅어진다.
 */

/* ---------- 심 ---------- */
/** 이보다 많이 눕히면(라디안) 심의 옆면으로 칠하고, 이보다 세우면 돌아온다. 경계에서 오락가락하지 않게 둘을 떼어 둔다. */
const [LIE, STAND] = [0.775, 0.75];
/** 쓰는 도중에 눕히거나 세우면 이만큼 이어져야 바뀐다(ms). 글씨를 쓰다가 잠깐 기운 것으로는 바뀌지 않는다. */
const [LAY, RISE] = [300, 40];
/** 옆면이 향하는 쪽이 펜을 따라 도는 데 걸리는 시간(ms) */
const SWING = 90;

/** 세운 심으로 썼다는 표시. 획의 셋째 값(p)에 적는다. */
export const UPRIGHT = 0.5;
const [FLAT, SPAN] = [0.52, 0.46];
const TAU = Math.PI * 2;
/** 눕힌 심이 뻗은 쪽(라디안)을 셋째 값으로, 셋째 값을 뻗은 쪽으로 바꾼다. 세운 심이면 null */
export const flatCode = (way: number) => FLAT + SPAN * ((((way / TAU) % 1) + 1) % 1);
export const wayOf = (r: number) => (r > (UPRIGHT + FLAT) / 2 ? ((r - FLAT) / SPAN) * TAU : null);

/** 쓰는 동안 심을 세웠는지 눕혔는지 정한다 */
export class Lead {
  private lying: boolean | null = null;
  private since = 0;
  private t = 0;
  private dir = [0, 0];
  /** @returns 획의 셋째 값 */
  next(t: number, tilt?: number, way = Math.PI / 4): number {
    const lie = tilt !== undefined && tilt > (this.lying ? STAND : LIE);
    if (this.lying === null) {
      this.lying = lie;
      this.dir = [Math.cos(way), Math.sin(way)];
      this.since = t;
    } else if (lie === this.lying) this.since = t;
    else if (t - this.since >= (lie ? LAY : RISE)) this.lying = lie;
    const f = 1 - Math.exp(-Math.max(0, t - this.t) / SWING);
    this.dir = [this.dir[0] + (Math.cos(way) - this.dir[0]) * f, this.dir[1] + (Math.sin(way) - this.dir[1]) * f];
    this.t = t;
    return this.lying ? flatCode(Math.atan2(this.dir[1], this.dir[0])) : UPRIGHT;
  }
}

/** 심을 이루는 겹 하나. d는 지름, at은 심 끝에서 몸통 쪽으로 벗어난 거리, trim은 획의 양 끝에서 줄이는 길이(모두 심 크기의 배수), k는 지나갈 때 쌓이는 양 */
interface Lay { d: number; at: number; k: number; trim?: number }
/** 세운 심의 지름과 눕힌 심의 길이(굵기의 배수) */
const [WIDE, LONG] = [1.384, 2.43];
/** 심 끝 쪽이 조금 더 진하다. 획의 양 끝은 심이 반만 지나가 옅으므로 가장 진한 겹을 짧게 긋는다. */
const POINT: readonly Lay[] = [{ d: 1, at: 0, k: 0.4 }, { d: 0.8, at: -0.06, k: 0.82 }, { d: 0.55, at: -0.16, k: 2, trim: 0.42 }];
/** 끝은 진하고 몸통 쪽으로 갈수록 옅다 */
const SIDE: readonly Lay[] = [1.5, 0.66, 0.5, 0.4, 0.29, 0.17].map((k, i) => ({ d: 0.286, at: (i - 2.5) / 7, k }));
/** 세운 심의 진한 쪽은 크게 티 나지 않으므로 오른손으로 쥔 펜으로 본다 */
const HELD = Math.PI / 4;

/* ---------- 획 나누기 ---------- */
/** 한 번에 칠할 구간. 구간끼리는 겹쳐 칠해져 진해진다. */
export interface Sweep {
  flat: boolean;
  /** x, y와 심이 뻗은 쪽 */
  pts: [number, number, number][];
  /** 첫 점이 p의 몇 번째 점인지 */
  from: number;
}
/** 구간 안에서 나아가는 방향이 이보다 많이 달라지면 되돌아온 것으로 보고 나눈다 */
const BACK = (150 * Math.PI) / 180;

/** 획을 되돌아오는 데와 심을 눕히거나 세운 데서 나눈다 */
export function sweeps(p: readonly number[], first = 0): Sweep[] {
  const out: Sweep[] = [];
  let run: Sweep | undefined;
  let head: number | null = null;
  let [turn, lo, hi] = [0, 0, 0];
  const open = (i: number, flat: boolean, way: number): Sweep => {
    [turn, lo, hi] = [0, 0, 0];
    const r: Sweep = { flat, pts: [[p[i * 3], p[i * 3 + 1], way]], from: i };
    out.push(r);
    return r;
  };
  for (let i = first; i * 3 < p.length; i++) {
    const [x, y] = [p[i * 3], p[i * 3 + 1]];
    const way = wayOf(p[i * 3 + 2]);
    if (!run) {
      run = open(i, way !== null, way ?? 0);
      continue;
    }
    const was = run.pts[run.pts.length - 1];
    if ((way !== null) !== run.flat) run = open(i - 1, way !== null, way ?? 0);
    const [dx, dy] = [x - was[0], y - was[1]];
    if (dx || dy) {
      const a = Math.atan2(dy, dx);
      if (head !== null) turn += Math.atan2(Math.sin(a - head), Math.cos(a - head));
      head = a;
      [lo, hi] = [Math.min(lo, turn), Math.max(hi, turn)];
      if (hi - lo > BACK) run = open(i - 1, way !== null, way ?? 0);
    }
    run.pts.push([x, y, way ?? 0]);
  }
  return out;
}

/** 이웃한 점의 가운데를 지나는 매끄러운 선 */
function trace(pts: readonly [number, number][]): Path2D {
  const path = new Path2D();
  path.moveTo(...pts[0]);
  for (let i = 1; i + 1 < pts.length; i++) path.quadraticCurveTo(...pts[i], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
  const [x, y] = pts[pts.length - 1];
  // 점 하나만 찍어도 둥근 자국이 남는다
  path.lineTo(pts.length > 1 ? x : x + 1e-3, y);
  return path;
}
/** 적을 때 잘린 방향을 앞뒤로 고르게 편다 */
function even(pts: Sweep['pts']): [number, number][] {
  const u = pts.map(([, , a]) => [Math.cos(a), Math.sin(a)]);
  return u.map((_, i) => {
    let [c, s] = [0, 0];
    for (let k = Math.max(0, i - 6); k <= Math.min(u.length - 1, i + 6); k++) [c, s] = [c + u[k][0], s + u[k][1]];
    const l = Math.hypot(c, s) || 1;
    return [c / l, s / l];
  });
}
/** 선의 앞과 뒤를 줄인다. 짧은 선은 가운데 절반을 남긴다. */
export function clip(pts: readonly [number, number][], head: number, tail: number): [number, number][] {
  const long = pts.reduce((n, q, i) => (i ? n + Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) : 0), 0);
  const cut = (l: readonly [number, number][], by: number): [number, number][] => {
    let left = Math.min(by, long / 4);
    for (let i = 1; i < l.length; i++) {
      const [a, b] = [l[i - 1], l[i]];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d > left) return [[a[0] + ((b[0] - a[0]) * left) / d, a[1] + ((b[1] - a[1]) * left) / d], ...l.slice(i)];
      left -= d;
    }
    return [...l];
  };
  return cut(cut(pts, head).reverse(), tail).reverse();
}
/** 겹마다 그을 선. 눕힌 심은 맨 뒤에 한 겹으로 칠할 때 쓸 가운데 선을 더 둔다. ends는 획의 처음과 끝인지다. */
function linesOf(r: Sweep, w: number, ends: readonly [boolean, boolean]): Path2D[] {
  const u = r.flat ? even(r.pts) : null;
  const shift = (by: number) => r.pts.map(([x, y], i): [number, number] => [x + (u ? u[i][0] : Math.cos(HELD)) * by, y + (u ? u[i][1] : Math.sin(HELD)) * by]);
  if (u) return [...SIDE.map((l) => trace(shift(l.at * LONG * w))), trace(shift(0))];
  return POINT.map((l) => {
    const cut = (l.trim ?? 0) * WIDE * w;
    return trace(cut ? clip(shift(l.at * WIDE * w), ends[0] ? cut : 0, ends[1] ? cut : 0) : shift(l.at * WIDE * w));
  });
}

/* ---------- 종이의 결 ---------- */
const TILE = 128;
/** 결 한 칸의 크기(쪽 좌표). 굵기가 달라도 결은 같다. 확대한 도면에 쓴 아주 가는 획에서만 함께 작아진다. */
const cell = (w: number) => Math.min(0.313, w * 0.21);
let paper: Float32Array | null = null;
/** 네 칸에 걸친 옅은 얼룩의 세기 */
const BLOT = 0.4;
/** 칸마다 흑연이 묻는 정도. 평균은 1쯤이고 언제나 같은 무늬가 나온다. */
function grain(): Float32Array {
  if (paper) return paper;
  let seed = 90210;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const n = TILE / 4;
  const wide = Float32Array.from({ length: n * n }, () => (rnd() * 2 - 1) * BLOT);
  const at = (x: number, y: number) => wide[(y % n) * n + (x % n)];
  return (paper = Float32Array.from({ length: TILE * TILE }, (_, i) => {
    const [x, y] = [(i % TILE) / 4, Math.floor(i / TILE) / 4];
    const [a, b] = [Math.floor(x), Math.floor(y)];
    const [f, g] = [x - a, y - b];
    const blot = (at(a, b) * (1 - f) + at(a + 1, b) * f) * (1 - g) + (at(a, b + 1) * (1 - f) + at(a + 1, b + 1) * f) * g;
    return ((0.05 + rnd()) / 0.55) * (1 + blot);
  }));
}
/** 양 k가 쌓였을 때의 진하기(0~255). 작게 볼 때는 2^far 칸씩 평균을 낸다. */
export function shade(k: number, far = 0): { n: number; a: Uint8ClampedArray } {
  const t = grain();
  const step = 2 ** far;
  const n = TILE / step;
  const a = new Uint8ClampedArray(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let sum = 0;
      for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) sum += 1 - Math.exp(-k * t[(y * step + j) * TILE + x * step + i]);
      a[y * n + x] = (sum / step / step) * 255;
    }
  return { n, a };
}
const inks = new Map<string, CanvasPattern>();
function inkOf(g: CanvasRenderingContext2D, color: string, k: number, far: number): CanvasPattern | null {
  const key = `${color} ${k} ${far}`;
  const had = inks.get(key);
  if (had) return had;
  const { n, a } = shade(k, far);
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const t = c.getContext('2d')!;
  const d = t.createImageData(n, n);
  const rgb = parseInt(color.slice(1), 16);
  a.forEach((v, i) => d.data.set([(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255, v], i * 4));
  t.putImageData(d, 0, 0);
  const made = g.createPattern(c, 'repeat');
  if (!made) return null;
  if (far) made.setTransform(new DOMMatrix([2 ** far, 0, 0, 2 ** far, 0, 0]));
  if (inks.size > 150) inks.clear();
  inks.set(key, made);
  return made;
}

/* ---------- 칠하기 ---------- */
/** 결의 칸을 단위로 삼고 획의 첫 점을 (0, 0)으로 둔 선들. 그래야 획마다 결을 옮겨 맞추지 않아도 된다. */
interface Drawn { flat: boolean; lines: Path2D[] }
const cache = new WeakMap<Stroke, Drawn[]>();
/** 겹을 나누지 않고 한 번에 칠할 때의 심 */
const [POINT_ONE, SIDE_ONE]: Lay[] = [{ d: 0.86, at: 0, k: 2.6 }, { d: 0.82, at: 0, k: 1.1 }];
/** 이보다 가늘게 보이면(화면 화소) 겹이 보이지 않는다 */
const THIN = 2;

/** @param whole 획의 처음과 끝이 들어 있는지 */
function drawn(l: readonly Sweep[], s: Stroke, whole: readonly [boolean, boolean] = [true, true]): Drawn[] {
  const size = cell(s.w);
  const [ox, oy] = s.p;
  return l.map((r, i) => {
    const pts = r.pts.map(([x, y, a]): [number, number, number] => [(x - ox) / size, (y - oy) / size, a]);
    return { flat: r.flat, lines: linesOf({ ...r, pts }, s.w / size, [whole[0] && !i, whole[1] && i === l.length - 1]) };
  });
}
/** 도형의 꺾인 선 */
function corners(t: readonly number[][], s: Stroke): Path2D {
  const size = cell(s.w);
  const path = new Path2D();
  t.forEach(([x, y], i) => path[i ? 'lineTo' : 'moveTo']((x - s.p[0]) / size, (y - s.p[1]) / size));
  return path;
}

/** @param K 쪽 좌표 1이 화면에서 차지하는 화소 */
function lay(g: CanvasRenderingContext2D, list: readonly Drawn[], s: Stroke, K: number, quick = false) {
  const size = cell(s.w);
  const far = Math.min(4, Math.max(0, Math.round(Math.log2(0.75 / (size * K)))));
  const one = quick || s.w * WIDE * K < THIN;
  g.save();
  g.lineCap = g.lineJoin = 'round';
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.translate(s.p[0], s.p[1]);
  g.scale(size, size);
  for (const { flat, lines } of list) {
    const d = ((flat ? LONG : WIDE) * s.w) / size;
    const put = (l: Lay, line: Path2D) => {
      g.strokeStyle = inkOf(g, s.c, l.k, far) ?? s.c;
      g.lineWidth = l.d * d;
      g.stroke(line);
    };
    if (one) put(flat ? SIDE_ONE : POINT_ONE, lines[flat ? SIDE.length : 0]);
    else (flat ? SIDE : POINT).forEach((l, i) => put(l, lines[i]));
  }
  g.restore();
}

/**
 * 연필 획 하나.
 * @param trails 도형으로 바꾼 획의 선들
 * @param quick 획이 많은 쪽을 옮기는 동안 한 겹으로 빨리 칠한다
 */
export function paintPencil(g: CanvasRenderingContext2D, s: Stroke, K: number, { trails, quick }: { trails?: readonly number[][][]; quick?: boolean } = {}) {
  let c = cache.get(s);
  if (!c) {
    c = trails
      ? trails.map((t) => {
        const line = corners(t, s);
        return { flat: false, lines: POINT.map(() => line) };
      })
      : drawn(sweeps(s.p), s);
    cache.set(s, c);
  }
  lay(g, c, s, K, quick);
}

/**
 * 쓰는 중인 획. 오래 문질러 칠해도 느려지지 않게, 이미 지나간 구간은 따로 둔 판(wet)에 한 번만 칠해 둔다.
 * wet의 크기와 좌표는 g와 같아야 한다.
 */
export class WetPencil {
  private done = 0;
  private from = 0;
  private view = '';
  /** @param s 쓰는 중인 획. p에는 점이 계속 붙는다. */
  paint(g: CanvasRenderingContext2D, wet: HTMLCanvasElement, s: Stroke, ahead: readonly number[]) {
    const m = g.getTransform();
    const view = [m.a, m.e, m.f, wet.width, wet.height].join();
    // 쓰는 사이에 화면이 움직였으면 처음부터 다시 칠한다
    if (view !== this.view) [this.view, this.done, this.from] = [view, 0, 0];
    // 맨 끝 점은 펜을 따라 바뀌므로 구간을 나누는 데 쓰지 않는다
    const all = sweeps(s.p.slice(0, -3), this.from);
    const ready = all.slice(0, -1);
    if (ready.length) {
      const h = wet.getContext('2d')!;
      if (!this.done) {
        h.setTransform(1, 0, 0, 1, 0, 0);
        h.clearRect(0, 0, wet.width, wet.height);
      }
      h.setTransform(m);
      lay(h, drawn(ready, s, [!this.done, false]), s, m.a);
      this.done += ready.length;
      this.from = all[all.length - 1].from;
    }
    if (this.done) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(wet, 0, 0);
      g.setTransform(m);
    }
    lay(g, drawn(sweeps([...s.p.slice(this.from * 3), ...ahead]), s, [!this.done, true]), s, m.a);
  }
}
