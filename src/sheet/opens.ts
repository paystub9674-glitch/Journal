import { uid } from '../core/model';
import { normal, upright } from './dims';
import type { Stroke } from './ink';
import { dist, joints, onWall, unit, type V, type Wall } from './walls';

/*
 * 벽에 놓는 문과 창. 벽은 자르지 않고 그 자리만 희게 덮어, 옮기거나 지우면 벽이 그대로 돌아온다.
 * 모양은 g의 꺾인 선 하나로 적어 두므로, 이 기능이 없는 옛 앱에서도 같은 자리에 선으로 보인다.
 * g의 첫 점과 끝 점은 늘 벽 위의 두 끝이고, 여닫이문은 첫 점에 경첩이 있다.
 */
export type OpenKind = 'swing' | 'double' | 'slide' | 'window';
export type DoorKind = Exclude<OpenKind, 'window'>;
export interface Open {
  k: OpenKind;
  /** 문이 열리는 쪽. 첫 점에서 끝 점으로 볼 때 normal의 방향이면 1 */
  s: 1 | -1;
  /** 덮을 벽의 굵기 */
  w: number;
}
export const DOOR_KINDS: [DoorKind, string][] = [['swing', '여닫이'], ['double', '양개'], ['slide', '미닫이']];
/** 흔한 너비(mm). 제도에서 처음 놓을 때와, 적은 치수로 종이의 축척을 어림할 수 있을 때 쓴다. */
export const USUAL: Record<OpenKind, number> = { swing: 900, double: 1800, slide: 1800, window: 1800 };
/** 바로 고를 수 있는 너비(mm) */
export const WIDES: Record<OpenKind, readonly number[]> = { swing: [800, 900, 1000, 1060], double: [1600, 1800, 2000], slide: [1600, 1800, 2000], window: [1200, 1500, 1800, 2400] };
/** 어림할 치수가 없을 때의 너비 */
const PLAIN: Record<OpenKind, number> = { swing: 44, double: 80, slide: 80, window: 80 };
/** 문이나 창으로 볼 수 있는 가장 좁은 너비 */
export const LEAST = 10;
/** 벽 모서리와 칸막이, 옆의 문과 창에서 이만큼 뗀다 */
const EDGE = 4;
const INK = '#1d2321';
const LINE = 1.5;

/** 벽 위의 자리 */
export interface Seat { a: V; b: V; /** 문이 열리는 쪽 */ s: 1 | -1; /** 벽의 굵기 */ w: number }
export interface OpenAt { page: number; s: Stroke; a: V; b: V }

export const isOpen = (s: Stroke): s is Stroke & { o: Open } => !!s.o && s.t === 'pen' && s.g?.k === 'poly' && !s.g.closed && s.g.p.length >= 6;
export const openEnds = (s: Stroke): { a: V; b: V } => {
  const p = s.g!.p as number[];
  return { a: [p[0], p[1]], b: [p[p.length - 2], p[p.length - 1]] };
};

/** 문과 창의 모양. 한붓그리기가 되게 이은 선이다. */
export function openWay(k: OpenKind, { a, b, s }: Pick<Seat, 'a' | 'b' | 's'>): V[] {
  const u = unit(a, b);
  const n = normal(a, b);
  const l = dist(a, b);
  const at = (x: number, y: number): V => [a[0] + u[0] * x + n[0] * y * s, a[1] + u[1] * x + n[1] * y * s];
  const t = Math.min(4, l * 0.12);
  /** 경첩에서 r만큼 열린 문짝의 끝부터 닫힌 자리까지의 호 */
  const arc = (x: number, r: number, way: 1 | -1) => Array.from({ length: 13 }, (_, i) => at(x + way * r * Math.sin((i * Math.PI) / 24), r * Math.cos((i * Math.PI) / 24)));
  if (k === 'swing') return [a, at(0, -t), ...arc(0, l, 1), at(l, -t), b];
  if (k === 'double') return [a, at(0, -t), ...arc(0, l / 2, 1), ...arc(l, l / 2, -1).reverse().slice(1), at(l, -t), b];
  if (k === 'slide') {
    const [p, q] = [l * 0.54, l * 0.46];
    return [a, at(0, t), at(p, t), at(p, 0), a, at(q, 0), at(q, -t), at(l, -t), b, at(q, 0), b];
  }
  return [a, at(0, t), at(l, t), at(l, -t), at(0, -t), a, b];
}

