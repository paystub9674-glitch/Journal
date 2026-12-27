import { areaOf, loopsOf, retag } from './area';
import { dimEnds, DIM_STYLE, given, restack, type DimStyle } from './dims';
import { fieldOf, type Draft, type Field } from './field';
import { around, fitDims, spotOn, type Clash, type Fit } from './fit';
import { agrees, flocks, gapsOf, moveDim, retie, tieOf, type Now, type Tie } from './gaps';
import { exactly, inferred, lengthOf } from './infer';
import { boxOf, place, type Stroke } from './ink';
import { MM } from './look';
import { isOpen, openEnds, reopen } from './opens';
import { frameOf, isSym, resit, type Frame, type Sym } from './symbols';
import { settle } from './todxf';
import { dist, isWall, TOUCH, unit, type V } from './walls';

/*
 * 손으로 대강 그은 것을 적은 치수에 맞춘다. 맞추고 나면 종이 1이 어디서나 10 mm가 되어 가구와 문이 제 크기로 놓인다.
 * 벽의 계산은 AutoCAD로 보낼 때와 같은 것(fit.ts)을 쓰고, 블록은 적은 거리만큼 벽에서 띄운다.
 * 치수를 적지 않았던 벽과 문, 창, 블록과 벽 사이에는 알아낸 값을 노랗게 적는다.
 */
/** 적은 값과 그린 길이가 다른 치수의 수. 사용자가 적은 것만 센다. */
export const offDims = (dims: Field['dims']) => dims.filter(({ s }) => { const { a, b } = dimEnds(s); return given(s) && !agrees(s.d!.v, a, b); }).length;

const middle = (s: Stroke): V => { const b = boxOf(s); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };

export interface Aligned {
  /** 바뀐 쪽들. 이미 다 맞아 바꿀 것이 없으면 비어 있다. */
  draft: Draft;
  /** 새로 적은 노란 치수의 수 */
  added: number;
  /** 블록이 벽에 붙어 있거나 해서 끝내 맞추지 못한 치수의 수 */
  left: number;
}
/**
 * @param h 쪽 하나의 높이
 * @returns 서로 맞지 않는 치수가 있으면 그 치수들이고, 맞출 벽이나 기준으로 삼을 치수가 없으면 null
 */
