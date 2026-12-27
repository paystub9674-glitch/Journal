import { dimEnds } from './dims';
import type { Field } from './field';
import { agrees, tieOf } from './gaps';
import { dist, meet, onWall, TOUCH, unit, type V, type Wall } from './walls';

/*
 * 손으로 그린 평면을 적은 치수대로 맞춘다. 결과의 좌표는 mm이고, 종이처럼 y가 아래로 간다.
 *
 * 가로 벽 위의 점은 높이를, 세로 벽 위의 점은 왼쪽에서의 거리를 함께 쓴다. 그래서 맞춘 뒤에도 벽이 기울지 않는다.
 * 적은 치수는 그 자리들 사이의 거리이므로, 치수를 따라 이어 가면 적은 값 그대로 자리가 정해진다.
 * 이어지다가 같은 자리로 돌아왔는데 값이 다르면 서로 맞지 않는 치수다.
 * 치수가 없는 곳은 양옆의 정해진 자리 사이를 그린 비율로 나눈다.
 */

/** 이만큼(mm)까지 어긋난 것은 재면서 생긴 오차로 본다 */
export const SLACK = 5;
/** 가로나 세로로 보는 기울기. 1도쯤이다. */
const LEVEL = 0.02;
/** 어림한 길이는 이만큼(mm)씩 끊는다 */
const ROUND = 10;
/** 어림한 토막은 아무리 끼어도 그린 길이의 이만큼은 남긴다 */
const LEAST = 0.15;
/** 치수가 없는 문과 창의 너비를 끊는 단위(mm) */
const DOOR = 50;

/** 서로 맞지 않는 치수. one을 모두 더한 것과 two를 모두 더한 것이 같아야 한다. */
export interface Clash {
  /** sum 더한 값이 다르다, over 안의 치수가 바깥 치수보다 길다, slant 비스듬한 벽이 다른 치수와 맞지 않는다 */
  k: 'sum' | 'over' | 'slant';
  one: { id: string; v: number }[];
  two: { id: string; v: number }[];
  gap: number;
}
/** 벽의 한 토막. 칸막이나 문이 닿은 자리마다 나뉜다. */
export interface Seg {
  w: Wall;
  /** 종이에서의 두 끝 */
  a: V;
  b: V;
  /** 맞춘 뒤의 두 끝 */
  p: V;
  q: V;
  /** 적은 치수로 길이와 자리가 정해졌다. 아니면 그린 비율로 어림한 것이다. */
  known: boolean;
}
export interface Fit {
  clash: Clash[];
  /** 종이 1이 몇 mm인지. 치수들의 가운데 값이다. */
  scale: number;
  segs: Seg[];
  /** 치수마다 잰 두 끝. along은 재는 방향이고, 비스듬한 벽을 잰 것이면 없다. */
  dims: Map<string, { a: V; b: V; along?: V }>;
  opens: Map<string, { a: V; b: V }>;
  /** 종이의 자리를 맞춘 뒤의 자리로. 둘레의 벽 사이에서 놓인 비율을 지킨다. */
  carry: (p: V) => V;
}

class Same {
  private readonly up: number[];
  constructor(n: number) {
    this.up = Array.from({ length: n }, (_, i) => i);
  }
  of(i: number): number {
    while (this.up[i] !== i) i = this.up[i] = this.up[this.up[i]];
    return i;
  }
  tie(i: number, j: number) {
    this.up[this.of(i)] = this.of(j);
  }
}

