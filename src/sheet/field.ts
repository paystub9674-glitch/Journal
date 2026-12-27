import { reArea, retag } from './area';
import { dimEnds, dimStroke, firstRow, measures, normal, redim, restack, sameSpan, upright } from './dims';
import { agrees, revalue, tens, trail } from './gaps';
import { place, type Stroke } from './ink';
import { clearSide, isOpen, openEnds, reopen, seatOn, type OpenAt } from './opens';
import { isSym, type SymAt } from './symbols';
import { cover, dist, hitWall, onWall, openSide, unit, wallsIn, type V, type Wall } from './walls';

/*
 * 종이 한 장의 벽과 치수를 한눈에 본 것. 좌표는 모두 첫 쪽의 좌표로 맞춘다(종이는 쪽이 아래로 이어져 있다).
 */
export interface Field {
  walls: Wall[];
  /** 치수와 그 치수가 적혀 있는 쪽 */
  dims: { page: number; s: Stroke }[];
  /** 문과 창 */
  opens: OpenAt[];
  /** 방 이름 */
  rooms: { page: number; s: Stroke }[];
  /** 놓은 블록 */
  syms: SymAt[];
}
type Pages = Record<number, readonly Stroke[]>;
export type Draft = Map<number, readonly Stroke[]>;

/** 문이나 창을 벽에서 떼어 놓아도 이만큼 가까우면 다시 벽에 붙인다 */
const SEAT = 40;
/** 벽 위에 놓여 있다고 볼 만큼 덮인 정도 */
const ON = 0.3;

/** @param h 쪽 하나의 높이 */
export function fieldOf(pages: Pages, h: number): Field {
  const out: Field = { walls: [], dims: [], opens: [], rooms: [], syms: [] };
  for (const [k, list] of Object.entries(pages)) {
    const page = +k;
    out.walls.push(...wallsIn(list, page, page * h));
    for (const q of list) {
      if (!q.d && !q.r && !isOpen(q) && !isSym(q)) continue;
      const s = page ? place(q, 1, 0, page * h) : q;
      if (s.d) out.dims.push({ page, s });
      else if (s.r) out.rooms.push({ page, s });
      else if (isSym(s)) out.syms.push({ page, s });
      else out.opens.push({ page, s, ...openEnds(s) });
    }
  }
  return out;
}

/** 벽, 치수, 문 가운데 서로 맞출 것이 있는 종이인지 */
export const tied = (list: readonly Stroke[]) => list.some((s) => s.d || s.o || s.r?.m);

/**
 * 벽이나 문, 치수를 바꾼 뒤에 서로 맞춘다. 문과 창은 벽에 붙이고, 벽이 없어진 것은 지운다.
 * 재던 벽이 없어진 치수는 지우고, 문이나 블록을 재던 치수는 그것을 따라가며, 나란한 치수의 줄을 다시 잡는다.
 * 재는 자리가 바뀌면 그린 것과 맞던 값은 새로 재어 노랗게 적는다.
 * @param draft 바뀐 쪽들. 맞추느라 더 바뀐 쪽을 보태 돌려준다.
 */
