import { dimEnds, dimStroke, upright } from './dims';
import { fieldOf, type Draft, type Field } from './field';
import { around, fitDims, type Clash, type Fit } from './fit';
import { boxOf, place, type Stroke } from './ink';
import { MM } from './look';
import { isOpen, openEnds, reopen } from './opens';
import { isSym, resit } from './symbols';
import { settle } from './todxf';
import { dist, isWall, TOUCH, type V } from './walls';

/*
 * 손으로 대강 그은 벽을 적은 치수대로 맞춘다. 맞추고 나면 종이 1이 어디서나 10 mm가 되어 가구와 문이 제 크기로 놓인다.
 * 계산은 AutoCAD로 보낼 때와 같은 것(fit.ts)을 쓴다.
 */
/** 재면서 생긴 오차로 보는 만큼(mm). fit.ts의 SLACK보다 조금 크다. */
const OFF = 6;

/** 적은 값과 그린 길이가 다른 치수의 수 */
export const offDims = (dims: Field['dims']) => dims.filter(({ s }) => { const { a, b } = dimEnds(s); return Math.abs(dist(a, b) * MM - s.d!.v) > OFF; }).length;

const middle = (s: Stroke): V => { const b = boxOf(s); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };

/**
 * @param h 쪽 하나의 높이
 * @returns 바뀐 쪽들. 서로 맞지 않는 치수가 있으면 그 치수들이고, 맞출 벽이나 치수가 없으면 null
 */
export function alignDims(pages: Record<number, readonly Stroke[]>, h: number): { draft: Draft } | { clash: Clash[] } | null {
  const field = fieldOf(pages, h);
  const fit = fitDims(field, MM);
  if (!fit) return null;
  if (fit.clash.length) return { clash: fit.clash };

  // 맞춘 도면은 왼쪽 위가 0이므로 그려 둔 자리로 되돌린다
  const corner = (l: V[]): V => [Math.min(...l.map((p) => p[0])), Math.min(...l.map((p) => p[1]))];
  const [was, now] = [corner(fit.segs.flatMap((s) => [s.a, s.b])), corner(fit.segs.flatMap((s) => [s.p, s.q]))];
  const back = ([x, y]: V): V => [+((x - now[0]) / MM + was[0]).toFixed(3), +((y - now[1]) / MM + was[1]).toFixed(3)];
  const to = (p: V) => back(fit.carry(p));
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
      const e = fit.dims.get(s.id);
      const o = dimEnds(s);
      const [a, b] = upright(...((e ? [back(e.a), back(e.b)] : [to(o.a), to(o.b)]) as [V, V]));
      return dimStroke(a, b, s.d, s.n![0].h, { id: s.id, c: s.c, w: s.w, at: s.at });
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

  const draft = new Map<number, Stroke[]>();
  for (const [i, list] of Object.entries(pages)) if (list.length) draft.set(+i, []);
  for (const [i, list] of Object.entries(pages)) for (const s of list) {
    // field에 든 기호는 첫 쪽의 좌표로 옮긴 새 획이다
    const own = isSym(s) ? field.syms.find((o) => o.s.id === s.id)!.s : +i ? place(s, 1, 0, +i * h) : s;
    const out = change(own);
    const page = Math.max(0, Math.floor(out.p[1] / h));
    if (!draft.has(page)) draft.set(page, []);
    draft.get(page)!.push(page ? place(out, 1, 0, -page * h) : out);
  }
  return { draft };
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
