import { describe, expect, it } from 'vitest';
import { dimStroke, upright, type DimKind } from '../src/sheet/dims';
import { fieldOf } from '../src/sheet/field';
import { fitDims, totals, type Fit } from '../src/sheet/fit';
import type { Stroke } from '../src/sheet/ink';
import { openStroke } from '../src/sheet/opens';
import { dist, type V } from '../src/sheet/walls';

let no = 0;
const wall = (p: V[], closed = false): Stroke => ({ id: `w${++no}`, t: 'pen', c: '#1d2321', w: 2, p: [], at: 1, ms: 0, g: p.length === 2 ? { k: 'line', p: p.flat() as [number, number, number, number] } : { k: 'poly', p: p.flat(), closed } });
const dim = (a: V, b: V, v: number, o = 28): Stroke => { const [p, q] = upright(a, b); return dimStroke(p, q, { v, k: 'tick' as DimKind, o }, 16); };
const fit = (...list: Stroke[]) => fitDims(fieldOf({ 0: list }, 1123))!;
/** 종이의 두 자리 사이가 맞춘 뒤에 얼마인지 */
const gap = (f: Fit, a: V, b: V) => {
  const at = (p: V) => { for (const s of f.segs) { if (dist(s.a, p) < 1) return s.p; if (dist(s.b, p) < 1) return s.q; } throw new Error('벽의 끝이 아님'); };
  return dist(at(a), at(b));
};
const values = (l: { v: number }[]) => l.map((d) => d.v).sort((a, b) => a - b);
const [A, B, C, D]: V[] = [[100, 100], [400, 100], [400, 320], [100, 320]];

