import { describe, expect, it } from 'vitest';
import { dimEnds, dimStroke, sameSpan, upright } from '../src/sheet/dims';
import { dimsOf, fieldOf, fixDims, type Draft } from '../src/sheet/field';
import { boxOf, byLayer, enclosed, erase, inkBounds, place, trails, type InkDoc, type Stroke } from '../src/sheet/ink';
import { cycle, hitOpen, isOpen, LEAST, mirror, openEnds, openStroke, reopen, seatOn, stretch, swings, turn, usual, type OpenKind, type Seat } from '../src/sheet/opens';
import { Pad, type PadInfo } from '../src/sheet/pad';
import { hitRoom, RoomPad, roomStroke, type RoomInfo } from '../src/sheet/rooms';
import { catchWall, dist, wallsIn, type V } from '../src/sheet/walls';

const H = 1123;
const wall = (id: string, p: number[], closed = false): Stroke => ({
  id, t: 'pen', c: '#000000', w: 2.5, at: 0, ms: 0, p: p.flatMap((n, i) => (i % 2 ? [n, 0.5] : [n])),
  g: p.length === 4 && !closed ? { k: 'line', p: p as [number, number, number, number] } : { k: 'poly', p, closed }
});
const ROOM = wall('room', [100, 100, 500, 100, 500, 400, 100, 400], true);
const PART = wall('part', [300, 100, 300, 400]);
const dim = (a: V, b: V, v: number, o: number, id: string, m?: 1) => dimStroke(...upright(a, b), { v, k: 'tick', o, ...(m ? { m } : {}) }, 16, { id });
const open = (id: string, k: OpenKind, a: V, b: V, s: 1 | -1 = 1) => openStroke(k, { a, b, s, w: 2.5 }, { id });
const KINDS: OpenKind[] = ['swing', 'double', 'slide', 'window'];
const near = (a: V, b: V) => dist(a, b) < 0.01;
/** 한 획을 바꾼 뒤의 종이 */
const fix = (list: Stroke[], after: Stroke[]) => fixDims({ 0: list }, new Map([[0, after]]), H).get(0)!;

describe('문과 창의 모양', () => {
  it('선 하나로 이어지고 두 끝은 벽 위에 있다', () => {
    for (const k of KINDS) {
      const s = open('o', k, [200, 100], [250, 100]);
      expect(isOpen(s)).toBe(true);
      expect(trails(s)).toHaveLength(1);
      expect(openEnds(s)).toEqual({ a: [200, 100], b: [250, 100] });
      expect(s.p).toHaveLength((s.g!.p.length / 2) * 3);
    }
  });
  it('여닫이문은 너비만큼 열리고, 창은 벽의 양쪽으로 조금만 나온다', () => {
    const [, y0, , y1] = boxOf({ ...open('o', 'swing', [200, 100], [250, 100]), w: 0 });
    expect([y0, y1]).toEqual([50, 104]);
    const w = boxOf({ ...open('o', 'window', [200, 100], [250, 100]), w: 0 });
    expect([w[1], w[3]]).toEqual([96, 104]);
  });
  it('벽으로 치지 않는다', () => {
    expect(wallsIn([open('o', 'window', [200, 100], [250, 100])], 0)).toHaveLength(0);
  });
  it('여는 방향은 네 번 만에 돌아오고, 네 가지가 모두 다르다', () => {
    const at = (s: Stroke) => JSON.stringify([openEnds(s).a, swings(s)!.map(Math.round)]);
    let s = open('o', 'swing', [200, 100], [250, 100]);
    const seen = [];
    for (let i = 0; i < 4; i++) { seen.push(at(s)); s = cycle(s); }
    expect(new Set(seen).size).toBe(4);
    expect(at(s)).toBe(seen[0]);
    const d = open('d', 'double', [200, 100], [250, 100]);
    expect(cycle(cycle(d)).g).toEqual(d.g);
    expect(cycle(d).g).not.toEqual(d.g);
    expect(cycle(open('w', 'window', [200, 100], [250, 100])).o!.s).toBe(1);
  });
  it('경첩만 옮기면 열리는 쪽은 그대로, 안팎만 바꾸면 경첩은 그대로다', () => {
    const s = open('o', 'swing', [500, 200], [500, 250], -1);
    expect(openEnds(mirror(s)).a).toEqual([500, 250]);
    const way = (q: Stroke, k = 1) => swings(q)!.map((n) => Math.round(n * k) + 0);
    expect(way(mirror(s))).toEqual(way(s));
    expect(openEnds(turn(s))).toEqual(openEnds(s));
    expect(way(turn(s))).toEqual(way(s, -1));
  });
  it('옮기거나 늘려도 문으로 남고, 옛 앱처럼 g와 p만 옮긴 것도 읽는다', () => {
    const s = open('o', 'double', [200, 100], [250, 100]);
    const m = place(s, 2, 10, 20);
    expect(openEnds(m)).toEqual({ a: [410, 220], b: [510, 220] });
    expect(m.o!.w).toBe(5);
    const old: Stroke = { ...s, p: s.p.map((n, i) => (i % 3 === 2 ? n : n + 7)), g: { ...s.g!, p: (s.g!.p as number[]).map((n) => n + 7) } as Stroke['g'] };
    expect(isOpen(old) && openEnds(old)).toEqual({ a: [207, 107], b: [257, 107] });
    // 옛 앱의 지우개로 일부만 남은 것은 그냥 선이다
    expect(isOpen({ ...s, g: undefined })).toBe(false);
  });
  it('나중에 그은 벽보다 위에 그린다', () => {
    const o = open('o', 'window', [200, 100], [250, 100]);
    expect(byLayer([o, ROOM, PART]).map((s) => s.id)).toEqual(['room', 'part', 'o']);
    const plain = [ROOM, PART];
    expect(byLayer(plain)).toBe(plain);
  });
});