interface Edge { i: number; j: number; /** j의 자리에서 i의 자리를 뺀 값 */ v: number; from: { id: string; v: number }[] }
/** 한 방향의 자리들. 치수로 이어진 자리끼리는 사이가 정해져 있다. */
class Axis {
  /** 이어진 무리의 번호와 그 안에서의 자리 */
  readonly comp: number[];
  readonly pos: number[];
  private readonly has: number[][];
  private readonly next: { to: number; v: number; e: Edge }[][];
  constructor(n: number) {
    this.comp = Array.from({ length: n }, (_, i) => i);
    this.pos = new Array<number>(n).fill(0);
    this.has = this.comp.map((i) => [i]);
    this.next = this.comp.map(() => []);
  }
  size(i: number) {
    return this.has[this.comp[i]].length;
  }
  linked(i: number, j: number) {
    return this.comp[i] === this.comp[j];
  }
  gap(i: number, j: number) {
    return this.pos[j] - this.pos[i];
  }
  add(e: Edge) {
    const by = this.pos[e.i] + e.v - this.pos[e.j];
    const [keep, gone] = [this.comp[e.i], this.comp[e.j]];
    for (const q of this.has[gone]) {
      this.pos[q] += by;
      this.comp[q] = keep;
      this.has[keep].push(q);
    }
    this.has[gone] = [];
    this.next[e.i].push({ to: e.j, v: e.v, e });
    this.next[e.j].push({ to: e.i, v: -e.v, e });
  }
  /** i에서 j까지 거쳐 가는 치수들. 앞으로 간 것과 뒤로 간 것을 나눈다. */
  way(i: number, j: number): { on: Edge['from']; back: Edge['from'] } {
    const came = new Map<number, { at: number; v: number; e: Edge } | null>([[i, null]]);
    for (const at of came.keys()) {
      if (at === j) break;
      for (const { to, v, e } of this.next[at]) if (!came.has(to)) came.set(to, { at, v, e });
    }
    const out = { on: [] as Edge['from'], back: [] as Edge['from'] };
    for (let c = came.get(j); c; c = came.get(c.at)) (c.v > 0 ? out.on : out.back).unshift(...c.e.from);
    return out;
  }
}

interface Step { i: number; /** i보다 뒤에 있어야 하는 자리 */ j: number }
/** 모든 토막의 길이가 1 mm는 남게 놓을 수 있는지 본다. 없으면 서로 막는 토막들을 돌아가는 순서대로 준다. */
function tight(steps: readonly Step[], ax: Axis): Step[] | null {
  const at = new Map<number, number>();
  const from = new Map<number, Step>();
  for (const e of steps) {
    if (ax.linked(e.i, e.j) && ax.gap(e.i, e.j) < 1) return [e];
    at.set(ax.comp[e.i], 0).set(ax.comp[e.j], 0);
  }
  let last: number | null = null;
  for (let n = 0; n <= at.size; n++) {
    last = null;
    for (const e of steps) {
      const [p, q] = [ax.comp[e.i], ax.comp[e.j]];
      const least = at.get(p)! + ax.pos[e.i] - ax.pos[e.j] + 1;
      if (p === q || at.get(q)! >= least - 1e-6) continue;
      at.set(q, least);
      from.set(q, e);
      last = q;
    }
    if (last === null) return null;
  }
  // 끝없이 밀려나는 자리에서 거슬러 가면 도는 길에 닿는다
  let c = last!;
  for (let n = 0; n < at.size; n++) c = ax.comp[from.get(c)!.i];
  const loop: Step[] = [];
  for (let q = c; !loop.length || q !== c; q = ax.comp[loop[0].i]) loop.unshift(from.get(q)!);
  return loop;
}

