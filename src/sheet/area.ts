import { edgeWalls } from './gaps';
import type { Field } from './field';
import { boxOf, type Stroke } from './ink';
import { MM } from './look';
import { crossed, middle } from './measure';
import { roomStroke, type RoomTag } from './rooms';
import { outline, recognize } from './shapes';
import { cover, dist, meet, onWall, TOUCH, unit, type V, type Wall } from './walls';

/*
 * 제도에서 재는 면적. 전체의 둘레를 먼저 긋고, 뺄 곳의 둘레를 긋는다. 좌표는 모두 첫 쪽의 좌표다.
 */
export interface Loop { p: V[]; /** 뺄 면적 */ out: boolean }
/** 방 이름에 함께 적는 면적. v는 ㎟이고, 벽을 옮기거나 치수에 맞추면 둘레(l)로 다시 셈한다. */
export interface Area { v: number; l: { p: number[]; x?: 1 }[] }
const PYEONG = 400 / 121;
const ko = (n: number, d: number) => n.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
export const areaLine = (mm2: number) => `${ko(mm2 / 1e6, 2)}㎡ (${ko(mm2 / 1e6 / PYEONG, 1)}평)`;

const cross = (u: V, v: V) => u[0] * v[1] - u[1] * v[0];
const sub = (p: V, q: V): V => [p[0] - q[0], p[1] - q[1]];