export function alignDims(pages: Record<number, readonly Stroke[]>, h: number, style: DimStyle = DIM_STYLE): Aligned | { clash: Clash[] } | null {
  const field = fieldOf(pages, h);
  // 적은 치수가 없어도 크기가 정해진 블록이 있으면 그것과 견주어 그린 크기를 그대로 믿는다
  const fit = fitDims(field, MM, field.syms.some(exactly));
  if (!fit) return null;
  if (fit.clash.length) return { clash: fit.clash };

  // 맞춘 도면은 왼쪽 위가 0이므로 그려 둔 자리로 되돌린다
  const corner = (l: V[]): V => [Math.min(...l.map((p) => p[0])), Math.min(...l.map((p) => p[1]))];
  const [was, now] = [corner(fit.segs.flatMap((s) => [s.a, s.b])), corner(fit.segs.flatMap((s) => [s.p, s.q]))];
  const back = ([x, y]: V): V => [+((x - now[0]) / MM + was[0]).toFixed(3), +((y - now[1]) / MM + was[1]).toFixed(3)];
  const to = (p: V) => back(fit.carry(p));
  const ties = new Map(field.dims.flatMap(({ s }): [string, Tie][] => { const t = tieOf(s, field); return t ? [[s.id, t]] : []; }));
  const ends = new Map<string, Fit['segs']>();
  for (const s of fit.segs) ends.set(s.w.id, [...(ends.get(s.w.id) ?? []), s]);
  const seats = settle(field.syms, fit);

  const change = (s: Stroke): Stroke => {
    if (isWall(s)) {
      const own = ends.get(s.id) ?? [];
      const p = s.g!.p as number[];
      const v = Array.from({ length: p.length / 2 }, (_, i): V => {
        const at: V = [p[i * 2], p[i * 2 + 1]];
        const seg = own.find((q) => dist(q.a, at) < TOUCH || dist(q.b, at) < TOUCH);
        return seg ? back(dist(seg.a, at) < TOUCH ? seg.p : seg.q) : to(at);
      });
      return { ...s, g: { ...s.g!, p: v.flat() } as Stroke['g'], p: v.flatMap((q) => [...q, 0.5]) };
    }
    if (s.d) {
      // 블록을 잰 치수는 블록의 자리가 정해진 뒤에 옮긴다
      if (ties.has(s.id)) return s;
      const e = fit.dims.get(s.id);
      const o = dimEnds(s);
      const [a, b] = e ? [back(e.a), back(e.b)] : [back(spotOn(fit, o.a)), back(spotOn(fit, o.b))];
      return moveDim(s, a, b, s.d.by === 'guess' ? { ...s.d, v: lengthOf(a, b) } : s.d);
    }
    if (isOpen(s)) {
      const o = openEnds(s);
      const e = fit.opens.get(s.id);
      return reopen(s, { a: e ? back(e.a) : to(o.a), b: e ? back(e.b) : to(o.b) });
    }
    if (isSym(s)) {
      const f = seats.get(s);
      return f ? resit(s, { ...f, c: back(f.c), w: f.w / MM, h: f.h / MM }) : s;
    }
    const c = middle(s);
    if (s.r?.m) return retag(s, { ...s.r, m: areaOf(loopsOf(s.r.m).map((l) => ({ ...l, p: l.p.map((p) => back(spotOn(fit, p))) }))) }, to(c));
    if (s.g?.k === 'arrow') {
      const [x0, y0, x1, y1] = s.g.p;
      const v = [to([x0, y0]), to([x1, y1])];
      return { ...s, g: { k: 'arrow', p: v.flat() as [number, number, number, number] }, p: v.flatMap((q) => [...q, 0.5]) };
    }
    // 둥근 기둥 같은 모양은 둘레의 벽만큼 늘리고, 손으로 쓴 글과 방 이름은 크기를 그대로 두고 자리만 옮긴다
    const k = s.g && s.t === 'pen' ? grown(fit, c) : 1;
    const at = to(c);
    return { ...place(s, k, at[0] - c[0] * k, at[1] - c[1] * k), w: s.w };
  };

  /** 첫 쪽의 좌표로 모두 모은 것. field에 든 블록은 첫 쪽의 좌표로 옮긴 새 획이다. */
  const all = Object.entries(pages).flatMap(([i, list]) => list.map((s) => (isSym(s) ? field.syms.find((o) => o.s.id === s.id)!.s : +i ? place(s, 1, 0, +i * h) : s)));
  const shifted = all.map(change);
  const moved = fieldOf({ 0: shifted }, h);
  const frames = arrange(moved, ties, field);
  const walls = new Map(moved.walls.map((w) => [`${w.id}.${w.i}`, w]));
  const seen: Now = { sym: (id) => frames.get(id) ?? null, wall: (w) => walls.get(`${w.id}.${w.i}`) ?? null, free: to };
  const last = (s: Stroke): Stroke[] => {
    if (isSym(s)) return [resit(s, frames.get(s.id)!)];
    const t = s.d && ties.get(s.id);
    if (!t) return [s];
    const e = retie(t, seen);
    // 블록이 벽에 붙어 버리면 미루어 안 거리는 뜻이 없어진다
    if (!e) return given(s) ? [moveDim(s, to(dimEnds(s).a), to(dimEnds(s).b))] : [];
    return [moveDim(s, e.a, e.b, s.d!.by === 'guess' ? { ...s.d!, v: lengthOf(e.a, e.b) } : s.d!)];
  };
  const fixed = shifted.flatMap(last);
  const more = inferred(fieldOf({ 0: fixed }, h), style);
  const rows = restack([...fixed, ...more].filter((s) => s.d));
  const old = new Map(all.map((s) => [s.id, s]));
  const done = [...fixed, ...more].map((s) => { const q = rows.get(s.id) ?? s; const o = old.get(s.id); return o && alike(o, q) ? o : q; });
  const left = offDims(fieldOf({ 0: done }, h).dims);
  if (done.length === all.length && done.every((s, i) => s === all[i])) return { draft: new Map(), added: 0, left };

  const draft = new Map<number, Stroke[]>();
  for (const [i, list] of Object.entries(pages)) if (list.length) draft.set(+i, []);
  for (const s of done) {
    const page = Math.max(0, Math.floor(s.p[1] / h));
    if (!draft.has(page)) draft.set(page, []);
    draft.get(page)!.push(page ? place(s, 1, 0, -page * h) : s);
  }
  return { draft, added: more.length, left };
}
/** 자리와 값이 그대로인지 */
const alike = (a: Stroke, b: Stroke) => a.x?.s === b.x?.s && a.d?.v === b.d?.v && a.d?.by === b.d?.by && a.p.length === b.p.length && a.p.every((n, i) => Math.abs(n - b.p[i]) < 0.006);

