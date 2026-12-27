import { describe, expect, it } from 'vitest';
import { alignDims, offDims, type Aligned } from '../src/sheet/align';
import { dimEnds, given } from '../src/sheet/dims';
import { fieldOf, fixDims } from '../src/sheet/field';
import { regrow } from '../src/sheet/gaps';
import { sizeDims } from '../src/sheet/infer';
import type { Stroke } from '../src/sheet/ink';
import { colorOf } from '../src/sheet/look';
import { openEnds } from '../src/sheet/opens';
import { frameOf, isSym, resit, SIZE, type Sym } from '../src/sheet/symbols';
import { checkCad, toDxf } from '../src/sheet/todxf';
import type { V } from '../src/sheet/walls';
import { anyPlan, desk, dim, docOf, door, sym, wall } from './plan-dxf';

const H = 1e6;
const align = (...list: Stroke[]) => {
  const r = alignDims({ 0: list }, H);
  if (!r || 'clash' in r) throw new Error('맞추지 못함');
  return { ...r, list: (r.draft.get(0) ?? list) as Stroke[] };
};
/** 노란 치수의 값들. 가로와 세로를 나눈다. */
const guesses = (l: readonly Stroke[]) => {
  const out = { x: [] as number[], y: [] as number[] };
  for (const s of l) if (s.d?.by === 'guess') { const { a, b } = dimEnds(s); out[Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1]) ? 'x' : 'y'].push(s.d.v); }
  return { x: out.x.sort((a, b) => a - b), y: out.y.sort((a, b) => a - b) };
};
const [A, B, C, D]: V[] = [[100, 100], [500, 100], [500, 400], [100, 400]];
const room = () => wall([A, B, C, D], true);
const table: Sym = { ...desk, w: SIZE, h: SIZE / 2, mm: 1400 };
/** 1,400 × 700 책상 */
const at = (c: V, a = 0) => sym(table, c, 140, 70, a);
const edit = (list: Stroke[], change: (s: Stroke) => Stroke | null) => fixDims({ 0: list }, new Map([[0, list.flatMap((s) => change(s) ?? [])]]), H).get(0)!;
const shift = (id: string, x: number, y: number, a = 0) => (s: Stroke) => { if (s.id !== id || !isSym(s)) return s; const f = frameOf(s); return resit(s, { ...f, c: [f.c[0] + x, f.c[1] + y], a: f.a + a }); };

