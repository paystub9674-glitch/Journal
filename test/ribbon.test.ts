import { describe, expect, it } from 'vitest';
import { penLoops, type Stroke } from '../src/sheet/ink';
import { Feeler, fountain, tiltOf } from '../src/sheet/nibs';
import { GAP, ribbon, Spine } from '../src/sheet/ribbon';

/** 고리들을 겹쳐 칠했을 때 (x, y)가 칠해지는지. 캔버스와 PDF가 칠하는 방법(nonzero)과 같다. */
function painted(loops: number[][][], x: number, y: number): boolean {
  let n = 0;
  for (const o of loops)
    o.forEach(([ax, ay], i) => {
      const [bx, by] = o[(i + 1) % o.length];
      if (ay <= y !== by <= y && (bx - ax) * ((y - ay) / (by - ay)) + ax > x) n += by > ay ? 1 : -1;
    });
  return n !== 0;
}
const spine = (at: (t: number) => [number, number], n: number, r = 0.5) => {
  const [s, p] = [new Spine(GAP), [] as number[]];
  for (let i = 0; i <= n; i++) s.add(p, ...at(i / n), r);
  return p;
};
/** 줄을 따라가며 잰 위아래 폭 */
const thick = (loops: number[][][], x: number, y0 = -20, y1 = 20) => {
  let n = 0;
  for (let y = y0; y < y1; y += 0.02) if (painted(loops, x + 0.0013, y)) n++;
  return n * 0.02;
};

describe('띠', () => {
  it('적힌 굵기 그대로 그린다', () => {
    for (const r of [0.225, 0.5, 0.9]) expect(thick(ribbon(spine((t) => [t * 100, 0], 100, r), 4), 50)).toBeCloseTo(r * 8, 1);
  });
  it('가장자리를 들이면 그만큼 가늘어지고, 아주 가는 획도 사라지지 않는다', () => {
    const p = spine((t) => [t * 100, 0], 100, 0.5);
    expect(thick(ribbon(p, 4, 0.5), 50)).toBeCloseTo(3, 1);
    expect(thick(ribbon(p, 4, 9), 50)).toBeCloseTo(1.2, 1);
  });
  it('펜이 닿고 떨어진 자리에서 시작하고 끝난다. 빨리 써도 짧게 써도 같다', () => {
    for (const n of [2, 5, 40, 400]) {
      const xs = ribbon(spine((t) => [10 + t * 60, 3], n), 4).flat().map((q) => q[0]);
      expect(Math.min(...xs)).toBeCloseTo(8, 1);
      expect(Math.max(...xs)).toBeCloseTo(72, 1);
    }
  });
  it('펜이 점을 보내는 간격과 상관없이 뼈대는 GAP만큼 떨어진다', () => {
    const p = spine((t) => [t * 100, 0], 1000);
    expect(p.length / 3).toBeGreaterThan(100 / GAP - 3);
    expect(p.length / 3).toBeLessThan(100 / GAP + 3);
  });
  it('잔떨림은 줄고 글씨의 굽이는 남는다', () => {
    const swing = (wave: number, amp: number) => {
      const o = ribbon(spine((t) => [t * 200, amp * Math.sin((t * 200 * 2 * Math.PI) / wave)], 800), 1).flat().filter(([x]) => x > 40 && x < 160).map((q) => q[1]);
      return (Math.max(...o) - Math.min(...o) - 1) / 2 / amp;
    };
    expect(swing(2.4, 0.5)).toBeLessThan(0.45);
    // 천천히 쓴 작은 글씨의 갈고리만 한 굽이. 삼성 노트는 70%쯤 남긴다.
    expect(swing(5.7, 1.4)).toBeGreaterThan(0.6);
    expect(swing(24, 3)).toBeGreaterThan(0.85);
  });
  it('어떻게 꺾이고 되돌아와도 뼈대 위에 구멍이 나지 않는다', () => {
    const ways: ((t: number) => [number, number])[] = [
      (t) => (t < 0.5 ? [t * 60, 0] : [60 - t * 60, 0]),
      (t) => (t < 0.5 ? [t * 60, 0] : [60 - t * 60, (t - 0.5) * 8]),
      (t) => [3 * Math.cos(t * 12), 3 * Math.sin(t * 12)],
      (t) => [1.2 * Math.cos(t * 30), 1.2 * Math.sin(t * 30)],
      (t) => [t * 40, 6 * Math.abs(((t * 6) % 2) - 1)]
    ];
    const holes: string[] = [];
    for (const w of [2, 6, 14])
      for (const at of ways)
        for (const n of [12, 60, 300]) {
          const p = spine(at, n);
          const loops = ribbon(p, w);
          // 뼈대 점들의 가운데는 곡선이 꼭 지나는 자리다. 그 둘레 반지름의 90%까지 칠해져야 한다.
          for (let i = 3; i + 6 < p.length; i += 3) {
            const [x, y] = [(p[i] + p[i + 3]) / 2, (p[i + 1] + p[i + 4]) / 2];
            for (let a = 0; a < 6.28; a += 0.7) for (const f of [0, 0.5, 0.9]) if (!painted(loops, x + Math.cos(a) * f * w * 0.5 + 1e-7, y + Math.sin(a) * f * w * 0.5 + 1e-7)) holes.push(`${w} ${ways.indexOf(at)} ${n} ${i / 3} ${a.toFixed(1)} ${f}`);
          }
        }
    expect(holes).toEqual([]);
  });
  it('점만 찍어도 동그랗게 남는다', () => {
    for (const p of [[5, 5, 0.4], [5, 5, 0.4, 5.01, 5, 0.4]]) {
      const [o] = ribbon(p, 4);
      for (const [x, y] of o) expect(Math.hypot(x - 5, y - 5)).toBeCloseTo(1.6);
    }
    expect(ribbon([], 4)).toEqual([]);
  });
  it('어디에 얼마나 크게 써도 같은 모양이다', () => {
    const p = spine((t) => [t * 30, 8 * Math.sin(t * 9)], 60);
    const small = ribbon(p.map((v, i) => (i % 3 < 2 ? v / 1000 : v)), 0.003);
    ribbon(p, 3).flat().forEach(([x, y], i) => {
      expect(small.flat()[i][0] * 1000).toBeCloseTo(x);
      expect(small.flat()[i][1] * 1000).toBeCloseTo(y);
    });
  });
  it('예전에 쓴 획은 예전 방법으로 그린다', () => {
    const s: Stroke = { id: 'a', t: 'pen', c: '#000', w: 4, b: 'fountain', p: spine((t) => [t * 80, 0], 40), at: 0, ms: 0 };
    const x = (l: number[][][]) => Math.max(...l.flat().map((q) => q[0]));
    expect(penLoops(s)).toHaveLength(1);
    // 7.2의 만년필은 끝이 뾰족하다
    expect(x(penLoops({ ...s, v: 2 }))).toBeCloseTo(82, 1);
    expect(x(penLoops(s))).toBeLessThan(81.9);
  });
});