describe('벽에 놓기', () => {
  const walls = wallsIn([ROOM, PART], 0);
  const [top] = walls;
  const long = (s: Seat | null) => dist(s!.a, s!.b);
  it('짚은 자리의 가운데에 놓고, 가까운 모서리에 경첩을 두며, 짚은 쪽으로 열린다', () => {
    const s = seatOn(top, [180, 110], walls, [], { k: 'swing', long: 44 })!;
    expect(s.a).toEqual([158, 100]);
    expect(s.b).toEqual([202, 100]);
    expect(swings(openStroke('swing', s))![1]).toBeCloseTo(1);
    const r = seatOn(top, [260, 90], walls, [], { k: 'swing', long: 44 })!;
    expect(r.a).toEqual([282, 100]);
    expect(swings(openStroke('swing', r))![1]).toBeCloseTo(-1);
  });
  it('모서리와 칸막이를 넘지 않는다', () => {
    for (const x of [100, 120, 290, 299, 301, 499, 640]) {
      const s = seatOn(top, [x, 100], walls, [], { k: 'window', long: 80 })!;
      const [lo, hi] = [s.a[0], s.b[0]].sort((a, b) => a - b);
      expect(hi - lo).toBeCloseTo(80);
      expect(x <= 300 ? lo >= 104 && hi <= 296 : lo >= 304 && hi <= 496).toBe(true);
    }
  });
  it('좁은 벽에는 들어가는 만큼만 놓고, 아주 좁으면 놓지 않는다', () => {
    const [w] = wallsIn([wall('s', [0, 0, 40, 0])], 0);
    expect(long(seatOn(w, [20, 0], [w], [], { k: 'swing', long: 44 }))).toBeCloseTo(32);
    const [n] = wallsIn([wall('n', [0, 0, 12, 0])], 0);
    expect(seatOn(n, [6, 0], [n], [], { k: 'swing', long: 44 })).toBeNull();
  });
  it('다른 문과 겹치지 않는다', () => {
    const { opens } = fieldOf({ 0: [ROOM, PART, open('o', 'swing', [180, 100], [224, 100])] }, H);
    expect(seatOn(top, [200, 100], walls, opens, { k: 'window', long: 80 })).toBeNull();
    const s = seatOn(top, [230, 100], walls, opens, { k: 'window', long: 80 })!;
    expect(Math.min(s.a[0], s.b[0])).toBeGreaterThanOrEqual(228);
    expect(Math.max(s.a[0], s.b[0])).toBeLessThanOrEqual(296);
  });
  it('벽을 따라 그으면 그은 만큼 놓는다', () => {
    const s = seatOn(top, [255, 96], walls, [], { k: 'window', long: 80, from: [130, 104] })!;
    expect([s.a[0], s.b[0]].sort((a, b) => a - b)).toEqual([130, 255]);
    // 칸막이를 넘겨 그어도 그 칸 안에서 멈춘다
    const over = seatOn(top, [420, 96], walls, [], { k: 'window', long: 80, from: [130, 104] })!;
    expect(Math.max(over.a[0], over.b[0])).toBe(296);
  });
  it('옮길 때는 경첩과 열리는 쪽, 너비를 지킨다', () => {
    const was = { a: [282, 100] as V, b: [238, 100] as V, s: 1 as const, w: 2.5 };
    const s = seatOn(top, [150, 140], walls, [], { k: 'swing', long: 44, keep: was })!;
    expect(s.a[0]).toBeGreaterThan(s.b[0]);
    expect(s.s).toBe(1);
    expect(long(s)).toBeCloseTo(44);
  });
  it('한쪽 끝을 끌면 그 끝만 움직이고, 뒤집히거나 옆 문을 덮지 않는다', () => {
    const { opens } = fieldOf({ 0: [ROOM, PART, open('o', 'window', [180, 100], [224, 100]), open('x', 'swing', [250, 100], [290, 100])] }, H);
    const [o] = opens;
    const at = (end: 'a' | 'b', x: number) => stretch(top, o, end, [x, 130], walls, opens);
    expect(at('b', 235)).toMatchObject({ a: [180, 100], b: [235, 100] });
    expect(at('b', 400).b[0]).toBe(246);
    expect(at('b', 100).b[0]).toBe(180 + LEAST);
    expect(at('a', 20)).toMatchObject({ a: [104, 100], b: [224, 100] });
  });
  it('치수를 적은 벽이 있으면 축척을 어림해 너비를 정한다', () => {
    expect(usual('swing', [])).toBe(44);
    // 400에 8,000이면 900은 45
    expect(usual('swing', [{ s: dim([100, 100], [500, 100], 8000, 28, 'd') }])).toBeCloseTo(45);
    expect(usual('window', [{ s: dim([100, 100], [500, 100], 16000, 28, 'd') }])).toBeCloseTo(45);
    // 엉뚱한 값을 적었어도 짚을 수 없을 만큼 작아지지 않는다
    expect(usual('swing', [{ s: dim([100, 100], [500, 100], 900000, 28, 'd') }])).toBeGreaterThan(LEAST);
  });
  it('짚을 때는 문짝과 벽이 끊긴 자리를 모두 짚을 수 있다', () => {
    const { opens } = fieldOf({ 0: [open('o', 'swing', [200, 100], [250, 100])] }, H);
    expect(hitOpen(opens, [225, 100], 5)!.d).toBe(0);
    expect(hitOpen(opens, [201, 60], 5)).toBeTruthy();
    expect(hitOpen(opens, [225, 130], 10)).toBeNull();
  });
});

