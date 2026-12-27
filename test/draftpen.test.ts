import { describe, expect, it } from 'vitest';
import { alignDims, offDims } from '../src/sheet/align';
import { guides, SNAPS, TRACK } from '../src/sheet/osnap';
import { dimEnds } from '../src/sheet/dims';
import { LinePen, readWay, wayOf, type LineInfo } from '../src/sheet/draft';
import { fieldOf } from '../src/sheet/field';
import { inkBounds, newPaper, type InkDoc, type Stroke } from '../src/sheet/ink';
import { CAD_INKS, colorOf, frameOf, isPlan, modeOf, printLook, seen, tall, wire, type Look } from '../src/sheet/look';
import { openEnds } from '../src/sheet/opens';
import type { V } from '../src/sheet/walls';
import { dim, docOf, door, sym, desk, wall } from './plan-dxf';

const H = 1123;
/** 제도펜 하나와, 그것이 그리는 종이 */
function paper(start: Record<number, Stroke[]> = {}) {
  const pages: Record<number, Stroke[]> = { ...start };
  let info: LineInfo | null = null;
  const pen = new LinePen({
    pages: () => pages, field: () => fieldOf(pages, H), high: () => H, style: () => ({ k: 'tick', h: 16 }), pen: () => ({ c: '#00e070', w: 2.5 }),
    commit: (d) => { if ('draft' in d) throw new Error(); for (const [i, l] of d as Map<number, Stroke[]>) pages[i] = l; }, changed: (i) => { info = i; }, snapping: () => true,
    halts: (a, u, p, first) => (first ? guides(a, u, p, 15, { spots: [], held: [{ at: first, k: 'end', out: [] }], snaps: SNAPS, track: TRACK }) : [])
  });
  const all = () => Object.entries(pages).flatMap(([i, l]) => l.map((s): [number, Stroke] => [+i * H, s]));
  return {
    pen, pages, info: () => info,
    walls: () => all().filter(([, s]) => s.g && !s.d && !s.o && !s.y).map(([y, s]) => (s.g!.p as number[]).map((n, i) => (i % 2 ? n + y : n))),
    dims: () => all().filter(([, s]) => s.d).map(([y, s]) => { const { a, b } = dimEnds(s); return { v: s.d!.v, o: s.d!.o, a: [a[0], a[1] + y] as V, b: [b[0], b[1] + y] as V, y: Math.min(...s.g!.p.filter((_, i) => i % 2)) + y }; }),
    /** 방향을 긋고 길이를 적어 놓는다 */
    go(v: V, mm: number) { pen.aim(v, 0, true); for (const c of String(mm)) pen.key(c); pen.next(); }
  };
}

