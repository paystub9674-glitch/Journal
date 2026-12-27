import { uid } from '../core/model';
import type { Label, Stroke } from './ink';
import { cover, dist, unit, type V, type Wall } from './walls';

/*
 * 종이에 손으로 적은 치수. 그림은 축척이 없으므로 값은 사용자가 적은 숫자 그대로다.
 * 이 기능이 없는 옛 앱에서는 g와 n만 읽어, 양 끝에 빗금이 있는 선과 숫자로 보인다.
 */
export type DimKind = 'tick' | 'arrow' | 'dot' | 'open' | 'mid' | 'near';
export interface Dim {
  /** 적은 값(mm) */
  v: number;
  k: DimKind;
  /** 잰 자리에서 치수선까지. 잰 자리는 g에서 이만큼 되돌아가면 나온다. 옛 앱에서 옮겨도 어긋나지 않는다. */
  o: number;
  /** 손으로 옮긴 치수선은 자리를 다시 잡지 않는다 */
  m?: 1;
  /** 값이 어디서 왔는지. 없으면 사용자가 적은 값(빨강), guess는 다른 치수에서 미루어 안 값(노랑), exact는 블록의 정해진 크기(파랑)다. */
  by?: 'guess' | 'exact';
}
export const DIM_KINDS: [DimKind, string][] = [['tick', '빗금'], ['arrow', '채운 화살표'], ['dot', '점'], ['open', '열린 화살표'], ['mid', '숫자 가운데'], ['near', '벽에 바짝']];
/** 글자 높이. 제도에서는 화면의 px이고(look.ts), 보통이 인쇄하면 2.5 mm다. */
export const DIM_SIZES: [number, string][] = [[12, '작게'], [16, '보통'], [22, '크게']];
export interface DimStyle { k: DimKind; h: number }
export const DIM_STYLE: DimStyle = { k: 'tick', h: 16 };
const INK = '#1d2321';

export const dimText = (v: number) => v.toLocaleString('ko-KR');
const f = (n: number) => +n.toFixed(3);

/** 가로는 왼쪽에서 오른쪽, 세로는 아래에서 위로. 그래야 +1 쪽이 위와 왼쪽이고 글자가 바로 선다. */
export function upright(a: V, b: V): [V, V] {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  return (Math.abs(dx) > Math.abs(dy) * 1.0001 ? dx < 0 : dy > 0) ? [b, a] : [a, b];
}
export const normal = (a: V, b: V): V => {
  const [x, y] = unit(a, b);
  return [y, -x];
};

/** 벽에서 첫 줄까지, 그다음 줄까지 */
export const firstRow = ({ k, h }: DimStyle) => (k === 'near' ? h * 0.65 : h * 1.75);
export const rowGap = ({ h }: DimStyle) => h * 1.6;

/** a와 b 사이의 치수. a와 b는 upright로 맞춘 것이어야 한다. */
export function dimStroke(a: V, b: V, d: Dim, h: number, more: Partial<Stroke> = {}): Stroke {
  const n = normal(a, b);
  const [p, q] = [a, b].map((v): V => [f(v[0] + n[0] * d.o), f(v[1] + n[1] * d.o)]);
  const s = dimText(d.v);
  const lift = d.k === 'mid' && dist(p, q) > wide(s, h) * 1.25 ? 0 : h * 0.78;
  const label: Label = { s, x: f((p[0] + q[0]) / 2 + n[0] * lift), y: f((p[1] + q[1]) / 2 + n[1] * lift), h, a: +Math.atan2(q[1] - p[1], q[0] - p[0]).toFixed(4) };
  return {
    id: uid(), t: 'pen', c: INK, w: 1.1, at: Date.now(), ms: 0, ...more,
    p: [...p, 0.5, ...q, 0.5], g: { k: 'poly', p: [...p, ...q], closed: false }, n: [label], d: { ...d, o: f(d.o) }
  };
}
const wide = (s: string, h: number) => s.length * h * 0.56 + h * 0.7;

/** 치수선의 양 끝과, 잰 자리의 양 끝 */
export function dimEnds(s: Stroke): { p: V; q: V; a: V; b: V; n: V } {
  const g = s.g!.p as number[];
  const [p, q]: V[] = [[g[0], g[1]], [g[2], g[3]]];
  const n = normal(p, q);
  const { o } = s.d!;
  return { p, q, a: [p[0] - n[0] * o, p[1] - n[1] * o], b: [q[0] - n[0] * o, q[1] - n[1] * o], n };
}
/** 사용자가 적은 값인지 */
export const given = (s: Stroke) => !!s.d && !s.d.by;
/** 사용자가 v라고 적은 치수. 미루어 안 값이었으면 이제 정해진 값이 된다. */
export const said = ({ by: _, ...d }: Dim, v: number): Dim => ({ ...d, v });
/** 값, 자리, 모양 가운데 일부를 바꾼 새 획 */
export function redim(s: Stroke, d: Partial<Dim>, h = s.n![0].h): Stroke {
  const { a, b } = dimEnds(s);
  return dimStroke(a, b, { ...s.d!, ...d }, h, { id: s.id, c: s.c, w: s.w, at: s.at });
}

