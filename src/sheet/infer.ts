import { dimEnds, dimStroke, firstRow, normal, sameSpan, upright, type DimStyle } from './dims';
import type { Field } from './field';
import { edgesOf, gapsOf, reachOf, STEP10, tieOf } from './gaps';
import type { Stroke } from './ink';
import { MM } from './look';
import { clearSide } from './opens';
import { frameOf, SIZE, type SymAt } from './symbols';
import { cover, dist, onWall, openSide, partsOf, TOUCH, unit, type V, type Wall } from './walls';

/*
 * 프로그램이 스스로 적는 치수. 노랑은 다른 치수에서 미루어 안 값이고, 파랑은 블록의 정해진 크기다.
 */
/** 이보다 짧은 토막(종이의 좌표, 30 mm)은 적지 않는다 */
const LEAST = 3;
const tens = (mm: number) => Math.round(mm / STEP10) * STEP10;
/** 미루어 안 길이. 적은 치수들의 차이로 딱 떨어지면 그대로, 어림한 것이면 10 mm로 끊는다. */
export const lengthOf = (a: V, b: V) => { const l = dist(a, b) * MM; return Math.abs(l - Math.round(l)) < 0.06 ? Math.round(l) : tens(l); };

/** 벽에 적는 치수를 놓을 쪽. 같은 벽에 적은 치수가 있으면 그쪽에 이어 놓고, 없으면 트인 쪽에 놓는다. 문의 너비는 문짝과 겹치지 않는 쪽이 먼저다. */
export function rowSide({ walls, dims, opens }: Pick<Field, 'walls' | 'dims' | 'opens'>, a: V, b: V, n: V, open: boolean): number {
  const o = open && opens.find((x) => (dist(x.a, a) < 1.5 && dist(x.b, b) < 1.5) || (dist(x.a, b) < 1.5 && dist(x.b, a) < 1.5));
  const clear = o && clearSide(o.s, n);
  if (clear) return clear;
  const u = unit(a, b);
  const kin = dims.find(({ s }) => {
    const e = dimEnds(s);
    const v = unit(e.a, e.b);
    return s.d!.o && Math.abs(u[0] * v[1] - u[1] * v[0]) < 0.02 && Math.abs((e.a[0] - a[0]) * n[0] + (e.a[1] - a[1]) * n[1]) < 1.5
      && cover(a, b, walls.filter((w) => cover(e.a, e.b, [w]) > 0.05)) > 0.05;
  });
  return kin ? Math.sign(kin.s.d!.o) : openSide(a, b, n, walls);
}

/** 서로 닿은 벽끼리 같은 번호를 준다 */
function groups(walls: readonly Wall[]): number[] {
  const no = walls.map((_, i) => i);
  const top = (i: number): number => (no[i] === i ? i : (no[i] = top(no[i])));
  walls.forEach((w, i) => {
    for (let k = i + 1; k < walls.length; k++) {
      const o = walls[k];
      if ([w.a, w.b].some((p) => onWall(p, o).d < TOUCH) || [o.a, o.b].some((p) => onWall(p, w).d < TOUCH)) no[top(k)] = top(i);
    }
  });
  return no.map((_, i) => top(i));
}

/**
 * 치수를 모르는 벽과 문, 창, 그리고 블록에서 벽까지의 거리. 이미 적힌 것과 같은 자리는 되풀이하지 않는다.
 * 마주 보는 벽처럼 같은 두 자리 사이이면 하나만 적는다.
 */