/** Ax = y를 푼다. A는 대칭이고 늘 풀 수 있는 것만 들어온다. */
function solve(A: Float64Array[], y: Float64Array): Float64Array {
  const n = y.length;
  for (let i = 0; i < n; i++) {
    const p = A[i][i];
    for (let j = i + 1; j < n; j++) {
      const f = A[j][i] / p;
      if (!f) continue;
      for (let q = i; q < n; q++) A[j][q] -= f * A[i][q];
      y[j] -= f * y[i];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    let v = y[i];
    for (let q = i + 1; q < n; q++) v -= A[i][q] * y[q];
    y[i] = v / A[i][i];
  }
  return y;
}
const median = (l: number[]) => l.sort((a, b) => a - b)[Math.floor((l.length - 1) / 2)];
const sum = (l: readonly { v: number }[]) => l.reduce((n, d) => n + d.v, 0);
const quarter = (a: number) => a - Math.round(a / (Math.PI / 2)) * (Math.PI / 2);

/**
 * 벽과 치수가 하나도 없으면 null
 * @param mm 종이 1이 몇 mm인지 정해진 종이(제도)면 그 값. 너비를 적지 않은 문과 창은 놓인 크기 그대로 둔다.
 * @param any 적은 치수가 없어도 그린 크기를 실제 크기로 보고 맞춘다
 */
export function fitDims(field: Pick<Field, 'walls' | 'dims' | 'opens'> & Partial<Pick<Field, 'syms'>>, mm?: number, any = false): Fit | null {
  const { walls, syms = [] } = field;
  // 블록을 잰 치수는 벽을 다 맞춘 뒤에 블록을 옮겨 맞춘다
  const read = field.dims.filter(({ s }) => !tieOf(s, { walls, syms })).map(({ s }) => ({ id: s.id, v: s.d!.v, guess: !!s.d!.by, ...dimEnds(s) })).filter((d) => d.v > 0 && dist(d.a, d.b) > TOUCH);
  const dims = read.filter((d) => !d.guess);
  // 이미 맞춘 도면이면 미루어 안 치수(노랑)도 그대로 믿는다. 아니면 새로 미루어 본다.
  const soft = read.filter((d) => d.guess);
  const firmly = !!mm && dims.every((d) => agrees(d.v, d.a, d.b));
  if (!walls.length || (!dims.length && !(mm && (any || soft.length)))) return null;

  /* ---------- 점 모으기 ---------- */
  const pts: V[] = [];
  const node = (p: V) => {
    const i = pts.findIndex((q) => Math.abs(q[0] - p[0]) < TOUCH && Math.abs(q[1] - p[1]) < TOUCH);
    return i < 0 ? pts.push(p) - 1 : i;
  };
  for (const w of walls) (node(w.a), node(w.b));
  walls.forEach((w, i) => {
    for (const o of walls.slice(i + 1)) {
      const x = meet(w.a, unit(w.a, w.b), o.a, unit(o.a, o.b));
      if (x && onWall(x, w).d < TOUCH && onWall(x, o).d < TOUCH) node(x);
    }
  });
  /** 여기까지가 벽의 끝과 칸막이가 닿은 점이다. 그 뒤는 치수를 재거나 문을 놓은 점이다. */
  const bones = pts.length;
  const spans = [...dims, ...soft].map((d) => ({ ...d, i: node(d.a), j: node(d.b) }));
  const doors = field.opens.map((o) => ({ id: o.s.id, i: node(o.a), j: node(o.b) }));
  /** 벽마다 그 위에 있는 점. 한쪽 끝에서부터 */
  const on = walls.map((w) => pts.map((p, i) => ({ i, ...onWall(p, w) })).filter((q) => q.d < TOUCH * 1.5).sort((x, y) => x.t - y.t).map((q) => q.i));
  const held = new Set(on.flat());
  /** 벽의 끝이나 칸막이가 닿은 점. 문의 끝이나 재기만 한 점은 아니다. */

  /* ---------- 이어진 것끼리 ---------- */
  const group = new Same(pts.length);
  for (const l of on) for (const i of l) group.tie(i, l[0]);
  for (const d of spans) group.tie(d.i, d.j);
  const sets = new Map<number, { walls: number[]; dims: typeof spans; pts: number[] }>();
  const setOf = (i: number) => {
    const k = group.of(i);
    if (!sets.has(k)) sets.set(k, { walls: [], dims: [], pts: [] });
    return sets.get(k)!;
  };
  pts.forEach((_, i) => setOf(i).pts.push(i));
  walls.forEach((_, i) => on[i].length && setOf(on[i][0]).walls.push(i));
  for (const d of spans) setOf(d.i).dims.push(d);

  const ratio = (l: readonly { v: number; a: V; b: V }[]) => median(l.map((d) => d.v / dist(d.a, d.b)));
  const scale = dims.length ? ratio(dims) : mm!;
  const clash: Clash[] = [];
  const at: V[] = pts.map(() => [0, 0]);
  const known = new Map<string, boolean>();
  const levels = new Map<string, V>();
  const key = (i: number, j: number) => (i < j ? `${i}.${j}` : `${j}.${i}`);

  for (const set of sets.values()) {
    if (!set.walls.length) continue;
    const sure0 = set.dims.filter((d) => !d.guess);
    const s = firmly ? mm! : sure0.length ? ratio(sure0) : scale;
    const long = (i: number) => dist(walls[i].a, walls[i].b);
    const tilt = (i: number) => quarter(Math.atan2(walls[i].b[1] - walls[i].a[1], walls[i].b[0] - walls[i].a[0]));
    // 비스듬히 놓인 건물은 그 방향을 가로세로로 삼는다
    const vote = (a: number) => set.walls.reduce((n, i) => n + (Math.abs(quarter(tilt(i) - a)) < LEVEL ? long(i) : 0), 0);
    const best = set.walls.map(tilt).reduce((m, a) => (vote(a) > vote(m) * 1.001 ? a : m), 0);
    const turn = vote(best) > vote(0) * 1.2 ? best : 0;
    const [c, z] = [Math.cos(turn), Math.sin(turn)];
    const here = new Map(set.pts.map((i): [number, V] => [i, turn ? [pts[i][0] * c + pts[i][1] * z, pts[i][1] * c - pts[i][0] * z] : pts[i]]));
    const P = (i: number) => here.get(i)!;
    /** 0이면 가로, 1이면 세로, 비스듬하면 null */
    const level = (i: number, j: number): 0 | 1 | null => {
      const [x, y] = [Math.abs(P(j)[0] - P(i)[0]), Math.abs(P(j)[1] - P(i)[1])];
      return y <= Math.max(x * LEVEL, x > TOUCH * 4 ? TOUCH : 0) ? 0 : x <= Math.max(y * LEVEL, y > TOUCH * 4 ? TOUCH : 0) ? 1 : null;
    };
    // 같은 자리를 함께 쓰는 점들. tie[0]은 x, tie[1]은 y
    const tie = [new Same(pts.length), new Same(pts.length)];
    for (const w of set.walls) {
      const l = on[w];
      const f = level(l[0], l[l.length - 1]);
      if (f !== null) for (const i of l) tie[1 - f].tie(i, l[0]);
    }
    // 벽에 닿지 않은 자리를 잰 치수는 같은 줄에 있는 가까운 벽의 자리를 쓴다
    for (const d of set.dims) {
      const f = level(d.i, d.j);
      if (f === null) continue;
      for (const i of [d.i, d.j]) if (!held.has(i)) {
        const near = set.pts.filter((q) => held.has(q) && Math.abs(P(q)[f] - P(i)[f]) < TOUCH).sort((x, y) => dist(P(x), P(i)) - dist(P(y), P(i)))[0];
        if (near !== undefined) tie[f].tie(i, near);
      }
    }
    const ax = [new Axis(pts.length), new Axis(pts.length)];
    const Q = (f: 0 | 1, i: number) => tie[f].of(i);

    /* ---------- 치수를 따라 자리 잡기 ---------- */
    const put = (f: 0 | 1, i: number, j: number, v: number, from: Edge['from'], k: Clash['k'] = 'sum', slack = SLACK) => {
      const [p, q] = [Q(f, i), Q(f, j)];
      if (p === q) return;
      if (!ax[f].linked(p, q)) return ax[f].add({ i: p, j: q, v, from });
      const off = ax[f].gap(p, q) - v;
      if (Math.abs(off) <= slack) return;
      const { on: go, back } = v > 0 ? ax[f].way(p, q) : ax[f].way(q, p);
      clash.push({ k, one: go, two: [...from, ...back], gap: Math.round(Math.abs(off)) });
    };
    const flat: (typeof spans[number] & { f: 0 | 1 })[] = [];
    let slant: typeof spans = [];
    for (const d of set.dims) {
      const f = level(d.i, d.j);
      if (f === null) { if (!d.guess) slant.push(d); }
      else {
        flat.push({ ...d, f });
        const u: V = f ? [0, Math.sign(P(d.j)[1] - P(d.i)[1])] : [Math.sign(P(d.j)[0] - P(d.i)[0]), 0];
        levels.set(d.id, [u[0] * c - u[1] * z, u[0] * z + u[1] * c]);
      }
    }
    // 긴 치수부터 놓아야 오차가 작은 것끼리는 전체 길이가 적은 값 그대로다
    flat.sort((x, y) => y.v - x.v);
    for (const d of flat) if (!d.guess) put(d.f, d.i, d.j, d.v * Math.sign(P(d.j)[d.f] - P(d.i)[d.f]), [d]);
    slant.sort((x, y) => y.v - x.v);
    while (slant.length) {
      const rest: typeof slant = [];
      for (const d of slant) {
        const D: V = [P(d.j)[0] - P(d.i)[0], P(d.j)[1] - P(d.i)[1]];
        const has = ([0, 1] as const).filter((f) => Q(f, d.i) === Q(f, d.j) || ax[f].linked(Q(f, d.i), Q(f, d.j)));
        const gap = (f: 0 | 1) => (Q(f, d.i) === Q(f, d.j) ? 0 : ax[f].gap(Q(f, d.i), Q(f, d.j)));
        const others = () => has.flatMap((f) => { const w = ax[f].way(Q(f, d.i), Q(f, d.j)); return [...w.on, ...w.back]; });
        if (has.length === 2) {
          const l = Math.hypot(gap(0), gap(1));
          if (Math.abs(l - d.v) > Math.max(SLACK, d.v * 0.003)) clash.push({ k: 'slant', one: others(), two: [d], gap: Math.round(Math.abs(l - d.v)) });
        } else if (has.length === 1) {
          // 한 방향이 정해졌으면 다른 방향은 피타고라스로 나온다
          const f = has[0];
          const o = (1 - f) as 0 | 1;
          const sq = d.v ** 2 - gap(f) ** 2;
          if (sq < 1) clash.push({ k: 'slant', one: others(), two: [d], gap: Math.round(Math.abs(gap(f)) - d.v) });
          else put(o, d.i, d.j, Math.sqrt(sq) * Math.sign(D[o]), [d, ...others()], 'slant');
        } else rest.push(d);
      }
      if (rest.length === slant.length) {
        // 기댈 치수가 없으면 그린 각도를 쓴다
        const d = rest.shift()!;
        const l = dist(P(d.i), P(d.j));
        for (const f of [0, 1] as const) put(f, d.i, d.j, (d.v * (P(d.j)[f] - P(d.i)[f])) / l, [d], 'slant');
      }
      slant = rest;
    }

    /* ---------- 토막마다 살피기 ---------- */
    const parts = set.walls.flatMap((w) => on[w].slice(1).map((j, k) => ({ w, i: on[w][k], j })));
    const sure = (f: 0 | 1, i: number, j: number) => Q(f, i) === Q(f, j) || ax[f].linked(Q(f, i), Q(f, j));
    const facing = new Map(set.walls.map((w) => [w, level(on[w][0], on[w][on[w].length - 1])]));
    const firm = (f: 0 | 1 | null, i: number, j: number) => (f === null ? sure(0, i, j) && sure(1, i, j) : sure(f, i, j));
    for (const w of set.walls) {
      const f = facing.get(w)!;
      const [first, last] = [on[w][0], on[w][on[w].length - 1]];
      // 길이를 아는 벽의 중간에 닿았는데 그 자리를 재지 않았으면, 이 벽이 놓인 자리는 어림한 것이다
      const adrift = f !== null && set.walls.some((o) => {
        const g = facing.get(o);
        const [p, q] = [on[o][0], on[o][on[o].length - 1]];
        return o !== w && g === 1 - f && sure(g, p, q) && on[o].slice(1, -1).some((i) => i < bones && on[w].includes(i) && !sure(g, i, p));
      });
      const whole = !adrift && firm(f, first, last);
      const stops = on[w].filter((i) => i < bones);
      on[w].slice(1).forEach((j, k) => {
        const i = on[w][k];
        const [lo, hi] = [stops.filter((q) => on[w].indexOf(q) <= k).pop() ?? first, stops.find((q) => on[w].indexOf(q) > k) ?? last];
        known.set(`${w}:${key(i, j)}`, whole || (!adrift && firm(f, lo, hi)));
      });
    }
    if (firmly) for (const d of flat) if (d.guess && !ax[d.f].linked(Q(d.f, d.i), Q(d.f, d.j)) && Q(d.f, d.i) !== Q(d.f, d.j)) put(d.f, d.i, d.j, d.v * Math.sign(P(d.j)[d.f] - P(d.i)[d.f]), [d]);
    // 그린 순서대로 토막마다 길이가 남아 있어야 한다. 적은 치수로는 그럴 수 없으면 서로 맞지 않는 것이다.
    const ahead = ([0, 1] as const).map((f) => {
      const list = new Map<string, Step>();
      for (const { w, i, j } of parts) {
        const [p, q] = P(j)[f] > P(i)[f] ? [Q(f, i), Q(f, j)] : [Q(f, j), Q(f, i)];
        if (facing.get(w) === f && p !== q) list.set(`${p}.${q}`, { i: p, j: q });
      }
      return [...list.values()];
    });
    for (const f of [0, 1] as const) {
      let steps = ahead[f];
      for (let n = 0; n < 20; n++) {
        const loop = tight(steps, ax[f]);
        if (!loop) break;
        const c: Clash = { k: 'over', one: [], two: [], gap: 0 };
        loop.forEach((e, k) => {
          const to = loop[(k + 1) % loop.length].i;
          const { on: go, back } = ax[f].way(e.j, to);
          c.two.push(...go);
          c.one.push(...back);
          c.gap += ax[f].gap(e.j, to);
        });
        clash.push({ ...c, gap: Math.max(0, Math.round(c.gap)) });
        steps = steps.filter((e) => !loop.includes(e));
      }
    }

    /* ---------- 치수가 없는 곳은 그린 비율로 ---------- */
    const pos = ([0, 1] as const).map((f) => {
      const own = [...new Set(set.pts.map((i) => Q(f, i)))];
      const comps = [...new Set(own.map((i) => ax[f].comp[i]))];
      const no = new Map(comps.map((k, i) => [k, i]));
      const n = comps.length;
      /** 서로 당기는 자리들. D는 종이에서의 거리다. */
      const pulls: { p: number; q: number; t: number; w: number }[] = [];
      const pull = (i: number, j: number, D: number, w: number) => {
        const [p, q] = [no.get(ax[f].comp[i])!, no.get(ax[f].comp[j])!];
        if (p !== q) pulls.push({ p, q, t: D * s - ax[f].pos[j] + ax[f].pos[i], w });
      };
      for (const { i, j } of parts) if (Q(f, i) !== Q(f, j)) {
        const D = P(j)[f] - P(i)[f];
        pull(Q(f, i), Q(f, j), D, 1 / Math.max(2, Math.abs(D)));
      }
      // 떨어져 있어도 나란히 그린 벽은 나란하게 둔다
      const row = own.map((i) => ({ i, x: P(i)[f] })).sort((a, b) => a.x - b.x);
      row.slice(1).forEach((b, k) => { if (b.x - row[k].x < 2) pull(row[k].i, b.i, b.x - row[k].x, 0.2); });
      const settled = () => {
        const A = Array.from({ length: n }, () => new Float64Array(n));
        const y = new Float64Array(n);
        for (const { p, q, t, w } of pulls) {
          A[p][p] += w; A[q][q] += w; A[p][q] -= w; A[q][p] -= w;
          y[p] -= w * t; y[q] += w * t;
        }
        for (const i of own) {
          const p = no.get(ax[f].comp[i])!;
          A[p][p] += 1e-8;
          y[p] += 1e-8 * (P(i)[f] * s - ax[f].pos[i]);
        }
        return solve(A, y);
      };
      let base = settled();
      // 정해진 치수 사이에 끼어 뒤집히거나 거의 없어진 토막은, 조금이라도 남도록 세게 벌린다
      const held = new Set<Step>();
      for (let k = 0; k < 12; k++) {
        const thin = ahead[f].filter((e) => {
          if (held.has(e) || ax[f].linked(e.i, e.j)) return false;
          const [p, q] = [e.i, e.j].map((i) => base[no.get(ax[f].comp[i])!] + ax[f].pos[i]);
          return q - p < (P(e.j)[f] - P(e.i)[f]) * s * LEAST;
        });
        if (!thin.length) break;
        for (const e of thin) {
          held.add(e);
          const D = Math.abs(P(e.j)[f] - P(e.i)[f]);
          pull(e.i, e.j, D * LEAST * 1.5, 1e3 / Math.max(2, D));
        }
        base = settled();
      }
      // 짧은 토막이 끊다가 뒤집히지 않게 한다
      const round = ahead[f].some((e) => !ax[f].linked(e.i, e.j) && base[no.get(ax[f].comp[e.j])!] + ax[f].pos[e.j] - base[no.get(ax[f].comp[e.i])!] - ax[f].pos[e.i] < ROUND * 2) ? 1 : ROUND;
      // 맨 앞의 자리에서부터 재어 끊는다. 따로따로 끊으면 길이가 한 단위씩 어긋난다.
      const zero = own.map((i) => ({ i, x: base[no.get(ax[f].comp[i])!] + ax[f].pos[i] })).reduce((m, q) => (q.x < m.x ? q : m));
      const from = base[no.get(ax[f].comp[zero.i])!];
      return (i: number) => Math.round((base[no.get(ax[f].comp[Q(f, i)])!] - from) / round) * round + ax[f].pos[Q(f, i)];
    });
    const spot = new Map(set.pts.map((i): [number, V] => [i, [pos[0](i), pos[1](i)]]));

    // 비스듬한 벽에 닿은 칸막이는 그 벽 위로 옮긴다
    for (const w of set.walls) {
      const l = on[w];
      if (level(l[0], l[l.length - 1]) !== null) continue;
      const [p, q] = [spot.get(l[0])!, spot.get(l[l.length - 1])!];
      const alone = (f: 0 | 1, i: number) => ax[f].size(Q(f, i)) === 1 && set.pts.filter((o) => Q(f, o) === Q(f, i)).length === 1;
      for (const i of l.slice(1, -1)) {
        const v = spot.get(i)!;
        const [x, y] = [alone(0, i), alone(1, i)];
        const u = unit(p, q);
        const hit = x && y ? onWall(v, { a: p, b: q }).at : x ? meet(p, u, v, [1, 0]) : y ? meet(p, u, v, [0, 1]) : null;
        if (hit && onWall(hit, { a: p, b: q }).d < 1) spot.set(i, hit);
      }
    }
    // 치수를 적지 않은 문과 창은 흔한 너비로 끊는다. 한쪽 끝이 치수로 정해졌으면 그 끝은 그대로 둔다.
    for (const d of doors) {
      if (!spot.has(d.i) || (sure(0, d.i, d.j) && sure(1, d.i, d.j))) continue;
      const w = set.walls.find((k) => on[k].includes(d.i) && on[k].includes(d.j));
      if (w === undefined) continue;
      const [p, q] = [spot.get(d.i)!, spot.get(d.j)!];
      const l = dist(p, q);
      const u = unit(p, q);
      const fixed = [d.i, d.j].map((i) => ([0, 1] as const).some((f) => Q(f, i) !== Q(f, on[w][0]) && ax[f].size(Q(f, i)) > 1));
      if ((fixed[0] && fixed[1]) || l < DOOR) continue;
      const by = (mm ? Math.round(dist(pts[d.i], pts[d.j]) * mm) : Math.max(DOOR, Math.round(l / DOOR) * DOOR)) - l;
      const half = Math.round(by / 2 / ROUND) * ROUND;
      const [lo, hi] = fixed[0] ? [0, by] : fixed[1] ? [by, 0] : [half, by - half];
      // 옆의 모서리나 다른 문을 넘지 않을 때만
      const others = on[w].filter((i) => i !== d.i && i !== d.j).map((i) => { const v = spot.get(i)!; return (v[0] - p[0]) * u[0] + (v[1] - p[1]) * u[1]; });
      if (others.some((t) => t > -lo - 1 && t < l + hi + 1)) continue;
      spot.set(d.i, [p[0] - u[0] * lo, p[1] - u[1] * lo]);
      spot.set(d.j, [q[0] + u[0] * hi, q[1] + u[1] * hi]);
    }
    for (const [i, [x, y]] of spot) at[i] = turn ? [x * c - y * z, x * z + y * c] : [x, y];
  }

  /* ---------- 떨어져 있는 것들의 자리 ---------- */
  const segs: Seg[] = [];
  const carry = carrier(segs, scale);
  const order = [...sets.values()].filter((g) => g.walls.length).sort((x, y) => y.walls.reduce((n, i) => n + dist(walls[i].a, walls[i].b), 0) - x.walls.reduce((n, i) => n + dist(walls[i].a, walls[i].b), 0));
  for (const g of order) {
    const box = (l: V[]) => [0, 1].map((f) => [Math.min(...l.map((p) => p[f])), Math.max(...l.map((p) => p[f]))]);
    const own = g.pts.filter((i) => held.has(i));
    const [from, to] = [box(own.map((i) => pts[i])), box(own.map((i) => at[i]))];
    const mid: V = [(from[0][0] + from[0][1]) / 2, (from[1][0] + from[1][1]) / 2];
    const by = ([0, 1] as const).map((f) => {
      if (!segs.length) return -to[f][0];
      const [lo, hi] = around(segs, mid, f);
      const W = to[f][1] - to[f][0];
      const [d0, d1] = [lo ? from[f][0] - lo.at[f] : 0, hi ? hi.at[f] - from[f][1] : 0];
      // 양쪽에 벽이 있으면 남는 자리를 그린 비율로 나누고, 한쪽에만 있으면 그린 만큼 뗀다
      if (lo && hi && d0 >= 0 && d1 >= 0) return lo.to[f] + (hi.to[f] - lo.to[f] - W) * (d0 + d1 > 0.01 ? d0 / (d0 + d1) : 0.5) - to[f][0];
      if (lo && d0 >= 0 && !hi) return lo.to[f] + d0 * scale - to[f][0];
      if (hi && d1 >= 0 && !lo) return hi.to[f] - d1 * scale - to[f][1];
      return carry(mid)[f] - W / 2 - to[f][0];
    });
    for (const i of g.pts) at[i] = [at[i][0] + Math.round(by[0]), at[i][1] + Math.round(by[1])];
    for (const w of g.walls) on[w].slice(1).forEach((j, k) => {
      const i = on[w][k];
      if (dist(at[i], at[j]) > 0.5) segs.push({ w: walls[w], a: pts[i], b: pts[j], p: at[i], q: at[j], known: known.get(`${w}:${key(i, j)}`) ?? false });
    });
  }

  // 종이에 적힌 순서대로 보인다
  const place = new Map(read.map((d) => [d.id, d.a[0] + d.b[0] + d.a[1] + d.b[1]]));
  for (const c of clash) for (const l of [c.one, c.two]) l.sort((x, y) => place.get(x.id)! - place.get(y.id)!);
  const out: Fit = { clash: once(clash), scale, segs, dims: new Map(), opens: new Map(), carry };
  for (const d of spans) {
    const along = levels.get(d.id);
    let [a, b] = [at[d.i], at[d.j]];
    if (!setOf(d.i).walls.length) {
      // 벽과 이어지지 않은 치수는 그 자리에 적은 길이로 놓는다
      const [m, u] = [carry([(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2]), unit(d.a, d.b)];
      [a, b] = [-1, 1].map((k): V => [m[0] + (u[0] * k * d.v) / 2, m[1] + (u[1] * k * d.v) / 2]);
    } else if (along && (!held.has(d.i) || !held.has(d.j))) {
      // 벽에 닿지 않은 끝은 재는 방향의 자리만 정해졌다. 다른 방향은 놓인 비율로 정한다.
      const m = carry([(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2]);
      const lay = (p: V): V => { const t = (p[0] - m[0]) * along[0] + (p[1] - m[1]) * along[1]; return [m[0] + along[0] * t, m[1] + along[1] * t]; };
      [a, b] = [held.has(d.i) ? a : lay(a), held.has(d.j) ? b : lay(b)];
    }
    out.dims.set(d.id, { a, b, ...(along && { along }) });
  }
  for (const d of doors) if (held.has(d.i) && held.has(d.j)) out.opens.set(d.id, { a: at[d.i], b: at[d.j] });
  return out;
}

/** 종이의 한 점이 맞춘 뒤에 어디인지. 벽 위의 점은 벽 위에 남는다. */
export function spotOn(fit: Fit, p: V): V {
  const s = fit.segs.find((q) => onWall(p, q).d < TOUCH);
  if (!s) return fit.carry(p);
  const { t } = onWall(p, s);
  return [s.p[0] + (s.q[0] - s.p[0]) * t, s.p[1] + (s.q[1] - s.p[1]) * t];
}
/** 같은 치수들을 두고 되풀이된 말은 한 번만 */
function once(list: Clash[]): Clash[] {
  const seen = new Set<string>();
  return list.filter((c) => {
    c.one = c.one.filter((d, i) => c.one.findIndex((q) => q.id === d.id) === i).map(({ id, v }) => ({ id, v }));
    c.two = c.two.filter((d, i) => c.two.findIndex((q) => q.id === d.id) === i).map(({ id, v }) => ({ id, v }));
    const k = [...c.one, ...c.two].map((d) => d.id).sort().join();
    return !seen.has(k) && !!seen.add(k);
  });
}
export const totals = (c: Clash): [number, number] => [sum(c.one), sum(c.two)];

interface Hit { /** 종이에서의 자리 */ at: V; /** 맞춘 뒤의 자리 */ to: V; d: number }
/** p에서 f 방향(0 가로, 1 세로)으로 앞뒤에 있는 가장 가까운 벽 */
export function around(segs: readonly Seg[], p: V, f: 0 | 1): [Hit | null, Hit | null] {
  const out: [Hit | null, Hit | null] = [null, null];
  const o = 1 - f;
  for (const { a, b, p: P, q: Q } of segs) {
    const [lo, hi] = [Math.min(a[o], b[o]), Math.max(a[o], b[o])];
    if (hi - lo < 1e-6 || p[o] < lo - 1e-6 || p[o] > hi + 1e-6) continue;
    const t = Math.min(1, Math.max(0, (p[o] - a[o]) / (b[o] - a[o])));
    const at: V = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const d = at[f] - p[f];
    const k = d > 0 ? 1 : 0;
    if (Math.abs(d) < (out[k]?.d ?? Infinity)) out[k] = { at, to: [P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t], d: Math.abs(d) };
  }
  return out;
}
/** segs가 채워지는 대로 따라 쓴다 */
function carrier(segs: readonly Seg[], scale: number): Fit['carry'] {
  return (p) => {
    if (!segs.length) return [p[0] * scale, p[1] * scale];
    const near = segs.map((s) => ({ s, ...onWall(p, s) })).reduce((m, q) => (q.d < m.d ? q : m));
    return ([0, 1] as const).map((f) => {
      const [lo, hi] = around(segs, p, f);
      if (lo && hi) return lo.to[f] + ((hi.to[f] - lo.to[f]) * lo.d) / (lo.d + hi.d || 1);
      if (lo) return lo.to[f] + lo.d * scale;
      if (hi) return hi.to[f] - hi.d * scale;
      return near.s.p[f] + (near.s.q[f] - near.s.p[f]) * near.t + (p[f] - near.at[f]) * scale;
    }) as V;
  };
}
