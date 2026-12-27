import { uid } from '../core/model';
import { dimEnds } from './dims';
import { fieldOf, fixDims, type Draft } from './field';
import { agrees, edgeWalls, moveDim, tens, tieOf } from './gaps';
import { lengthOf } from './infer';
import { place, type Stroke } from './ink';
import { outline } from './shapes';
import { cover, dist, hitWall, joints, meet, onWall, TOUCH, unit, type V, type Wall } from './walls';

/*
 * AutoCAD의 Trim, Extend, Fillet. 방처럼 이어 그린 것도 벽 한 변씩 따로 다룬다.
 * 바뀐 벽에 적힌 치수는 새 길이로 다시 재어 노랗게 적는다. 좌표는 모두 첫 쪽의 좌표다.
 */
export interface CutOptions {
  /** 닿지 않는 선도 늘여서 만나는 자리를 경계로 본다 */
  edge: boolean;
  /** 블록의 둘레도 경계로 본다 */
  body: boolean;
}
/** 바뀐 것과, 화면에 미리 보일 선. why는 할 수 없는 까닭이다. */
export interface Cut {
  draft: Draft;
  /** 없어질 토막 */
  gone: { a: V; b: V }[];
  /** 새로 생길 토막과 둥근 모서리 */
  more: V[][];
}
export type Tried = Cut | { why: string };
type Pages = Record<number, readonly Stroke[]>;
type Seg = [V, V];

const dot = (p: V, q: V) => p[0] * q[0] + p[1] * q[1];
const along = (p: V, u: V, t: number): V => [p[0] + u[0] * t, p[1] + u[1] * t];
const far = (p: V, a: V, u: V) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
const f3 = (n: number) => +n.toFixed(3);
/** 이보다 짧은 토막(30 mm)에는 치수를 남기지 않는다 */
const LEAST = 3;

/** 획의 i번째 변을 토막들로 바꾼 획들. 이어진 변은 그대로 이어 둔다. */
export function reside(s: Stroke, i: number, segs: readonly Seg[]): Stroke[] {
  const p = s.g!.p as number[];
  const v = Array.from({ length: p.length / 2 }, (_, k): V => [p[k * 2], p[k * 2 + 1]]);
  const closed = s.g!.k === 'poly' && s.g!.closed;
  const [a, b] = [v[i], v[(i + 1) % v.length]];
  // 닫힌 것은 그 변의 끝에서부터 한 바퀴 돌아 그 변의 앞까지가 한 줄이다
  const [before, after] = closed ? [[...v.slice(i + 1), ...v.slice(0, i + 1)], []] : [v.slice(0, i + 1), v.slice(i + 1)];
  const lines: V[][] = [before];
  for (const [x, y] of segs) {
    const last = lines[lines.length - 1];
    if (dist(last[last.length - 1], x) < TOUCH && lines.length === 1 && dist(x, a) < TOUCH) last.push(y);
    else lines.push([x, y]);
  }
  const end = lines[lines.length - 1];
  const meets = segs.length > 0 && dist(segs[segs.length - 1][1], b) < TOUCH;
  if (closed) {
    // 마지막 토막이 그 변의 끝에 닿으면 한 바퀴 도는 줄의 앞에 이어진다
    if (meets) { if (lines.length === 1) before.pop(); else { before.unshift(...lines.pop()!.slice(0, -1)); } }
  } else if (meets) end.push(...after.slice(1));
  else lines.push(after);
  const whole = closed && meets && lines.length === 1 && segs.length === 1 && dist(segs[0][0], a) < TOUCH;
  const out = lines.filter((l) => l.length > 1 && l.some((q, k) => k && dist(q, l[k - 1]) > TOUCH));
  return out.sort((x, y) => long(y) - long(x)).map((l, k) => {
    const n = l.length;
    const shut = whole || (n > 3 && dist(l[0], l[n - 1]) < TOUCH);
    const q = shut && !whole ? l.slice(0, -1) : l;
    const flat = q.flatMap(([x, y]) => [f3(x), f3(y)]);
    const g: Stroke['g'] = q.length === 2 && !shut ? { k: 'line', p: flat as [number, number, number, number] } : { k: 'poly', p: flat, closed: shut };
    return { ...s, id: k ? uid() : s.id, g, p: [...q, ...(shut ? [q[0]] : [])].flatMap(([x, y]) => [f3(x), f3(y), 0.5]) };
  });
}
const long = (l: readonly V[]) => l.slice(1).reduce((n, q, i) => n + dist(l[i], q), 0);

