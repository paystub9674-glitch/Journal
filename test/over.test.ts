import { describe, expect, it } from 'vitest';
import { fixInk, parseInk } from '../src/core/shape';
import { dimEnds, dimStroke } from '../src/sheet/dims';
import { inkCount, type InkDoc, type Stroke } from '../src/sheet/ink';
import { alike, bare, become, firstOn, joinInk, meld, mmOf, newPlan, perText, planOn, rescale, snap, tidyScale, toPt } from '../src/sheet/over';
import { linkTwin, type Line } from '../src/sheet/twin';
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

describe('두 곳에서 함께 고친 필기', () => {
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id, i) => line(id, [i, 0, i, 9]));
  const sheet = (l: Stroke[], more: Partial<InkDoc> = {}): InkDoc => ({ v: 1, pages: l.length ? { 0: l } : {}, size: [794, 1123], bg: 'blank', n: 2, ...more });
  const ids = (x: InkDoc) => (x.pages[0] ?? []).map((s) => s.id);
  const moved = (s: Stroke): Stroke => ({ ...s, c: '#c0392b' });

  it('각자 더하고 지우고 고친 것이 모두 남는다', () => {
    const was = sheet([a, b, c]);
    const out = meld(was, sheet([a, c, d]), structuredClone(sheet([a, b, moved(c)])));
    expect(ids(out)).toEqual(['a', 'c', 'd']);
    expect(out.pages[0][1].c).toBe('#c0392b');
    // 바뀌지 않은 획은 화면에 그려 둔 것을 그대로 쓴다
    expect(out.pages[0][0]).toBe(a);
  });
  it('한쪽에서 지운 획이 되살아나지 않고, 지우는 사이 다른 쪽이 고친 획은 남는다', () => {
    const was = sheet([a, b]);
    expect(ids(meld(was, sheet([a, b]), sheet([])))).toEqual([]);
    expect(ids(meld(was, sheet([]), sheet([a, b])))).toEqual([]);
    expect(ids(meld(was, sheet([a]), sheet([a, moved(b)])))).toEqual(['a', 'b']);
    expect(ids(meld(was, sheet([a, moved(b)]), sheet([a])))).toEqual(['a', 'b']);
  });
  it('종이의 무늬와 축척은 바꾼 쪽을 따르고, 열면서 채워 넣은 값은 바꾼 것으로 보지 않는다', () => {
    const out = meld(sheet([]), sheet([], { mode: 'note', bg: 'grid' }), sheet([], { mode: 'plan', per: 50, n: 4 }));
    expect(out).toMatchObject({ mode: 'plan', bg: 'grid', per: 50, n: 4 });
    const s = (scale?: Record<number, number>): InkDoc => ({ v: 1, pages: {}, ...(scale && { scale }) });
    expect(meld(s({ 0: 1 }), s({ 0: 1, 1: 5 }), s({ 0: 2 })).scale).toEqual({ 0: 2, 1: 5 });
    expect(meld(s(), s(), s())).toEqual(s());
  });
  it('PDF 위의 제도도 쪽마다 합치고, 다른 쪽이 축척을 고쳤으면 그 축척에 맞춘다', () => {
    const [p, q] = [line('p', [400, 400, 800, 400]), line('q', [400, 800, 800, 800])];
    const doc = (per: number, l: Stroke[]): InkDoc => ({ v: 1, pages: {}, scale: { 0: per }, plans: { 0: plan(per, l) } });
    const half = (s: Stroke) => ({ ...s, p: s.p.map((n) => n / 2), g: { ...s.g!, p: s.g!.p.map((n) => n / 2) } }) as Stroke;
    const out = meld(doc(100, [p]), doc(100, [p, q]), doc(50, [half(p)]));
    expect(out.scale).toEqual({ 0: 50 });
    expect(out.plans![0].size![0]).toBeCloseTo(plan(50, []).size![0], 6);
    expect(out.plans![0].pages[0].map((s) => s.id)).toEqual(['p', 'q']);
    expect(out.plans![0].pages[0][1].g!.p).toEqual([200, 400, 400, 400].map((n) => expect.closeTo(n, 3)));
    // 다른 쪽이 그 쪽의 것을 모두 지웠으면 빈 판으로 남아, 보고 있던 판이 그대로 이어진다
    expect(meld(doc(100, [p]), doc(100, [p]), { v: 1, pages: {}, scale: { 0: 100 } }).plans![0].pages).toEqual({});
  });
  it('판이 붙들고 있는 것은 그 자리에서 바뀐다', () => {
    const d0: InkDoc = { v: 1, pages: { 0: [a] }, bg: 'grid', plans: { 0: plan(100, [a]) } };
    const [kept, held] = [snap(d0), d0.plans![0]];
    become(d0, { v: 1, pages: { 0: [b] }, plans: { 0: plan(100, [b]), 1: plan(100, [c]) } });
    expect(d0).not.toHaveProperty('bg');
    expect(d0.plans![0]).toBe(held);
    expect(held.pages[0]).toEqual([b]);
    expect(kept.plans![0].pages[0]).toEqual([a]);
    expect(alike(d0, { ...snap(d0), n: 9 })).toBe(true);
    expect(alike(d0, kept)).toBe(false);
  });

  /** 말이 줄을 서서 가는 두 창 */
  const pair = () => {
    const all: (Line & { inbox: unknown[] })[] = [];
    const open = (start: Stroke[]) => {
      const me: Line & { inbox: unknown[] } = { inbox: [], onmessage: null, postMessage: (w) => all.forEach((x) => x !== me && x.inbox.push(structuredClone(w))), close: () => void all.splice(all.indexOf(me), 1) };
      all.push(me);
      const w = { doc: sheet(start), line: me, twin: null as unknown as ReturnType<typeof linkTwin>, read: () => { for (const x of me.inbox.splice(0)) me.onmessage?.({ data: x } as MessageEvent); } };
      w.twin = linkTwin('k', () => w.doc, (theirs, was) => { become(w.doc, meld(was, w.doc, theirs)); }, me);
      return w;
    };
    return open;
  };
  const wait = () => new Promise((r) => setTimeout(r, 90));
  const draw = async (w: { doc: InkDoc; twin: { tell: () => void } }, l: Stroke[]) => { w.doc.pages = l.length ? { 0: l } : {}; w.twin.tell(); await wait(); };

  it('다른 창에서 긋고 지운 것이 바로 온다', async () => {
    const open = pair();
    const x = open([a]);
    await draw(x, [a, b]);
    // 나중에 연 창은 아직 저장하지 않은 것까지 받는다
    const y = open([a]);
    x.read(); y.read(); x.read(); y.read();
    expect(ids(y.doc)).toEqual(['a', 'b']);
    await draw(y, [b]);
    x.read();
    expect(ids(x.doc)).toEqual(['b']);
    await draw(x, [b, c]);
    y.read();
    expect(ids(y.doc)).toEqual(['b', 'c']);
    // 다른 창이 그은 것도 지울 수 있다
    await draw(y, [b]);
    x.read();
    expect(ids(x.doc)).toEqual(['b']);
  });
  it('두 창의 말이 엇갈려도 획을 잃지 않는다', async () => {
    const open = pair();
    const [x, y] = [open([a]), open([a])];
    for (let i = 0; i < 3; i++) { x.read(); y.read(); }
    await Promise.all([draw(x, [a, b]), draw(y, [c])]);
    x.read(); y.read(); x.read(); y.read();
    expect(ids(x.doc).sort()).toEqual(['b', 'c']);
    expect(ids(y.doc).sort()).toEqual(['b', 'c']);
    // 닫은 창에는 더 보내지 않는다
    y.twin.close();
    x.read();
    y.line.inbox = [];
    await draw(x, [b]);
    expect(y.line.inbox).toEqual([]);
  });
});