describe('치수에 맞추기: 모르는 치수를 노랗게 적는다', () => {
  it('치수를 적은 벽을 기준으로 나머지 벽의 길이를 미루어 적는다', () => {
    const { list, added, left } = align(room(), dim(A, B, 5605), wall([[250, 100], [250, 400]]));
    // 5,605를 3:5로 나눈다. 어림한 쪽은 10 mm로 끊고, 나머지는 적은 값에서 뺀 것이다.
    expect(guesses(list).x).toEqual([2100, 3505]);
    expect(guesses(list).y).toEqual([4200]);
    expect([added, left]).toEqual([3, 0]);
    expect(list.filter(given).map((s) => s.d!.v)).toEqual([5605]);
    // 다시 눌러도 더 적거나 바꾸지 않는다
    const again = align(...list);
    expect([again.added, again.draft.size]).toEqual([0, 0]);
  });
  it('문과 창의 너비와 자리도 적는다', () => {
    const { list } = align(room(), dim(A, B, 4000), door('swing', [150, 100], [240, 100]), door('window', [300, 400], [420, 400]));
    expect(guesses(list)).toEqual({ x: [500, 800, 900, 1200, 2000, 2600], y: [3000] });
    const o = list.find((s) => s.o)!;
    expect(openEnds(o).a.map(Math.round)).toEqual([150, 100]);
  });
  it('마주 보는 벽처럼 같은 길이는 되풀이하지 않고, 떨어진 방은 따로 적는다', () => {
    const { list } = align(room(), dim(A, B, 4000), wall([[100, 600], [500, 600], [500, 700], [100, 700]], true));
    expect(guesses(list)).toEqual({ x: [4000], y: [1000, 3000] });
  });
  it('블록에서 가까운 벽까지의 거리를 적고, 10 mm 단위로 떨어지게 놓는다', () => {
    const s = at([223.4, 180.3]);
    const { list } = align(room(), dim(A, B, 4000), dim(B, C, 3000), s);
    expect(guesses(list)).toEqual({ x: [530], y: [450] });
    expect(frameOf(list.find((q) => q.id === s.id)!).c.map((n) => +n.toFixed(2))).toEqual([223, 180]);
  });
  it('문이 있는 자리에는 거리를 적지 않고 비킨다', () => {
    const s = at([200, 300]);
    const { list } = align(room(), dim(A, B, 4000), dim(B, C, 3000), door('swing', [170, 400], [260, 400]), s);
    const d = list.find((q) => q.d?.m && Math.abs(q.g!.p[0] - q.g!.p[2]) < 0.01)!;
    expect([d.d!.v, Math.round(d.g!.p[0])]).toEqual([650, 147]);
  });
  it('벽에 붙은 쪽은 재지 않고, 맞닿은 블록은 한 덩어리로 잰다', () => {
    const { list } = align(room(), dim(A, B, 4000), dim(B, C, 3000), at([230, 135]), at([370, 135]));
    expect(guesses(list)).toEqual({ x: [600], y: [] });
  });
  it('적은 거리만큼 블록을 벽에서 띄우고, 블록 사이의 거리도 맞춘다', () => {
    const [p, q] = [at([240, 180]), at([420, 180])];
    const { list, left } = align(room(), dim(A, B, 4000), dim(B, C, 3000), p, q, dim([100, 180], [170, 180], 500, 0), dim([310, 180], [350, 180], 600, 0));
    const c = (id: string) => frameOf(list.find((s) => s.id === id)!).c.map((n) => +n.toFixed(2));
    expect([c(p.id), c(q.id), left]).toEqual([[220, 180], [420, 180], 0]);
    expect(offDims(fieldOf({ 0: list }, H).dims)).toBe(0);
  });
  it('적은 치수가 없어도 크기가 정해진 블록이 있으면 그린 크기를 읽는다', () => {
    expect(alignDims({ 0: [room()] }, H)).toBeNull();
    expect(guesses(align(room(), at([170, 135])).list)).toEqual({ x: [4000], y: [3000] });
  });
  it('비스듬히 그은 방도 벽을 따라 잰다', () => {
    const r = (p: V): V => [p[0] * Math.cos(0.4) - p[1] * Math.sin(0.4) + 400, p[0] * Math.sin(0.4) + p[1] * Math.cos(0.4)];
    const { list } = align(wall([A, B, C, D].map(r), true), dim(r(A), r(B), 4000), at(r([300, 200]), 0.4));
    expect(list.filter((s) => s.d?.by).map((s) => s.d!.v).sort((a, b) => a - b)).toEqual([650, 1300, 3000]);
  });
  it('새로 적은 빨간 치수에 맞추면 노란 치수가 따라 바뀐다', () => {
    const first = align(room(), dim(A, B, 4000), wall([[200, 100], [200, 400]])).list;
    expect(guesses(first).x).toEqual([1000, 3000]);
    const next = align(...first.map((s) => (s.d?.v === 1000 ? { ...s, d: { v: 1200, k: s.d.k, o: s.d.o } } : s))).list;
    expect(guesses(next)).toEqual({ x: [2800], y: [3000] });
    expect(next.filter(given).map((s) => s.d!.v).sort((a, b) => a - b)).toEqual([1200, 4000]);
  });
});

describe('아무렇게나 그린 평면', () => {
  it('맞추고 나면 그린 길이가 적힌 값과 같고, 다시 눌러도 그대로이며, 도면으로 보내도 같다', () => {
    let seed = 7;
    const rnd = (a: number, b: number) => { seed = (seed * 16807) % 2147483647; return a + ((b - a) * seed) / 2147483647; };
    let [tried, extra] = [0, 0];
    for (let i = 0; i < 150; i++) {
      const { list } = anyPlan(rnd);
      const r = alignDims({ 0: list }, H);
      if (!r || 'clash' in r) continue;
      tried++;
      const now = (r.draft.get(0) ?? list) as Stroke[];
      extra += r.added;
      for (const s of now) if (s.d) { const { a, b } = dimEnds(s); const l = Math.hypot(b[0] - a[0], b[1] - a[1]) * 10; if (Math.abs(l - s.d.v) > 6.1) expect.soft([i, l, s.d]).toEqual([]); }
      expect(r.left, `${i}`).toBe(0);
      const again = alignDims({ 0: now }, H);
      expect(again && 'draft' in again && [again.added, again.left], `${i}`).toEqual([0, 0]);
      const c = checkCad({ ...docOf(now), mode: 'plan', per: 200 });
      expect(c.ok, `${i}`).toBe(true);
    }
    expect(tried).toBeGreaterThan(100);
    expect(extra / tried).toBeGreaterThan(4);
  });
});