describe('제도펜', () => {
  it('방향은 45도 단위로 붙는다', () => {
    const deg = (d: number) => wayOf([Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)]);
    expect([0, 20, -20, 340].map(deg)).toEqual([[1, 0], [1, 0], [1, 0], [1, 0]]);
    expect([80, 100, 269, 181].map(deg)).toEqual([[0, 1], [0, 1], [0, -1], [-1, 0]]);
    for (const d of [45, 135, 225, 315]) for (const e of [-20, 0, 20]) expect(deg(d + e).map((n) => +n.toFixed(4))).toEqual([d === 45 || d === 315 ? 0.7071 : -0.7071, d < 180 ? 0.7071 : -0.7071]);
  });
  it('콕 누르면 끝점에서 가리킨 쪽으로, 뚜렷이 그으면 그은 쪽으로 간다', () => {
    const end: V = [500, 400];
    const way = (from: V, at: V) => wayOf(readWay(end, from, at).to).map((n) => +n.toFixed(2));
    // 오른쪽 먼 데를 누르다가 어느 쪽으로 미끄러져도 오른쪽이다
    for (let a = 0; a < 360; a += 15) expect(way([700, 405], [700 + 14 * Math.cos((a * Math.PI) / 180), 405 + 14 * Math.sin((a * Math.PI) / 180)])).toEqual([1, 0]);
    // 끝점에서 조금 어긋난 데서 짧게 그어도 그은 쪽이다
    for (const [x, y] of [[20, 20], [-20, 20], [20, -20], [-20, -20]]) expect(way([500 + x, 400 + y], [500 + x, 400 + y + 30])).toEqual([0, 1]);
    // 먼 데서 길게 그으면 그 자리와 상관없이 그은 쪽이다
    expect(way([700, 700], [640, 698])).toEqual([-1, 0]);
    // 긋다가 되돌아와도 그은 것으로 본다
    expect(readWay(end, [700, 700], [690, 700], true)).toEqual({ to: [-10, 0], drawn: true });
  });
  it('적은 길이대로 벽과 치수가 함께 놓이고, 돌아오면 끝난다', () => {
    const p = paper();
    p.pen.start([100, 100]);
    p.go([50, 3], 6000);
    p.go([2, 40], 4000);
    p.go([-9, 1], 6000);
    expect(p.pen.open).toBe(true);
    p.go([0, -9], 4000);
    expect(p.pen.open).toBe(false);
    expect(p.info()).toBeNull();
    expect(p.walls()).toEqual([[100, 100, 700, 100], [700, 100, 700, 500], [700, 500, 100, 500], [100, 500, 100, 100]]);
    expect(p.dims().map((d) => d.v)).toEqual([6000, 4000, 6000, 4000]);
    // 치수는 모두 방의 바깥쪽에 있다
    const [top, , low] = p.dims();
    expect(top.y).toBeLessThan(100);
    expect(low.y).toBeGreaterThanOrEqual(500);
  });
  it('반대로 돌아도 치수는 바깥쪽이다', () => {
    const p = paper();
    p.pen.start([100, 500]);
    p.go([1, 0], 6000);
    p.go([0, -1], 4000);
    p.go([-1, 0], 6000);
    const [low, , top] = p.dims();
    expect(low.y).toBeGreaterThanOrEqual(500);
    expect(top.y).toBeLessThan(100);
  });
  it('길이를 적지 않으면 그은 만큼 두고 치수는 넣지 않는다', () => {
    const p = paper();
    p.pen.start([100, 100]);
    p.pen.aim([123.4, 2], 0, true);
    expect(p.info()!.drawn).toBe('1,230');
    p.pen.next();
    expect(p.walls()).toEqual([[100, 100, 223, 100]]);
    expect(p.dims()).toEqual([]);
  });
  it('시작점과 나란한 자리와 벽까지의 길이를 셈해 준다', () => {
    const p = paper({ 0: [wall([[900, 0], [900, 800]])] });
    p.pen.start([100, 100]);
    p.pen.aim([50, 0], 0, true);
    expect(p.info()!.stops).toEqual([{ label: '벽까지', mm: 8000 }]);
    p.pen.key('6'); p.pen.key('0'); p.pen.key('0'); p.pen.key('0');
    p.pen.next();
    p.go([0, 1], 4000);
    p.pen.aim([-1, 0], 0, true);
    expect(p.info()!.stops[0]).toEqual({ label: '시작점과 나란히', mm: 6000 });
    p.pen.take(6000);
    p.pen.next();
    p.pen.aim([0, -1], 0, true);
    expect(p.info()!.stops[0]).toEqual({ label: '시작점까지', mm: 4000 });
    for (const c of '3950') p.pen.key(c);
    expect(p.info()!.note).toBe('시작점과 50 mm 어긋납니다');
  });
  it('가까이 그으면 시작점과 나란한 자리에 달라붙는다', () => {
    const p = paper();
    p.pen.start([100, 100]);
    p.go([1, 0], 6000);
    p.go([0, 1], 4000);
    expect(p.pen.aim([-590, 4], 15, true)).toBeTruthy();
    expect(p.pen.long).toBe(6000);
    expect(p.pen.aim([-500, 4], 15, true)).toBeNull();
  });
  it('쪽이 나뉘는 데를 지나도 이어진다', () => {
    const p = paper();
    p.pen.start([100, 1000]);
    p.go([1, 0], 3000);
    p.go([0, 1], 9000);
    p.go([-1, 0], 3000);
    p.go([0, -1], 9000);
    expect(p.pen.open).toBe(false);
    expect(Object.keys(p.pages).length).toBe(2);
    expect(p.walls().map((w) => w.join()).sort()).toEqual([[100, 1000, 400, 1000], [400, 1000, 400, 1900], [400, 1900, 100, 1900], [100, 1900, 100, 1000]].map((w) => w.join()).sort());
    expect(offDims(fieldOf(p.pages, H).dims)).toBe(0);
  });
  it('되돌리면 그 앞의 점에서 다시 잇는다', () => {
    const p = paper();
    p.pen.start([0, 0]);
    p.go([1, 0], 1000);
    p.go([0, 1], 1000);
    p.pen.undone();
    expect([p.pen.from, p.pen.lines]).toEqual([[100, 0], 1]);
    p.pen.undone();
    expect(p.pen.open).toBe(false);
  });
});

