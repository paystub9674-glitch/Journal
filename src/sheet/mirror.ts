import { uid } from '../core/model';
import { carried } from './area';
import { dimEnds, dimStroke, normal, upright, type DimStyle } from './dims';
import { boxOf, place, type Stroke } from './ink';
import { isOpen, openEnds, reopen } from './opens';
import { frameOf, isSym, corners } from './symbols';
import { isWall, type V } from './walls';

/*
 * 고른 것을 정한 거리만큼 띄워 거울에 비춘 모습으로 하나 더 놓는다. 좌표는 모두 첫 쪽의 좌표다.
 */

const f3 = (n: number) => +n.toFixed(3);
/** at을 지나고 n에 수직인 거울에 비춘 자리 */
const over = (at: V, n: V) => ([x, y]: V): V => {
  const d = 2 * ((x - at[0]) * n[0] + (y - at[1]) * n[1]);
  return [f3(x - n[0] * d), f3(y - n[1] * d)];
};
const pairs = (p: readonly number[], step: number): V[] => Array.from({ length: p.length / step }, (_, i) => [p[i * step], p[i * step + 1]]);
const middle = (list: readonly Stroke[]): V => {
  const b = list.map(boxOf);
  return [(Math.min(...b.map((q) => q[0])) + Math.max(...b.map((q) => q[2]))) / 2, (Math.min(...b.map((q) => q[1])) + Math.max(...b.map((q) => q[3]))) / 2];
};
/** 글과 손으로 쓴 것은 뒤집으면 읽을 수 없어 자리만 옮긴다 */
const written = (s: Stroke) => !s.d && (!!s.x || !!s.r || !!s.n || (!s.g && !s.y));

/** 거울에 비춘 모습. id는 새로 매긴다. */
export function mirrored(list: readonly Stroke[], at: V, n: V): Stroke[] {
  const to = over(at, n);
  // 이어 쓴 글씨는 한 덩어리로 옮긴다
  const free = list.filter((s) => written(s) && !s.x && !s.r && !s.n);
  const from = free.length ? middle(free) : null;
  const shift = (s: Stroke, c: V) => { const q = to(c); return place(s, 1, q[0] - c[0], q[1] - c[1]); };
  return list.map((s): Stroke => {
    const id = uid();
    if (s.d) {
      const e = dimEnds(s);
      const [a, b] = upright(to(e.a), to(e.b));
      const [p, m] = [to(e.p), normal(a, b)];
      return dimStroke(a, b, { ...s.d, o: (p[0] - a[0]) * m[0] + (p[1] - a[1]) * m[1] }, s.n![0].h, { id, c: s.c, w: s.w, at: s.at });
    }
    if (isOpen(s)) {
      const e = openEnds(s);
      return { ...reopen(s, { a: to(e.a), b: to(e.b), s: -s.o!.s as 1 | -1 }), id };
    }
    if (written(s)) return { ...carried(free.includes(s) ? shift(s, from!) : shift(s, middle([s])), to), id };
    const p = pairs(s.p, 3).flatMap((q, i) => [...to(q), s.p[i * 3 + 2]]);
    const { g } = s;
    if (!g) return { ...s, id, p };
    if (g.k === 'ellipse' || g.k === 'arc') {
      const tilt = 2 * Math.atan2(n[1], n[0]) + Math.PI;
      const c = to([g.p[0], g.p[1]]);
      return { ...s, id, p, g: g.k === 'ellipse' ? { k: 'ellipse', p: [...c, g.p[2], g.p[3], tilt - g.p[4]] } : { k: 'arc', p: [...c, g.p[2], tilt - g.p[4], tilt - g.p[3]] } };
    }
    return { ...s, id, p, g: { ...g, p: pairs(g.p, 2).flatMap(to) } as Stroke['g'] };
  });
}

/** 치수를 뺀 점들. 어디까지 닿는지 잴 때 쓴다. */
function outline(s: Stroke): V[] {
  if (s.d) return [];
  if (isSym(s)) return corners(frameOf(s));
  if (isOpen(s)) { const { a, b } = openEnds(s); return [a, b]; }
  if (isWall(s)) return pairs(s.g!.p as number[], 2);
  const [x0, y0, x1, y1] = boxOf(s);
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** 고른 것이 향한 네 쪽. 블록이 비스듬하면 그 기울기를 따른다. */
export function waysOf(list: readonly Stroke[]): V[] {
  const one = list.find(isSym);
  const a = one ? frameOf(one).a : 0;
  const [u, v] = [Math.cos(a), Math.sin(a)];
  return [[u, v], [-v, u], [-u, -v], [v, -u]];
}

export interface Twin {
  list: Stroke[];
  /** 거리를 적은 치수. 맞붙였으면 없다. */
  dim: Stroke | null;
  /** 고른 것에서 그쪽 변의 가운데 */
  edge: V;
}
/**
 * d 쪽으로 gap만큼 띄워 비춘 것
 * @param mm 치수에 적을 값
 */
export function twinOf(list: readonly Stroke[], d: V, gap: number, mm: number, st: DimStyle): Twin | null {
  const far = (p: V) => p[0] * d[0] + p[1] * d[1];
  const wide = (p: V) => -p[0] * d[1] + p[1] * d[0];
  let best: { s: V[]; at: number } | null = null;
  for (const s of list) {
    const pts = outline(s);
    const at = Math.max(...pts.map(far));
    if (pts.length && at > (best?.at ?? -Infinity) + 0.01) best = { s: pts, at };
  }
  if (!best) return null;
  const { at } = best;
  // 치수는 마주 보는 변의 가운데에 놓는다
  const edge = best.s.filter((p) => far(p) > at - 0.5).map(wide);
  const all = edge.length > 1 ? edge : best.s.map(wide);
  const mid = (Math.min(...all) + Math.max(...all)) / 2;
  const point = (t: number): V => [d[0] * t - d[1] * mid, d[1] * t + d[0] * mid];
  const out = mirrored(list, point(at + gap / 2), d);
  const [a, b] = upright(point(at), point(at + gap));
  return { list: out, dim: gap > 0.5 ? dimStroke(a, b, { v: mm, k: st.k, o: 0, m: 1 }, st.h) : null, edge: point(at) };
}