/** 높이 y에서 그 둘레의 안쪽인 구간들 */
function rows(p: readonly V[], y: number): [number, number][] {
  const x = p.flatMap((a, i) => {
    const b = p[(i + 1) % p.length];
    return a[1] > y !== b[1] > y ? [((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]] : [];
  }).sort((a, b) => a - b);
  return x.flatMap((q, i): [number, number][] => (i % 2 ? [] : [[q, x[i + 1]]]));
}
/** 높이 y에서 전체에 들고 빼는 곳에는 들지 않는 구간들. 겹쳐 그은 곳은 한 번만 센다. */
function net(loops: readonly Loop[], y: number): [number, number][] {
  const at = loops.flatMap(({ p, out }) => rows(p, y).flatMap(([a, b]): [number, number, number][] => (out ? [[a, 0, 1], [b, 0, -1]] : [[a, 1, 0], [b, -1, 0]]))).sort((a, b) => a[0] - b[0]);
  const res: [number, number][] = [];
  let [inn, off] = [0, 0];
  for (let i = 0; i < at.length; i++) {
    inn += at[i][1];
    off += at[i][2];
    const next = at[i + 1]?.[0];
    if (inn > 0 && off <= 0 && next !== undefined && next > at[i][0]) {
      const last = res[res.length - 1];
      if (last && last[1] === at[i][0]) last[1] = next;
      else res.push([at[i][0], next]);
    }
  }
  return res;
}
/** 둘레들이 꺾이거나 엇갈리는 높이. 그 사이에서는 폭이 고르게 변하므로 가운데의 폭으로 넓이를 틀림없이 셈할 수 있다. */
function levels(loops: readonly Loop[]): number[] {
  const sides = loops.flatMap(({ p }) => p.map((a, i): [V, V] => [a, p[(i + 1) % p.length]]));
  const y = sides.map(([a]) => a[1]);
  sides.forEach(([a, b], i) => {
    for (const [c, d] of sides.slice(i + 1)) {
      const [u, v] = [sub(b, a), sub(d, c)];
      const k = cross(u, v);
      if (Math.abs(k) < 1e-9) continue;
      const [t, s] = [cross(sub(c, a), v) / k, cross(sub(c, a), u) / k];
      if (t > 0 && t < 1 && s > 0 && s < 1) y.push(a[1] + u[1] * t);
    }
  });
  return y.sort((a, b) => a - b);
}
/** 전체에서 뺄 곳을 뺀 넓이(종이의 좌표) */
export function netArea(loops: readonly Loop[]): number {
  const y = levels(loops);
  return y.slice(1).reduce((n, b, i) => n + (b - y[i] > 1e-9 ? net(loops, (b + y[i]) / 2).reduce((w, [s, e]) => w + e - s, 0) * (b - y[i]) : 0), 0);
}
export const mm2 = (loops: readonly Loop[]) => netArea(loops) * MM * MM;
const within = (loops: readonly Loop[], [x, y]: V) => net(loops, y + 1e-7).some(([a, b]) => x > a && x < b);

/** 면적을 적을 자리. 둘레의 가운데가 먼저이고, 뺀 곳이면 가장 넓은 데로 옮긴다. */
export function spotIn(loops: readonly Loop[]): V {
  const big = loops.filter((l) => !l.out).sort((a, b) => netArea([b]) - netArea([a]))[0];
  const c = middle(big.p);
  const room = ([x, y]: V) => { const r = net(loops, y).find(([a, b]) => x > a && x < b); return r ? Math.min(x - r[0], r[1] - x) : 0; };
  if (within(loops, c) && room(c) > 40) return c;
  const ys = big.p.map((q) => q[1]);
  const [lo, hi] = [Math.min(...ys), Math.max(...ys)];
  let [best, wide]: [V, number] = [c, room(c)];
  for (let i = 1; i < 32; i++) {
    const y = lo + ((hi - lo) * i) / 32;
    for (const [a, b] of net(loops, y)) if ((b - a) / 2 > wide * 1.02) [best, wide] = [[(a + b) / 2, y], (b - a) / 2];
  }
  return best;
}

/** 손으로 그은 둘레를 꺾인 점만 남긴다 */
function bends(p: readonly V[], tol: number): V[] {
  const cut = (l: readonly V[]): V[] => {
    const [a, b] = [l[0], l[l.length - 1]];
    let [far, at] = [tol, 0];
    for (let i = 1; i < l.length - 1; i++) { const { d } = onWall(l[i], { a, b }); if (d > far) [far, at] = [d, i]; }
    return at ? [...cut(l.slice(0, at + 1)).slice(0, -1), ...cut(l.slice(at))] : [a, b];
  };
  // 한 바퀴 도는 것이므로 서로 가장 먼 두 점에서 나누어 편다
  const c: V = [p.reduce((n, q) => n + q[0], 0) / p.length, p.reduce((n, q) => n + q[1], 0) / p.length];
  const most = (from: V) => p.reduce((m, q, i) => (dist(q, from) > dist(p[m], from) ? i : m), 0);
  const i = most(c);
  const round = [...p.slice(i), ...p.slice(0, i)];
  const j = round.reduce((m, q, k) => (dist(q, round[0]) > dist(round[m], round[0]) ? k : m), 0);
  return [...cut(round.slice(0, j + 1)).slice(0, -1), ...cut([...round.slice(j), round[0]]).slice(0, -1)];
}
interface Side { a: V; b: V; /** 놓일 직선 */ p: V; u: V; on: boolean }
const foot = (q: V, { p, u }: Pick<Side, 'p' | 'u'>): V => { const t = (q[0] - p[0]) * u[0] + (q[1] - p[1]) * u[1]; return [p[0] + u[0] * t, p[1] + u[1] * t]; };
/** 이웃한 변의 직선이 만나는 자리들로 둘레를 만든다. 나란한 변끼리는 그 사이를 잇는다. */
function corners(sides: readonly Side[]): V[] {
  return sides.flatMap((s, i): V[] => {
    const t = sides[(i + 1) % sides.length];
    const x = Math.abs(cross(s.u, t.u)) > 0.2 ? meet(s.p, s.u, t.p, t.u) : null;
    if (x) return [x];
    const [a, b] = [foot(s.b, s), foot(t.a, t)];
    return dist(a, b) < TOUCH ? [a] : [a, b];
  }).filter((q, i, l) => dist(q, l[(i + l.length - 1) % l.length]) > TOUCH);
}
/**
 * 펜으로 대강 두른 둘레를 가까운 벽과 블록의 변에 맞춘다. 벽이 없는 변은 가로세로에 가까우면 반듯하게 편다.
 * @param r 벽에 붙는 거리
 * @returns 둘레가 되지 못하면 null
 */
export function hug(path: readonly V[], field: Pick<Field, 'walls' | 'syms'>, r: number): V[] | null {
  if (path.length < 4) return null;
  const g = recognize(path.map((q) => [...q]), r * 0.6);
  if (g?.k === 'ellipse') return outline(g).slice(0, -1).map(([x, y]): V => [x, y]);
  const edges = [...field.walls, ...edgeWalls(field.syms)];
  const v = bends(path, r * 0.45);
  if (v.length < 3) return null;
  let sides = v.map((a, i): Side => {
    const b = v[(i + 1) % v.length];
    const u = unit(a, b);
    const c: V = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const near: { w: Wall; d: number }[] = [];
    for (const w of edges) {
      const q = unit(w.a, w.b);
      if (Math.abs(cross(u, q)) > 0.35) continue;
      const d = Math.abs(cross(q, sub(c, w.a)));
      // 옆으로 비껴 있는 벽의 연장선에는 붙지 않는다
      if (d < r && [c, a, b].some((p) => onWall(p, w).d < r * 1.3)) near.push({ w, d });
    }
    // 가까운 벽에 붙되, 기둥처럼 짧은 면보다는 변을 길게 따라가는 벽을 고른다. 문으로 끊긴 벽은 한 줄로 이어 본다.
    const long = (w: Wall) => { const l = { p: w.a, u: unit(w.a, w.b) }; return cover(foot(a, l), foot(b, l), near.map((x) => x.w)); };
    const best = near.map((x) => ({ w: x.w, d: x.d + (near.length > 1 ? (1 - long(x.w)) * r * 0.4 : 0) })).sort((x, y) => x.d - y.d)[0];
    if (best) return { a, b, p: best.w.a, u: unit(best.w.a, best.w.b), on: true };
    const flat: V | null = Math.abs(u[1]) < 0.2 ? [1, 0] : Math.abs(u[0]) < 0.2 ? [0, 1] : null;
    return { a, b, p: c, u: flat ?? u, on: false };
  });
  // 모서리를 둥글게 돈 짧은 변은 버리고, 한 직선에 놓인 이웃한 변은 합친다
  for (;;) {
    const n = sides.length;
    if (n < 4) break;
    const same = sides.findIndex((s, i) => { const t = sides[(i + 1) % n]; return s.on === t.on && Math.abs(cross(s.u, t.u)) < 0.02 && dist(foot(t.p, s), t.p) < (s.on ? TOUCH : r * 0.5); });
    if (same >= 0) {
      const t = sides[(same + 1) % n];
      const s = { ...sides[same], b: t.b };
      sides = sides.map((q, i) => (i === same ? s : q)).filter((_, i) => i !== (same + 1) % n);
      continue;
    }
    const short = sides.map((s, i) => ({ s, i, l: dist(s.a, s.b) })).filter(({ s, i, l }) => {
      const [p, q] = [sides[(i + n - 1) % n], sides[(i + 1) % n]];
      // 비스듬한 변은 벽이 없다면 모서리를 크게 돌아간 것이다
      const slant = Math.min(Math.abs(s.u[0]), Math.abs(s.u[1])) > 0.2;
      const x = l < r * (slant ? 2.6 : 1.6) && !s.on && Math.abs(cross(p.u, q.u)) > 0.3 ? meet(p.p, p.u, q.p, q.u) : null;
      return x && dist(x, s.a) < r * 2.5 && dist(x, s.b) < r * 2.5;
    }).sort((a, b) => a.l - b.l)[0];
    if (!short) break;
    sides = sides.filter((_, i) => i !== short.i);
  }
  const out = corners(sides);
  return out.length > 2 && !crossed(out) && netArea([{ p: out, out: false }]) > r * r * 0.25 ? out : null;
}

const f2 = (n: number) => +n.toFixed(3);
export const areaOf = (loops: readonly Loop[]): Area => ({ v: Math.round(mm2(loops)), l: loops.map(({ p, out }) => ({ p: p.flatMap((q) => q.map(f2)), ...(out && { x: 1 as const }) })) });
export const loopsOf = (m: Area): Loop[] => m.l.map(({ p, x }) => ({ p: Array.from({ length: p.length / 2 }, (_, i): V => [p[i * 2], p[i * 2 + 1]]), out: !!x }));
const center = (s: Stroke): V => { const b = boxOf(s); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };
/** 글을 바꾸어도 가운데가 그대로인 방 이름 */
export const retag = (s: Stroke, r: RoomTag, at = center(s)): Stroke => roomStroke(at, r, { id: s.id, c: s.c, w: s.w, at: s.at, x: s.x });
/** 면적이 적힌 글을 베껴 옮기면 그 둘레도 함께 옮긴다 */
export const carried = (s: Stroke, to: (p: V) => V): Stroke => (s.r?.m ? retag(s, { ...s.r, m: areaOf(loopsOf(s.r.m).map((l) => ({ ...l, p: l.p.map(to) }))) }) : s);
/** 잰 면적을 적을 방 이름. 그 안에 방 이름이 하나뿐이면 거기에 함께 적고, 아니면 null */
export function tagFor(loops: readonly Loop[], rooms: Field['rooms']): Field['rooms'][number] | null {
  const inn = rooms.filter(({ s }) => within(loops, center(s)));
  return inn.length === 1 ? inn[0] : null;
}

/** 벽이나 블록을 옮긴 뒤의 면적. 그것을 따라 그은 변만 함께 옮긴다. 바뀐 것이 없으면 그대로 */
export function reArea(m: Area, was: Pick<Field, 'walls' | 'syms'>, now: Pick<Field, 'walls' | 'syms'>): Area {
  const key = (w: Wall) => `${w.id}.${w.i}`;
  const [old, next] = [was, now].map((f) => [...f.walls, ...edgeWalls(f.syms)]);
  const at = new Map(next.map((w) => [key(w), w]));
  const stood = (x: Wall) => old.some((w) => dist(w.a, x.a) < 0.01 && dist(w.b, x.b) < 0.01);
  let any = false;
  /** 모두 똑같이 옮겨졌으면 그만큼. 벽에 닿지 않은 변도 함께 옮긴다. */
  let shift: V | null = null;
  let even = true;
  const lines = loopsOf(m).map(({ p, out }) => ({ out, sides: p.map((a, i) => {
    const b = p[(i + 1) % p.length];
    const own = old.filter((w) => cover(a, b, [w]) > 0.3).sort((x, y) => cover(a, b, [y]) - cover(a, b, [x]))[0];
    const to = own && at.get(key(own));
    const moved = !!to && cover(a, b, next) < 0.98 && !stood(to) && Math.abs(cross(unit(own.a, own.b), unit(to.a, to.b))) < 0.3;
    if (!moved) return { a, b, p: a, u: unit(a, b), on: !!own };
    any = true;
    const d = sub(to.a, own.a);
    if (shift && dist(shift, d) > 0.02) even = false;
    shift ??= d;
    return { a, b, p: to.a, u: unit(to.a, to.b), on: true };
  }) }));
  if (!any) return m;
  const move = even && shift && lines[0].sides.every((s) => !s.on || dist(foot(s.a, s), s.a) > 0.01 || Math.abs(cross(s.u, shift!)) < 0.01) ? (shift as V) : null;
  const loops = lines.map(({ out, sides }) => ({ out, p: move ? sides.map(({ a }): V => [a[0] + move[0], a[1] + move[1]]) : corners(sides) }));
  return loops.every((l) => l.p.length > 2) ? areaOf(loops) : m;
}
