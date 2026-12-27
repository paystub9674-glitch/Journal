import { describe, expect, it, vi } from 'vitest';
import { DIM_STYLE, dimEnds } from '../src/sheet/dims';
import { fieldOf } from '../src/sheet/field';
import type { Stroke } from '../src/sheet/ink';
import { snapTo, SNAPS, spotsOf, TRACK } from '../src/sheet/osnap';
import { roomStroke } from '../src/sheet/rooms';
import { Survey, type SurveyInfo, type SurveyKind } from '../src/sheet/survey';
import type { V } from '../src/sheet/walls';
import { desk, sym, wall } from './plan-dxf';

const H = 1123;
function sheet(k: SurveyKind, l: Stroke[]) {
  const pages: Record<number, readonly Stroke[]> = { 0: l };
  let info: SurveyInfo | null = null;
  const said: string[] = [];
  const s = new Survey({
    field: () => fieldOf(pages, H), pages: () => pages, high: () => H, style: () => DIM_STYLE, reach: (px) => px,
    snap: (p, prev) => { const f = fieldOf(pages, H); return snapTo(p, 13, { spots: spotsOf(f), held: [], walls: f.walls, snaps: SNAPS, track: TRACK, prev }); },
    beneath: () => [], commit: (d) => { for (const [i, q] of d) pages[i] = q; }, say: (t) => said.push(t), held: () => {}, changed: (i) => { info = i; }
  });
  s.start(k);
  return {
    s, said, info: () => info!, all: () => Object.values(pages).flat(),
    drag(...p: V[]) { s.down(p[0]); for (let i = 1; i < p.length; i++) for (let q = 1; q <= 12; q++) s.move([p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * q) / 12, p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * q) / 12]); s.up(p[p.length - 1]); },
    tap(p: V) { s.down(p); s.up(p); }
  };
}
const room = () => wall([[100, 100], [700, 100], [700, 500], [100, 500]], true);
const loop = (x0: number, y0: number, x1: number, y1: number): V[] => [[x0, y0], [x1, y0 + 2], [x1 - 1, y1], [x0 + 2, y1 - 1], [x0, y0 + 3]];

describe('거리', () => {
  it('그으면 벽에서 벽까지 재고, 확인하면 노란 치수로 적는다', () => {
    const t = sheet('dist', [room()]);
    t.drag([105, 300], [500, 303]);
    expect(t.info().mm).toBe(4000);
    t.drag([501, 302], [693, 304]);
    expect(t.info().mm).toBe(6000);
    expect(t.s.keep()).toBe(true);
    const d = t.all().find((q) => q.d)!;
    expect(d.d).toMatchObject({ v: 6000, by: 'guess' });
    expect(dimEnds(d).a[1]).toBeCloseTo(dimEnds(d).b[1]);
    expect(t.info()).toMatchObject({ mm: null, any: false });
  });
  it('두 끝을 차례로 눌러도 되고, 같은 곳은 두 번 적지 않는다', () => {
    const t = sheet('dist', [room()]);
    t.tap([102, 98]);
    expect(t.s.keep()).toBe(false);
    t.s.hover([400, 104]);
    expect(t.info().mm).toBe(3000);
    t.tap([698, 103]);
    expect(t.info().mm).toBe(6000);
    expect(t.s.keep()).toBe(true);
    t.tap([102, 98]);
    t.tap([698, 103]);
    expect(t.s.keep()).toBe(false);
    expect(t.said).toEqual(['이미 치수가 적힌 곳입니다']);
    expect(t.s.undo()).toBe(true);
    expect(t.s.undo()).toBe(true);
    expect(t.s.undo()).toBe(false);
  });
  it('정해진 블록의 폭을 재면 파랗게 적는다', () => {
    const y = sym(desk, [400, 300], 120, 60);
    const t = sheet('dist', [room(), y]);
    t.drag([341, 271], [459, 269]);
    t.s.keep();
    expect(t.all().find((q) => q.d)!.d!.by).toBe(y.y!.mm ? 'exact' : 'guess');
  });
});

describe('면적', () => {
  it('전체를 두르고 뺄 곳을 두르면 남은 넓이를 방 안에 적는다', () => {
    const t = sheet('space', [room()]);
    t.s.down([110, 110]);
    t.s.move([400, 110]);
    t.s.move([400, 400]);
    expect(t.info().all).toBeGreaterThan(3e6);
    t.s.drop();
    expect(t.info()).toMatchObject({ any: false, off: false });
    t.drag(...loop(112, 110, 690, 490));
    expect(t.info()).toMatchObject({ all: 24e6, off: true });
    t.drag(...loop(108, 108, 300, 250));
    expect(t.info().out / 1e6).toBeCloseTo(3, 0);
    t.s.undo();
    expect(t.info()).toMatchObject({ out: 0, off: true });
    expect(t.s.keep()).toBe(true);
    const s = t.all().find((q) => q.r)!;
    expect(s.x!.s).toBe('24.00㎡ (7.3평)');
    expect(t.info()).toMatchObject({ any: false, off: false });
  });
  it('이미 적은 방 이름이 있으면 거기에 함께 적고, 다시 재면 바꾼다', () => {
    const t = sheet('space', [room(), roomStroke([250, 200], { n: '회의실', c: 2700 })]);
    t.drag(...loop(112, 110, 690, 490));
    t.s.keep();
    t.drag(...loop(112, 110, 690, 490));
    t.drag(...loop(400, 300, 500, 400));
    t.s.keep();
    const tags = t.all().filter((q) => q.r);
    expect(tags).toHaveLength(1);
    expect(tags[0].x!.s.split('\n').slice(0, 2)).toEqual(['회의실', 'CH 2,700']);
    expect(tags[0].r!.m!.v / 1e6).toBeCloseTo(23, 0);
  });
  it('모서리를 하나씩 눌러 잴 수도 있고, 꼭짓점을 끌어 고친다', () => {
    const t = sheet('space', [room()]);
    for (const p of [[101, 99], [698, 102], [702, 498]] as V[]) t.tap(p);
    expect(t.info()).toMatchObject({ open: 3, all: 12e6 });
    t.tap([101, 502]);
    t.tap([103, 103]);
    expect(t.info()).toMatchObject({ open: 0, all: 24e6 });
    vi.useFakeTimers();
    t.s.down([699, 499]);
    vi.advanceTimersByTime(400);
    vi.useRealTimers();
    for (const y of [470, 430, 402]) t.s.move([698, y]);
    t.s.up([698, 402]);
    expect(t.info()).toMatchObject({ all: 21.06e6, out: 0 });
  });
  it('둘레가 되지 않는 선은 알리고 버린다', () => {
    const t = sheet('space', [room()]);
    t.drag([200, 200], [220, 202]);
    expect(t.said).toHaveLength(1);
    expect(t.s.keep()).toBe(false);
  });
});
