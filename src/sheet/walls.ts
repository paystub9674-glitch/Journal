import type { Stroke } from './ink';
import type { Catch } from './source';
import type { Geo } from './shapes';

/*
 * 종이에 그린 반듯한 선을 벽으로 다룬다. 좌표는 쪽 좌표이고, 벽은 늘 두 점을 잇는 곧은 변 하나다.
 */
export type V = [number, number];
export interface Wall {
  /** 획이 적혀 있는 쪽과 획, 그 획의 몇 번째 변인지 */
  page: number;
  id: string;
  i: number;
  a: V;
  b: V;
  /** 선의 굵기 */
  w: number;
}

/** 이만큼(쪽 좌표) 가까우면 맞닿은 것으로 본다 */
export const TOUCH = 0.6;

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]];
export const dist = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cross = (a: V, b: V) => a[0] * b[1] - a[1] * b[0];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1];
export const unit = (a: V, b: V): V => {
  const l = dist(a, b) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
};
const parallel = (u: V, v: V, tol = 0.02) => Math.abs(cross(u, v)) < tol;

export const isWall = (s: Stroke) => s.t === 'pen' && !s.n && !s.x && !s.o && !s.y && (s.g?.k === 'line' || s.g?.k === 'poly');

/** 벽 위에서 p에 가장 가까운 자리와 거리. t는 a에서 b까지의 비율 */
export function onWall(p: V, { a, b }: Pick<Wall, 'a' | 'b'>): { at: V; d: number; t: number } {
  const v = sub(b, a);
  const l = dot(v, v);
  const t = l ? Math.max(0, Math.min(1, dot(sub(p, a), v) / l)) : 0;
  const at: V = [a[0] + v[0] * t, a[1] + v[1] * t];
  return { at, d: dist(p, at), t };
}

/** 획들의 벽. dy만큼 내려 기준 쪽의 좌표로 맞춘다. */
export function wallsIn(list: readonly Stroke[], page: number, dy = 0): Wall[] {
  return list.filter(isWall).flatMap((s) => {
    const { p } = s.g!;
    const v: V[] = [];
    for (let i = 0; i + 1 < p.length; i += 2) v.push([p[i]!, p[i + 1]! + dy]);
    const closed = s.g!.k === 'poly' && (s.g as { closed: boolean }).closed;
    return v.flatMap((a, i): Wall[] => {
      const b = v[i + 1] ?? (closed ? v[0] : null);
      return b && dist(a, b) > TOUCH ? [{ page, id: s.id, i, a, b, w: s.w }] : [];
    });
  });
}

/** 손가락이나 펜으로 짚은 벽 */
export function hitWall(walls: readonly Wall[], p: V, r: number): Wall | null {
  let best: Wall | null = null;
  let least = r;
  for (const w of walls) {
    const { d } = onWall(p, w);
    if (d < least) [least, best] = [d, w];
  }
  return best;
}

/** 다른 벽이 중간에 닿거나 가로지르는 자리(a에서 b까지의 비율). 가까운 순서대로 */
export function joints(w: Pick<Wall, 'a' | 'b'>, walls: readonly Wall[]): number[] {
  const l = dist(w.a, w.b);
  const u = unit(w.a, w.b);
  const out: number[] = [];
  for (const o of walls) {
    if (parallel(u, unit(o.a, o.b))) continue;
    const x = meet(w.a, u, o.a, unit(o.a, o.b));
    if (!x || onWall(x, o).d > TOUCH) continue;
    const t = dot(sub(x, w.a), u) / l;
    if (t * l > TOUCH * 2 && (1 - t) * l > TOUCH * 2 && !out.some((q) => Math.abs(q - t) * l < TOUCH * 2)) out.push(t);
  }
  return out.sort((a, b) => a - b);
}
/** 칸막이가 닿은 데마다 나눈 벽. 닿은 것이 없으면 벽 하나 그대로다. */
export function partsOf(w: Pick<Wall, 'a' | 'b'>, walls: readonly Wall[]): { a: V; b: V }[] {
  const all = [0, ...joints(w, walls), 1];
  const at = (q: number): V => (q === 0 ? w.a : q === 1 ? w.b : [w.a[0] + (w.b[0] - w.a[0]) * q, w.a[1] + (w.b[1] - w.a[1]) * q]);
  return all.slice(1).map((q, i) => ({ a: at(all[i]), b: at(q) }));
}

