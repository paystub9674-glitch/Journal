import { deflateSync, inflateSync } from 'fflate';
import { quietly } from '../core/errors';
import type { Tone } from './look';
import type { V, Wall } from './walls';

/*
 * 제도할 때 밑에 까는 도면. PDF에서 선과 글자만 뽑아 스케치 안에 함께 적어 둔다.
 * 원래 PDF를 지우거나 메모를 옮겨도 밑 도면은 그대로 남는다.
 */
export interface Under {
  /** PDF 파일의 이름과 쪽 */
  name: string;
  page: number;
  /** 쪽의 크기(pt)와, 1pt가 종이로 얼마인지 */
  w: number;
  h: number;
  k: number;
  /** 왼쪽 위가 놓인 자리(첫 쪽의 좌표) */
  at: V;
  /** 숨겨 둔 것 */
  off?: boolean;
  /** 줄여 적은 선과 글자 */
  d: string;
  /** 켜 둔 동안만 쓰는 도면은 줄여 적지 않고 그대로 든다. 저장하지 않는다. */
  plate?: Plate;
}
/** 깔린 도면의 선과 글자 */
export const plateIn = (u: Under): Plate => u.plate ?? unpack(u.d);
/** 글자 한 토막. x, y는 글줄의 왼쪽 아래, a는 기울기(라디안), w는 폭 */
export interface Word { s: string; x: number; y: number; h: number; a: number; w: number; /** 이미 선으로 그려져 있어 따로 쓰지 않는 글 */ shx?: boolean }
/** PDF 한 쪽의 선과 글자. 길이는 pt이고 왼쪽 위가 0이다. */
export interface Plate {
  w: number;
  h: number;
  /** 이어진 선들의 점. i번째 선은 from[i]번 점부터 from[i + 1]번 앞까지다. */
  xy: Float32Array;
  from: Uint32Array;
  /** 칠한 것이면 1 */
  fill: Uint8Array;
  words: Word[];
}

/** 이보다 잘게는 적지 않는다(1/64 pt). 1/100 도면에서 0.6 mm쯤이다. */
const GRAIN = 64;

/* ---------- 적어 두기 ---------- */
export function pack({ w, h, xy, from, fill, words }: Plate): string {
  const out: number[] = [];
  const put = (n: number) => {
    let v = n < 0 ? -n * 2 - 1 : n * 2;
    while (v > 127) { out.push((v % 128) | 128); v = Math.floor(v / 128); }
    out.push(v);
  };
  let [x, y] = [0, 0];
  for (let i = 0; i < fill.length; i++) {
    put((from[i + 1] - from[i]) * 2 + fill[i]);
    for (let j = from[i]; j < from[i + 1]; j++) {
      const [a, b] = [Math.round(xy[j * 2] * GRAIN), Math.round(xy[j * 2 + 1] * GRAIN)];
      put(a - x);
      put(b - y);
      [x, y] = [a, b];
    }
  }
  const r = (n: number, k = 100) => Math.round(n * k) / k;
  const head = new TextEncoder().encode(JSON.stringify({ w: r(w), h: r(h), n: fill.length, p: xy.length / 2, t: words.map((q) => [q.s, r(q.x), r(q.y), r(q.h), r(q.a, 1e4), r(q.w), ...(q.shx ? [1] : [])]) }));
  const all = new Uint8Array(4 + head.length + out.length);
  new DataView(all.buffer).setUint32(0, head.length);
  all.set(head, 4);
  all.set(out, 4 + head.length);
  const z = deflateSync(all, { level: 9 });
  let s = '';
  for (let i = 0; i < z.length; i += 0x8000) s += String.fromCharCode(...z.subarray(i, i + 0x8000));
  return btoa(s);
}
let last: { d: string; plate: Plate } | null = null;
/** 깨진 도면은 아무것도 깔지 않은 것으로 본다. 여기서 던지면 그 위에 그린 스케치까지 열리지 않는다 */
export function unpack(d: string): Plate {
  if (last?.d === d) return last.plate;
  let plate: Plate;
  try {
    plate = decode(d);
  } catch (e) {
    quietly('밑그림 읽기')(e);
    plate = { w: 0, h: 0, xy: new Float32Array(0), from: new Uint32Array(1), fill: new Uint8Array(0), words: [] };
  }
  last = { d, plate };
  return plate;
}
function decode(d: string): Plate {
  const all = inflateSync(Uint8Array.from(atob(d), (c) => c.charCodeAt(0)));
  const size = new DataView(all.buffer, all.byteOffset).getUint32(0);
  const { w, h, n, p, t } = JSON.parse(new TextDecoder().decode(all.subarray(4, 4 + size))) as { w: number; h: number; n: number; p: number; t: [string, number, number, number, number, number, 1?][] };
  // 선 하나와 점 하나는 적어도 한 바이트씩 차지한다
  if (![w, h].every(Number.isFinite) || ![n, p].every((x) => Number.isInteger(x) && x >= 0 && x <= all.length)) throw new Error('밑그림의 크기가 맞지 않습니다');
  let at = 4 + size;
  const get = () => {
    let [v, k] = [0, 1];
    let b: number;
    do { b = all[at++]; v += (b & 127) * k; k *= 128; } while (b > 127);
    return v % 2 ? -(v + 1) / 2 : v / 2;
  };
  const plate: Plate = { w, h, xy: new Float32Array(p * 2), from: new Uint32Array(n + 1), fill: new Uint8Array(n), words: t.map(([s, x, y, h, a, w, shx]) => ({ s, x, y, h, a, w, ...(shx && { shx: true }) })) };
  let [x, y, j] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const c = get();
    plate.fill[i] = c % 2;
    for (let e = Math.min(p, j + Math.floor(c / 2)); j < e; j++) {
      plate.xy[j * 2] = (x += get()) / GRAIN;
      plate.xy[j * 2 + 1] = (y += get()) / GRAIN;
    }
    plate.from[i + 1] = j;
  }
  return plate;
}