/** 벽 한 변을 토막들로 바꾸고, 거기에 적은 치수도 새 길이로 고친 종이 */
function change(pages: Pages, h: number, w: Wall, segs: readonly Seg[]): Pages {
  const up = ([x, y]: V): V => [x, y - w.page * h];
  const next: Record<number, readonly Stroke[]> = { ...pages, [w.page]: (pages[w.page] ?? []).flatMap((s) => (s.id === w.id ? reside(s, w.i, segs.map(([a, b]): Seg => [up(a), up(b)])) : [s])) };
  const was = fieldOf(pages, h);
  const { walls } = fieldOf(next, h);
  const u = unit(w.a, w.b);
  const n = dist(w.a, w.b);
  const parts = segs.map(([a, b]) => [far(a, w.a, u), far(b, w.a, u)]);
  const to = new Map<string, Stroke[]>();
  for (const { page, s } of was.dims) {
    const e = dimEnds(s);
    // 벽을 따라 적은 블록의 크기나 거리는 벽의 치수가 아니다
    if (s.d!.by === 'exact' || cover(e.a, e.b, [w]) < 0.3 || tieOf(s, was)) continue;
    const [x0, x1] = [far(e.a, w.a, u), far(e.b, w.a, u)].sort((x, y) => x - y);
    if (x0 < -1.5 || x1 > n + 1.5) continue;
    const pieces = parts.map(([lo, hi]) => [x0 < 1.5 ? lo : Math.max(x0, lo), x1 > n - 1.5 ? hi : Math.min(x1, hi)]).filter(([lo, hi]) => hi - lo >= LEAST).sort((x, y) => y[1] - y[0] - (x[1] - x[0]));
    if (pieces.length === 1 && Math.abs(pieces[0][0] - x0) < 0.01 && Math.abs(pieces[0][1] - x1) < 0.01) continue;
    // 옆방의 벽이 같은 자리에 겹쳐 있으면 재던 벽이 아직 있는 것이다
    const grown = pieces.some(([lo, hi]) => lo < x0 - 0.01 || hi > x1 + 0.01);
    if (!grown && cover(e.a, e.b, walls) > 0.98) continue;
    const { v } = s.d!;
    const right = agrees(v, e.a, e.b);
    to.set(s.id, pieces.map(([lo, hi], i) => {
      const [a, b] = [along(w.a, u, lo), along(w.a, u, hi)];
      const way: [V, V] = far(e.a, w.a, u) < far(e.b, w.a, u) ? [a, b] : [b, a];
      // 아직 치수에 맞추지 않은 벽이면 적은 값을 같은 비율로 줄이거나 늘린다
      const mm = right ? lengthOf(a, b) : tens((v * (hi - lo)) / (x1 - x0));
      const q = moveDim(s, ...way, { ...s.d!, v: mm, by: 'guess' });
      const at = i ? { ...q, id: uid() } : q;
      return page ? place(at, 1, 0, -page * h) : at;
    }));
  }
  if (to.size) for (const page of new Set(was.dims.filter(({ s }) => to.has(s.id)).map((d) => d.page))) next[page] = next[page].flatMap((s) => to.get(s.id) ?? [s]);
  return next;
}
/** 바뀐 쪽만 모아 문과 치수를 맞춘 것 */
function done(before: Pages, after: Pages, h: number): Draft {
  const draft: Draft = new Map(Object.keys(after).map(Number).filter((k) => after[k] !== before[k]).map((k) => [k, after[k]]));
  return fixDims(before, draft, h);
}
const bounds = (pages: Pages, h: number, o: CutOptions) => { const f = fieldOf(pages, h); return { walls: f.walls, edges: o.body ? [...f.walls, ...edgeWalls(f.syms)] : f.walls }; };
const isSide = (x: Wall, y: Wall) => x.id === y.id && x.i === y.i;

