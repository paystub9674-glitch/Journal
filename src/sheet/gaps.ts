import { dimEnds, dimStroke, upright, type Dim } from './dims';
import type { Stroke } from './ink';
import { MM } from './look';
import { corners, frameOf, resit, touch, type Frame, type SymAt } from './symbols';
import { cover, dist, meet, onWall, TOUCH, unit, type V, type Wall } from './walls';

/*
 * 블록에서 벽까지, 블록에서 블록까지, 그리고 블록의 크기를 잰 치수. 벽을 따라 잰 치수와 달리 블록을 옮기면 따라간다.
 */
/** 재면서 생긴 오차로 보는 만큼(mm) */
export const OFF = 6;
/** 미루어 알아낸 치수를 끊는 단위(mm) */
export const STEP10 = 10;
const dot = (p: V, q: V) => p[0] * q[0] + p[1] * q[1];
const side = ([x, y]: V): V => [-y, x];
const spin = ([x, y]: V, a: number): V => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
const level = (u: V, v: V) => Math.abs(dot(u, v)) > 0.9995;

/** 블록의 네 변. n은 바깥쪽이다. 뒤집어도 변의 자리는 같으므로 뒤집은 것은 보지 않는다. */
export function edgesOf(f: Frame): { a: V; b: V; n: V }[] {
  const c = corners({ ...f, flip: false });
  return c.map((a, i) => {
    const b = c[(i + 1) % 4];
    const m: V = [(a[0] + b[0]) / 2 - f.c[0], (a[1] + b[1]) / 2 - f.c[1]];
    const u = unit(a, b);
    const n: V = dot(side(u), m) > 0 ? side(u) : [u[1], -u[0]];
    return { a, b, n };
  });
}

/** 블록의 변도 벽처럼 짚어 잴 수 있게 한 것 */
export const edgeWalls = (syms: readonly SymAt[]): Wall[] => syms.flatMap(({ page, s }) => edgesOf(frameOf(s)).map(({ a, b }, i) => ({ id: s.id, i, page, a, b, w: 0 })));

/** 치수의 한쪽 끝이 닿은 것. n은 블록의 그 변이 향한 쪽, r은 변의 어디쯤인지 */
type End = { sym: string; n: V; r: number } | { wall: Wall; at: V } | { at: V };
/** own 블록 하나의 두 자리(가운데가 0이고 변이 ±1), gap 블록과 다른 것 사이 */
export type Tie = { k: 'own'; id: string; a: V; b: V } | { k: 'gap'; u: V; a: End; b: End };

const inner = (f: Frame, p: V): V => {
  const [x, y] = spin([p[0] - f.c[0], p[1] - f.c[1]], -f.a);
  return [(x * 2) / f.w, (y * 2) / f.h];
};
const outer = (f: Frame, [x, y]: V): V => {
  const v = spin([(x * f.w) / 2, (y * f.h) / 2], f.a);
  return [f.c[0] + v[0], f.c[1] + v[1]];
};

/** 치수가 블록을 재고 있으면 무엇에 닿았는지. 벽을 따라 잰 것이나 블록과 관계없는 것이면 null */
export function tieOf(s: Stroke, { walls, syms }: { walls: readonly Wall[]; syms: readonly SymAt[] }): Tie | null {
  if (!syms.length) return null;
  const { a, b } = dimEnds(s);
  if (dist(a, b) < 0.5) return null;
  const u = unit(a, b);
  const all = syms.map((o) => ({ id: o.s.id, f: frameOf(o.s) }));
  // 벽에 붙은 블록의 변과 벽의 길이가 우연히 같을 수 있다
  const along = s.d!.by !== 'exact' && cover(a, b, walls) > 0.3;
  if (!along) for (const { id, f } of all) {
    const [p, q] = [inner(f, a), inner(f, b)];
    const on = ([x, y]: V) => Math.max((Math.abs(x) - 1) * f.w, (Math.abs(y) - 1) * f.h) < TOUCH * 2 && Math.min(Math.abs(Math.abs(x) - 1) * f.w, Math.abs(Math.abs(y) - 1) * f.h) < TOUCH * 2;
    // 한 변의 두 끝이거나, 마주 보는 두 변 사이
    if (on(p) && on(q) && (Math.abs(p[0] - q[0]) > 1.9 || Math.abs(p[1] - q[1]) > 1.9)) return { k: 'own', id, a: p, b: q };
  }
  if (along) return null;
  const end = (p: V): End => {
    const wall = walls.find((w) => onWall(p, w).d < TOUCH && Math.abs(dot(unit(w.a, w.b), u)) < 0.03);
    if (wall) return { wall, at: p };
    for (const { id, f } of all) for (const e of edgesOf(f)) if (level(e.n, u)) {
      const o = onWall(p, e);
      if (o.d < TOUCH * 1.5) return { sym: id, n: e.n, r: dist(e.a, o.at) / dist(e.a, e.b) };
    }
    return { at: p };
  };
  const [x, y] = [end(a), end(b)];
  return 'sym' in x || 'sym' in y ? { k: 'gap', u, a: x, b: y } : null;
}

