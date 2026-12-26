import { describe, expect, it } from 'vitest';
import { erase, type Stroke } from '../src/sheet/ink';
import { Feeler } from '../src/sheet/nibs';
import { clip, flatCode, Lead, shade, sweeps, UPRIGHT, wayOf } from '../src/sheet/pencil';

/** 점을 1px 간격으로 이은 획 */
const path = (...v: [number, number][]) => {
  const p: number[] = [];
  v.forEach(([x, y], i) => {
    if (!i) return void p.push(x, y, UPRIGHT);
    const [a, b] = v[i - 1];
    const n = Math.max(1, Math.round(Math.hypot(x - a, y - b)));
    for (let k = 1; k <= n; k++) p.push(a + ((x - a) * k) / n, b + ((y - b) * k) / n, UPRIGHT);
  });
  return p;
};

describe('연필', () => {
  it('힘과 빠르기를 보지 않아 굵기가 그대로다', () => {
    const f = new Feeler('pencil', true);
    for (let t = 0; t < 400; t += 4) expect(f.next(t * (t / 100), 0, t, t / 400, 0.6)).toBe(UPRIGHT);
  });
  it('눕혀서 시작하면 바로 옆면으로 칠하고, 쓰는 도중에는 이어서 눕혀야 바뀐다', () => {
    expect(wayOf(new Lead().next(0, 1, 1))).toBeCloseTo(1, 1);
    const l = new Lead();
    l.next(0, 0.6, 1);
    for (let t = 4; t < 200; t += 4) expect(l.next(t, 1, 1)).toBe(UPRIGHT);
    expect(l.next(204, 0.6, 1)).toBe(UPRIGHT);
    for (let t = 208; t < 700; t += 4) l.next(t, 1, 1);
    expect(l.next(700, 1, 1)).not.toBe(UPRIGHT);
    // 경계 바로 아래로 조금 세운 것으로는 돌아오지 않는다
    for (let t = 704; t < 900; t += 4) expect(l.next(t, 0.76, 1)).not.toBe(UPRIGHT);
    for (let t = 900; t < 960; t += 4) l.next(t, 0.5, 1);
    expect(l.next(960, 0.5, 1)).toBe(UPRIGHT);
  });
  it('기울기를 모르는 마우스와 손가락은 세운 심이다', () => {
    expect(new Lead().next(0)).toBe(UPRIGHT);
    expect(new Feeler('pencil', false).next(0, 0, 0, 0.5, 1.2, 1)).toBe(UPRIGHT);
  });
  it('심이 뻗은 쪽은 소수 둘째 자리로 잘라 적어도 살아남는다', () => {
    for (const a of [0, 0.8, 2, 3.1, 4, 6.2]) expect(Math.abs(Math.sin((wayOf(+flatCode(a).toFixed(2))! - a) / 2))).toBeLessThan(0.05);
    expect(wayOf(UPRIGHT)).toBeNull();
  });
  it('되돌아온 데서만 나누어 겹친 자리를 진하게 한다', () => {
    expect(sweeps(path([0, 0], [50, 0], [50, 50]))).toHaveLength(1);
    expect(sweeps(path([0, 0], [50, 0], [0, 0], [50, 0]))).toHaveLength(3);
    const round = Array.from({ length: 241 }, (_, i): [number, number] => [Math.cos(i / 20) * 20, Math.sin(i / 20) * 20]);
    const n = sweeps(path(...round)).length;
    expect(n).toBeGreaterThanOrEqual(4);
    expect(n).toBeLessThanOrEqual(6);
  });
  it('나눈 구간은 끊기지 않고, 이어서 나누어도 같다', () => {
    const p = path([0, 0], [50, 0], [0, 5], [50, 10], [0, 15]);
    const all = sweeps(p);
    all.slice(1).forEach((r, i) => expect(r.pts[0].slice(0, 2)).toEqual(all[i].pts[all[i].pts.length - 1].slice(0, 2)));
    expect(sweeps(p, all[2].from).map((r) => r.pts.length)).toEqual(all.slice(2).map((r) => r.pts.length));
  });
  it('많이 쌓일수록 진하고, 멀리서 보아도 평균 진하기는 같다', () => {
    const mean = (k: number, far = 0) => shade(k, far).a.reduce((n, v) => n + v, 0) / shade(k, far).a.length / 255;
    expect(mean(3.2)).toBeGreaterThan(0.82);
    expect(mean(3.2)).toBeLessThan(0.95);
    expect(mean(0.4)).toBeLessThan(0.4);
    expect(mean(1.2, 2)).toBeCloseTo(mean(1.2), 1);
  });
  it('양 끝을 줄여도 짧은 획이 사라지지 않는다', () => {
    expect(clip([[0, 0], [10, 0]], 2, 1)).toEqual([[2, 0], [9, 0]]);
    const short = clip([[0, 0], [1, 0], [2, 0]], 9, 9);
    expect(short[short.length - 1][0] - short[0][0]).toBeCloseTo(1);
    expect(clip([[3, 3]], 2, 2)).toEqual([[3, 3]]);
  });
  it('가운데를 지워도 남은 두 조각은 같은 연필이다', () => {
    const p = path([0, 0], [100, 0]).map((v, i) => (i % 3 === 2 ? (i < 150 ? UPRIGHT : flatCode(2)) : v));
    const s: Stroke = { id: 'a', t: 'pen', b: 'pencil', v: 2, c: '#000000', w: 2, p, at: 0, ms: 0 };
    const left = erase([s], 30, 0, 3, false);
    expect(left).toHaveLength(2);
    for (const q of left) {
      expect(q.v).toBe(2);
      q.p.forEach((v, i) => i % 3 === 2 && expect([UPRIGHT, flatCode(2)]).toContain(v));
    }
  });
});