/** 벽 위에서 다른 선과 만나는 자리들(a에서 b까지의 비율) */
function stopsOn(w: Wall, edges: readonly Wall[], o: CutOptions): number[] {
  const l = dist(w.a, w.b);
  const u = unit(w.a, w.b);
  const out = joints(w, edges.filter((q) => !isSide(q, w)));
  if (o.edge) for (const q of edges) if (!isSide(q, w)) {
    const x = meet(w.a, u, q.a, unit(q.a, q.b));
    const t = x ? far(x, w.a, u) / l : -1;
    if (x && t * l > TOUCH * 2 && (1 - t) * l > TOUCH * 2 && !out.some((z) => Math.abs(z - t) * l < TOUCH * 2)) out.push(t);
  }
  return out.sort((x, y) => x - y);
}

/** 짚은 자리의 토막을 다른 선과 만나는 데까지 자른다. 만나는 선이 없으면 그 변을 지운다. */
export function trimAt(pages: Pages, h: number, p: V, r: number, o: CutOptions): { pages: Pages; gone: { a: V; b: V } } | null {
  const { walls, edges } = bounds(pages, h, o);
  const w = hitWall(walls, p, r);
  if (!w) return null;
  const { t } = onWall(p, w);
  const all = [0, ...stopsOn(w, edges, o), 1];
  const i = Math.max(1, all.findIndex((q, k) => k > 0 && t <= q));
  const at = (q: number): V => (q === 0 ? w.a : q === 1 ? w.b : [w.a[0] + (w.b[0] - w.a[0]) * q, w.a[1] + (w.b[1] - w.a[1]) * q]);
  const [lo, hi] = [all[i - 1], all[i]];
  const segs: Seg[] = [...(lo > 0 ? [[w.a, at(lo)] as Seg] : []), ...(hi < 1 ? [[at(hi), w.b] as Seg] : [])];
  return { pages: change(pages, h, w, segs), gone: { a: at(lo), b: at(hi) } };
}
/** 짚은 자리에서 가까운 끝을 그 방향의 다음 선까지 늘인다 */
export function extendAt(pages: Pages, h: number, p: V, r: number, o: CutOptions): { pages: Pages; more: V[] } | { why: string } | null {
  const { walls, edges } = bounds(pages, h, o);
  const w = hitWall(walls, p, r);
  if (!w) return null;
  const { t } = onWall(p, w);
  const [end, back] = t < 0.5 ? [w.a, w.b] : [w.b, w.a];
  const u = unit(back, end);
  let best: { l: number; at: V } | null = null;
  for (const q of edges) {
    if (isSide(q, w)) continue;
    const x = meet(end, u, q.a, unit(q.a, q.b));
    const l = x ? far(x, end, u) : 0;
    if (x && l > TOUCH * 2 && l < (best?.l ?? Infinity) && (o.edge || onWall(x, q).d < TOUCH)) best = { l, at: x };
  }
  if (!best) return { why: '그쪽에 닿을 선이 없습니다' };
  return { pages: change(pages, h, w, [t < 0.5 ? [best.at, w.b] : [w.a, best.at]]), more: [end, best.at] };
}
/** 펜으로 그어 지나간 자리들. 벽마다 건넌 데를 짚은 것으로 본다. */
export function crossings(from: V, to: V, walls: readonly Wall[]): V[] {
  const u = unit(from, to);
  const l = dist(from, to);
  return walls.flatMap((w) => {
    const x = meet(from, u, w.a, unit(w.a, w.b));
    const t = x ? far(x, from, u) : -1;
    return x && t >= 0 && t <= l && onWall(x, w).d < 0.01 ? [{ x, t }] : [];
  }).sort((x, y) => x.t - y.t).map((q) => q.x);
}
/** 짚거나 그어서 자르거나 늘인다. 여럿을 지나가면 모두 바꾸고 한 번에 되돌릴 수 있다. */
export function sweep(k: 'trim' | 'extend', pages: Pages, h: number, spots: readonly V[], r: number, o: CutOptions): Tried | null {
  let now = pages;
  const [gone, more]: [Cut['gone'], V[][]] = [[], []];
  let why = '';
  for (const p of spots) {
    if (k === 'trim') {
      const c = trimAt(now, h, p, r, o);
      if (c) { now = c.pages; gone.push(c.gone); }
    } else {
      const c = extendAt(now, h, p, r, o);
      if (c && 'why' in c) why = c.why;
      else if (c) { now = c.pages; more.push(c.more); }
    }
  }
  return now !== pages ? { draft: done(pages, now, h), gone, more } : why ? { why } : null;
}

