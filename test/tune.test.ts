import { describe, expect, it } from 'vitest';
import { Feeler } from '../src/sheet/nibs';
import { forceOf, measure, Steady, wobbleOf, type Dot, type Tune } from '../src/sheet/tune';

/** 초당 200번 재는 펜으로 그은 선. shake(px)만큼 1초에 8번 떨린다. */
const line = (long: number, ms: number, f = 0.4, shake = 0, bend = 0): Dot[] =>
  Array.from({ length: Math.round(ms / 5) + 1 }, (_, i) => {
    const t = i * 5;
    const u = t / ms;
    return { x: long * u, y: 50 + Math.sin((t / 1000) * 2 * Math.PI * 8) * shake * Math.SQRT2 + Math.sin(u * Math.PI) * bend, t, f: Math.min(1, f * Math.min(1, u * 12, (1 - u) * 12 + 0.05)) };
  });
const tune = (p: Partial<Tune> = {}): Tune => ({ soft: 0.1, mid: 0.25, hard: 0.5, wobble: 0, at: 0, ...p });

describe('필압 맞추기', () => {
  it('살살, 보통, 세게 쓴 힘이 고르게 퍼지고 차례가 바뀌지 않는다', () => {
    const t = tune();
    expect([forceOf(t, 0.1), forceOf(t, 0.25), forceOf(t, 0.5)].map((x) => +x.toFixed(3))).toEqual([0.15, 0.45, 0.9]);
    let was = -1;
    for (let f = 0; f <= 1; f += 0.01) {
      const x = forceOf(t, f);
      expect(x).toBeGreaterThanOrEqual(was);
      expect(x).toBeLessThanOrEqual(1);
      was = x;
    }
    expect(forceOf(tune({ hard: 1 }), 1)).toBeCloseTo(0.9);
    expect(forceOf(null, 0.3)).toBe(0.3);
  });
  it('힘이 약한 사람도 붓펜의 굵기를 넓게 쓴다', () => {
    const wide = (f: number, t: Tune | null) => { const x = new Feeler('brush', true, t); let r = 0; for (const d of line(60, 400, f)) if (d.t < 330) r = x.next(d.x, d.y, d.t, d.f); return r; };
    expect(wide(0.5, tune()) / wide(0.1, tune())).toBeGreaterThan((wide(0.5, null) / wide(0.1, null)) * 1.2);
    const mouse = (t: Tune | null) => new Feeler('brush', false, t).next(0, 0, 0, 0.5);
    expect(mouse(tune())).toBe(mouse(null));
  });
  it('써 본 것에서 값을 낸다. 힘이 다르지 않으면 까닭을 알린다', () => {
    const t = measure([line(80, 500, 0.12)], [line(80, 500, 0.3)], [line(80, 500, 0.7)], [line(200, 3000)]) as Tune;
    expect([t.soft, t.mid, t.hard].map((x) => +x.toFixed(2))).toEqual([0.12, 0.3, 0.7]);
    expect(t.wobble).toBeLessThan(0.1);
    expect(measure([line(80, 500, 0.5)], [line(80, 500, 0.5)], [line(80, 500, 0.5)], [line(200, 3000)])).toMatch('거의 같습니다');
    const odd = measure([line(80, 500, 0.2)], [line(80, 500, 0.9)], [line(80, 500, 0.6)], [line(200, 3000)]) as Tune;
    expect(odd.soft < odd.mid && odd.mid < odd.hard).toBe(true);
  });
});

describe('손떨림 맞추기', () => {
  it('떨린 폭을 재고, 굽은 선과 빠르기 변화는 떨림으로 보지 않는다', () => {
    expect(wobbleOf([line(200, 3000, 0.4, 1)])).toBeGreaterThan(0.7);
    expect(wobbleOf([line(200, 3000, 0.4, 0, 40)])).toBeLessThan(0.15);
    expect(wobbleOf([[]])).toBe(0);
  });
  it('떨지 않는 사람의 선은 거르지 않는다', () => {
    expect(Steady.of(tune({ wobble: 0.2 }))).toBeNull();
    expect(Steady.of(null)).toBeNull();
  });
  it('천천히 그은 선의 떨림은 절반 넘게 줄고, 빠르게 쓴 글씨는 거의 그대로다', () => {
    const run = (dots: Dot[], w: number) => { const s = Steady.of(tune({ wobble: w }))!; return dots.map((d) => ({ ...d, ...s.next(d.x, d.y, d.t) })); };
    const shaky = line(200, 3000, 0.4, 1.2);
    expect(wobbleOf([run(shaky, wobbleOf([shaky]))])).toBeLessThan(wobbleOf([shaky]) * 0.5);
    // 1초에 600px로 지그재그를 그린다
    const fast = Array.from({ length: 80 }, (_, i) => ({ x: i * 1.5, y: 40 + 30 * Math.asin(Math.sin(i / 5)) * 0.64, t: i * 5, f: 0.4 }));
    const out = run(fast, 1);
    const off = out.map((p) => Math.min(...fast.map((q) => Math.hypot(p.x - q.x, p.y - q.y))));
    expect(Math.max(...off)).toBeLessThan(6);
    expect(off.reduce((a, b) => a + b, 0) / off.length).toBeLessThan(2.5);
  });
});
