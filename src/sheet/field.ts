import { dimEnds, measures, restack } from './dims';
import { place, type Stroke } from './ink';
import { cover, wallsIn, type V, type Wall } from './walls';

/*
 * 종이 한 장의 벽과 치수를 한눈에 본 것. 좌표는 모두 첫 쪽의 좌표로 맞춘다(종이는 쪽이 아래로 이어져 있다).
 */
export interface Field {
  walls: Wall[];
  /** 치수와 그 치수가 적혀 있는 쪽 */
  dims: { page: number; s: Stroke }[];
}
type Pages = Record<number, readonly Stroke[]>;
export type Draft = Map<number, readonly Stroke[]>;

/** @param h 쪽 하나의 높이 */
export function fieldOf(pages: Pages, h: number): Field {
  const out: Field = { walls: [], dims: [] };
  for (const [k, list] of Object.entries(pages)) {
    const page = +k;
    out.walls.push(...wallsIn(list, page, page * h));
    for (const s of list) if (s.d) out.dims.push({ page, s: page ? place(s, 1, 0, page * h) : s });
  }
  return out;
}

/**
 * 벽이나 치수를 바꾼 뒤에 치수를 맞춘다. 재던 벽이 없어진 치수는 지우고, 나란한 치수의 줄을 다시 잡는다.
 * @param draft 바뀐 쪽들. 치수를 맞추느라 더 바뀐 쪽을 보태 돌려준다.
 */
export function fixDims(before: Pages, draft: Draft, h: number): Draft {
  const pages: Pages = { ...before, ...Object.fromEntries(draft) };
  const { walls, dims } = fieldOf(pages, h);
  if (!dims.length) return draft;
  const old = fieldOf(before, h).walls;
  const gone = new Set(dims.filter(({ s }) => measures(s, old) && !measures(s, walls)).map(({ s }) => s.id));
  const moved = restack(dims.map(({ s }) => s).filter((s) => !gone.has(s.id)));
  if (!gone.size && !moved.size) return draft;
  const out: Draft = new Map(draft);
  for (const page of new Set(dims.filter(({ s }) => gone.has(s.id) || moved.has(s.id)).map((d) => d.page)))
    out.set(page, pages[page].filter((s) => !gone.has(s.id)).map((s) => {
      const to = moved.get(s.id);
      return to ? (page ? place(to, 1, 0, -page * h) : to) : s;
    }));
  return out;
}

/** 고른 벽을 재는 치수들. 벽을 옮기거나 지울 때 함께 다룬다. */
export function dimsOf({ walls, dims }: Field, ids: ReadonlySet<string>): Field['dims'] {
  const own = walls.filter((w) => ids.has(w.id));
  return own.length ? dims.filter(({ s }) => {
    if (ids.has(s.id)) return false;
    const { a, b } = dimEnds(s);
    const all = cover(a, b, walls);
    return all > 0.3 && cover(a, b, own) > all * 0.9;
  }) : [];
}

/** 치수의 선이나 숫자를 짚었는지 */
export function hitDim(dims: Field['dims'], p: V, r: number): Field['dims'][number] | null {
  let best: Field['dims'][number] | null = null;
  let least = r;
  for (const d of dims) {
    const e = dimEnds(d.s);
    const l = d.s.n![0];
    // 숫자는 글이 놓인 네모 전체를 짚을 수 있다
    const [dx, dy] = [p[0] - l.x, p[1] - l.y];
    const [u, v] = [dx * Math.cos(l.a) + dy * Math.sin(l.a), -dx * Math.sin(l.a) + dy * Math.cos(l.a)];
    const text = Math.hypot(Math.max(0, Math.abs(u) - l.s.length * l.h * 0.3), Math.max(0, Math.abs(v) - l.h * 0.5));
    const [ax, ay] = e.p;
    const [bx, by] = e.q;
    const k = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = k ? Math.max(0, Math.min(1, ((p[0] - ax) * (bx - ax) + (p[1] - ay) * (by - ay)) / k)) : 0;
    const n = Math.min(text, Math.hypot(p[0] - ax - (bx - ax) * t, p[1] - ay - (by - ay) * t));
    if (n < least) [least, best] = [n, d];
  }
  return best;
}