const f = (n: number) => +n.toFixed(3);
export function openStroke(k: OpenKind, seat: Seat, more: Partial<Stroke> = {}): Stroke {
  const p = openWay(k, seat).map(([x, y]): V => [f(x), f(y)]);
  return {
    id: uid(), t: 'pen', c: INK, w: LINE, at: Date.now(), ms: 0, ...more,
    p: p.flatMap(([x, y]) => [x, y, 0.5]), g: { k: 'poly', p: p.flat(), closed: false }, o: { k, s: seat.s, w: f(seat.w) }
  };
}
/** 종류나 자리를 바꾼 새 획 */
export function reopen(s: Stroke, to: Partial<Seat> & { k?: OpenKind }): Stroke {
  const o = s.o!;
  return openStroke(to.k ?? o.k, { ...openEnds(s), s: o.s, w: o.w, ...to }, { id: s.id, c: s.c, w: s.w, at: s.at });
}

/** 문짝이 벽에서 튀어나오는 방향. 미닫이와 창은 튀어나오지 않는다. */
export function swings(s: Stroke): V | null {
  if (s.o!.k !== 'swing' && s.o!.k !== 'double') return null;
  const { a, b } = openEnds(s);
  const n = normal(a, b);
  return [n[0] * s.o!.s, n[1] * s.o!.s];
}
/** 문의 너비를 놓을 쪽. 문짝과 겹치지 않게 열리는 반대쪽이다. n은 +1일 때의 방향 */
export function clearSide(s: Stroke, n: V): 1 | -1 | null {
  const to = swings(s);
  return to && (to[0] * n[0] + to[1] * n[1] > 0 ? -1 : 1);
}

/** 경첩을 반대쪽 끝으로 옮긴다. 열리는 쪽은 그대로다. */
export function mirror(s: Stroke): Stroke {
  const { a, b } = openEnds(s);
  return reopen(s, { a: b, b: a, s: -s.o!.s as 1 | -1 });
}
/** 벽의 반대쪽으로 열리게 한다 */
export const turn = (s: Stroke) => reopen(s, { s: -s.o!.s as 1 | -1 });
/** 여는 방향을 차례로 바꾼다. 여닫이문은 네 번 만에 처음으로 돌아온다. */
export function cycle(s: Stroke): Stroke {
  if (s.o!.k === 'window') return s;
  if (s.o!.k !== 'swing') return turn(s);
  const { a, b } = openEnds(s);
  const first = upright(a, b)[0] === a;
  const up = (s.o!.s === 1) === first;
  return first === up ? mirror(s) : turn(s);
}

/** 짚은 자리에서 가장 가까운 문이나 창. d는 그 거리다. */
export function hitOpen(opens: readonly OpenAt[], p: V, r: number): { o: OpenAt; d: number } | null {
  let best: { o: OpenAt; d: number } | null = null;
  for (const o of opens) {
    const g = o.s.g!.p as number[];
    let d = onWall(p, o).d;
    for (let i = 0; i + 3 < g.length; i += 2) d = Math.min(d, onWall(p, { a: [g[i], g[i + 1]], b: [g[i + 2], g[i + 3]] }).d);
    if (d < (best?.d ?? r)) best = { o, d };
  }
  return best;
}

/** 치수를 적은 벽이 그려진 길이로 어림한 축척. 종이 1이 몇 mm인지이고, 적은 치수가 없으면 null */
export function paperScale(dims: readonly { s: Stroke }[]): number | null {
  const scale = dims.map(({ s }) => {
    const g = s.g!.p as number[];
    return s.d!.v / Math.hypot(g[2] - g[0], g[3] - g[1]);
  }).filter((n) => n > 0 && Number.isFinite(n)).sort((a, b) => a - b);
  return scale[Math.floor((scale.length - 1) / 2)] ?? null;
}
/** 새로 놓을 때의 너비 */
export function usual(k: OpenKind, dims: readonly { s: Stroke }[]): number {
  const scale = paperScale(dims);
  return scale ? Math.min(PLAIN[k] * 3, Math.max(PLAIN[k] * 0.4, USUAL[k] / scale)) : PLAIN[k];
}