/** 두 직선이 만나는 자리 */
export function meet(p: V, u: V, q: V, v: V): V | null {
  const d = cross(u, v);
  if (Math.abs(d) < 1e-6) return null;
  const t = cross(sub(q, p), v) / d;
  return [p[0] + u[0] * t, p[1] + u[1] * t];
}
const touching = (x: Wall, y: Wall) => {
  if ([x.a, x.b].some((p) => onWall(p, y).d < TOUCH) || [y.a, y.b].some((p) => onWall(p, x).d < TOUCH)) return true;
  const at = meet(x.a, unit(x.a, x.b), y.a, unit(y.a, y.b));
  return !!at && onWall(at, x).d < TOUCH && onWall(at, y).d < TOUCH;
};

/** 맞닿아 이어진 획들의 id. 가까운 것부터 */
export function linked(id: string, walls: readonly Wall[]): string[] {
  const by = new Map<string, Wall[]>();
  for (const w of walls) by.set(w.id, [...(by.get(w.id) ?? []), w]);
  const out = [id];
  for (let i = 0; i < out.length; i++)
    for (const [k, list] of by) if (!out.includes(k) && list.some((w) => by.get(out[i])?.some((q) => touching(w, q)))) out.push(k);
  return out;
}

/** 이어진 벽 가운데 아직 치수가 없는 다음 벽. 같은 획을 한 바퀴 돌고, 이어진 다른 획으로 넘어간다. */
export function nextWall(w: Wall, walls: readonly Wall[], done: (w: Wall) => boolean): Wall | null {
  const own = walls.filter((x) => x.id === w.id);
  const at = own.findIndex((x) => x.i === w.i);
  const rest = linked(w.id, walls).slice(1).flatMap((id) => walls.filter((x) => x.id === id));
  return [...own.slice(at + 1), ...own.slice(0, at), ...rest].find((x) => !done(x)) ?? null;
}

/** a와 b를 잇는 자리가 벽으로 얼마나 덮여 있는지(0~1) */
export function cover(a: V, b: V, walls: readonly Wall[]): number {
  const l = dist(a, b);
  if (!l) return 0;
  const u = unit(a, b);
  const parts: [number, number][] = [];
  for (const w of walls) {
    if (!parallel(u, unit(w.a, w.b)) || Math.abs(cross(u, sub(w.a, a))) > TOUCH * 2) continue;
    const [s, t] = [dot(sub(w.a, a), u) / l, dot(sub(w.b, a), u) / l].sort((x, y) => x - y);
    if (Math.min(1, t) > Math.max(0, s)) parts.push([Math.max(0, s), Math.min(1, t)]);
  }
  let [sum, end] = [0, 0];
  for (const [s, t] of parts.sort((x, y) => x[0] - y[0])) {
    sum += Math.max(0, t - Math.max(s, end));
    end = Math.max(end, t);
  }
  return sum;
}

/* ---------- 붙이기 ---------- */
export interface Joined { g: Geo; /** 달라붙은 자리 */ marks: { at: V; k: Catch['k'] }[] }

const level = (a: V, b: V): 'h' | 'v' | null => (Math.abs(a[1] - b[1]) < 1e-6 ? 'h' : Math.abs(a[0] - b[0]) < 1e-6 ? 'v' : null);
const ends = (walls: readonly Wall[]) => walls.flatMap((w) => [w.a, w.b]);
const closest = (p: V, list: V[], r: number) => list.reduce<{ at: V; d: number } | null>((m, q) => { const d = dist(p, q); return d <= (m?.d ?? r) ? { at: q, d } : m; }, null);

