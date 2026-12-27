import { edgeWalls } from './gaps';
import type { Field } from './field';
import type { Stroke } from './ink';
import type { Catch } from './source';
import { catchWall, dist, joints, meet, onWall, TOUCH, unit, type V, type Wall } from './walls';

/*
 * AutoCAD의 OSNAP과 Object Snap Tracking. 좌표는 모두 첫 쪽의 좌표다.
 */
export interface Snaps { on: boolean; end: boolean; mid: boolean; center: boolean; cross: boolean; ext: boolean; /** 밑에 깐 도면의 선에는 달라붙지 않는다 */ bare?: boolean }
/** all은 가로세로뿐 아니라 45도로도 따라가는지 */
export interface Track { on: boolean; all: boolean }
/** AutoCAD를 처음 깔았을 때의 값에 중간점을 더한 것 */
export const SNAPS: Snaps = { on: true, end: true, mid: true, center: true, cross: true, ext: true };
export const TRACK: Track = { on: true, all: false };
export const SNAP_NAMES: [Exclude<keyof Snaps, 'on' | 'bare'>, string][] = [['end', '끝점'], ['mid', '중간점'], ['center', '중심'], ['cross', '교차점'], ['ext', '연장선']];

export interface Spot {
  at: V;
  k: 'end' | 'mid' | 'center' | 'cross';
  /** 끝점이면 선이 뻗어 나갈 쪽 */
  out: V[];
}
/** 달라붙은 자리에서 따라온 점까지 보일 점선 */
export interface Ray { from: V; to: V }
export interface Snapped { at: V; k: Catch['k'] | null; rays: Ray[] }

const HALF = Math.SQRT1_2;
const LEVEL: V[] = [[1, 0], [0, 1]];
const SLANT: V[] = [[HALF, HALF], [HALF, -HALF]];
const cross = (u: V, v: V) => u[0] * v[1] - u[1] * v[0];
const dot = (u: V, v: V) => u[0] * v[0] + u[1] * v[1];
const sub = (p: V, q: V): V => [p[0] - q[0], p[1] - q[1]];
const mid = (a: V, b: V): V => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** 둥근 선들. 종이의 벽은 아니지만 중심과 끝이 있다. */
export function roundsOf(pages: Record<number, readonly Stroke[]>, h: number): { k: 'ellipse' | 'arc'; p: number[] }[] {
  return Object.entries(pages).flatMap(([i, list]) => list.flatMap((s) => {
    if (s.t !== 'pen' || s.n || s.x || s.o || s.y || (s.g?.k !== 'ellipse' && s.g?.k !== 'arc')) return [];
    const [x, y, ...rest] = s.g.p;
    return [{ k: s.g.k, p: [x, y + +i * h, ...rest] }];
  }));
}
/** 달라붙을 수 있는 점들. 같은 자리에 겹친 것은 끝점, 교차점, 중간점, 중심 순서로 하나만 남긴다. */
export function spotsOf({ walls, opens, syms }: Pick<Field, 'walls' | 'opens' | 'syms'>, rounds: ReturnType<typeof roundsOf> = []): Spot[] {
  const out: Spot[] = [];
  const cell = new Map<string, Spot[]>();
  const key = (x: number, y: number) => `${x},${y}`;
  const add = (at: V, k: Spot['k'], way?: V) => {
    const [cx, cy] = [Math.floor(at[0]), Math.floor(at[1])];
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) {
      const same = cell.get(key(cx + i, cy + j))?.find((q) => dist(q.at, at) < TOUCH);
      if (same) { if (way && same.k === 'end') same.out.push(way); return; }
    }
    const s: Spot = { at, k, out: way ? [way] : [] };
    out.push(s);
    cell.set(key(cx, cy), [...(cell.get(key(cx, cy)) ?? []), s]);
  };
  const edges = edgeWalls(syms);
  const arcs = rounds.filter((r) => r.k === 'arc').map(({ p: [x, y, r, from, to] }) => [from, (from + to) / 2, to].map((t): V => [x + r * Math.cos(t), y + r * Math.sin(t)]));
  for (const { a, b } of [...walls, ...edges]) { add(a, 'end', unit(b, a)); add(b, 'end', unit(a, b)); }
  for (const { a, b } of opens) { add(a, 'end'); add(b, 'end'); }
  for (const [a, , b] of arcs) { add(a, 'end'); add(b, 'end'); }
  for (const w of walls) for (const t of joints(w, walls)) add([w.a[0] + (w.b[0] - w.a[0]) * t, w.a[1] + (w.b[1] - w.a[1]) * t], 'cross');
  for (const { a, b } of [...walls, ...edges, ...opens]) add(mid(a, b), 'mid');
  for (const [, m] of arcs) add(m, 'mid');
  for (const { p } of rounds) add([p[0], p[1]], 'center');
  // 블록은 두 모서리를 이은 가운데가 중심이다
  for (let i = 0; i < edges.length; i += 4) add(mid(edges[i].a, edges[i + 2].a), 'center');
  return out;
}
const wanted = (s: Snaps) => (q: Spot) => s[q.k];

