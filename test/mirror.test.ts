import { describe, expect, it } from 'vitest';
import { dimEnds, dimStroke } from '../src/sheet/dims';
import type { Stroke } from '../src/sheet/ink';
import { mirrored, twinOf, waysOf } from '../src/sheet/mirror';
import { openEnds, openStroke } from '../src/sheet/opens';
import { corners, frameOf, symOf, symStroke } from '../src/sheet/symbols';
import { BASE } from '../src/sheet/symbase';
import { dist, type V } from '../src/sheet/walls';

const desk = symOf(BASE.find((s) => s.id === 'std:sink')!);
const sym = (c: V, a = 0, flip = false) => symStroke(desk, { c, a, w: 120, h: 60, flip });
const wall = (p: number[], closed = false): Stroke => ({ id: `w${p}`, t: 'pen', c: '#000000', w: 2, at: 0, ms: 0, p: p.flatMap((n, i) => (i % 2 ? [n, 0.5] : [n])), g: { k: 'poly', p, closed } });
const ink = (p: number[]): Stroke => ({ id: `i${p}`, t: 'pen', c: '#000000', w: 2, at: 0, ms: 0, p });
const ST = { k: 'tick', h: 16 } as const;

describe('거리를 정해 복사하기', () => {
  it('마주 보는 변 사이가 적은 거리만큼 떨어지고, 거울에 비춘 모습이다', () => {
    const s = sym([200, 200]);
    const [right, down] = waysOf([s]);
    const t = twinOf([s], right, 120, 1200, ST)!;
    const f = frameOf(t.list[0]);
    expect(f.c).toEqual([440, 200]);
    expect(f.flip).toBe(true);
    expect(t.list[0].id).not.toBe(s.id);
    expect(t.dim!.d).toMatchObject({ v: 1200, o: 0 });
    expect([dimEnds(t.dim!).a, dimEnds(t.dim!).b]).toEqual([[260, 200], [380, 200]]);
    // 아래로 비추면 위에 있던 모서리가 아래로 간다
    const b = twinOf([s], down, 50, 500, ST)!.list[0];
    expect(corners(frameOf(b))[0]).toEqual([140, 340].map((n) => expect.closeTo(n, 2)));
    expect(corners(frameOf(s))[0]).toEqual([140, 170]);
  });
  it('비스듬한 블록은 그 기울기를 따라 떨어진다', () => {
    const s = sym([200, 200], Math.PI / 4);
    const t = twinOf([s], waysOf([s])[0], 100, 1000, ST)!;
    expect(dist(frameOf(t.list[0]).c, [200, 200])).toBeCloseTo(220);
    const { a, b } = dimEnds(t.dim!);
    expect(dist(a, b)).toBeCloseTo(100);
  });
  it('0이면 맞붙고 치수를 적지 않는다', () => {
    const s = sym([200, 200]);
    const t = twinOf([s], [-1, 0], 0, 0, ST)!;
    expect(frameOf(t.list[0]).c[0]).toBeCloseTo(80);
    expect(t.dim).toBeNull();
  });
  it('벽과 문, 치수도 비치고, 글씨는 뒤집지 않는다', () => {
    const list = [wall([0, 0, 100, 0, 100, 80]), openStroke('swing', { a: [20, 0], b: [60, 0], s: 1, w: 2 }), dimStroke([0, 0], [100, 0], { v: 1000, k: 'tick', o: 28 }, 16), ink([10, 40, 0.5, 20, 50, 0.5]), ink([30, 40, 0.5, 40, 50, 0.5])];
    const [w, o, d, a, b] = mirrored(list, [120, 0], [1, 0]);
    expect((w.g!.p as number[]).map((n) => n + 0)).toEqual([240, 0, 140, 0, 140, 80]);
    expect(openEnds(o)).toEqual({ a: [220, 0], b: [180, 0] });
    // 문은 그대로 같은 쪽으로 열린다
    expect(Math.min(...(o.g!.p as number[]).filter((_, i) => i % 2))).toBeCloseTo(Math.min(...(list[1].g!.p as number[]).filter((_, i) => i % 2)));
    expect(dimEnds(d)).toMatchObject({ a: [140, 0], b: [240, 0] });
    expect(d.d).toMatchObject({ v: 1000, o: 28 });
    // 이어 쓴 글씨는 차례가 바뀌지 않는다
    expect(b.p[0] - a.p[0]).toBeCloseTo(20);
    expect(a.p[3] - a.p[0]).toBeCloseTo(10);
    expect(new Set([w, o, d, a, b].map((s) => s.id)).size).toBe(5);
  });
});