describe('벽과 치수에 딸려 움직이기', () => {
  const DOOR = open('door', 'swing', [200, 400], [244, 400]);
  it('벽을 고르면 거기 놓인 문도 함께 고른다', () => {
    const f = fieldOf({ 0: [ROOM, PART, DOOR, open('in', 'slide', [300, 200], [300, 280])] }, H);
    expect(dimsOf(f, new Set(['room'])).map((x) => x.s.id)).toEqual(['door']);
    expect(dimsOf(f, new Set(['part'])).map((x) => x.s.id)).toEqual(['in']);
  });
  it('벽을 지우면 문도 없어지고, 그 너비를 적은 치수도 없어진다', () => {
    const d = dim([200, 400], [244, 400], 900, -28, 'd');
    expect(fix([ROOM, PART, DOOR, d], [PART, DOOR, d]).map((s) => s.id)).toEqual(['part']);
    // 문만 지워도 너비는 없어지고, 벽을 잰 것은 남는다
    const all = dim([100, 400], [500, 400], 8000, -53.6, 'all');
    expect(fix([ROOM, DOOR, d, all], [ROOM, d, all]).map((s) => s.id)).toEqual(['room', 'all']);
  });
  it('벽이 없는 데에 있던 문은 다른 것을 고쳐도 지우지 않는다', () => {
    const free = open('free', 'swing', [600, 700], [644, 700]);
    expect(fix([ROOM, free], [ROOM, PART, free]).map((s) => s.id)).toEqual(['room', 'part', 'free']);
  });
  it('벽에서 조금 떨어뜨려 놓으면 다시 붙고, 멀리 두면 그대로 둔다', () => {
    const off = place(DOOR, 1, 20, 25);
    const [a] = [fix([ROOM, DOOR], [ROOM, off]).find((s) => s.id === 'door')!].map((s) => openEnds(s).a);
    expect(near(a, [220, 400])).toBe(true);
    const far = place(DOOR, 1, 20, 200);
    expect(fix([ROOM, DOOR], [ROOM, far]).find((s) => s.id === 'door')).toBe(far);
  });
  it('문을 옮기면 너비와, 모서리에서 문까지 잰 치수가 따라온다', () => {
    const wide = dim([200, 400], [244, 400], 900, -28, 'wide');
    const gap = dim([100, 400], [200, 400], 2000, -28, 'gap');
    const moved = reopen(DOOR, { a: [240, 400], b: [284, 400] });
    const out = fix([ROOM, DOOR, wide, gap], [ROOM, moved, wide, gap]);
    const of = (id: string) => out.find((s) => s.id === id)!;
    expect(sameSpan(of('wide'), [240, 400], [284, 400])).toBe(true);
    expect(sameSpan(of('gap'), [100, 400], [240, 400])).toBe(true);
    expect([of('wide').d!.v, of('gap').d!.v]).toEqual([900, 2000]);
  });
  it('다른 벽으로 옮기면 너비만 따라가고, 모서리에서 잰 것은 지운다', () => {
    const wide = dim([200, 400], [244, 400], 900, -28, 'wide');
    const gap = dim([100, 400], [200, 400], 2000, -28, 'gap');
    const moved = openStroke('window', { a: [500, 200], b: [500, 244], s: 1, w: 2.5 }, { id: 'door' });
    const out = fix([ROOM, DOOR, wide, gap], [ROOM, moved, wide, gap]);
    expect(out.map((s) => s.id)).toEqual(['room', 'door', 'wide']);
    expect(sameSpan(out[2], [500, 200], [500, 244])).toBe(true);
    // 방 바깥에 놓인다
    expect(dimEnds(out[2]).p[0]).toBeGreaterThan(500);
  });
  it('안팎을 뒤집으면 너비가 문짝 반대쪽으로 비켜난다. 손으로 옮긴 치수선은 그대로 둔다', () => {
    const side = (s: Stroke, m?: 1) => {
      const w = dim([200, 400], [244, 400], 900, -28, 'w', m);
      const out = fix([ROOM, DOOR, w], [ROOM, s, w]);
      return Math.sign(dimEnds(out.find((x) => x.id === 'w')!).p[1] - 400);
    };
    expect(swings(DOOR)![1]).toBeCloseTo(-1);
    expect(side(turn(DOOR))).toBe(-1);
    expect(side(mirror(DOOR))).toBe(1);
    expect(side(turn(DOOR), 1)).toBe(1);
  });
  it('벽과 문, 치수를 함께 옮기면 한 번만 옮겨진다', () => {
    const list = [ROOM, DOOR, dim([200, 400], [244, 400], 900, -28, 'w')];
    const out = fix(list, list.map((s) => place(s, 1, 50, 30)));
    expect(openEnds(out[1])).toEqual({ a: [250, 430], b: [294, 430] });
    expect(sameSpan(out[2], [250, 430], [294, 430])).toBe(true);
  });
  it('쪽이 다른 벽에 놓인 문도 같다', () => {
    const tall = wall('tall', [100, 900, 100, 1400]);
    const door = open('door', 'swing', [100, 1200 - H], [100, 1244 - H]);
    const out = fixDims({ 0: [tall], 1: [door] }, new Map([[0, []]]), H);
    expect(out.get(1)).toEqual([]);
    const f = fieldOf({ 0: [tall], 1: [door] }, H);
    expect(f.opens[0]).toMatchObject({ page: 1, a: [100, 1200], b: [100, 1244] });
  });
});