/** p에서 u 쪽으로 난 선이 가까운 벽과 만나는 자리 */
function reach(p: V, u: V, walls: readonly Wall[], r: number): V | null {
  let best: V | null = null;
  let least = r;
  for (const w of walls) {
    const v = unit(w.a, w.b);
    if (parallel(u, v, 0.25)) continue;
    const x = meet(p, u, w.a, v);
    if (!x || onWall(x, w).d > r * 0.6) continue;
    const at = onWall(x, w).d > 1e-6 ? onWall(x, w).at : x;
    const d = dist(p, at);
    if (d < least) [least, best] = [d, at];
  }
  return best;
}

/** 새로 그린 선의 양 끝을 가까운 모서리나 벽에 붙인다. 가로세로인 선은 붙인 뒤에도 가로세로다. */
export function join(g: Geo, walls: readonly Wall[], r: number): Joined {
  if (!walls.length || (g.k !== 'line' && g.k !== 'poly')) return { g, marks: [] };
  if (g.k === 'poly' && g.closed) return fitRoom(g, walls, r);
  const v: V[] = [];
  for (let i = 0; i < g.p.length; i += 2) v.push([g.p[i]!, g.p[i + 1]!]);
  const marks: Joined['marks'] = [];
  const n = v.length - 1;
  const corners = ends(walls);
  const flat = v.slice(1).map((q, i) => level(v[i], q));
  const fixed = [false, false];
  const hits = [closest(v[0], corners, r), closest(v[n], corners, r)];
  // 가로세로인 한 줄은 더 가까운 모서리에 높이를 맞춘다. 두 모서리의 높이가 다르면 다른 끝은 벽에 붙인다.
  if (n === 1 && flat[0] && hits[0] && hits[1]) {
    const c = flat[0] === 'h' ? 1 : 0;
    if (Math.abs(hits[0].at[c] - hits[1].at[c]) > TOUCH) hits[hits[0].d <= hits[1].d ? 1 : 0] = null;
  }
  for (const e of [0, 1]) {
    const hit = hits[e];
    if (!hit) continue;
    const [i, k] = e ? [n, n - 1] : [0, 1];
    v[i] = [...hit.at];
    const f = flat[e ? n - 1 : 0];
    if (f && !(n === 1 && fixed[1 - e])) v[k] = f === 'h' ? [v[k][0], hit.at[1]] : [hit.at[0], v[k][1]];
    fixed[e] = true;
    marks.push({ at: hit.at, k: 'end' });
  }
  for (const e of [0, 1]) {
    if (fixed[e]) continue;
    const [i, k] = e ? [n, n - 1] : [0, 1];
    const at = reach(v[i], unit(v[k], v[i]), walls, r);
    if (!at) continue;
    v[i] = at;
    marks.push({ at, k: 'end' });
  }
  // 붙이다가 길이가 사라질 만큼 짧은 선이면 그대로 둔다
  if (v.some((q, i) => i && dist(q, v[i - 1]) < TOUCH * 2)) return { g, marks: [] };
  return { g: { ...g, p: v.flat() } as Geo, marks };
}