/* ---------- 찾기 ---------- */
type Box = [number, number, number, number];
const boxes = new WeakMap<Plate, Float32Array>();
/** 선마다 차지하는 자리 */
function boxesOf(p: Plate): Float32Array {
  let b = boxes.get(p);
  if (b) return b;
  b = new Float32Array(p.fill.length * 4);
  for (let i = 0; i < p.fill.length; i++) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let j = p.from[i]; j < p.from[i + 1]; j++) {
      const [x, y] = [p.xy[j * 2], p.xy[j * 2 + 1]];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    b.set([x0, y0, x1, y1], i * 4);
  }
  boxes.set(p, b);
  return b;
}
export type Seg = [number, number, number, number];
/** 찾아보기 쉽게 나눈 칸의 크기(pt) */
const CELL = 24;
interface Grid { wide: number; high: number; cells: Map<number, number[]>; segs: Float32Array }
const grids = new WeakMap<Plate, Grid>();
function gridOf(p: Plate): Grid {
  let g = grids.get(p);
  if (g) return g;
  const segs: number[] = [];
  for (let i = 0; i < p.fill.length; i++) {
    // 칠한 것은 기둥이나 벽처럼 모서리가 몇 개뿐인 것만 본다. 나머지는 글자나 화살촉이다.
    if (p.fill[i] && p.from[i + 1] - p.from[i] > 13) continue;
    for (let j = p.from[i] + 1; j < p.from[i + 1]; j++) {
      const s = [p.xy[j * 2 - 2], p.xy[j * 2 - 1], p.xy[j * 2], p.xy[j * 2 + 1]];
      if (Math.abs(s[0] - s[2]) + Math.abs(s[1] - s[3]) > 0.05) segs.push(...s);
    }
  }
  g = { wide: Math.ceil(p.w / CELL) + 1, high: Math.ceil(p.h / CELL) + 1, cells: new Map(), segs: new Float32Array(segs) };
  for (let i = 0; i < segs.length; i += 4) {
    const [ax, ay, bx, by] = segs.slice(i, i + 4);
    // 비스듬한 긴 선은 지나는 칸에만 넣는다
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / CELL) * 2);
    const flat = ax === bx || ay === by;
    const seen = new Set<number>();
    const put = (cx: number, cy: number) => {
      const c = Math.max(0, Math.min(g!.high - 1, cy)) * g!.wide + Math.max(0, Math.min(g!.wide - 1, cx));
      if (seen.has(c)) return;
      seen.add(c);
      const l = g!.cells.get(c);
      if (l) l.push(i); else g!.cells.set(c, [i]);
    };
    for (let k = 0; k <= n; k++) {
      const [x, y] = [ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n];
      put(Math.floor(x / CELL), Math.floor(y / CELL));
      if (!flat) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) put(Math.floor((x + dx * CELL * 0.3) / CELL), Math.floor((y + dy * CELL * 0.3) / CELL));
    }
  }
  grids.set(p, g);
  return g;
}
/** 네모 안을 지나는 곧은 선들(pt) */
export function segsIn(p: Plate, [x0, y0, x1, y1]: Box, least = 0): Seg[] {
  const g = gridOf(p);
  const out: Seg[] = [];
  const seen = new Set<number>();
  const cap = (n: number, m: number) => Math.max(0, Math.min(m - 1, Math.floor(n / CELL)));
  for (let cy = cap(y0, g.high); cy <= cap(y1, g.high); cy++) for (let cx = cap(x0, g.wide); cx <= cap(x1, g.wide); cx++)
    for (const i of g.cells.get(cy * g.wide + cx) ?? []) {
      if (seen.has(i)) continue;
      seen.add(i);
      const s = g.segs.subarray(i, i + 4);
      if (Math.min(s[0], s[2]) > x1 || Math.max(s[0], s[2]) < x0 || Math.min(s[1], s[3]) > y1 || Math.max(s[1], s[3]) < y0) continue;
      if (Math.hypot(s[2] - s[0], s[3] - s[1]) >= least) out.push([s[0], s[1], s[2], s[3]]);
    }
  return out;
}