describe('치수대로 맞추기', () => {
  const size = (l: readonly Stroke[], id: string) => { const p = l.find((s) => s.id === id)!.g!.p as number[]; const [x, y] = [0, 1].map((k) => p.filter((_, i) => i % 2 === k)); return [Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)].map((n) => +n.toFixed(2)); };
  const [A, B, C, D]: V[] = [[100, 100], [400, 100], [400, 320], [100, 320]];
  it('대강 그은 방이 적은 치수가 된다. 문은 제 너비를 지킨다.', () => {
    const room = wall([A, B, C, D], true);
    const o = door('swing', [150, 100], [240, 100]);
    const pages = { 0: [room, dim(A, B, 5600), dim(B, C, 4200), o] };
    expect(offDims(fieldOf(pages, H).dims)).toBe(2);
    const r = alignDims(pages, H)!;
    if (!('draft' in r)) throw new Error('맞추지 못함');
    const list = r.draft.get(0)!;
    expect(size(list, room.id)).toEqual([560, 420]);
    expect(offDims(fieldOf(Object.fromEntries(r.draft), H).dims)).toBe(0);
    const e = openEnds(list.find((s) => s.id === o.id)!);
    expect(Math.hypot(e.a[0] - e.b[0], e.a[1] - e.b[1])).toBeCloseTo(90, 1);
    // 왼쪽 위 모서리는 그 자리에 있다
    expect((list[0].g!.p as number[]).slice(0, 2)).toEqual([100, 100]);
  });
  it('아래로 늘어나 다음 쪽으로 넘어간 것은 그 쪽에 적는다', () => {
    const room = wall([[100, 900], [400, 900], [400, 1100], [100, 1100]], true);
    const s = sym(desk, [300, 1070], 120, 60);
    const r = alignDims({ 0: [room, dim([400, 900], [400, 1100], 9000), s] }, H)!;
    if (!('draft' in r)) throw new Error('맞추지 못함');
    expect(r.draft.get(0)!.map((q) => q.id)).toContain(room.id);
    expect(size(r.draft.get(0)!, room.id)[1]).toBe(900);
    expect(r.draft.get(1)!.map((q) => q.id)).toContain(s.id);
  });
  it('서로 맞지 않으면 그 치수들을 알려 주고 바꾸지 않는다', () => {
    const r = alignDims({ 0: [wall([A, B, C, D], true), dim(A, B, 5600), dim(D, C, 5000)] }, H)!;
    expect('clash' in r && r.clash).toHaveLength(1);
  });
  it('치수나 벽이 없으면 할 것이 없다', () => {
    expect(alignDims({}, H)).toBeNull();
  });
});