/** 새 방의 벽을 가까이 나란한 벽에 겹친다. 옆방과 벽을 함께 쓴다. */
function fitRoom(g: Extract<Geo, { k: 'poly' }>, walls: readonly Wall[], r: number): Joined {
  const v: V[] = [];
  for (let i = 0; i < g.p.length; i += 2) v.push([g.p[i], g.p[i + 1]]);
  const n = v.length;
  const sides = v.map((a, i) => ({ a, b: v[(i + 1) % n], f: level(a, v[(i + 1) % n]) }));
  const marks: Joined['marks'] = [];
  if (sides.some((s) => !s.f)) {
    // 비스듬한 벽이 있는 방은 모서리만 맞춘다
    const corners = ends(walls);
    const to = v.map((q) => {
      const c = closest(q, corners, r);
      if (c) marks.push({ at: c.at, k: 'end' });
      return c?.at ?? q;
    });
    return { g: { ...g, p: to.flat() }, marks };
  }
  const to = v.map((q): V => [...q]);
  sides.forEach(({ a, b, f }, i) => {
    const [c, o] = f === 'h' ? [1, 0] : [0, 1];
    const [s, t] = [Math.min(a[o], b[o]), Math.max(a[o], b[o])];
    let least = r;
    let at: number | null = null;
    for (const w of walls) {
      if (level(w.a, w.b) !== f) continue;
      const [x, y] = [Math.min(w.a[o], w.b[o]), Math.max(w.a[o], w.b[o])];
      const d = Math.abs(w.a[c] - a[c]);
      if (d < least && x < t + r && y > s - r) [least, at] = [d, w.a[c]];
    }
    if (at === null) return;
    to[i][c] = to[(i + 1) % n][c] = at;
    marks.push({ at: to[i], k: 'end' }, { at: to[(i + 1) % n], k: 'end' });
  });
  if (to.some((q, i) => dist(q, to[(i + 1) % n]) < r)) return { g, marks: [] };
  return { g: { ...g, p: to.flat() }, marks };
}

/**
 * 치수를 잴 점이 달라붙을 자리: 모서리, 칸막이가 닿은 곳, 문과 창의 가장자리(more), 벽
 * @param only 벽의 위만 본다. 모서리는 따로 찾은 것이다.
 */
export function catchWall(p: V, walls: readonly Wall[], r: number, prev?: V, more: readonly V[] = [], only = false): { at: V; k: Catch['k'] | null } {
  const spots = only ? [] : [...more, ...walls.flatMap((w) => [w.a, w.b, ...joints(w, walls).map((t): V => [w.a[0] + (w.b[0] - w.a[0]) * t, w.a[1] + (w.b[1] - w.a[1]) * t])])];
  const c = closest(p, spots, r);
  if (c && !(prev && dist(c.at, prev) < TOUCH)) return { at: c.at, k: 'end' };
  const near = walls.map((w) => ({ w, ...onWall(p, w) })).filter((x) => x.d < r).sort((a, b) => a.d - b.d);
  if (prev) {
    for (const { w } of near) {
      const foot = onWall(prev, w);
      if (foot.t > 0 && foot.t < 1 && foot.d > TOUCH && dist(foot.at, p) < r * 1.4) return { at: foot.at, k: 'perp' };
    }
    if (!near.length) {
      const [dx, dy] = sub(p, prev);
      if (Math.abs(dy) < Math.abs(dx) * 0.08) return { at: [p[0], prev[1]], k: null };
      if (Math.abs(dx) < Math.abs(dy) * 0.08) return { at: [prev[0], p[1]], k: null };
    }
  }
  return near.length ? { at: near[0].at, k: 'near' } : { at: p, k: null };
}

/** 치수를 놓을 쪽. 벽이 없는 바깥이 먼저이고, 양쪽 모두 방이면 넓은 쪽이다. n은 +1일 때의 방향 */
export function openSide(a: V, b: V, n: V, walls: readonly Wall[]): 1 | -1 {
  const far = 1e5;
  const room = (d: 1 | -1) => {
    let sum = 0;
    for (const t of [0.2, 0.5, 0.8]) {
      const p: V = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const u: V = [n[0] * d, n[1] * d];
      let least = far;
      for (const w of walls) {
        const x = meet(p, u, w.a, unit(w.a, w.b));
        const k = x ? dot(sub(x, p), u) : 0;
        if (x && k > TOUCH * 2 && k < least && onWall(x, w).d < TOUCH) least = k;
      }
      sum += least;
    }
    return sum;
  };
  return room(-1) > room(1) * 1.02 ? -1 : 1;
}