describe('치수대로 맞추기', () => {
  it('네모 방은 두 변만 적어도 네 변이 정해진다', () => {
    const f = fit(wall([A, B, C, D], true), dim(A, B, 3600), dim(B, C, 4200));
    expect(f.clash).toEqual([]);
    expect([gap(f, A, B), gap(f, B, C), gap(f, C, D), gap(f, D, A)]).toEqual([3600, 4200, 3600, 4200]);
    expect(f.segs.every((s) => s.known)).toBe(true);
    // 왼쪽 위가 원점이고 벽은 기울지 않는다
    expect(Math.min(...f.segs.flatMap((s) => [s.p[0], s.q[0]]))).toBe(0);
    for (const s of f.segs) expect(Math.min(Math.abs(s.p[0] - s.q[0]), Math.abs(s.p[1] - s.q[1]))).toBe(0);
  });
  it('치수가 없는 방향은 그린 비율로 어림하고, 어림한 것으로 적어 둔다', () => {
    const f = fit(wall([A, B, C, D], true), dim(A, B, 3600));
    expect(gap(f, A, B)).toBe(3600);
    expect(gap(f, B, C)).toBe(2640);
    expect(f.segs.map((s) => s.known)).toEqual([true, false, true, false]);
  });
  it('칸막이는 정해진 두 벽 사이를 그린 비율로 나누고, 밖으로 나가지 않는다', () => {
    // 첫 방은 크게, 옆 방은 작게 그려서 축척이 서로 다르다
    const [p, q]: V[] = [[600, 100], [600, 320]];
    const f = fit(wall([A, B, C, D], true), dim(A, B, 9000), wall([B, [700, 100], [700, 320], C]), wall([p, q]), dim(B, [700, 100], 1000), dim(A, D, 3000));
    expect(gap(f, B, p)).toBeCloseTo(670, 0);
    expect(gap(f, A, [700, 100])).toBe(10000);
    // 바깥벽은 길이를 알고, 칸막이는 놓인 자리를 어림했다
    expect(f.segs.filter((s) => !s.known).map((s) => [s.a, s.b])).toEqual([[p, q]]);
  });
  it('맞지 않는 치수는 어느 것끼리 얼마나 어긋나는지 알린다', () => {
    const m: V = [220, 320];
    const f = fit(wall([A, B, C, D], true), wall([[220, 200], m]), dim(A, B, 5600), dim(D, m, 2500, -28), dim(m, C, 3000, -28), dim(A, D, 3000));
    expect(f.clash).toHaveLength(1);
    const [c] = f.clash;
    expect([c.k, c.gap, values(c.one), values(c.two)]).toEqual(['sum', 100, [5600], [2500, 3000]]);
    expect(totals(c)).toEqual([5600, 5500]);
  });
  it('5 mm까지는 재면서 생긴 오차로 보고, 전체 길이를 적은 값 그대로 지킨다', () => {
    const m: V = [220, 320];
    const f = fit(wall([A, B, C, D], true), wall([[220, 200], m]), dim(D, m, 2500, -28), dim(m, C, 3096, -28), dim(A, B, 5600));
    expect(f.clash).toEqual([]);
    expect(gap(f, A, B)).toBe(5600);
  });
  it('부분이 전체보다 길면 알린다', () => {
    const [p, q]: V[] = [[300, 100], [300, 320]];
    const f = fit(wall([A, B, C, D], true), wall([p, q]), dim(A, B, 4000), dim(D, q, 5000, -28));
    expect(f.clash.map((c) => [c.k, values(c.one), values(c.two), c.gap])).toEqual([['over', [4000], [5000], 1000]]);
  });
  it('이어지지 않은 치수라도 함께 있을 수 없으면 알린다', () => {
    // 폭 1,500인 칸에 문을 1,800으로 적었다. 문의 자리는 재지 않았다.
    const o = openStroke('swing', { a: [150, 100], b: [225, 100], s: 1, w: 2 });
    const f = fit(wall([A, B, C, D], true), o, dim(D, C, 1500, -28), dim([150, 100], [225, 100], 1800, 12));
    expect(f.clash.map((c) => [c.k, values(c.one), values(c.two), c.gap])).toEqual([['over', [1500], [1800], 300]]);
    // 문이 겨우 들어가면 양옆이 조금씩 남는다
    const g = fit(wall([A, B, C, D], true), o, dim(D, C, 1900, -28), dim([150, 100], [225, 100], 1800, 12));
    expect(g.clash).toEqual([]);
    const { a, b } = g.opens.get(o.id)!;
    expect([dist(a, b), a[0] > 5, b[0] < 1895]).toEqual([1800, true, true]);
  });
  it('비스듬한 벽은 각도를 바꾸어 치수에 맞춘다', () => {
    const P: V[] = [[0, 0], [300, 0], [380, 120], [380, 260], [0, 260]];
    const f = fit(wall(P, true), dim(P[0], P[1], 3600), dim(P[3], P[4], 4600, -28), dim(P[1], P[2], 1700), dim(P[4], P[0], 3100));
    expect(f.clash).toEqual([]);
    expect(gap(f, P[1], P[2])).toBeCloseTo(1700, 6);
    expect(gap(f, P[2], P[3])).toBeCloseTo(3100 - Math.sqrt(1700 ** 2 - 1000 ** 2), 6);
    expect(f.segs.every((s) => s.known)).toBe(true);
    const g = fit(wall(P, true), dim(P[0], P[1], 3600), dim(P[3], P[4], 4600, -28), dim(P[1], P[2], 900));
    expect(g.clash.map((c) => c.k)).toEqual(['slant']);
    // 대각선으로 잰 값이 맞는지도 본다
    expect(fit(wall([A, B, C, D], true), dim(A, B, 3000), dim(B, C, 4000), dim(A, C, 5010, 0)).clash).toEqual([]);
    expect(fit(wall([A, B, C, D], true), dim(A, B, 3000), dim(B, C, 4000), dim(A, C, 5100, 0)).clash.map((c) => [c.k, c.gap])).toEqual([['slant', 100]]);
  });
  it('비스듬히 놓인 네모 방도 네모로 남는다', () => {
    const r = (p: V): V => { const [c, s] = [Math.cos(0.5), Math.sin(0.5)]; return [500 + p[0] * c - p[1] * s, 300 + p[0] * s + p[1] * c]; };
    const [a, b, c, d] = ([[0, 0], [300, 0], [300, 200], [0, 200]] as V[]).map(r);
    const f = fit(wall([a, b, c, d], true), dim(a, b, 3600), dim(b, c, 4200));
    expect([gap(f, a, b), gap(f, b, c), gap(f, c, d), gap(f, d, a)].map((n) => +n.toFixed(6))).toEqual([3600, 4200, 3600, 4200]);
    expect(gap(f, a, c)).toBeCloseTo(Math.hypot(3600, 4200), 6);
  });
  it('떨어져 있는 기둥은 방 안의 놓인 자리를 지킨다', () => {
    const box: V[] = [[160, 200], [190, 200], [190, 230], [160, 230]];
    const f = fit(wall([A, B, C, D], true), dim(A, B, 3600), dim(B, C, 4400), wall(box, true));
    const own = f.segs.filter((s) => dist(s.a, box[0]) < 60);
    expect(own).toHaveLength(4);
    const x = own.flatMap((s) => [s.p[0], s.q[0]]);
    // 왼쪽 60, 오른쪽 210의 비율로 남은 자리를 나눈다
    expect((Math.min(...x) / (3600 - Math.max(...x))).toFixed(2)).toBe((60 / 210).toFixed(2));
  });
  it('치수를 적지 않은 문은 50 mm 단위로 끊고, 적은 문은 적은 값 그대로다', () => {
    const o = openStroke('swing', { a: [150, 100], b: [223, 100], s: 1, w: 2 });
    const f = fit(wall([A, B, C, D], true), dim(A, B, 3600), o);
    const { a, b } = f.opens.get(o.id)!;
    expect(dist(a, b)).toBe(900);
    expect(a[1]).toBe(b[1]);
    const g = fit(wall([A, B, C, D], true), dim(A, B, 3600), o, dim([150, 100], [223, 100], 1060, 12), dim(A, [150, 100], 400));
    const at = g.opens.get(o.id)!;
    expect([dist(at.a, at.b), at.a[0]]).toEqual([1060, 400]);
  });
  it('벽이나 치수가 없으면 맞추지 않는다', () => {
    expect(fitDims(fieldOf({ 0: [wall([A, B])] }, 1123))).toBeNull();
    expect(fitDims(fieldOf({ 0: [dim(A, B, 3000)] }, 1123))).toBeNull();
  });
  it('방 안의 자리는 둘레의 벽을 따라간다', () => {
    const f = fit(wall([A, B, C, D], true), dim(A, B, 3000), dim(B, C, 6600));
    expect(f.carry([250, 210])).toEqual([1500, 3300]);
    expect(f.carry([130, 122])).toEqual([300, 660]);
    // 바깥은 그린 만큼 떨어진다
    expect(f.carry([80, 210])[0]).toBeCloseTo(-20 * f.scale, 6);
  });

  it('찌그러뜨려 그린 평면이 치수만으로 되살아난다', () => {
    let seed = 11;
    const rnd = (a: number, b: number) => a + ((seed = (seed * 48271) % 2147483647) / 2147483647) * (b - a);
    for (let round = 0; round < 300; round++) {
      // 실제 평면: 가로세로로 나눈 방들. 칸마다 길이가 다르다.
      const [n, m] = [Math.round(rnd(1, 5)), Math.round(rnd(1, 4))];
      const cut = (k: number, a: number, b: number, unit: number) => Array.from({ length: k }, () => Math.round(rnd(a, b) / unit) * unit).reduce((l, d) => [...l, l[l.length - 1] + d], [0]);
      const [X, Y] = [cut(n, 900, 9000, 5), cut(m, 900, 7000, 5)];
      // 그린 평면: 칸마다 비율이 제멋대로다
      const [x, y] = [cut(n, 40, 260, 1), cut(m, 40, 260, 1)];
      const at = (i: number, j: number): V => [x[i], y[j]];
      const list: Stroke[] = [wall([at(0, 0), at(n, 0), at(n, m), at(0, m)], true)];
      for (let i = 1; i < n; i++) list.push(wall([at(i, 0), at(i, m)]));
      for (let j = 1; j < m; j++) list.push(wall([at(0, j), at(n, j)]));
      // 치수는 제각각인 벽에 적는다. 전체 치수도 섞는다.
      const dims: Stroke[] = [];
      for (let i = 0; i < n; i++) { const j = Math.round(rnd(0, m)); dims.push(dim(at(i, j), at(i + 1, j), X[i + 1] - X[i])); }
      for (let j = 0; j < m; j++) { const i = Math.round(rnd(0, n)); dims.push(dim(at(i, j), at(i, j + 1), Y[j + 1] - Y[j])); }
      if (n > 1) dims.push(dim(at(0, 0), at(n, 0), X[n], 54));
      // 하나를 빼도 전체 치수가 있으면 나머지가 정해진다
      const all = n > 1 ? dims.slice(1) : dims;
      const f = fit(...list, ...all.sort(() => rnd(-1, 1)));
      expect(f.clash).toEqual([]);
      for (const s of f.segs) {
        const real = (p: V): V => [X[x.indexOf(p[0])], Y[y.indexOf(p[1])]];
        expect([s.p, s.q, s.known]).toEqual([real(s.a), real(s.b), true]);
      }
      // 하나를 틀리게 적으면 반드시 걸린다
      if (n > 1) {
        const k = Math.floor(rnd(0, n)) % n;
        const bad = dims.map((s, i) => (i === k ? dim(at(k, 0), at(k + 1, 0), X[k + 1] - X[k] + 60) : s));
        const c = fit(...list, ...bad).clash;
        expect(c).toHaveLength(1);
        expect(c[0].gap).toBe(60);
      }
    }
  });
});