/** 옮긴 뒤의 블록과 벽 */
export interface Now {
  /** 없어졌으면 null */
  sym: (id: string) => Frame | null;
  wall: (w: Wall, at: V) => { a: V; b: V } | null;
  free: (p: V) => V;
}
/**
 * 옮긴 뒤에 그 치수가 재야 할 두 끝. 더는 마주 보지 않으면 null
 * @param turn 블록이 돌아간 각도. 함께 돌린 것들의 사이도 이어서 잰다.
 */
export function retie(t: Tie, now: Now, turn = 0): { a: V; b: V } | null {
  if (t.k === 'own') {
    const f = now.sym(t.id);
    return f && { a: outer(f, t.a), b: outer(f, t.b) };
  }
  for (const by of turn ? [0, turn] : [0]) {
    const d = spin(t.u, by);
    const w = side(d);
    const face = (e: End): { lo: number; hi: number; at: (c: number) => number; c: number | null } | null => {
      if (!('sym' in e) && !('wall' in e)) { const g = dot(now.free(e.at), d); return { lo: -Infinity, hi: Infinity, at: () => g, c: null }; }
      let l: { a: V; b: V } | null | undefined;
      if ('sym' in e) {
        const f = now.sym(e.sym);
        const n = spin(e.n, by);
        l = f && edgesOf(f).find((q) => dot(q.n, n) > 0.9995);
      } else l = now.wall(e.wall, e.at);
      if (!l || Math.abs(dot(unit(l.a, l.b), d)) > 0.03) return null;
      const [p, q, g, k] = [dot(l.a, w), dot(l.b, w), dot(l.a, d), dot(l.b, d)];
      return { lo: Math.min(p, q), hi: Math.max(p, q), at: (c) => g + ((k - g) * (c - p)) / (q - p), c: 'sym' in e ? p + (q - p) * e.r : null };
    };
    const [x, y] = [face(t.a), face(t.b)];
    if (!x || !y) continue;
    const [lo, hi] = [Math.max(x.lo, y.lo), Math.min(x.hi, y.hi)];
    const c = Math.min(hi, Math.max(lo, x.c ?? y.c ?? 0));
    const [from, to] = [x.at(c), y.at(c)];
    if (hi - lo < 0.5 || to - from < 1) continue;
    const p = (g: number): V => [d[0] * g + w[0] * c, d[1] * g + w[1] * c];
    return { a: p(from), b: p(to) };
  }
  return null;
}
/** 두 점 사이를 가로막는 벽이 있는지 */
export function blocked(a: V, b: V, walls: readonly Wall[]): boolean {
  const u = unit(a, b);
  const l = dist(a, b);
  return walls.some((w) => {
    const x = meet(a, u, w.a, unit(w.a, w.b));
    if (!x || onWall(x, w).d > 0.01) return false;
    const t = (x[0] - a[0]) * u[0] + (x[1] - a[1]) * u[1];
    return t > 1 && t < l - 1;
  });
}

export const tens = (mm: number) => Math.round(mm / STEP10) * STEP10;
/** 그린 길이가 적은 값과 같은지 */
export const agrees = (v: number, a: V, b: V) => Math.abs(dist(a, b) * MM - v) <= OFF;
/**
 * 재는 자리가 바뀐 치수의 값. 그린 것과 맞던 값은 새로 재어 미루어 안 값(노랑)이 되고,
 * 아직 맞추지 않아 그린 것과 다르던 값은 현장에서 잰 것이므로 그대로 둔다.
 */
export function revalue(d: Dim, was: { a: V; b: V }, now: { a: V; b: V }): Dim {
  if (agrees(d.v, now.a, now.b) || (!d.by && !agrees(d.v, was.a, was.b))) return d;
  return { ...d, v: tens(dist(now.a, now.b) * MM), by: 'guess' };
}
/** 치수를 새 자리로 옮긴 것 */
export function moveDim(s: Stroke, a: V, b: V, d: Dim = s.d!): Stroke {
  const e = dimEnds(s);
  const [p, q] = upright(a, b);
  // 치수선이 놓인 쪽을 지킨다
  const u = unit(e.a, e.b);
  const v = unit(a, b);
  const off = spin([e.n[0] * d.o, e.n[1] * d.o], Math.atan2(u[0] * v[1] - u[1] * v[0], dot(u, v)));
  const w = unit(p, q);
  return dimStroke(p, q, { ...d, o: off[0] * w[1] - off[1] * w[0] }, s.n![0].h, { id: s.id, c: s.c, w: s.w, at: s.at });
}