/**
 * 블록을 적은 거리만큼 벽이나 다른 블록에서 띄운다. 거리를 적지 않은 것은 가까운 벽에서 10 mm 단위로 떨어지게 조금 옮긴다.
 * 맞닿은 블록들은 함께 움직이고, 벽에 붙은 블록은 떼지 않는다.
 */
function arrange(field: Field, ties: ReadonlyMap<string, Tie>, was: Field): Map<string, Frame> {
  const frames = new Map(field.syms.map(({ s }) => [s.id, frameOf(s)]));
  if (!frames.size) return frames;
  const herd = new Map(flocks(field.syms).flatMap((l, i) => l.map(({ id }): [string, number] => [id, i])));
  const placed = () => field.syms.map(({ page, s }) => ({ page, s: resit(s, frames.get(s.id)!) as Stroke & { y: Sym } }));
  /** 더는 움직이지 않을 방향 */
  const firm: { i: number; n: V }[] = gapsOf(field).lean.map((l) => ({ i: herd.get(l.ids[0])!, n: l.n }));
  const held = (i: number, n: V) => firm.some((f) => f.i === i && Math.abs(f.n[0] * n[0] + f.n[1] * n[1]) > 0.02);
  const push = (i: number, n: V, by: number) => {
    for (const [id, k] of herd) if (k === i) { const f = frames.get(id)!; frames.set(id, { ...f, c: [f.c[0] + n[0] * by, f.c[1] + n[1] * by] }); }
    firm.push({ i, n });
  };
  const walls = new Map(field.walls.map((w) => [`${w.id}.${w.i}`, w]));
  const now: Now = { sym: (id) => frames.get(id) ?? null, wall: (w) => walls.get(`${w.id}.${w.i}`) ?? null, free: (p) => p };
  const asked = was.dims.flatMap(({ s }) => { const t = ties.get(s.id); return given(s) && t?.k === 'gap' ? [{ v: s.d!.v / MM, t }] : []; });
  const two = (t: Tie) => t.k === 'gap' && 'sym' in t.a && 'sym' in t.b;
  for (const { v, t } of asked.sort((x, y) => +two(x.t) - +two(y.t))) {
    if (t.k !== 'gap') continue;
    const e = retie(t, now);
    if (!e) continue;
    const [n, by] = [unit(e.a, e.b), v - dist(e.a, e.b)];
    const [i, k] = [t.a, t.b].map((q) => ('sym' in q ? herd.get(q.sym)! : null));
    if (i === k) continue;
    if (k !== null && !held(k, n)) push(k, n, by);
    else if (i !== null && !held(i, n)) push(i, n, -by);
  }
  for (const g of gapsOf({ walls: field.walls, syms: placed() }).gaps) {
    const i = herd.get(g.ids[0])!;
    const l = dist(g.a, g.b);
    if (!held(i, g.n) && l >= 1) push(i, g.n, l - Math.max(1, Math.round(l)));
  }
  return frames;
}
/** 그 둘레가 몇 배로 늘었는지 */
function grown(fit: Fit, p: V): number {
  const by = ([0, 1] as const).map((f) => {
    const [lo, hi] = around(fit.segs, p, f);
    return lo && hi && lo.d + hi.d > 1 ? (hi.to[f] - lo.to[f]) / (lo.d + hi.d) / MM : fit.scale / MM;
  });
  const k = Math.sqrt(Math.abs(by[0] * by[1]));
  return k > 0.05 && k < 20 ? k : 1;
}
