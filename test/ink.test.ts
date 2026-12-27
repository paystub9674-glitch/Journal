import { describe, expect, it } from 'vitest';
import { erase, inkLines, tidy, type Stroke } from '../src/sheet/ink';
import { random, writer } from './hangul.mjs';
import { drag, outline, recognize, type Geo } from '../src/sheet/shapes';

/** 손떨림을 흉내 낸다. 같은 시험은 늘 같은 값이 나온다. */
function shaky(pts: [number, number][], amp: number, seed = 1): number[][] {
  let r = seed;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  const out: number[][] = [];
  let [dx, dy] = [0, 0];
  for (let i = 1; i < pts.length; i++)
    for (let k = 0; k < 14; k++) {
      dx = dx * 0.8 + rnd() * amp * 0.5;
      dy = dy * 0.8 + rnd() * amp * 0.5;
      out.push([pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / 14 + dx, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / 14 + dy]);
    }
  out.push([...pts[pts.length - 1]]);
  return out;
}
const round = (cx: number, cy: number, rx: number, ry: number, to = 2 * Math.PI, from = 0): [number, number][] =>
  Array.from({ length: 25 }, (_, i) => [cx + rx * Math.cos(from + ((to - from) * i) / 24), cy + ry * Math.sin(from + ((to - from) * i) / 24)]);
const each = (f: (seed: number) => void) => { for (let s = 1; s <= 25; s++) f(s * 7919); };