describe('블록을 잰 치수', () => {
  const plan = () => { const s = at([240, 180]); return { s, list: align(room(), dim(A, B, 4000), dim(B, C, 3000), s, dim([100, 180], [170, 180], 700, 0)).list }; };
  it('블록을 옮기면 따라가고, 새로 잰 값은 노랗다', () => {
    const { s, list } = plan();
    expect(guesses(list)).toEqual({ x: [], y: [450] });
    const now = edit(list, shift(s.id, 30, 10));
    expect(guesses(now)).toEqual({ x: [1000], y: [550] });
    // 자리가 바뀌지 않는 쪽의 빨간 치수는 그대로다
    expect(edit(list, shift(s.id, 0, 10)).filter(given).map((q) => q.d!.v)).toContain(700);
  });
  it('블록을 지우거나 벽에 붙이거나 벽 너머로 옮기면 치수도 없어진다', () => {
    const { s, list } = plan();
    const count = (l: readonly Stroke[]) => l.filter((q) => q.d).length;
    expect(count(list)).toBe(4);
    expect(count(edit(list, (q) => (q.id === s.id ? null : q)))).toBe(2);
    expect(count(edit(list, shift(s.id, -70, 0)))).toBe(3);
    expect(count(edit(list, shift(s.id, 500, 0)))).toBe(2);
  });
  it('제자리에서 90도 돌리면 새 변에서 다시 잰다', () => {
    const { s, list } = plan();
    expect(guesses(edit(list, shift(s.id, 0, 0, Math.PI / 2)))).toEqual({ x: [1050], y: [100] });
    // 45도로 돌리면 마주 보는 변이 없다
    expect(edit(list, shift(s.id, 0, 0, Math.PI / 4)).filter((q) => q.d).length).toBe(2);
  });
  it('벽을 옮겨도 블록까지의 거리를 다시 잰다', () => {
    const { list } = plan();
    const w = list.find((q) => q.g?.k === 'poly' && !q.d && !q.y)!;
    const now = edit(list, (q) => (q.id === w.id ? { ...q, g: { k: 'poly', closed: true, p: [50, 100, 500, 100, 500, 400, 50, 400] } } : q));
    expect(guesses(now).x).toContain(1200);
  });
  it('정해진 크기는 파랑, 늘린 것은 노랑으로 적고 블록을 따라다닌다', () => {
    const s = at([240, 180]);
    const o = fieldOf({ 0: [room(), s] }, H);
    const d = sizeDims(o.syms[0], o, { k: 'tick', h: 16 });
    expect(d.map((q) => [q.d!.v, q.d!.by])).toEqual([[1400, 'exact'], [700, 'exact']]);
    const now = edit([room(), s, ...d], shift(s.id, 30, 40, Math.PI / 2));
    expect(now.filter((q) => q.d).map((q) => [q.d!.v, q.d!.by])).toEqual([[1400, 'exact'], [700, 'exact']]);
    const big = fieldOf({ 0: [sym({ ...table, free: true } as Sym, [240, 180], 163, 70)] }, H);
    expect(sizeDims(big.syms[0], big, { k: 'tick', h: 16 }).map((q) => [q.d!.v, q.d!.by])).toEqual([[1630, 'guess'], [700, 'guess']]);
  });
  it('기둥처럼 크기가 자유로운 것은 적은 크기로 바뀌고, 벽에 붙은 변은 그대로다', () => {
    const f = fieldOf({ 0: [room(), sym({ ...table, free: true } as Sym, [170, 200], 140, 70), sym(table, [400, 200], 140, 70)] }, H);
    const to = regrow(f.syms[0], [100, 235], [240, 235], 600, f.walls)!;
    const { c, w, h } = frameOf(to.s);
    expect([c, w, h].flat().map((n) => +n.toFixed(2))).toEqual([130, 200, 60, 70]);
    expect([to.a, to.b].flat().map((n) => +n.toFixed(2))).toEqual([100, 235, 160, 235]);
    expect(regrow(f.syms[1], [330, 235], [470, 235], 600, f.walls)).toBeNull();
  });
  it('색은 빨강, 노랑, 파랑이고 인쇄에서는 모두 검다', () => {
    const d = dim(A, B, 4000);
    const by = (by?: 'guess' | 'exact') => ({ ...d, d: { ...d.d!, by } });
    expect([by(), by('guess'), by('exact')].map((s) => colorOf(s, 'dark'))).toEqual(['#ff5a52', '#ffd83d', '#4da6ff']);
    expect(colorOf(by('guess'), 'black')).toBe('#000000');
  });
});

describe('AutoCAD로 보낼 때', () => {
  const layers = (dxf: string) => [...dxf.matchAll(/\nDIMENSION\r?\n[\s\S]*?\n\s*8\r?\n(치수[^\r\n]*)/g)].map((m) => m[1]);
  it('치수를 색마다 다른 레이어에 넣고, 맞춘 값이 그대로다', () => {
    const s = at([240, 180]);
    const { list } = align(room(), dim(A, B, 5605), wall([[250, 100], [250, 400]]), s) as Aligned & { list: Stroke[] };
    const f = fieldOf({ 0: list }, H);
    const doc = { ...docOf([...list, ...sizeDims(f.syms[0], f, { k: 'tick', h: 16 })]), mode: 'plan' as const, per: 200 };
    const c = checkCad(doc);
    expect(c.ok).toBe(true);
    expect(c.size).toEqual([5605, 4200]);
    const l = layers(toDxf(doc, '시험', c)).sort();
    expect(new Set(l)).toEqual(new Set(['치수', '치수_정확', '치수_추론']));
    expect(l.filter((n) => n === '치수')).toHaveLength(1);
    expect(l.filter((n) => n === '치수_정확')).toHaveLength(2);
    // 미루어 안 길이뿐인 벽은 아직 어림한 것이다
    expect(c.loose).toBeGreaterThan(0);
  });
});