/**
 * 두 벽을 모서리로 잇는다. 짚은 쪽을 남기고, 모자라면 늘이고 넘치면 자른다. 반지름이 있으면 모서리를 둥글린다.
 * @param r 반지름(종이의 좌표)
 * @param keep 원래 선은 자르지 않고 둥근 모서리만 더한다
 */
export function fillet(pages: Pages, h: number, one: { w: Wall; p: V }, two: { w: Wall; p: V }, r: number, keep = false): Tried {
  if (isSide(one.w, two.w)) return { why: '서로 다른 선 둘을 골라 주세요' };
  const x = meet(one.w.a, unit(one.w.a, one.w.b), two.w.a, unit(two.w.a, two.w.b));
  if (!x || Math.abs(dot(unit(one.w.a, one.w.b), unit(two.w.a, two.w.b))) > 0.9998) return { why: '나란한 선은 모서리로 이을 수 없습니다' };
  /** 만나는 점에서 남길 쪽으로 */
  const side = ({ w, p }: { w: Wall; p: V }) => {
    const u = unit(w.a, w.b);
    const on = far(onWall(p, w).at, x, u);
    const [a, b] = [far(w.a, x, u), far(w.b, x, u)];
    const plus = Math.abs(on) > 0.5 ? on > 0 : Math.abs(b) > Math.abs(a);
    return { d: (plus ? u : [-u[0], -u[1]]) as V, end: plus ? w.b : w.a, plus, l: plus ? b : -a };
  };
  const [m, n] = [side(one), side(two)];
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(m.d, n.d))));
  const cut = r > 0 ? r / Math.tan(angle / 2) : 0;
  if (Math.min(m.l, n.l) < cut + (r > 0 ? 0.05 : TOUCH)) return { why: r > 0 ? '반지름이 벽보다 큽니다. 반지름을 줄여 주세요' : '짚은 쪽에 남을 선이 없습니다' };
  const [p, q] = [along(x, m.d, cut), along(x, n.d, cut)];
  let now = pages;
  const cutTo = ({ w }: { w: Wall }, s: typeof m, to: V) => {
    // 앞의 벽을 바꾸는 사이 획의 번호가 바뀌었을 수 있다
    const at = fieldOf(now, h).walls.find((q) => q.page === w.page && dist(q.a, w.a) < 0.01 && dist(q.b, w.b) < 0.01) ?? fieldOf(now, h).walls.find((q) => q.page === w.page && dist(q.a, w.b) < 0.01 && dist(q.b, w.a) < 0.01);
    if (!at) return;
    const flip = dist(at.a, w.a) > 0.01;
    const seg: Seg = s.plus !== flip ? [to, s.end] : [s.end, to];
    if (dist(seg[0], at.a) > 0.01 || dist(seg[1], at.b) > 0.01) now = change(now, h, at, [seg]);
  };
  if (!keep || !r) { cutTo(one, m, p); cutTo(two, n, q); }
  const more: V[][] = [];
  if (r > 0) {
    const bis = unit([0, 0], [m.d[0] + n.d[0], m.d[1] + n.d[1]]);
    const c = along(x, bis, r / Math.sin(angle / 2));
    const [s, e] = [p, q].map((v) => Math.atan2(v[1] - c[1], v[0] - c[0]));
    const turn = (((e - s) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const { page } = one.w;
    const [from, by] = turn < Math.PI ? [s, turn] : [e, Math.PI * 2 - turn];
    const g: Stroke['g'] = { k: 'arc', p: [f3(c[0]), f3(c[1] - page * h), f3(r), from, from + by] };
    const like = pages[page].find((v) => v.id === one.w.id)!;
    const arc: Stroke = { ...like, id: uid(), at: Date.now(), g, p: outline(g).flatMap(([a, b]) => [f3(a), f3(b), 0.5]) };
    now = { ...now, [page]: [...now[page], arc] };
    more.push(outline(g).map(([a, b]): V => [a, b + page * h]));
  } else for (const [{ w }, s] of [[one, m], [two, n]] as const) if (Math.min(dist(x, w.a), dist(x, w.b)) > TOUCH && s.l > 0 && onWall(x, w).d > TOUCH) more.push([dist(x, w.a) < dist(x, w.b) ? w.a : w.b, x]);
  if (now === pages) return { why: '이미 모서리로 이어져 있습니다' };
  return { draft: done(pages, now, h), gone: [], more };
}