describe('반듯한 도형', () => {
  it('선은 곧게 펴고 가로세로에 가까우면 맞춘다', () => {
    each((s) => {
      const g = recognize(shaky([[10, 10], [300, 24]], 4, s)) as Geo;
      expect(g.k).toBe('line');
      expect(g.p[1]).toBe(g.p[3]);
      const d = recognize(shaky([[10, 10], [300, 140]], 4, s)) as Geo;
      expect(d.k).toBe('line');
      expect(d.p[3]).toBeGreaterThan(130);
    });
  });
  it('네모는 직각으로 만들고, 거의 정사각형이면 정사각형으로 맞춘다', () => {
    each((s) => {
      const g = recognize(shaky([[20, 20], [220, 26], [216, 140], [14, 134], [22, 24]], 4, s)) as Geo & { closed: boolean };
      expect(g.k).toBe('poly');
      expect(g.closed).toBe(true);
      expect(g.p).toHaveLength(8);
      const xs = new Set(g.p.filter((_, i) => i % 2 === 0).map((n) => Math.round(n)));
      expect(xs.size).toBe(2);
    });
    const q = recognize(shaky([[20, 20], [122, 22], [120, 118], [19, 120], [21, 22]], 2, 5)) as Geo;
    const [ax, ay, bx, by, cx, cy] = q.p as number[];
    expect(Math.abs(Math.hypot(bx - ax, by - ay) - Math.hypot(cx - bx, cy - by))).toBeLessThan(0.01);
  });
  it('동그라미는 원으로, 길쭉하면 타원으로', () => {
    each((s) => {
      const c = recognize(shaky(round(100, 100, 60, 56), 3, s)) as Geo;
      expect(c.k).toBe('ellipse');
      expect(c.p[2]).toBe(c.p[3]);
      const e = recognize(shaky(round(200, 100, 150, 60), 3, s)) as Geo;
      expect(e.k).toBe('ellipse');
      expect(Math.max(e.p[2], e.p[3]) / Math.min(e.p[2], e.p[3])).toBeGreaterThan(2);
    });
  });
  it('세모, 마름모, 화살표, 꺾인 선, 호', () => {
    each((s) => {
      const t = recognize(shaky([[100, 10], [190, 160], [12, 156], [101, 14]], 4, s)) as Geo;
      expect([t.k, t.p.length]).toEqual(['poly', 6]);
      const m = recognize(shaky([[100, 10], [190, 80], [100, 150], [10, 80], [98, 12]], 3, s)) as Geo;
      expect([m.k, m.p.length]).toEqual(['poly', 8]);
      expect(recognize(shaky([[10, 100], [300, 100], [262, 74], [300, 100], [264, 128]], 2, s))?.k).toBe('arrow');
      const l = recognize(shaky([[10, 10], [14, 200], [220, 206]], 4, s)) as Geo & { closed: boolean };
      expect([l.k, l.closed, l.p.length]).toEqual(['poly', false, 6]);
      expect(l.p[0]).toBe(l.p[2]);
      expect(recognize(shaky(round(100, 100, 80, 80, Math.PI / 2), 2, s))?.k).toBe('arc');
    });
  });
  it('변이 많은 꺾인 선, ㄱ자 평면, 물결도 알아본다', () => {
    each((s) => {
      const z = recognize(shaky([[0, 0], [100, 0], [100, 90], [200, 90], [200, 0], [300, 0], [300, 90], [400, 90]], 2, s)) as Geo & { closed: boolean };
      expect([z.k, z.closed, z.p.length]).toEqual(['poly', false, 16]);
      const l = recognize(shaky([[0, 0], [240, 4], [238, 92], [112, 90], [114, 200], [2, 198], [1, 8]], 2, s)) as Geo & { closed: boolean };
      expect([l.k, l.closed, l.p.length]).toEqual(['poly', true, 12]);
      expect(new Set(l.p.filter((_, i) => i % 2 === 0).map(Math.round)).size).toBe(3);
      const wave = Array.from({ length: 30 }, (_, i): [number, number] => [i * 12, 60 * Math.sin((i / 29) * 6.28)]);
      const c = recognize(shaky(wave, 1.5, s)) as Geo;
      expect(c.k).toBe('curve');
      const o = outline(c);
      for (const [x, y] of wave) expect(Math.min(...o.map((q) => Math.hypot(q[0] - x, q[1] - y)))).toBeLessThan(16);
    });
  });
  it('끝에서 멈춘 채 떨린 점은 모양에 넣지 않는다', () => {
    const end = Array.from({ length: 40 }, (_, i) => [300 + 3 * Math.sin(i * 2), 20 + 3 * Math.cos(i * 3)]);
    expect(recognize([...shaky([[10, 10], [300, 20]], 2), ...end], 8)?.k).toBe('line');
  });
  it('글씨처럼 꼬인 획은 그대로 둔다', () => {
    const scribble: [number, number][] = Array.from({ length: 60 }, (_, i) => [i * 4 + 30 * Math.sin(i), 60 + 40 * Math.cos(i * 1.7)]);
    expect(recognize(shaky(scribble, 2))).toBeNull();
    expect(recognize([[5, 5, 0.5], [5, 5, 0.5]])).toBeNull();
  });
  it('펜을 떼지 않고 끌면 크기가 바뀐다', () => {
    expect(drag({ k: 'ellipse', p: [0, 0, 10, 10, 0] }, [10, 0], [30, 0]).p.slice(2, 4)).toEqual([30, 30]);
    expect(drag({ k: 'line', p: [0, 0, 100, 0] }, [100, 0], [50, 200]).p).toEqual([0, 0, 50, 200]);
    const c = drag({ k: 'curve', p: [0, 0, 50, 40, 100, 0] }, [100, 0], [0, 200]).p;
    [0, 0, -80, 100, 0, 200].forEach((v, i) => expect(c[i]).toBeCloseTo(v));
  });
});

const stroke = (p: number[], over: Partial<Stroke> = {}): Stroke => ({ id: Math.random().toString(36), t: 'pen', c: '#000', w: 2, p, at: 0, ms: 100, ...over });
const bar = (x0: number, y0: number, x1: number, y1: number, at: number) =>
  stroke(Array.from({ length: 6 }, (_, i) => [x0 + ((x1 - x0) * i) / 5, y0 + ((y1 - y0) * i) / 5, 0.5]).flat(), { at });