export function fixDims(before: Pages, draft: Draft, h: number): Draft {
  const pages: Pages = { ...before, ...Object.fromEntries(draft) };
  const now = fieldOf(pages, h);
  const areas = now.rooms.filter((o) => o.s.r!.m);
  if (!now.dims.length && !now.opens.length && !areas.length) return draft;
  const old = fieldOf(before, h);
  /** 바꿀 획(첫 쪽의 좌표). null이면 지운다 */
  const to = new Map<string, Stroke | null>();

  /* 문과 창 */
  const was = new Map(old.opens.map((o) => [o.s.id, o]));
  const moved: { from: OpenAt; to: { a: V; b: V; s: Stroke } }[] = [];
  for (const o of now.opens) {
    const w = was.get(o.s.id);
    const still = !!w && dist(w.a, o.a) < 0.01 && dist(w.b, o.b) < 0.01;
    let end = { a: o.a, b: o.b, s: o.s };
    if (cover(o.a, o.b, now.walls) <= ON) {
      if (still) {
        // 문은 그대로인데 벽이 없어졌다
        if (cover(o.a, o.b, old.walls) > ON) to.set(o.s.id, null);
        continue;
      }
      const mid: V = [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2];
      const wall = hitWall(now.walls, mid, SEAT);
      const seat = wall && seatOn(wall, mid, now.walls, now.opens.filter((x) => x !== o), { k: o.s.o!.k, long: dist(o.a, o.b), keep: { a: o.a, b: o.b, s: o.s.o!.s, w: wall.w } });
      if (seat) {
        const s = reopen(o.s, seat);
        to.set(o.s.id, s);
        end = { a: seat.a, b: seat.b, s };
      }
    }
    if (w && !(dist(w.a, end.a) < 0.01 && dist(w.b, end.b) < 0.01 && w.s.o!.s === end.s.o!.s && w.s.o!.k === end.s.o!.k)) moved.push({ from: w, to: end });
  }
  const left = new Set(now.opens.filter((o) => to.get(o.s.id) !== null).map((o) => o.s.id));
  const lost = old.opens.filter((o) => !left.has(o.s.id));

  /* 치수 */
  const had = new Map(old.dims.map((d) => [d.s.id, d.s]));
  for (const { s } of now.dims) {
    const e = dimEnds(s);
    const o = had.get(s.id);
    // 벽과 함께 이미 옮긴 치수는 그대로 둔다
    const same = !!o && dist(dimEnds(o).a, e.a) < 0.01 && dist(dimEnds(o).b, e.b) < 0.01;
    if (same && (measures(s, old.walls) && !measures(s, now.walls) || lost.some((x) => sameSpan(s, x.a, x.b)))) to.set(s.id, null);
    else if (same) {
      let next: Stroke | null = s;
      for (const m of moved) if (next) { const r = follow(next, m.from, m.to, now.walls); if (r !== undefined) next = r; }
      if (next === s) { const r = trail(s, old, now); if (r !== undefined) next = r; }
      if (next !== s) to.set(s.id, next);
    }
    // 미루어 안 값은 벽을 끌어 옮긴 만큼 바뀐다. 아직 치수에 맞추지 않은 벽이면 같은 비율로 바꾼다.
    const q = to.has(s.id) ? to.get(s.id) : s;
    if (o && q?.d!.by === 'guess') {
      const [x, y] = [dimEnds(o), dimEnds(q)];
      if (dist(x.a, y.a) < 0.01 && dist(x.b, y.b) < 0.01) continue;
      const d = agrees(o.d!.v, x.a, x.b) ? revalue(q.d!, y, y) : q.d!.v === o.d!.v ? { ...q.d!, v: tens((q.d!.v * dist(y.a, y.b)) / dist(x.a, x.b)) } : q.d!;
      if (d.v !== q.d!.v) to.set(s.id, redim(q, d));
    }
  }
  const lined = now.dims.flatMap(({ s }) => { const q = to.get(s.id); return q === null ? [] : [q ?? s]; });
  for (const [id, s] of restack(lined)) to.set(id, s);
  // 면적은 둘레를 두른 벽을 따라 다시 잰다
  const kept = new Map(old.rooms.map((o) => [o.s.id, o.s.r!.m]));
  for (const { s } of areas) {
    const m = s.r!.m!;
    const next = kept.has(s.id) ? reArea(m, old, now) : m;
    if (next !== m) to.set(s.id, retag(s, { ...s.r!, m: next }));
  }
  if (!to.size) return draft;
  const out: Draft = new Map(draft);
  for (const page of new Set([...now.dims, ...now.opens, ...areas].filter(({ s }) => to.has(s.id)).map((d) => d.page)))
    out.set(page, pages[page].flatMap((s) => {
      const q = to.get(s.id);
      return q === undefined ? [s] : q ? [page ? place(q, 1, 0, -page * h) : q] : [];
    }));
  return out;
}