interface Things { walls: readonly Wall[]; syms: readonly SymAt[]; /** 문과 창. 치수가 그 위에 놓이지 않게 비킨다. */ opens?: readonly { a: V; b: V }[] }
/**
 * 블록이나 벽을 바꾼 뒤, 블록을 잰 치수가 따라간 모습. 따라갈 것이 없으면 undefined, 더는 잴 수 없으면 null
 */
export function trail(s: Stroke, old: Things, now: Things): Stroke | null | undefined {
  const t = tieOf(s, old);
  if (!t) return undefined;
  const frames = (l: readonly SymAt[]) => (id: string) => { const o = l.find((q) => q.s.id === id); return o ? frameOf(o.s) : null; };
  const [was, is] = [frames(old.syms), frames(now.syms)];
  const own = t.k === 'own' ? [t.id] : [t.a, t.b].flatMap((e) => ('sym' in e ? [e.sym] : []));
  const same = (a: Frame | null, b: Frame | null) => !!a && !!b && dist(a.c, b.c) < 0.01 && Math.abs(a.a - b.a) < 1e-4 && Math.abs(a.w - b.w) < 0.01 && Math.abs(a.h - b.h) < 0.01;
  const wall = (w: Wall, at: V) => {
    const q = now.walls.find((x) => x.id === w.id && x.i === w.i) ?? now.walls.find((x) => onWall(at, x).d < TOUCH && level(unit(x.a, x.b), unit(w.a, w.b)));
    return q ?? null;
  };
  const still = (e: End) => !('wall' in e) || onWall(e.at, wall(e.wall, e.at) ?? { a: [1e9, 1e9], b: [1e9, 1e9] }).d < 0.01;
  if (own.every((id) => same(was(id), is(id))) && (t.k === 'own' || (still(t.a) && still(t.b)))) return undefined;
  const turn = own.map((id) => { const [a, b] = [was(id), is(id)]; return a && b ? b.a - a.a : 0; }).find((a) => Math.abs(a) > 1e-4) ?? 0;
  const e = dimEnds(s);
  const to = retie(t, { sym: is, wall, free: (p) => p }, turn);
  if (!to || (t.k === 'gap' && blocked(to.a, to.b, now.walls))) return null;
  return moveDim(s, to.a, to.b, revalue(s.d!, e, to));
}

