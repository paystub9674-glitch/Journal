import { describe, expect, it } from 'vitest';
import { boxOf, enclosed, erase, inkLines, inkOn, lastUsed, penOutline, place, spanOf, type InkDoc, type Stroke } from '../src/sheet/ink';
import { Feeler, type Nib } from '../src/sheet/nibs';
import { inkSheets } from '../src/sheet/learn';

/** 0.2초 동안 speed(px/ms)로 그은 획의 굵기들 */
const run = (nib: Nib, { force = 0.4, speed = 0.5, step = 4, real = true } = {}) => {
  const f = new Feeler(nib, real);
  const out: number[] = [];
  for (let t = 0; t <= 200; t += step) out.push(f.next(t * speed, 0, t, force));
  return out;
};
const last = (l: number[]) => l[l.length - 1];
const line = (id: string, x0: number, y0: number, x1: number, y1: number, more: Partial<Stroke> = {}): Stroke => ({
  id, t: 'pen', c: '#1d2321', w: 2, at: 0, ms: 100, p: Array.from({ length: 11 }, (_, i) => [x0 + ((x1 - x0) * i) / 10, y0 + ((y1 - y0) * i) / 10, 0.5]).flat(), ...more
});
const wide = (o: number[][]) => Math.max(...o.map((p) => p[1])) - Math.min(...o.map((p) => p[1]));

describe('새 펜', () => {
  it('세게 누르면 굵어지고 빠르게 그으면 가늘어진다. 붓펜이 가장 크게, 볼펜이 가장 작게 변한다. 만년필은 빠르기를 보지 않는다', () => {
    const swing = (n: Nib) => last(run(n, { force: 0.9 })) / last(run(n, { force: 0.1 }));
    const drop = (n: Nib) => last(run(n, { speed: 0.1 })) / last(run(n, { speed: 2.5 }));
    expect(swing('brush')).toBeGreaterThan(swing('fountain'));
    expect(swing('fountain')).toBeGreaterThan(swing('ball'));
    expect(swing('ball')).toBeLessThan(1.4);
    expect(drop('brush')).toBeGreaterThan(1.4);
    expect(drop('fountain')).toBeCloseTo(1, 1);
    expect(drop('ball')).toBeLessThan(1.1);
  });
  it('펜이 점을 보내는 간격이 달라도 굵기는 같다', () => {
    for (const n of ['fountain', 'ball', 'pencil', 'brush'] as Nib[]) expect(Math.abs(last(run(n, { step: 2 })) - last(run(n, { step: 8 })))).toBeLessThan(0.03);
  });
  it('굵기는 갑자기 튀지 않는다', () => {
    const f = new Feeler('brush', true);
    let was = f.next(0, 0, 0, 0.05);
    for (let t = 4; t < 100; t += 4) {
      const now = f.next(t, 0, t, 1);
      expect(now - was).toBeLessThan(0.1);
      was = now;
    }
  });
  it('마우스는 힘이 없어도 빠르기로 굵기가 변한다', () => {
    expect(last(run('brush', { force: 0.5, real: false, speed: 0.1 })) / last(run('brush', { force: 0.5, real: false, speed: 2.5 }))).toBeGreaterThan(1.4);
  });
  it('적힌 비율대로 굵어지고, 예전 펜은 그대로다', () => {
    const flat = (p: number, b?: Nib) => wide(penOutline(line('a', 0, 0, 200, 0, { w: 4, ...(b ? { b } : {}), p: Array.from({ length: 41 }, (_, i) => [i * 5, 0, p]).flat() })));
    expect(flat(0.5, 'ball')).toBeCloseTo(4, 0);
    expect(flat(1, 'ball')).toBeCloseTo(8, 0);
    expect(flat(0.5)).toBeCloseTo(4 * 1.25 * 1, 0);
  });
  it('점과 아주 짧은 획도 사라지지 않는다', () => {
    const dot = penOutline(line('a', 5, 5, 5.2, 5, { b: 'brush', w: 4 }));
    expect(dot.length === 0 || wide(dot) > 1).toBe(true);
  });
});