/** (vx, vy)px/ms로 곧게 그은 끝의 굵기 비율 */
const end = (vx: number, vy: number, { force = 0.3, tilt = 0.55, step = 4, ms = 400, real = true } = {}) => {
  const f = new Feeler('fountain', real);
  for (let t = 0; t <= ms; t += step) f.next(vx * t, vy * t, t, force, tilt);
  return f.now * 2;
};
describe('만년필', () => {
  it('내려그으면 굵고 올려 그으면 가늘다. 세게 누르거나 눕히면 굵어진다', () => {
    expect(end(0, 1)).toBeGreaterThan(end(1, 0) * 1.6);
    expect(end(1, 0)).toBeGreaterThan(end(0, -1));
    expect(end(0, 1, { force: 0.8 })).toBeGreaterThan(end(0, 1) * 1.3);
    expect(end(0, 1, { tilt: 1 })).toBeGreaterThan(end(0, 1) * 1.3);
    expect(fountain(1, 1, 1.1)).toBeLessThan(2);
  });
  it('빠르기는 굵기를 바꾸지 않는다', () => {
    for (const v of [0.25, 3]) expect(end(0, v)).toBeCloseTo(end(0, 1), 1);
  });
  it('방향이 바뀌면 굵기가 조금씩 따라간다. 점을 보내는 간격이 달라도 같다', () => {
    const after = (px: number, step: number) => {
      const f = new Feeler('fountain', true);
      let t = 0;
      for (; t <= 400; t += step) f.next(0, t, t, 0.3, 0.55);
      const y = t - step;
      for (let x = step; x <= px; x += step) f.next(x, y, y + x, 0.3, 0.55);
      return f.now * 2;
    };
    const [from, to] = [end(0, 1), end(1, 0)];
    // 1px/ms로 20px(태블릿 화면의 35점)쯤 가면 63% 바뀐다
    expect((from - after(20, 4)) / (from - to)).toBeGreaterThan(0.5);
    expect((from - after(20, 4)) / (from - to)).toBeLessThan(0.8);
    expect(Math.abs(after(16, 2) - after(16, 8))).toBeLessThan(0.08);
  });
  it('찍은 점은 힘과 상관없이 같은 크기다', () => {
    for (const force of [0.1, 0.9]) {
      const f = new Feeler('fountain', true);
      for (let t = 0; t < 60; t += 4) f.next(0.1 * (t % 8), 0, t, force, 0.5);
      expect(f.now * 2).toBeCloseTo(0.75);
    }
  });
  it('마우스와 손가락도 방향에 따라 굵기가 달라진다', () => {
    expect(end(0, 1, { real: false, force: 0.5 }) / end(1, 0, { real: false, force: 0.5 })).toBeGreaterThan(1.5);
  });
  it('기울기를 모르는 펜은 보통으로 쥔 것으로 본다', () => {
    expect(tiltOf({ altitudeAngle: Math.PI / 2, tiltX: 0, tiltY: 0 })).toBeUndefined();
    expect(tiltOf({})).toBeUndefined();
    expect(tiltOf({ altitudeAngle: 1 })).toBeCloseTo(Math.PI / 2 - 1);
    expect(tiltOf({ tiltX: 30, tiltY: 0 })).toBeCloseTo(Math.PI / 6);
    expect(end(0, 1, { tilt: undefined })).toBeCloseTo(end(0, 1, { tilt: 0.55 }));
  });
});