/** 짚은 자리에서 가장 가까운 점. 거의 같은 거리면 끝점과 교차점이 먼저다. */
export function spotAt(p: V, r: number, spots: readonly Spot[], s: Snaps): Spot | null {
  if (!s.on) return null;
  let [best, least]: [Spot | null, number] = [null, Infinity];
  for (const q of spots.filter(wanted(s))) {
    const d = dist(p, q.at);
    const far = d * (q.k === 'end' || q.k === 'cross' ? 1 : 1.25);
    if (d <= r && far < least) [best, least] = [q, far];
  }
  return best;
}
interface Line { from: V; u: V; /** 한쪽으로만 뻗는지 */ one: boolean }
/** 잡아 둔 점들에서 뻗는 연장선과 추적선 */
function linesFrom(held: readonly Spot[], s: Snaps, t: Track): Line[] {
  return held.flatMap((q) => [
    ...(s.ext ? q.out.map((u): Line => ({ from: q.at, u, one: true })) : []),
    ...(t.on ? [...LEVEL, ...(t.all ? SLANT : [])].filter((u) => !(s.ext && q.out.length > 1 && q.out.every((v) => Math.abs(cross(u, v)) < 1e-6))).map((u): Line => ({ from: q.at, u, one: false })) : [])
  ]);
}

/**
 * 찍을 점이 달라붙을 자리. 점, 추적선끼리나 벽과 만나는 데, 추적선 위, 벽 위의 순서로 찾는다.
 * @param held 잠깐 머물러 잡아 둔 점들
 * @param prev 앞에 찍은 점
 */
export function snapTo(p: V, r: number, x: { spots: readonly Spot[]; held: readonly Spot[]; walls: readonly Wall[]; snaps: Snaps; track: Track; prev?: V }): Snapped {
  const { spots, held, walls, snaps, track, prev } = x;
  if (!snaps.on) return { at: p, k: null, rays: [] };
  const spot = spotAt(p, r, prev ? spots.filter((q) => dist(q.at, prev) > TOUCH) : spots, snaps);
  if (spot) return { at: spot.at, k: spot.k, rays: [] };
  const lines = linesFrom(held, snaps, track).flatMap((l) => {
    const t = dot(sub(p, l.from), l.u);
    const at: V = [l.from[0] + l.u[0] * t, l.from[1] + l.u[1] * t];
    return (l.one && t < 0) || dist(at, p) > r ? [] : [{ ...l, at }];
  });
  let best: Snapped | null = null;
  let least = r * 1.2;
  const take = (at: V | null, k: Catch['k'], ...from: Line[]) => {
    const d = at ? dist(at, p) : Infinity;
    if (at && d < least) [best, least] = [{ at, k, rays: from.map((l) => ({ from: l.from, to: at })) }, d];
  };
  lines.forEach((l, i) => {
    for (const m of lines.slice(i + 1)) if (Math.abs(cross(l.u, m.u)) > 0.05) take(meet(l.from, l.u, m.from, m.u), 'cross', l, m);
    for (const w of walls) {
      const v = unit(w.a, w.b);
      const at = Math.abs(cross(l.u, v)) > 0.05 ? meet(l.from, l.u, w.a, v) : null;
      if (at && onWall(at, w).d < TOUCH) take(at, 'cross', l);
    }
  });
  if (best) return best;
  for (const l of lines) take(l.at, 'track', l);
  return best ?? { ...catchWall(p, walls, r, prev, [], true), rays: [] };
}

/** 방향이 정해진 선이 멈출 길이. from은 그 길이와 나란한 점 */
export interface Guide { l: number; from: V; k: Spot['k'] }
/** a에서 u 쪽으로 긋는 선이, 펜 끝(p)에 가까운 점이나 잡아 둔 점과 나란해지는 길이들 */
export function guides(a: V, u: V, p: V, r: number, x: { spots: readonly Spot[]; held: readonly Spot[]; snaps: Snaps; track: Track }): Guide[] {
  const { spots, held, snaps, track } = x;
  if (!snaps.on) return [];
  const near = spotAt(p, r, spots.filter((q) => dist(q.at, a) > TOUCH), snaps);
  const out: Guide[] = [];
  const add = (q: Spot, ways: V[]) => {
    for (const v of ways) {
      const off = Math.abs(cross(u, sub(q.at, a)));
      const at = Math.abs(cross(u, v)) > 0.05 ? meet(a, u, q.at, v) : off < TOUCH ? q.at : null;
      const l = at ? dot(sub(at, a), u) : 0;
      if (l > 1) out.push({ l, from: q.at, k: q.k });
    }
  };
  if (near) add(near, LEVEL);
  if (track.on) for (const q of held) add(q, track.all ? [...LEVEL, ...SLANT] : LEVEL);
  return out;
}
/** 머문 점을 잡는다. 다시 머물면 놓는다. AutoCAD처럼 여럿을 잡아 둘 수 있다. */
export function hold(held: readonly Spot[], s: Spot): Spot[] {
  const rest = held.filter((q) => dist(q.at, s.at) > TOUCH);
  return rest.length < held.length ? rest : [...rest.slice(-3), s];
}