export interface Gap {
  /** 서로 맞닿아 함께 움직이는 블록들 */
  ids: string[];
  /** 블록의 변에서 벽까지 */
  a: V;
  b: V;
  /** 블록에서 벽 쪽 */
  n: V;
  wall: Wall;
}
/** 맞닿은 블록들을 한 무리로 */
export function flocks(syms: readonly SymAt[]): { id: string; f: Frame }[][] {
  const rest = syms.map((o) => ({ id: o.s.id, f: frameOf(o.s) }));
  const out: (typeof rest)[] = [];
  while (rest.length) {
    const l = [rest.shift()!];
    for (let i = 0; i < l.length; i++) for (let k = rest.length - 1; k >= 0; k--) if (touch(l[i].f, rest[k].f)) l.push(...rest.splice(k, 1));
    out.push(l);
  }
  return out;
}
/** 무리의 한쪽 끝에서 그쪽 벽까지. 벽이 없거나 다른 블록에 가려지면 null. 벽에 붙어 있으면 길이가 0이다. */
function reach(l: readonly { id: string; f: Frame }[], d: V, walls: readonly Wall[], others: readonly Frame[], opens: readonly { a: V; b: V }[] = []): Gap | null {
  const end = l.flatMap(({ f }) => edgesOf(f).filter((e) => dot(e.n, d) > 0.9995)).sort((x, y) => dot(y.a, d) - dot(x.a, d))[0];
  if (!end) return null;
  // 변의 가운데에서 재되, 문이나 창에 닿으면 옆으로 비킨다
  const from = (r: number) => see(l, d, [end.a[0] + (end.b[0] - end.a[0]) * r, end.a[1] + (end.b[1] - end.a[1]) * r], walls, others);
  const mid = from(0.5);
  const door = (g: Gap) => opens.some((o) => onWall(g.b, o).d < 1);
  if (!mid || dist(mid.a, mid.b) < 1 || !door(mid)) return mid;
  return [0.3, 0.7, 0.12, 0.88].map(from).find((g) => g && g.wall === mid.wall && !door(g)) ?? mid;
}
function see(l: readonly { id: string }[], d: V, a: V, walls: readonly Wall[], others: readonly Frame[]): Gap | null {
  let best: { t: number; at: V; wall: Wall | null } | null = null;
  const look = (p: V, q: V, wall: Wall | null) => {
    const x = meet(a, d, p, unit(p, q));
    if (!x || onWall(x, { a: p, b: q }).d > 0.01) return;
    const t = (x[0] - a[0]) * d[0] + (x[1] - a[1]) * d[1];
    // 벽의 굵기만큼 들어가 놓인 것도 붙은 것으로 본다
    if (t > (wall ? -2 : 0.01) && t < (best?.t ?? Infinity)) best = { t, at: x, wall };
  };
  for (const w of walls) look(w.a, w.b, w);
  for (const f of others) for (const e of edgesOf(f)) look(e.a, e.b, null);
  const hit = best as { t: number; at: V; wall: Wall | null } | null;
  return hit?.wall && Math.abs(dot(unit(hit.wall.a, hit.wall.b), d)) < 0.03 ? { ids: l.map((o) => o.id), a, b: hit.t < 1 ? a : hit.at, n: d, wall: hit.wall } : null;
}
/** 블록 하나에서 그쪽으로 얼마나 비어 있는지 */
export const reachOf = (f: Frame, d: V, walls: readonly Wall[], others: readonly Frame[]): number => {
  const g = reach([{ id: '', f }], d, walls, others);
  return g ? dist(g.a, g.b) : others.some((o) => touch(f, o) && edgesOf(o).some((e) => dot(e.n, d) < -0.9995 && Math.abs(dot(e.a, d) - dot(edgesOf(f).find((q) => dot(q.n, d) > 0.9995)!.a, d)) < 1)) ? 0 : Infinity;
};
/**
 * 블록이 벽에서 얼마나 떨어져 있는지. 무리마다 가로와 세로로 가까운 벽 하나씩 잰다.
 * @returns lean은 벽에 붙어 있어 잴 것이 없는 방향이다
 */
export function gapsOf({ walls, syms, opens }: Things): { gaps: Gap[]; lean: { ids: string[]; n: V }[] } {
  const out = { gaps: [] as Gap[], lean: [] as { ids: string[]; n: V }[] };
  const all = flocks(syms);
  for (const l of all) {
    const others = all.filter((o) => o !== l).flatMap((o) => o.map((q) => q.f));
    const { a } = l[0].f;
    for (const u of [[Math.cos(a), Math.sin(a)], [-Math.sin(a), Math.cos(a)]] as V[]) {
      const two = [u, [-u[0], -u[1]] as V].map((d) => reach(l, d, walls, others, opens)).filter((g) => g !== null);
      if (two.some((g) => dist(g.a, g.b) < 1)) out.lean.push({ ids: l.map((o) => o.id), n: u });
      else if (two.length) out.gaps.push(two.reduce((m, g) => (dist(g.a, g.b) < dist(m.a, m.b) - 0.01 ? g : m)));
    }
  }
  return out;
}

/**
 * 기둥처럼 크기가 자유로운 블록의 두 변 사이를 적은 크기로 바꾼다. 벽에 붙은 변은 그대로 두고, 아니면 가운데를 지킨다.
 * @returns 바꾼 블록과 새로 재는 자리. 그 블록의 크기를 잰 것이 아니면 null
 */
export function regrow({ s }: SymAt, a: V, b: V, mm: number, walls: readonly Wall[]): { s: Stroke; a: V; b: V } | null {
  const f = frameOf(s);
  const [p, q] = [inner(f, a), inner(f, b)];
  const i = Math.abs(p[0] - q[0]) > 1.9 ? 0 : 1;
  const long = mm / MM;
  if (!s.y.free || Math.abs(p[i] - q[i]) < 1.9 || [p, q].some((v) => Math.abs(v[0]) > 1.05 || Math.abs(v[1]) > 1.05) || long < 2) return null;
  const e = edgesOf(f);
  const by = long - (i ? f.h : f.w);
  const [x, y] = i ? [e[0], e[2]] : [e[3], e[1]];
  const d = reachOf(f, x.n, walls, []) < 1 ? y.n : reachOf(f, y.n, walls, []) < 1 ? x.n : ([0, 0] as V);
  const to: Frame = { ...f, [i ? 'h' : 'w']: long, c: [f.c[0] + (d[0] * by) / 2, f.c[1] + (d[1] * by) / 2] };
  return { s: resit(s, to), a: outer(to, p), b: outer(to, q) };
}