describe('문과 창 지우기', () => {
  const DOOR = open('door', 'swing', [200, 400], [244, 400]);
  const gaps = [{ a: [200, 400] as V, b: [244, 400] as V }];
  it('문을 지워도 그 아래의 벽은 남는다', () => {
    for (const whole of [true, false]) {
      expect(erase([ROOM, DOOR], 222, 400, 6, whole, gaps).map((s) => s.id)).toEqual(['room']);
      expect(erase([ROOM, DOOR], 201, 370, 6, whole, gaps).map((s) => s.id)).toEqual(['room']);
      // 문지르는 동안 문이 먼저 없어져도 마찬가지다
      expect(erase([ROOM], 222, 400, 6, whole, gaps)).toEqual([ROOM]);
    }
  });
  it('문 옆의 벽은 지워진다', () => {
    expect(erase([ROOM, DOOR], 150, 400, 6, true, gaps).map((s) => s.id)).toEqual(['door']);
    expect(erase([ROOM, DOOR], 100, 250, 6, true, gaps).map((s) => s.id)).toEqual(['door']);
  });
  it('올가미로 둘러싸면 골라진다', () => {
    expect(enclosed(DOOR, [[190, 340], [260, 340], [260, 410], [190, 410]])).toBe(true);
  });
});

describe('문과 창의 너비 적기', () => {
  const desk = (start: Stroke[]) => {
    const doc: InkDoc = { v: 1, pages: { 0: start }, size: [794, H] };
    const seen: { info: PadInfo | null } = { info: null };
    const pad = new Pad({
      pages: () => doc.pages, field: () => fieldOf(doc.pages, H), high: () => H, style: () => ({ k: 'tick', h: 16 }),
      commit: (d: Draft) => { for (const [i, l] of d) doc.pages[i] = [...l]; }, changed: (i) => { seen.info = i; }
    });
    const dims = () => Object.values(doc.pages).flat().filter((s) => s.d);
    return { pad, seen, dims, type: (s: string) => [...s].forEach((c) => pad.key(c)) };
  };
  const DOOR = open('door', 'swing', [150, 400], [194, 400]);
  const WIN = open('win', 'window', [200, 100], [280, 100]);
  it('문을 누르면 벽이 아니라 문의 너비를 적고, 다음 문이나 창으로 넘어간다', () => {
    const { pad, seen, dims, type } = desk([ROOM, PART, DOOR, WIN]);
    expect(pad.tap([170, 402], 15)).toBe(true);
    expect(seen.info).toMatchObject({ open: true, whole: null, next: true });
    type('900');
    pad.next();
    expect(pad.span).toMatchObject({ a: [200, 100], b: [280, 100] });
    type('1800');
    expect(seen.info!.next).toBe(false);
    pad.next();
    expect(pad.open).toBe(false);
    expect(dims().map((s) => s.d!.v)).toEqual([900, 1800]);
    // 안으로 열리는 문과 창 모두 방 바깥에 놓인다
    expect(dims()[0].g!.p[1]).toBeGreaterThan(400);
    expect(dims()[1].g!.p[1]).toBeLessThan(100);
  });
  it('바깥으로 열리는 문이면 문짝과 겹치지 않게 안쪽에 놓는다', () => {
    const { pad, dims, type } = desk([ROOM, turn(DOOR)]);
    pad.tap([170, 402], 15);
    type('900');
    pad.close();
    expect(dims()[0].g!.p[1]).toBeLessThan(400);
  });
  it('문 옆의 벽을 누르면 벽을 잰다', () => {
    const { pad, seen } = desk([ROOM, PART, DOOR, WIN]);
    pad.tap([250, 400], 15);
    expect(seen.info).toMatchObject({ open: false, whole: true });
  });
  it('적어 둔 너비를 누르면 고친다', () => {
    const { pad, seen, dims, type } = desk([ROOM, DOOR, dim([150, 400], [194, 400], 900, -28, 'd')]);
    pad.tap([172, 400], 15);
    expect(seen.info).toMatchObject({ text: '900', has: true, open: true });
    type('950');
    pad.tap([172, 418], 10);
    expect(seen.info).toMatchObject({ text: '950', open: true, next: false });
    expect(dims()).toHaveLength(1);
  });
  it('두 점을 잴 때 문의 가장자리에 달라붙는다', () => {
    const walls = wallsIn([ROOM], 0);
    expect(catchWall([147, 405], walls, 13, undefined, [[150, 400], [194, 400]])).toEqual({ at: [150, 400], k: 'end' });
  });
});