describe('보이는 모습', () => {
  const ink = (list: Stroke[], more: Partial<InkDoc> = {}): InkDoc => ({ ...newPaper(), pages: { 0: list }, ...more });
  it('벽 치수나 문이 있는 옛 스케치는 제도로, 글만 있으면 필기로 연다', () => {
    const w = wall([[0, 0], [100, 0]]);
    expect(modeOf(ink([w]))).toBe('note');
    expect(modeOf(ink([w, dim([0, 0], [100, 0], 1000)]))).toBe('plan');
    expect(modeOf(ink([w, dim([0, 0], [100, 0], 1000)], { mode: 'note' }))).toBe('note');
    // 필기로 바꾸어 보아도 실제 크기로 그린 종이다
    expect(isPlan(ink([w], { mode: 'note', per: 200 }))).toBe(true);
    expect(isPlan(ink([w], { mode: 'note' }))).toBe(false);
  });
  it('축척에 따라 A4 테두리의 크기만 바뀐다', () => {
    expect(frameOf(ink([], { per: 200 }))).toEqual([0, 0, 5940, 4200]);
    expect(frameOf(ink([], { per: 100 }))).toEqual([0, 0, 2970, 2100]);
  });
  it('검은 글씨는 어두운 바탕에서 밝게, 인쇄에서는 모두 검게 보인다', () => {
    const w = { ...wall([[0, 0], [100, 0]]), c: '#1d2321' };
    expect(colorOf(w, 'dark')).toBe('#f2f2f2');
    expect(colorOf(w, 'light')).toBe('#1d2321');
    expect(colorOf(dim([0, 0], [100, 0], 1000), 'dark')).toBe('#ff5a52');
    for (const c of CAD_INKS) { expect(colorOf({ ...w, c }, 'dark')).toBe(c); expect(colorOf({ ...w, c }, 'black')).toBe('#000000'); }
    // 어두운 파랑은 어두운 바탕에서 밝아진다
    expect(colorOf({ ...w, c: '#1a3a8a' }, 'dark')).not.toBe('#1a3a8a');
  });
  it('치수 글자와 선 굵기는 화면에서 늘 읽히는 크기다', () => {
    const at = (px: number): Look => ({ px, tone: 'dark' });
    for (const px of [0.2, 1, 3, 5.3, 12]) {
      const h = tall(16, at(px)) / px;
      expect(h).toBeGreaterThanOrEqual(11.9);
      expect(h).toBeLessThanOrEqual(16);
      expect(wire(dim([0, 0], [100, 0], 1000), at(px)) / px).toBeCloseTo(1.2);
      expect(wire(wall([[0, 0], [100, 0]]), at(px)) / px).toBeGreaterThan(1);
    }
  });
  it('숫자보다 짧아진 치수는 숨겼다가 확대하면 보인다', () => {
    const d = dim([0, 0], [90, 0], 900);
    expect(seen(d, { px: 5.3, tone: 'dark' })).toBeNull();
    expect(seen(d, { px: 5.3, tone: 'dark' }, d.id)).not.toBeNull();
    expect(seen(d, { px: 1, tone: 'dark' })).not.toBeNull();
    expect(seen(d, printLook(200))).not.toBeNull();
  });
  it('인쇄하면 치수 글자가 2.5 mm다', () => {
    for (const per of [50, 200]) expect((tall(16, printLook(per)) * 10) / per).toBeCloseTo(2.5);
  });
  it('보이는 크기로 잰 자리는 치수 글자까지 담는다', () => {
    const d = docOf([wall([[0, 0], [600, 0]]), dim([0, 0], [600, 0], 6000)]);
    const [far, near] = [inkBounds(d, { px: 5, tone: 'dark' })!, inkBounds(d, { px: 1, tone: 'dark' })!];
    expect(far[1]).toBeLessThan(near[1]);
  });
});