export function inferred(field: Field, st: DimStyle): Stroke[] {
  const { walls, opens } = field;
  const dims = [...field.dims];
  const out: Stroke[] = [];
  const no = groups(walls);
  const groupAt = (p: V) => { const i = walls.findIndex((w) => onWall(p, w).d < TOUCH * 1.5); return i < 0 ? -1 : no[i]; };
  const place = (p: V, q: V) => {
    const [a, b] = upright(p, q);
    const u = unit(a, b);
    return { u, x: a[0] * u[0] + a[1] * u[1], l: dist(a, b), base: a[0] * u[1] - a[1] * u[0], g: groupAt(a) };
  };
  const known = dims.map(({ s }) => { const e = dimEnds(s); return place(e.a, e.b); });
  /** line이면 같은 줄에 적힌 것만 같은 것으로 본다 */
  const has = (a: V, b: V, line: boolean) => {
    const p = place(a, b);
    return known.some((k) => Math.abs(k.u[0] * p.u[1] - k.u[1] * p.u[0]) < 0.004 && Math.abs(k.x - p.x) < 0.6 && Math.abs(k.l - p.l) < 0.6 && (line ? Math.abs(k.base - p.base) < 1.5 : k.g === p.g));
  };
  const add = (p: V, q: V, how: { open?: boolean; gap?: boolean } = {}) => {
    const [a, b] = upright(p, q);
    known.push(place(a, b));
    const n = normal(a, b);
    const s = dimStroke(a, b, { v: lengthOf(a, b), k: st.k, by: 'guess', ...(how.gap ? { o: 0, m: 1 } : { o: rowSide({ walls, dims, opens }, a, b, n, !!how.open) * firstRow(st) }) }, st.h);
    out.push(s);
    dims.push({ page: 0, s });
  };

  // 바깥벽과 긴 벽부터 보아야 치수가 도면의 바깥에 놓인다
  const box = [0, 1].flatMap((f) => { const l = walls.flatMap((w) => [w.a[f], w.b[f]]); return [Math.min(...l), Math.max(...l)]; });
  const edge = (w: Wall) => [0, 1].some((f) => [box[f * 2], box[f * 2 + 1]].some((x) => Math.abs(w.a[f] - x) < 1 && Math.abs(w.b[f] - x) < 1));
  const order = [...walls].sort((x, y) => +edge(y) - +edge(x) || dist(y.a, y.b) - dist(x.a, x.b));
  for (const w of order) {
    const parts = partsOf(w, walls);
    for (const p of parts) if (dist(p.a, p.b) >= LEAST && !has(p.a, p.b, false)) add(p.a, p.b);
    if (parts.length > 1 && !has(w.a, w.b, false)) add(w.a, w.b);
  }
  for (const w of order) {
    const on = opens.filter((o) => cover(o.a, o.b, [w]) > 0.5);
    if (!on.length) continue;
    for (const p of partsOf(w, walls)) {
      const t = (q: V) => onWall(q, p).t;
      const own = on.filter((o) => { const m = (t(o.a) + t(o.b)) / 2; return m > 0.001 && m < 0.999; }).map((o) => (t(o.a) < t(o.b) ? [o.a, o.b] : [o.b, o.a])).sort((x, y) => t(x[0]) - t(y[0]));
      if (!own.length) continue;
      let from = p.a;
      for (const [a, b] of own) {
        if (dist(from, a) >= LEAST && !has(from, a, true)) add(from, a);
        if (!has(a, b, true)) add(a, b, { open: true });
        from = b;
      }
      if (dist(from, p.b) >= LEAST && !has(from, p.b, true)) add(from, p.b);
    }
  }
  /** 나란히 놓인 것들은 같은 벽까지의 거리를 한 번만 적는다 */
  const seen = field.dims.flatMap(({ s }): { id: string; i: number; l: number; n: V }[] => {
    const t = tieOf(s, field);
    const w = t?.k === 'gap' ? ('wall' in t.b ? t.b.wall : 'wall' in t.a ? t.a.wall : null) : null;
    if (t?.k !== 'gap' || !w) return [];
    const { a, b } = dimEnds(s);
    const k = 'wall' in t.b ? 1 : -1;
    return [{ id: w.id, i: w.i, l: dist(a, b), n: [t.u[0] * k, t.u[1] * k] }];
  });
  for (const g of gapsOf(field).gaps) {
    const l = dist(g.a, g.b);
    if (has(g.a, g.b, true) || dims.some(({ s }) => sameSpan(s, g.a, g.b))) continue;
    if (seen.some((q) => q.id === g.wall.id && q.i === g.wall.i && Math.abs(q.l - l) < 0.6 && q.n[0] * g.n[0] + q.n[1] * g.n[1] > 0.99)) continue;
    if (tied(field, g.ids, g.n)) continue;
    seen.push({ id: g.wall.id, i: g.wall.i, l, n: g.n });
    add(g.a, g.b, { gap: true });
  }
  return out;
}
/** 그 블록이 그 방향으로 이미 재어져 있는지 */
function tied({ walls, syms, dims }: Field, ids: readonly string[], n: V): boolean {
  return dims.some(({ s }) => {
    const t = tieOf(s, { walls, syms });
    return t?.k === 'gap' && Math.abs(t.u[0] * n[0] + t.u[1] * n[1]) > 0.99 && [t.a, t.b].some((e) => 'sym' in e && ids.includes(e.sym));
  });
}

/** 블록이 정해진 크기 그대로인지. 이름만 있고 크기를 모르거나 손으로 늘린 것은 아니다. */
export function exactly({ s }: SymAt): boolean {
  const { w, h, mm } = s.y;
  const f = frameOf(s);
  return !!mm && Math.abs(f.w * MM - (w * mm) / SIZE) < 2 && Math.abs(f.h * MM - (h * mm) / SIZE) < 2;
}
/** 블록의 가로와 세로. 정해진 크기면 파랑, 늘린 것이면 노랑이다. */
export function sizeDims(o: SymAt, { walls, syms }: Pick<Field, 'walls' | 'syms'>, st: DimStyle): Stroke[] {
  const f = frameOf(o.s);
  const sure = exactly(o);
  const mm = [f.w, f.h];
  const real = [o.s.y.w, o.s.y.h].map((n) => Math.round((n * (o.s.y.mm ?? 0)) / SIZE));
  const others = syms.filter((q) => q.s.id !== o.s.id).map((q) => frameOf(q.s));
  const edges = edgesOf(f);
  // 벽이나 옆의 블록에서 먼 쪽에 적는다
  const room = (n: V) => reachOf(f, n, walls, others);
  return [0, 1].map((i) => {
    const [x, y] = [edges[i], edges[i + 2]];
    const e = room(x.n) > room(y.n) + 0.01 ? x : y;
    const [a, b] = upright(e.a, e.b);
    const n = normal(a, b);
    return dimStroke(a, b, { v: sure ? real[i] : tens(mm[i] * MM), k: st.k, o: Math.sign(n[0] * e.n[0] + n[1] * e.n[1]) * firstRow(st), by: sure ? 'exact' : 'guess' }, st.h);
  });
}