describe('방 이름', () => {
  const desk = (start: Stroke[], page = 0) => {
    const doc: InkDoc = { v: 1, pages: { [page]: start }, size: [794, H] };
    const seen: { info: RoomInfo | null } = { info: null };
    const pad = new RoomPad({
      pages: () => doc.pages, high: () => H,
      commit: (d) => { for (const [i, l] of d) doc.pages[i] = [...l]; }, changed: (i) => { seen.info = i; }
    });
    return { pad, seen, doc, all: () => Object.values(doc.pages).flat() };
  };
  const mid = (s: Stroke) => { const b = boxOf(s); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2].map(Math.round); };
  it('이름을 고르고 높이를 적으면 두 줄로 남고, 누른 자리가 가운데다', () => {
    const { pad, seen, all } = desk([ROOM]);
    pad.start([300, 250], null);
    pad.name('회의실');
    [...'2700'].forEach((c) => pad.key(c));
    expect(seen.info).toMatchObject({ name: '회의실', text: '2,700', has: false });
    expect(all()).toHaveLength(1);
    pad.close();
    const s = all()[1];
    expect(s.x!.s).toBe('회의실\nCH 2,700');
    expect(s.r).toEqual({ n: '회의실', c: 2700 });
    expect(mid(s)).toEqual([300, 250]);
    expect(wallsIn([s], 0)).toHaveLength(0);
  });
  it('이름 없이 높이만 적을 수 있다. 펜으로 쓴 이름 아래에 쓴다', () => {
    const { pad, all } = desk([]);
    pad.start([300, 250], null);
    pad.key('2'); pad.key('4'); pad.key('00');
    pad.close();
    expect(all()[0].x!.s).toBe('CH 2,400');
  });
  it('아무것도 고르지 않고 닫으면 남지 않는다', () => {
    const { pad, all } = desk([ROOM]);
    pad.start([300, 250], null);
    pad.close();
    pad.start([300, 250], null);
    pad.name('창고');
    pad.name('창고');
    pad.close();
    expect(all()).toEqual([ROOM]);
    pad.start([300, 250], null);
    pad.name('창고');
    pad.clear();
    expect(all()).toEqual([ROOM]);
    expect(pad.open).toBe(false);
  });
  it('적은 것을 다시 눌러 고치면 자리와 차례가 그대로다', () => {
    const tag = roomStroke([300, 250], { n: '회의실', c: 2700 }, { id: 'r' });
    const { pad, seen, doc, all } = desk([tag, ROOM]);
    pad.start([310, 255], hitRoom(fieldOf(doc.pages, H).rooms, [310, 255], 4));
    expect(seen.info).toMatchObject({ name: '회의실', text: '2,700', has: true });
    [...'2400'].forEach((c) => pad.key(c));
    pad.name('탕비실');
    pad.close();
    expect(all().map((s) => s.id)).toEqual(['r', 'room']);
    expect(all()[0].x!.s).toBe('탕비실\nCH 2,400');
    expect(mid(all()[0])).toEqual([300, 250]);
    pad.start([300, 250], { page: 0, s: all()[0] });
    pad.drop();
    expect(all().map((s) => s.id)).toEqual(['room']);
  });
  it('숫자를 하나씩 지우고, 이름까지 비우면 없앤다', () => {
    const { pad, seen, all } = desk([roomStroke([300, 250], { n: '창고', c: 2700 }, { id: 'r' })]);
    pad.start([300, 250], { page: 0, s: all()[0] });
    pad.back();
    expect(seen.info!.text).toBe('');
    pad.key('2'); pad.key('5'); pad.back();
    expect(seen.info!.text).toBe('2');
    pad.back();
    pad.name('창고');
    pad.close();
    expect(all()).toEqual([]);
  });
  it('둘째 쪽에 적은 것도 그 쪽에 남는다', () => {
    const { pad, doc } = desk([], 1);
    pad.start([300, 1400], null);
    pad.name('서버실');
    pad.close();
    expect(mid(doc.pages[1][0])).toEqual([300, 1400 - H]);
    expect(inkBounds(doc)![1]).toBeGreaterThan(H);
    const { rooms } = fieldOf(doc.pages, H);
    pad.start([300, 1400], rooms[0]);
    pad.key('3'); pad.key('000');
    pad.close();
    expect(mid(doc.pages[1][0])).toEqual([300, 1400 - H]);
  });
});