/** 문이나 창을 옮긴 뒤의 치수. 그 문을 재지 않으면 undefined, 더는 맞지 않으면 null */
function follow(s: Stroke, from: { a: V; b: V }, to: { a: V; b: V; s: Stroke }, walls: readonly Wall[]): Stroke | null | undefined {
  const [[fa, fb], [ta, tb]] = [upright(from.a, from.b), upright(to.a, to.b)];
  const e = dimEnds(s);
  const at = (p: V) => (dist(p, fa) < 1.5 ? ta : dist(p, fb) < 1.5 ? tb : null);
  const [a, b] = [at(e.a), at(e.b)];
  if (!a && !b) return undefined;
  const [p, q] = upright(a ?? e.a, b ?? e.b);
  if (dist(p, q) < 2) return null;
  const more = { id: s.id, c: s.c, w: s.w, at: s.at };
  const { h } = s.n![0];
  const d = revalue(s.d!, e, { a: p, b: q });
  const [u, v] = [unit(e.a, e.b), unit(p, q)];
  const level = Math.abs(u[0] * v[1] - u[1] * v[0]) < 0.02 && onLine(p, e.a, u) && onLine(q, e.a, u);
  /** 너비를 적은 치수는 문짝이 없는 쪽으로 비켜난다. 손으로 옮긴 것은 그대로 둔다. */
  const clear = a && b && s.d!.o && !s.d!.m ? clearSide(to.s, normal(p, q)) : null;
  // 같은 벽에서 옮긴 것이면 치수선도 그 줄에 있다
  if (level) return dimStroke(p, q, clear ? { ...d, o: Math.abs(d.o) * clear } : d, h, more);
  // 다른 벽으로 간 문의 너비는 그 벽의 트인 쪽에 놓고, 모서리에서 문까지 잰 것은 뜻이 없어진다
  if (!a || !b) return null;
  const { m: _, ...rest } = d;
  return dimStroke(p, q, { ...rest, o: (clearSide(to.s, normal(p, q)) ?? openSide(p, q, normal(p, q), walls)) * firstRow({ k: s.d!.k, h }) }, h, more);
}
const onLine = (p: V, a: V, u: V) => Math.abs((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0]) < 1.5;

/** 고른 벽에 딸린 치수와 문, 창. 벽을 옮기거나 지울 때 함께 다룬다. */
export function dimsOf({ walls, dims, opens }: Field, ids: ReadonlySet<string>): Field['dims'] {
  const own = walls.filter((w) => ids.has(w.id));
  return own.length ? [...dims.map((d) => ({ ...d, ...dimEnds(d.s) })), ...opens].filter(({ s, a, b }) => {
    if (ids.has(s.id)) return false;
    const all = cover(a, b, walls);
    return all > ON && cover(a, b, own) > all * 0.9;
  }) : [];
}

/** 화면에 보이는 모습. 숨어 있으면 null */
export type As = (s: Stroke) => Stroke | null;
/** 치수의 선이나 숫자를 짚었는지 */
export function hitDim(dims: Field['dims'], p: V, r: number, as: As = (s) => s): Field['dims'][number] | null {
  let best: Field['dims'][number] | null = null;
  let least = r;
  for (const d of dims) {
    const s = as(d.s);
    if (!s) continue;
    const e = dimEnds(s);
    const l = s.n![0];
    // 숫자는 글이 놓인 네모 전체를 짚을 수 있다
    const [dx, dy] = [p[0] - l.x, p[1] - l.y];
    const [u, v] = [dx * Math.cos(l.a) + dy * Math.sin(l.a), -dx * Math.sin(l.a) + dy * Math.cos(l.a)];
    const text = Math.hypot(Math.max(0, Math.abs(u) - l.s.length * l.h * 0.3), Math.max(0, Math.abs(v) - l.h * 0.5));
    const n = Math.min(text, onWall(p, { a: e.p, b: e.q }).d);
    if (n < least) [least, best] = [n, d];
  }
  return best;
}