/** (x, y)에서 r 안에 있는 가장 가까운 선 끝이나 교점(pt). 비슷하게 가까우면 끝이 먼저다. */
export function cornerNear(p: Plate, x: number, y: number, r: number): { k: 'end' | 'cross'; x: number; y: number } | null {
  let l = segsIn(p, [x - r, y - r, x + r, y + r]);
  // 해칭처럼 빽빽한 데서는 긴 선만 본다
  if (l.length > 90) l = l.map((s) => [Math.hypot(s[2] - s[0], s[3] - s[1]), s] as const).sort((a, b) => b[0] - a[0]).slice(0, 90).map(([, s]) => s);
  let best: { k: 'end' | 'cross'; x: number; y: number } | null = null;
  let least = r;
  const take = (k: 'end' | 'cross', a: number, b: number) => { const d = Math.hypot(a - x, b - y) + (k === 'cross' ? r * 0.15 : 0); if (d < least) [least, best] = [d, { k, x: a, y: b }]; };
  for (const [ax, ay, bx, by] of l) { take('end', ax, ay); take('end', bx, by); }
  for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
    const [[ax, ay, bx, by], [cx, cy, dx, dy]] = [l[i], l[j]];
    const z = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
    if (Math.abs(z) < 1e-6) continue;
    const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / z;
    const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / z;
    if (t > 0 && t < 1 && u > 0 && u < 1) take('cross', ax + (bx - ax) * t, ay + (by - ay) * t);
  }
  return best;
}