const cache = new WeakMap<Stroke, { lines: V[][]; solids: V[][] }>();
/** 그릴 선과 칠할 면. 첫 선이 치수선이다. */
export function dimParts(s: Stroke): { lines: V[][]; solids: V[][] } {
  let r = cache.get(s);
  if (!r) cache.set(s, (r = parts(s)));
  return r;
}
function parts(s: Stroke): { lines: V[][]; solids: V[][] } {
  const { p, q, a, b, n } = dimEnds(s);
  const { k, o } = s.d!;
  const { h, s: text } = s.n![0];
  const u = unit(p, q);
  const at = (c: V, x: number, y: number): V => [c[0] + u[0] * x + n[0] * y, c[1] + u[1] * x + n[1] * y];
  const long = dist(p, q);
  const side = Math.sign(o);
  const lines: V[][] = [];
  const solids: V[][] = [];
  const over = Math.abs(o) > 1 && k !== 'near' ? h * 0.32 : 0;
  const tick = k === 'tick' || k === 'mid' || k === 'near';
  const [from, to] = tick && (over || k === 'near') ? [at(p, -h * 0.32, 0), at(q, h * 0.32, 0)] : [p, q];
  const gap = wide(text, h);
  if (k === 'mid' && long > gap * 1.25) lines.push([from, at(p, (long - gap) / 2, 0)], [at(q, -(long - gap) / 2, 0), to]);
  else lines.push([from, to]);
  if (over) for (const [m, w] of [[p, a], [q, b]]) if (Math.abs(o) > h * 0.4) lines.push([at(w, 0, side * h * 0.36), at(m, 0, side * over)]);
  for (const [c, d] of [[p, 1], [q, -1]] as [V, 1 | -1][]) {
    const r = h * 0.3;
    // 좁은 곳의 화살표는 밖에서 안을 가리킨다
    const w = d * (long < h * 1.7 ? -1 : 1);
    if (tick) lines.push([at(c, -r, -r), at(c, r, r)]);
    else if (k === 'open') lines.push([at(c, w * h * 0.55, h * 0.22), c, at(c, w * h * 0.55, -h * 0.22)]);
    else if (k === 'arrow') solids.push([c, at(c, w * h * 0.62, h * 0.16), at(c, w * h * 0.62, -h * 0.16)]);
    else solids.push(Array.from({ length: 16 }, (_, i) => at(c, Math.cos((i * Math.PI) / 8) * h * 0.17, Math.sin((i * Math.PI) / 8) * h * 0.17)));
  }
  return { lines, solids };
}

/** 같은 자리를 잰 치수인지 */
export function sameSpan(s: Stroke, a: V, b: V, tol = 1.5): boolean {
  const e = dimEnds(s);
  return (dist(e.a, a) < tol && dist(e.b, b) < tol) || (dist(e.a, b) < tol && dist(e.b, a) < tol);
}

/**
 * 나란한 치수는 한 줄에, 그것을 덮는 긴 치수는 바깥 줄에 놓는다.
 * @returns 자리가 바뀐 치수만
 */
export function restack(list: readonly Stroke[]): Map<string, Stroke> {
  const out = new Map<string, Stroke>();
  const all = list.filter((s) => s.d && !s.d.m && s.d.o).map((s) => {
    const e = dimEnds(s);
    const u = unit(e.a, e.b);
    const x = e.a[0] * u[0] + e.a[1] * u[1];
    return { s, u, side: Math.sign(s.d!.o), base: e.a[0] * e.n[0] + e.a[1] * e.n[1], x0: x, x1: x + dist(e.a, e.b), row: 0 };
  }).sort((a, b) => a.x1 - a.x0 - (b.x1 - b.x0) || (a.s.id < b.s.id ? -1 : 1));
  all.forEach((d, i) => {
    for (const e of all.slice(0, i))
      if (e.side === d.side && Math.abs(e.u[0] * d.u[1] - e.u[1] * d.u[0]) < 0.02 && Math.abs(e.base - d.base) < 3 && Math.min(e.x1, d.x1) - Math.max(e.x0, d.x0) > 2) d.row = Math.max(d.row, e.row + 1);
    const style: DimStyle = { k: d.s.d!.k, h: d.s.n![0].h };
    const o = d.side * (firstRow(style) + d.row * rowGap(style));
    if (Math.abs(o - d.s.d!.o) > 0.01) out.set(d.s.id, redim(d.s, { o }));
  });
  return out;
}

/** 치수가 재는 벽. 벽의 일부를 재거나 벽에 구멍을 낸 뒤에도 맞는다. */
export const measures = (s: Stroke, walls: readonly Wall[]) => {
  const { a, b } = dimEnds(s);
  return cover(a, b, walls) > 0.3;
};
