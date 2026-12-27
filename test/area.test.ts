import { describe, expect, it } from 'vitest';
import { alignDims } from '../src/sheet/align';
import { areaLine, areaOf, carried, hug, loopsOf, mm2, netArea, spotIn, tagFor, type Loop } from '../src/sheet/area';
import { fieldOf, fixDims } from '../src/sheet/field';
import type { Stroke } from '../src/sheet/ink';
import { roomStroke, roomText } from '../src/sheet/rooms';
import { toDxf } from '../src/sheet/todxf';
import { type V } from '../src/sheet/walls';
import { desk, dim, sym, wall } from './plan-dxf';

const H = 1e6;
const box = (x0: number, y0: number, x1: number, y1: number, out = false): Loop => ({ p: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], out });
const f = (l: Stroke[]) => fieldOf({ 0: l }, H);
/** 흔들리는 손으로 두른 둘레 */
const hand = (p: V[], shake = 6, seed = 7): V[] => { let n = seed; const r = () => ((n = (n * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * shake; return p.flatMap((a, i) => { const b = p[(i + 1) % p.length]; return Array.from({ length: 24 }, (_, k): V => [a[0] + ((b[0] - a[0]) * k) / 24 + r(), a[1] + ((b[1] - a[1]) * k) / 24 + r()]); }); };
const round = (p: V[] | null) => p?.map((q) => q.map(Math.round).join()).sort();

describe('넓이', () => {
  it('뺄 곳은 전체와 겹친 만큼만, 겹쳐 그은 곳은 한 번만 뺀다', () => {
    const all = box(0, 0, 400, 300);
    expect(netArea([all])).toBeCloseTo(120000);
    expect(netArea([all, box(100, 100, 200, 200, true)])).toBeCloseTo(110000);
    expect(netArea([all, box(300, 200, 500, 400, true)])).toBeCloseTo(110000);
    expect(netArea([all, box(100, 100, 200, 200, true), box(150, 100, 250, 200, true)])).toBeCloseTo(105000);
    expect(netArea([all, box(200, 0, 600, 300)])).toBeCloseTo(180000);
    expect(netArea([{ p: [[0, 0], [400, 0], [0, 300]], out: false }, { p: [[0, 0], [200, 0], [0, 150]], out: true }])).toBeCloseTo(45000);
  });
  it('아무렇게나 겹친 둘레도 잘게 나누어 센 것과 같다', () => {
    let n = 5;
    const r = (k: number) => ((n = (n * 16807) % 2147483647) / 2147483647) * k;
    for (let t = 0; t < 40; t++) {
      const loops = Array.from({ length: 4 }, (_, i): Loop => ({ p: [0, 1, 2, 3, 4].map((k): V => { const a = (k * Math.PI * 2) / 5; const [x, y] = [100 + i * 20, 100 + i * 10]; const q = 40 + r(60); return [x + Math.cos(a) * q, y + Math.sin(a) * q]; }), out: i > 1 }));
      const inn = (p: V[], x: number, y: number) => p.reduce((v, a, i) => { const b = p[(i + 1) % p.length]; return a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] ? !v : v; }, false);
      let sum = 0;
      for (let x = 0.5; x < 300; x++) for (let y = 0.5; y < 300; y++) if (loops.some((l) => !l.out && inn(l.p, x, y)) && !loops.some((l) => l.out && inn(l.p, x, y))) sum++;
      expect(Math.abs(netArea(loops) - sum)).toBeLessThan(Math.max(60, sum * 0.02));
    }
  });
  it('제곱미터와 평수로 적는다', () => {
    expect(mm2([box(0, 0, 600, 550)])).toBeCloseTo(33e6);
    expect(areaLine(33e6)).toBe('33.00㎡ (10.0평)');
    expect(areaLine(1234.5e6)).toBe('1,234.50㎡ (373.4평)');
  });
  it('뺀 곳이나 벽 밖에는 글을 놓지 않는다', () => {
    expect(spotIn([box(0, 0, 400, 300)]).map(Math.round)).toEqual([200, 150]);
    const [x, y] = spotIn([box(0, 0, 400, 300), box(120, 80, 280, 220, true)]);
    expect(x > 120 && x < 280 && y > 80 && y < 220).toBe(false);
    const l: Loop = { p: [[0, 0], [400, 0], [400, 60], [60, 60], [60, 400], [0, 400]], out: false };
    const [a, b] = spotIn([l]);
    expect(b < 60 || a < 60).toBe(true);
  });
});

describe('대강 두른 둘레를 벽에 맞추기', () => {
  const room = wall([[100, 100], [700, 100], [700, 500], [100, 500]], true);
  it('흔들리게 그어도 방의 네 벽에 꼭 맞는다', () => {
    for (let k = 1; k < 30; k++) expect(round(hug(hand([[112, 108], [690, 115], [688, 488], [108, 492]], 6, k * 977), f([room]), 40))).toEqual(['100,100', '100,500', '700,100', '700,500']);
  });
  it('모서리를 둥글게 돌아도 맞는다', () => {
    const p = hand([[150, 110], [650, 112], [690, 150], [688, 450], [650, 490], [150, 488], [110, 450], [112, 150]], 4);
    expect(round(hug(p, f([room]), 40))).toEqual(['100,100', '100,500', '700,100', '700,500']);
  });
  it('ㄱ자 방과 칸막이가 있는 방도 그은 쪽만 맞춘다', () => {
    const l = wall([[100, 100], [700, 100], [700, 300], [400, 300], [400, 500], [100, 500]], true);
    expect(round(hug(hand([[110, 110], [690, 108], [692, 290], [390, 292], [392, 490], [108, 492]]), f([l]), 40))).toEqual(['100,100', '100,500', '400,300', '400,500', '700,100', '700,300']);
    const part = wall([[300, 100], [300, 500]]);
    expect(round(hug(hand([[110, 110], [290, 108], [292, 490], [108, 492]]), f([room, part]), 40))).toEqual(['100,100', '100,500', '300,100', '300,500']);
  });
  it('벽보다 조금 가까운 기둥의 짧은 면에는 끌리지 않는다', () => {
    const post = wall([[90, 90], [140, 90], [140, 130], [90, 130]], true);
    expect(round(hug(hand([[104, 117], [690, 117], [688, 488], [104, 492]], 1), f([room, post]), 40))).toEqual(['100,100', '100,500', '700,100', '700,500']);
  });
  it('벽이 없는 쪽은 반듯하게 펴고, 블록은 둘레에 맞춘다', () => {
    const p = hug(hand([[110, 110], [400, 106], [404, 490], [108, 492]], 5), f([room]), 40)!;
    const xs = p.map((q) => q[0]).sort((a, b) => a - b);
    expect(p).toHaveLength(4);
    expect(xs[0]).toBe(100);
    expect(xs[2]).toBeCloseTo(xs[3]);
    expect(round(hug(hand([[245, 245], [395, 243], [396, 342], [243, 344]], 4), f([room, sym(desk, [320, 290], 140, 90)]), 30))).toEqual(['250,245', '250,335', '390,245', '390,335']);
  });
  it('동그랗게 두르면 동그라미이고, 너무 작거나 엇갈리면 버린다', () => {
    const c = Array.from({ length: 60 }, (_, i): V => [300 + 80 * Math.cos((i / 60) * Math.PI * 2), 300 + 80 * Math.sin((i / 60) * Math.PI * 2)]);
    expect(Math.abs(netArea([{ p: hug(c, f([room]), 30)!, out: false }]) - Math.PI * 6400)).toBeLessThan(300);
    expect(hug([[1, 1], [2, 2], [3, 1]], f([room]), 30)).toBeNull();
    expect(hug(hand([[300, 300], [304, 300], [304, 304], [300, 304]], 0.5), f([room]), 30)).toBeNull();
  });
});

describe('면적 글', () => {
  const room = () => wall([[100, 100], [700, 100], [700, 500], [100, 500]], true);
  const tag = (n = '') => roomStroke([400, 300], { n, c: 0, m: areaOf([box(100, 100, 700, 500), box(100, 100, 200, 200, true)]) });
  it('방 이름이 하나면 거기에, 여럿이면 따로 적는다', () => {
    const loops = [box(100, 100, 700, 500)];
    const [a, b] = [roomStroke([200, 200], { n: '회의실', c: 0 }), roomStroke([500, 200], { n: '창고', c: 0 })];
    expect(tagFor(loops, f([a]).rooms)?.s.id).toBe(a.id);
    expect(tagFor(loops, f([a, b]).rooms)).toBeNull();
    expect(tagFor([box(0, 0, 50, 50)], f([a]).rooms)).toBeNull();
    expect(roomText({ n: '회의실', c: 2700, m: areaOf(loops) })).toBe('회의실\nCH 2,700\n24.00㎡ (7.3평)');
  });
  it('벽을 옮기면 다시 재고, 방을 통째로 옮기면 그대로다', () => {
    const [r, t] = [room(), tag()];
    const go = (p: number[]) => fixDims({ 0: [r, t] }, new Map([[0, [{ ...r, g: { k: 'poly' as const, p, closed: true } }, t]]]), H).get(0)!.find((s) => s.r)!;
    expect(t.r!.m!.v).toBe(23e6);
    const wide = go([100, 100, 800, 100, 800, 500, 100, 500]);
    expect(wide.r!.m!.v).toBe(27e6);
    expect(wide.x!.s).toBe('27.00㎡ (8.2평)');
    const far = go([150, 130, 750, 130, 750, 530, 150, 530]);
    expect(far.r!.m!.v).toBe(23e6);
    expect(loopsOf(far.r!.m!)[1].p[2]).toEqual([250, 230]);
    expect(go([100, 100, 700, 100, 700, 500, 100, 500])).toBe(t);
  });
  it('치수에 맞추면 맞춘 크기로 다시 잰다', () => {
    const l = [room(), roomStroke([400, 300], { n: '회의실', c: 0, m: areaOf([box(100, 100, 700, 500)]) }), dim([100, 100], [700, 100], 3000), dim([700, 100], [700, 500], 4000)];
    const a = alignDims({ 0: l }, H)!;
    if ('clash' in a) throw new Error();
    expect(a.draft.get(0)!.find((s) => s.r)!.x!.s).toBe('회의실\n12.00㎡ (3.6평)');
    expect(toDxf({ v: 1, pages: { 0: l }, per: 200, mode: 'plan' }, '평면')).toContain('12.00');
  });
  it('베껴 옮기면 둘레도 함께 옮긴다', () => {
    const t = carried(tag(), ([x, y]) => [x + 1000, y]);
    expect(loopsOf(t.r!.m!)[0].p[0]).toEqual([1100, 100]);
    expect(t.r!.m!.v).toBe(23e6);
  });
});