describe('이어진 종이', () => {
  const doc = (pages: InkDoc['pages']): InkDoc => ({ v: 1, size: [794, 1123], bg: 'blank', n: 1, pages });
  it('쪽 경계를 넘은 획은 두 쪽에 모두 보인다', () => {
    const d = doc({ 0: [line('a', 100, 1080, 110, 1200)], 1: [line('b', 50, 100, 90, 100)] });
    expect(lastUsed(d)).toBe(1);
    expect(inkOn(d, 0).map((s) => s.id)).toEqual(['a']);
    expect(inkOn(d, 1).map((s) => s.id)).toEqual(['a', 'b']);
    expect(inkOn(d, 1)[0].p[1]).toBeCloseTo(1080 - 1123);
    expect(inkOn(d, 2)).toEqual([]);
  });
  it('넘어간 획만 있어도 다음 쪽까지 쓴 것으로 센다', () => {
    expect(lastUsed(doc({ 0: [line('a', 100, 1080, 110, 1200)] }))).toBe(1);
    expect(lastUsed(doc({ 0: [line('a', 100, 1000, 110, 1118)] }))).toBe(0);
    expect(lastUsed(doc({}))).toBe(-1);
  });
  it('PDF와 사진의 쪽은 이어지지 않는다', () => {
    const d: InkDoc = { v: 1, pages: { 0: [line('a', 0, 0, 10, 5000)] } };
    expect(lastUsed(d)).toBe(0);
    expect(inkOn(d, 1)).toEqual([]);
  });
  it('경계에 걸친 글줄을 한 줄로 읽는다', () => {
    const d = doc({ 0: [line('a', 100, 1100, 120, 1130), line('b', 130, 1102, 150, 1131, { at: 200 })], 1: [line('c', 160, 0, 180, 9, { at: 400 })] });
    expect(inkSheets(d).map((l) => inkLines(l).map((x) => x.map((s) => s.id)))).toEqual([[['a', 'b', 'c']]]);
  });
});

describe('올가미', () => {
  const box = [[0, 0], [100, 0], [100, 100], [0, 100]];
  it('절반 넘게 든 획만 고른다', () => {
    expect(enclosed(line('a', 10, 10, 90, 90), box)).toBe(true);
    expect(enclosed(line('a', 60, 50, 300, 50), box)).toBe(false);
    expect(enclosed(line('a', 40, 50, 130, 50), box)).toBe(true);
    const geo = line('g', 0, 0, 1, 1, { g: { k: 'line', p: [20, 50, 160, 50] } });
    expect(enclosed({ ...geo, p: [20, 50, 0.5, 160, 50, 0.5] }, box)).toBe(true);
    expect(enclosed({ ...line('d', 0, 0, 0, 0), p: [50, 50, 0.5] }, box)).toBe(true);
  });
  it('옮기고 늘리면 도형과 치수, 굵기도 함께 바뀐다', () => {
    const s = place(line('a', 0, 0, 10, 0, { g: { k: 'ellipse', p: [5, 5, 3, 2, 0.4] }, n: [{ s: '1', x: 5, y: 5, h: 2, a: 0.3 }] }), 2, 10, 20);
    expect(s.g!.p).toEqual([20, 30, 6, 4, 0.4]);
    expect(s.n![0]).toMatchObject({ x: 20, y: 30, h: 4, a: 0.3 });
    expect([s.w, s.p[0], s.p[1], s.p[2], s.id]).toEqual([4, 10, 20, 0.5, 'a']);
    expect(place(line('a', 0, 0, 1, 1, { g: { k: 'arc', p: [1, 1, 3, 0.5, 2] } }), 2, 1, 1).g!.p).toEqual([3, 3, 6, 0.5, 2]);
    expect(place(line('a', 0, 0, 1, 1, { g: { k: 'poly', closed: true, p: [0, 1, 2, 3, 4, 5] } }), 2, 10, 0).g!.p).toEqual([10, 2, 14, 6, 18, 10]);
  });
  it('바꾼 글자는 지우개로 통째로 지우고, 손글씨로 다시 읽지 않는다', () => {
    const s = line('t', 0, 0, 0, 0, { p: [10, 10, 0.5], x: { s: '회의\n3시', h: 20 } });
    const b = boxOf(s);
    expect(b[3] - b[1]).toBeCloseTo(56);
    expect(erase([s], 20, 20, 3, false)).toEqual([]);
    expect(erase([s], 300, 20, 3, false)).toEqual([s]);
    expect(inkLines([s])).toEqual([]);
    expect(spanOf([s])).toEqual([10, 66]);
  });
});