describe('필기', () => {
  it('지우개는 획을 통째로 지우거나 닿은 부분만 지운다', () => {
    const list = [bar(0, 0, 100, 0, 1), bar(0, 50, 100, 50, 2)];
    expect(erase(list, 50, 1, 5, true)).toEqual([list[1]]);
    const cut = erase(list, 50, 0, 5, false);
    expect(cut).toHaveLength(3);
    expect(Math.max(...cut[0].p.filter((_, i) => i % 3 === 0))).toBeLessThan(46);
    expect(erase(list, 50, 25, 5, true)).toBe(list);
    const box = stroke([0, 0, 0.5], { g: { k: 'poly', p: [0, 0, 100, 0, 100, 100, 0, 100], closed: true }, p: [0, 0, 0.5, 100, 0, 0.5, 100, 100, 0.5, 0, 100, 0.5] });
    expect(erase([box], 50, 50, 5, true)).toHaveLength(1);
    expect(erase([box], 50, 0, 5, true)).toHaveLength(0);
    // 닫힌 도형은 끊은 자리에서 끊은 자리까지 한 줄로 남는다
    expect(erase([box], 50, 0, 5, false)).toMatchObject([{ g: { k: 'poly', closed: false } }]);
  });
  it('저장할 때 좌표를 줄이되 끝점은 지킨다', () => {
    const p = Array.from({ length: 300 }, (_, i) => [i / 100, 0.123456789, 0.5]).flat();
    const q = tidy(p, 0.5);
    expect(q.length).toBeLessThan(p.length / 20);
    expect(q.slice(-3)).toEqual([2.99, 0.12, 0.5]);
  });
  it('줄마다 획을 묶고, 나중에 덧붙인 획도 제 줄에 넣는다', () => {
    const line = (y: number, t: number) => [0, 1, 2, 3, 4].flatMap((i) => [bar(i * 40, y, i * 40 + 20, y, t + i * 2), bar(i * 40 + 10, y, i * 40 + 10, y + 24, t + i * 2 + 1)]);
    const a = line(100, 0);
    const b = line(160, 100);
    const late = bar(200, 105, 222, 118, 500);
    const drawing = bar(0, 300, 900, 900, 600);
    const got = inkLines([...b, ...a, late, drawing]);
    expect(got).toHaveLength(2);
    expect(got[0]).toEqual([...a, late]);
    expect(got[1]).toEqual(b);
  });
  it('또박또박 쓴 글의 받침을 다른 줄로 떼지 않는다', () => {
    const T = ['회의실 예약', '현장 확인', '스프링클러 배관 확인', '벽', '끝', '네', '석고보드 두 겹'];
    const count = (gap: number, lean: number, late: boolean) => {
      let bad = 0;
      for (let s = 1; s <= 6; s++) {
        const r = random(s);
        const me = writer(s);
        const parts = Array.from({ length: 5 }, (_, i) => {
          const t = T[Math.floor(r.u() * T.length)];
          const at = { x: r.u() * 20, y: i * 60 * gap, at: i * 50_000 };
          const l = [...me(t, { ...at, seed: i, id: `${i}-` }), ...(late && i === 1 ? me('추가', { ...at, x: 60 * (t.length + 1), at: 9e6, id: `${i}-l` }) : [])] as Stroke[];
          return l.map((q) => ({ ...q, p: q.p.map((v, j) => (j % 3 === 1 ? v - q.p[j - 1] * lean : v)) }));
        });
        const got = inkLines(parts.flat()).map((l) => l.map((q) => q.id).sort().join());
        if (got.join('|') !== parts.map((l) => l.map((q) => q.id).sort().join()).join('|')) bad++;
      }
      return bad;
    };
    expect([count(1.5, 0, false), count(1.35, 0, false), count(1.6, 0.08, false), count(1.5, 0, true)]).toEqual([0, 0, 0, 0]);
  });
});