/** 벽 위의 t(a에서 잰 거리)를 품은 빈 자리. 칸막이가 닿은 데와 다른 문을 넘지 않는다. */
function spare(w: Wall, t: number, walls: readonly Wall[], opens: readonly OpenAt[]): [number, number] | null {
  const l = dist(w.a, w.b);
  const u = unit(w.a, w.b);
  let [lo, hi] = [EDGE, l - EDGE];
  for (const q of joints(w, walls)) {
    if (q * l <= t) lo = Math.max(lo, q * l + EDGE);
    else hi = Math.min(hi, q * l - EDGE);
  }
  for (const o of opens) {
    const [x, y] = [o.a, o.b].map((v) => ({ at: (v[0] - w.a[0]) * u[0] + (v[1] - w.a[1]) * u[1], off: Math.abs((v[0] - w.a[0]) * u[1] - (v[1] - w.a[1]) * u[0]) }));
    if (x.off > 1.5 || y.off > 1.5) continue;
    const [from, to] = [Math.min(x.at, y.at), Math.max(x.at, y.at)];
    if (t > from && t < to) return null;
    if (to <= t) lo = Math.max(lo, to + EDGE);
    else hi = Math.min(hi, from - EDGE);
  }
  return hi - lo >= LEAST ? [lo, hi] : null;
}

/** 짚은 자리의 벽에 놓을 문이나 창의 자리 */
export function seatOn(w: Wall, p: V, walls: readonly Wall[], opens: readonly OpenAt[], want: {
  k: OpenKind;
  long: number;
  /** 벽을 따라 여기서부터 그었으면 그은 만큼 */
  from?: V;
  /** 이미 놓여 있던 것이면 경첩과 열리는 쪽을 지킨다 */
  keep?: Seat;
}): Seat | null {
  const l = dist(w.a, w.b);
  const u = unit(w.a, w.b);
  const along = (v: V) => (v[0] - w.a[0]) * u[0] + (v[1] - w.a[1]) * u[1];
  const inside = (n: number) => Math.min(l, Math.max(0, n));
  const t = inside(along(want.from ?? p));
  const room = spare(w, t, walls, opens);
  if (!room) return null;
  const [lo, hi] = room;
  const clamp = (n: number) => Math.min(hi, Math.max(lo, n));
  let [s, e] = [0, 0];
  if (want.from) [s, e] = [clamp(t), clamp(along(p))].sort((x, y) => x - y);
  if (e - s < LEAST) {
    const long = Math.min(want.long, hi - lo);
    const mid = Math.min(hi - long / 2, Math.max(lo + long / 2, t));
    [s, e] = [mid - long / 2, mid + long / 2];
  }
  const at = (n: number): V => [w.a[0] + u[0] * n, w.a[1] + u[1] * n];
  const [a, b] = [at(s), at(e)];
  const { keep } = want;
  if (keep && straight(keep, w)) {
    // 벽의 방향과 문의 방향이 거꾸로일 수 있다
    const same = (keep.b[0] - keep.a[0]) * u[0] + (keep.b[1] - keep.a[1]) * u[1] > 0;
    return { a: same ? a : b, b: same ? b : a, s: keep.s, w: w.w };
  }
  // 가까운 모서리에 경첩을 두고, 짚은 쪽으로 열리게 한다
  const flip = s - lo > hi - e;
  const n = normal(w.a, w.b);
  const side = ((p[0] - w.a[0]) * n[0] + (p[1] - w.a[1]) * n[1] >= 0 ? 1 : -1) as 1 | -1;
  return flip ? { a: b, b: a, s: -side as 1 | -1, w: w.w } : { a, b, s: side, w: w.w };
}
/** 한 직선 위에 있는지 */
const straight = (x: { a: V; b: V }, y: { a: V; b: V }) => {
  const u = unit(y.a, y.b);
  return [x.a, x.b].every((v) => Math.abs((v[0] - y.a[0]) * u[1] - (v[1] - y.a[1]) * u[0]) < 1.5);
};

/** 한쪽 끝만 옮겨 너비를 바꾼 자리 */
export function stretch(w: Wall, o: OpenAt, end: 'a' | 'b', p: V, walls: readonly Wall[], opens: readonly OpenAt[]): Seat {
  const u = unit(w.a, w.b);
  const along = (v: V) => (v[0] - w.a[0]) * u[0] + (v[1] - w.a[1]) * u[1];
  const still = along(o[end === 'a' ? 'b' : 'a']);
  const was = along(o[end]);
  const room = spare(w, (still + was) / 2, walls, opens.filter((x) => x.s.id !== o.s.id)) ?? [Math.min(still, was), Math.max(still, was)];
  const way = Math.sign(was - still) || 1;
  const n = way > 0 ? Math.min(Math.max(room[1], was), Math.max(still + LEAST, along(p))) : Math.max(Math.min(room[0], was), Math.min(still - LEAST, along(p)));
  const to: V = [w.a[0] + u[0] * n, w.a[1] + u[1] * n];
  return { a: o.a, b: o.b, s: o.s.o!.s, w: w.w, [end]: to };
}