/** 밑 도면이 차지하는 자리(첫 쪽의 좌표). 깔지 않았거나 숨겼으면 null */
export const underBox = (u: Under | undefined): Box | null => (u && !u.off ? [u.at[0], u.at[1], u.at[0] + u.w * u.k, u.at[1] + u.h * u.k] : null);
/** 네모(첫 쪽의 좌표) 안을 지나는 밑 도면의 선을 벽처럼 쓴다. 너무 많으면 긴 것부터 고른다. */
export function underWalls(u: Under | undefined, [x0, y0, x1, y1]: Box, least = 0, most = 160): Wall[] {
  if (!u || u.off) return [];
  const { k, at } = u;
  let l = segsIn(plateIn(u), [(x0 - at[0]) / k, (y0 - at[1]) / k, (x1 - at[0]) / k, (y1 - at[1]) / k], least / k);
  if (l.length > most) l = l.map((s) => [Math.hypot(s[2] - s[0], s[3] - s[1]), s] as const).sort((a, b) => b[0] - a[0]).slice(0, most).map(([, s]) => s);
  return l.map((s, i): Wall => ({ page: 0, id: 'under', i, a: [at[0] + s[0] * k, at[1] + s[1] * k], b: [at[0] + s[2] * k, at[1] + s[3] * k], w: 0 }));
}

/* ---------- 그리기 ---------- */
/** 밑 도면의 선과 글자의 색. 그 위에 그린 것보다 흐리다. */
const INK: Record<Tone, [string, string]> = { dark: ['#6f7b87', '#98a3ad'], light: ['#b3b9bf', '#8b929a'], black: ['#a9adb1', '#83878b'] };
/** 한 번에 이어 긋는 점의 수. 너무 길게 이으면 오히려 느리다. */
const RUN = 3000;
/**
 * 밑 도면을 그린다. g는 첫 쪽의 좌표로 맞춰져 있어야 한다.
 * @param px 화면의 1px이 종이로 얼마인지
 * @param view 보이는 자리
 */
export function paintUnder(g: CanvasRenderingContext2D, u: Under, px: number, tone: Tone, view?: Box) {
  const p = plateIn(u);
  const b = boxesOf(p);
  const { k, at } = u;
  /** 1px이 몇 pt인지 */
  const dot = px / k;
  const [x0, y0, x1, y1] = view ? [(view[0] - at[0]) / k, (view[1] - at[1]) / k, (view[2] - at[0]) / k, (view[3] - at[1]) / k] : [-Infinity, -Infinity, Infinity, Infinity];
  g.save();
  g.translate(at[0], at[1]);
  g.scale(k, k);
  g.lineCap = g.lineJoin = 'round';
  g.lineWidth = dot;
  [g.strokeStyle, g.fillStyle] = INK[tone];
  for (const full of [1, 0]) {
    g.globalAlpha = full ? 0.45 : 1;
    g.beginPath();
    let n = 0;
    for (let i = 0; i < p.fill.length; i++) {
      if (p.fill[i] !== full || b[i * 4] > x1 || b[i * 4 + 2] < x0 || b[i * 4 + 1] > y1 || b[i * 4 + 3] < y0) continue;
      // 점보다 작은 것은 보이지 않는다
      if (b[i * 4 + 2] - b[i * 4] + b[i * 4 + 3] - b[i * 4 + 1] < dot * 0.7) continue;
      const [s, e] = [p.from[i], p.from[i + 1]];
      g.moveTo(p.xy[s * 2], p.xy[s * 2 + 1]);
      for (let j = s + 1; j < e; j++) g.lineTo(p.xy[j * 2], p.xy[j * 2 + 1]);
      n += e - s;
      if (n > RUN) {
        if (full) g.fill('evenodd'); else g.stroke();
        g.beginPath();
        n = 0;
      }
    }
    if (full) g.fill('evenodd'); else g.stroke();
  }
  g.globalAlpha = 1;
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  for (const w of p.words) {
    if (w.shx || w.h < dot * 2.5 || w.x - w.w > x1 || w.x + w.w < x0 || w.y - w.w - w.h > y1 || w.y + w.w + w.h < y0) continue;
    g.save();
    g.translate(w.x, w.y);
    g.rotate(w.a);
    // 아주 작은 글자 크기는 브라우저가 어림하므로 크게 써서 줄인다
    const f = w.h / 40;
    g.font = "40px 'NanumSquareRound', sans-serif";
    const own = g.measureText(w.s).width || 1;
    g.scale(w.w > 0 ? Math.min(f * 1.6, w.w / own) : f, f);
    g.fillText(w.s, 0, 0);
    g.restore();
  }
  g.restore();
}
