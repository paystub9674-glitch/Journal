import { describe, expect, it } from 'vitest';
import { fixInk, parseInk } from '../src/core/shape';
import { dimEnds, dimStroke } from '../src/sheet/dims';
import { inkCount, type InkDoc, type Stroke } from '../src/sheet/ink';
import { bare, firstOn, joinInk, mmOf, newPlan, perText, planOn, rescale, tidyScale, toPt } from '../src/sheet/over';
import { PT_MM } from '../src/sheet/scale';
import { frameOf, symStroke, type Sym } from '../src/sheet/symbols';
import { cornerNear, type Plate } from '../src/sheet/under';

const [W, H] = [842, 595];
const line = (id: string, p: number[]): Stroke => ({ id, t: 'pen', c: '#1d2321', w: 2, p: [p[0], p[1], 0.5, p[2], p[3], 0.5], g: { k: 'poly', p, closed: false }, at: 1, ms: 0 });
const desk: Sym = { id: 'std:desk', n: '책상', w: 4000, h: 2000, l: [[0, 0, 4000, 0]], mm: 1600 };
const plan = (per: number, list: Stroke[]): InkDoc => ({ ...newPlan(W, H, per * PT_MM), pages: { 0: list } });

describe('PDF 위의 제도', () => {
  it('쪽의 축척에서 실제 크기의 종이를 만들고, 거기서 축척을 되찾는다', () => {
    const d = newPlan(W, H, 100 * PT_MM);
    // 842pt는 297 mm이고 1/100이면 29.7 m, 종이 1은 10 mm
    expect(d.size![0]).toBeCloseTo(2970.4, 0);
    expect(mmOf(d, W)).toBeCloseTo(100 * PT_MM, 9);
    expect(d.per).toBeCloseTo(100, 9);
    expect(toPt(d, W) * d.size![0]).toBeCloseTo(W, 9);
  });

  it('축척을 고쳐도 그린 것이 PDF의 같은 자리에 남는다', () => {
    const wall = line('w', [100, 100, 500, 100]);
    const sym = { ...symStroke(desk, { c: [300, 300], a: 0.3, w: 160, h: 80, flip: false }), id: 's' };
    const typed = { ...dimStroke([100, 100], [500, 100], { v: 4000, k: 'tick', o: 30 }, 16), id: 'd1' };
    const guess = { ...dimStroke([100, 100], [500, 100], { v: 4000, k: 'tick', o: 60, by: 'guess' }, 16), id: 'd2' };
    const d = plan(100, [wall, sym, typed, guess]);
    const f0 = toPt(d, W);
    rescale(d, W, H, 50 * PT_MM);
    const f1 = toPt(d, W);
    const by = (id: string) => d.pages[0].find((s) => s.id === id)!;
    expect(mmOf(d, W)).toBeCloseTo(50 * PT_MM, 9);
    expect((by('w').g!.p as number[]).map((n) => n * f1)).toEqual([100, 100, 500, 100].map((n) => expect.closeTo(n * f0, 3)));
    expect(by('w').w).toBe(2);
    // 블록은 가운데가 그대로이고 실제 크기도 그대로다
    const at = frameOf(by('s'));
    expect(at.c[0] * f1).toBeCloseTo(300 * f0, 2);
    expect([at.w, at.h]).toEqual([expect.closeTo(160, 2), expect.closeTo(80, 2)]);
    // 적은 치수는 그대로, 재어 안 치수는 다시 셈한다
    expect(by('d1').d!.v).toBe(4000);
    expect(by('d2').d!.v).toBe(2000);
    expect(dimEnds(by('d2')).a[0] * f1).toBeCloseTo(100 * f0, 2);
  });

  it('흔한 축척과 거의 같으면 그 축척으로 보고, 아니면 계산한 값을 그대로 쓴다', () => {
    expect(tidyScale(100.05 * PT_MM)).toBeCloseTo(100 * PT_MM, 9);
    expect(tidyScale(98.7 * PT_MM)).toBeCloseTo(98.7 * PT_MM, 9);
    expect(perText(98.7 * PT_MM)).toBe('1/98.7');
    expect(perText(1200 * PT_MM)).toBe('1/1,200');
  });

  it('저장할 때 밑 도면의 선과 빈 판은 빼고, 그린 판은 남긴다', () => {
    const plate: Plate = { w: W, h: H, xy: [0, 0, 1, 1], from: [0, 2], fill: [0], words: [] } as unknown as Plate;
    const d: InkDoc = { v: 1, pages: { 0: [] }, scale: { 0: 35, 1: 35 }, plans: { 0: { ...plan(100, []), under: { name: 'a', page: 0, w: W, h: H, k: 1, at: [0, 0], d: '', plate } }, 1: { ...plan(100, [line('a', [0, 0, 9, 9])]), under: { name: 'a', page: 1, w: W, h: H, k: 1, at: [0, 0], d: '', plate } } } };
    const out = bare(d);
    expect(Object.keys(out.plans!)).toEqual(['1']);
    expect(out.plans![1].under).toBeUndefined();
    // 켜 둔 판은 건드리지 않는다
    expect(d.plans![1].under!.plate).toBe(plate);
    expect(bare({ v: 1, pages: {}, plans: { 0: plan(100, []) } })).not.toHaveProperty('plans');
    expect(inkCount(out)).toBe(1);
    expect(planOn(d, 0)).toBeNull();
    expect(firstOn(d, () => true)).toBe(1);
  });

  it('다른 기기에서 고친 것과 저장되지 않은 획을 모두 살린다', () => {
    const cur: InkDoc = { v: 1, pages: { 0: [line('n1', [0, 0, 1, 1])] }, plans: { 0: plan(50, [line('a', [200, 200, 400, 200])]) } };
    const draft: InkDoc = { v: 1, pages: { 0: [line('n2', [0, 0, 1, 1])] }, plans: { 0: plan(100, [line('a', [400, 400, 800, 400]), line('b', [400, 800, 800, 800])]), 2: plan(100, [line('c', [0, 0, 5, 5])]) } };
    const out = joinInk(cur, draft);
    expect(out.pages[0].map((s) => s.id)).toEqual(['n1', 'n2']);
    expect(out.plans![0].pages[0].map((s) => s.id)).toEqual(['a', 'b']);
    // 그 사이 축척이 1/50으로 바뀌었으므로 PDF의 같은 자리로 옮겨 온다
    expect(out.plans![0].pages[0][1].g!.p).toEqual([200, 400, 400, 400].map((n) => expect.closeTo(n, 3)));
    expect(out.plans![2].pages[0]).toHaveLength(1);
    expect(draft.plans![0].pages[0][1].g!.p).toEqual([400, 800, 800, 800]);
  });

  it('파일에서 읽을 때 판도 살피고, 깨진 판이 있으면 열지 않는다', () => {
    const d: InkDoc = { v: 1, pages: {}, plans: { 1: plan(98.7, [line('a', [0, 0, 9, 9])]) } };
    expect(parseInk(JSON.stringify(d))).toEqual(d);
    expect(() => fixInk({ v: 1, pages: {}, plans: { 1: { v: 1, pages: 3 } } })).toThrow('깨져');
  });

  it('PDF의 선 끝과 교점을 찾는다', () => {
    // 가로선 하나와 세로선 하나가 (50, 50)에서 만난다
    const p: Plate = { w: 100, h: 100, xy: [10, 50, 90, 50, 50, 10, 50, 90], from: [0, 2, 4], fill: [0, 0], words: [] } as unknown as Plate;
    expect(cornerNear(p, 12, 51, 5)).toMatchObject({ k: 'end', x: 10, y: 50 });
    const c = cornerNear(p, 52, 48, 5)!;
    expect(c.k).toBe('cross');
    expect([c.x, c.y]).toEqual([expect.closeTo(50, 6), expect.closeTo(50, 6)]);
    expect(cornerNear(p, 30, 30, 5)).toBeNull();
  });
});
