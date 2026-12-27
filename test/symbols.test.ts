import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mergeSymbols, sameSymbols, type SymSave } from '../src/core/symbols';
import { readBlocks } from '../src/sheet/cad/blocks';
import { roughMeasure } from '../src/sheet/cad/text';
import { fieldOf } from '../src/sheet/field';
import { boxOf, enclosed, erase, hitStroke, place, trails, type Stroke } from '../src/sheet/ink';
import { BASE, lostBase, shelf } from '../src/sheet/symbase';
import { artOf, backOf, besideSym, corners, flipped, frameOf, hitSym, isSym, kindOf, KINDS, leans, lapOf, refit, resit, rowOf, seatSym, spun, SIZE, sized, sizeOf, symLines, symOf, symStroke, symTexts, thin, together, turned, type Frame, type Side, type SymAt, type SymItem } from '../src/sheet/symbols';
import { dist, isWall, wallsIn, type V } from '../src/sheet/walls';

const H = 1123;
const wall = (id: string, p: number[], closed = false): Stroke => ({
  id, t: 'pen', c: '#000000', w: 2, at: 0, ms: 0, p: p.flatMap((n, i) => (i % 2 ? [n, 0.5] : [n])),
  g: p.length === 4 && !closed ? { k: 'line', p: p as [number, number, number, number] } : { k: 'poly', p, closed }
});
const ROOM = wallsIn([wall('room', [100, 100, 500, 100, 500, 400, 100, 400], true)], 0, 0);
/** 등이 위쪽인 책상: 위에 긴 선, 아래 가운데에 의자 */
const DESK: SymItem = { id: 'cad:desk', n: '책상', b: '책상', k: 'desk', at: 1, mm: 1800, ...artOf([[0, 0, 1800, 0, 1800, 800, 0, 800, 0, 0], [700, 850, 1100, 850, 1100, 1200, 700, 1200, 700, 850]])!.art };
const frame = (c: V, w = 80, h = 40, a = 0, flip = false): Frame => ({ c, a, w, h, flip });
const put = (id: string, f: Frame, it: SymItem = DESK): SymAt => ({ page: 0, s: symStroke(symOf(it), f, { id }) });
const same = (a: Frame, b: Frame) => {
  expect(dist(a.c, b.c)).toBeLessThan(0.01);
  expect(Math.abs(Math.sin((a.a - b.a) / 2))).toBeLessThan(0.001);
  expect([a.w, a.h, a.flip].map((n) => +Number(n).toFixed(2))).toEqual([b.w, b.h, b.flip].map((n) => +Number(n).toFixed(2)));
};
const box = (f: Frame) => { const p = corners(f); return [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))].map((n) => +n.toFixed(2)); };

describe('블록의 모양', () => {
  it('선을 잇고 솎아서 긴 변을 4000으로 맞춘다', () => {
    // 원을 잘게 나눈 선 360개
    const arc = Array.from({ length: 360 }, (_, i) => [i, i + 1].flatMap((d) => [500 + 500 * Math.cos((d * Math.PI) / 180), 250 + 250 * Math.sin((d * Math.PI) / 180)]));
    const { art } = artOf(arc)!;
    expect([art.w, art.h]).toEqual([SIZE, SIZE / 2]);
    expect(art.l).toHaveLength(1);
    expect(art.l[0].length).toBeLessThan(160);
    expect(art.l.flat().every(Number.isInteger)).toBe(true);
    // 솎은 선도 원에서 벗어나지 않는다
    for (let i = 0; i < art.l[0].length; i += 2) expect(Math.hypot((art.l[0][i] - 2000) / 2000, (art.l[0][i + 1] - 1000) / 1000)).toBeCloseTo(1, 2);
  });
  it('겹쳐 그린 선은 한 번만 남기고, 짧은 것부터 버린다', () => {
    expect(thin([[0, 0, 1000, 0], [100, 1, 900, 1], [0, 500, 1000, 500]], 6)).toHaveLength(2);
    const many = Array.from({ length: 5000 }, (_, i) => [(i % 100) * 40, Math.floor(i / 100) * 80, (i % 100) * 40 + 25, Math.floor(i / 100) * 80 + 30]);
    const { art } = artOf([[0, 0, 4000, 0, 4000, 4000, 0, 4000, 0, 0], ...many])!;
    expect(art.l.flat().length).toBeLessThanOrEqual(3200);
    expect(Math.max(...art.l[0])).toBe(4000);
  });
  it('넓게 칠한 면은 테두리만 남기고, 그린 것이 없으면 만들지 않는다', () => {
    const sq = [0, 0, 100, 0, 100, 100, 0, 100];
    expect(artOf([], [sq])!.art.f).toBeUndefined();
    expect(artOf([], [sq])!.art.l).toHaveLength(1);
    expect(artOf([[...sq, 0, 0]], [[0, 0, 20, 0, 20, 20, 0, 20]])!.art.f).toHaveLength(1);
    expect(artOf([])).toBeNull();
    expect(artOf([[5, 5, 5, 5]])).toBeNull();
    // 선 하나뿐이어도 놓을 수 있다
    expect(artOf([[0, 0, 100, 0]])!.art.h).toBeGreaterThan(0);
  });
  it('기본 블록은 모두 그릴 수 있고 이름표가 겹치지 않는다', () => {
    expect(new Set(BASE.map((s) => s.id)).size).toBe(BASE.length);
    for (const s of BASE) {
      expect(Math.max(s.w, s.h)).toBe(SIZE);
      expect(s.l.length).toBeGreaterThan(0);
      expect(!!s.mm !== !!s.u).toBe(true);
      expect(KINDS.some(([k]) => k === s.k)).toBe(true);
      const [w, h] = sizeOf(s, null);
      expect(Math.max(w, h)).toBeGreaterThan(10);
    }
  });
  it('이름에 적힌 크기가 블록의 실제 크기이고, 파티션은 66 mm로 알아본다', () => {
    const named = BASE.filter((s) => /\d+×\d+$/.test(s.n) && !/탁자|식탁/.test(s.n));
    expect(named.length).toBeGreaterThan(30);
    for (const s of named) expect([s.w, s.h].map((v) => Math.abs((v * s.mm!) / SIZE)).map((v, i) => Math.abs(v - +s.n.match(/(\d+)×(\d+)$/)![i + 1]) < 0.6), s.n).toEqual([true, true]);
    for (const w of [14, 16, 18]) {
      const s = BASE.find((q) => q.id === `std:cube${w}`)!;
      expect(s.mm).toBe(w * 100 + 66);
      expect(lapOf(s)!.map((v, i) => Math.round((v * (i % 2 ? s.w : s.h) * s.mm!) / SIZE))).toEqual([66, 0, 0, 66]);
      expect(lapOf(BASE.find((q) => q.id === `std:part${w}`)!)?.map((v) => Math.round(v * 100))).toEqual([100, 0, 100, 0]);
    }
  });
  it('이름을 보고 종류를 나눈다', () => {
    const by = (k: string, ...names: string[]) => expect(names.map((n) => [n, kindOf(n)])).toEqual(names.map((n) => [n, k]));
    by('desk', 'Desk_01', '책상 1800', '임원석');
    by('table', 'TABLE_4P', '회의 테이블', 'conf-8');
    by('seat', 'Office Chair', 'SOFA_2', '의자', '퀸 침대', 'BED_1500');
    by('store', 'cabinet_800', '옷걸이', '책장');
    by('gear', 'TV_65', '냉장고', 'printer', '화분');
    by('wet', '세면대', 'toilet_m', 'SINK', '소변기');
    by('door', 'dor_test', 'door1', '방화문', 'window-2');
    by('build', 'ELEV_1', '기둥 600', 'CORE');
    by('elec', '콘센트', '분전반');
    by('fire', '소화전', 'sprinkler');
    by('etc', 'abc123', '가나다');
  });
  it('등은 곧은 선이 길게 놓인 쪽이다', () => {
    expect(backOf(DESK)).toBe(0);
    expect(backOf(artOf([[0, 0, 0, 1000, 300, 1000], [0, 0, 300, 0], [300, 300, 400, 500, 300, 700]])!.art)).toBe(3);
  });
});

describe('종이에 놓인 블록', () => {
  it('네모 하나로 자리와 기울기, 크기, 뒤집은 것을 모두 안다', () => {
    for (const a of [0, 0.4, Math.PI / 2, Math.PI, -2.2]) for (const flip of [false, true]) {
      const f = frame([200, 300], 90, 40, a, flip);
      const s = symStroke(symOf(DESK), f);
      same(frameOf(s), f);
      // 옛 앱에서 옮기고 늘린 것도 따라간다
      same(frameOf(place(s, 1.5, 10, 20)), { ...f, c: [310, 470], w: 135, h: 60 });
      same(frameOf(resit(s, { ...f, a: 1 })), { ...f, a: 1 });
    }
  });
  it('모양은 네모 안에 놓이고, 뒤집으면 좌우가 바뀐다', () => {
    const one: SymItem = { ...DESK, ...artOf([[0, 0, 100, 0, 100, 50, 0, 50, 0, 0], [0, 0, 25, 50]])!.art };
    const at = (f: Frame) => symLines(symStroke(symOf(one), f))[1].map(([x, y]) => [Math.round(x), Math.round(y)]);
    expect(at(frame([100, 100], 100, 50))).toEqual([[50, 75], [75, 125]]);
    expect(at(frame([100, 100], 100, 50, 0, true))).toEqual([[150, 75], [125, 125]]);
    expect(at(frame([100, 100], 100, 50, Math.PI / 2))).toEqual([[125, 50], [75, 75]]);
  });
  it('벽으로 보지 않고, 지우개는 통째로 지우고, 올가미는 둘러싸야 고른다', () => {
    const s = symStroke(symOf(DESK), frame([200, 200], 90, 60), { id: 's' });
    expect(isSym(s)).toBe(true);
    expect(isWall(s)).toBe(false);
    expect(fieldOf({ 1: [s] }, H).syms[0].s.g!.p).toEqual((s.g!.p as number[]).map((n, i) => (i % 2 ? +(n + H).toFixed(3) : n)));
    expect(erase([s], 155.5, 180, 3, false)).toEqual([]);
    // 빈 안쪽은 지우개가 지나가도 남는다
    expect(erase([s], 175, 200, 3, true)).toEqual([s]);
    expect(hitStroke([s], 200, 200, 2)?.id).toBe('s');
    expect(enclosed(s, [[140, 150], [260, 150], [260, 250], [140, 250]])).toBe(true);
    expect(enclosed(s, [[140, 150], [180, 150], [180, 250], [140, 250]])).toBe(false);
    expect(trails(s).length).toBe(DESK.l.length);
    const b = boxOf(s);
    expect(b[0] <= 155 && b[2] >= 245).toBe(true);
  });
  it('든 글은 뒤집거나 거꾸로 놓아도 바로 읽힌다', () => {
    const fireEx = BASE.find((s) => s.t)!;
    for (const [a, flip] of [[0, false], [0, true], [Math.PI, false], [Math.PI, true]] as const) {
      const [t] = symTexts(symStroke(symOf(fireEx), frame([50, 50], 20, 20, a, flip)));
      expect(Math.cos(t.a)).toBeCloseTo(1);
      expect(t.h).toBeGreaterThan(8);
    }
  });
  it('겹쳐 있으면 작은 것을 고른다', () => {
    const l = [put('big', frame([100, 100], 200, 200)), put('small', frame([120, 120], 20, 20))];
    expect(hitSym(l, [120, 120], 0)!.s.id).toBe('small');
    expect(hitSym(l, [60, 60], 0)!.s.id).toBe('big');
    expect(hitSym(l, [220, 100], 0)).toBeNull();
  });
});

describe('벽에 붙이기', () => {
  const seat = (p: V, back: Side = 0, others: Frame[] = [], f = frame([0, 0])) => seatSym(f, p, back, ROOM, others, 14);
  it('네 벽 어디에서나 등을 벽에 대고 방 안을 본다', () => {
    // 벽의 굵기 2의 절반만큼 떨어진다
    expect(box(seat([300, 125]).f)).toEqual([260, 101, 340, 141]);
    expect(box(seat([480, 250]).f)).toEqual([459, 210, 499, 290]);
    expect(box(seat([300, 375]).f)).toEqual([260, 359, 340, 399]);
    expect(box(seat([125, 250]).f)).toEqual([101, 210, 141, 290]);
    for (const p of [[300, 125], [480, 250], [300, 375], [125, 250]] as V[]) for (const back of [0, 1, 2, 3] as Side[]) for (const flip of [false, true]) {
      const { f, wall: w } = seat(p, back, [], frame([0, 0], 80, 40, 0, flip));
      expect(w).toBeTruthy();
      expect(leans(f, ROOM)?.side).toBe(back);
    }
  });
  it('벽 바깥쪽을 누르면 바깥에 붙고, 멀면 누른 자리에 그대로 놓인다', () => {
    expect(box(seat([300, 85]).f)).toEqual([260, 59, 340, 99]);
    expect(seat([300, 250])).toMatchObject({ wall: null, f: { c: [300, 250], a: 0 } });
  });
  it('모서리에 맞대고, 모서리를 뚫고 나가지 않는다', () => {
    expect(box(seat([150, 125]).f)).toEqual([101, 101, 181, 141]);
    expect(box(seat([128, 122]).f)).toEqual([101, 101, 181, 141]);
    expect(seat([150, 125]).tight).toBe(true);
    expect(box(seat([455, 125]).f)).toEqual([419, 101, 499, 141]);
    expect(seat([300, 125]).tight).toBe(false);
  });
  it('벽을 따라 옆의 블록과 맞댄다', () => {
    const first = seat([250, 125]).f;
    expect(box(first)).toEqual([210, 101, 290, 141]);
    expect(box(seat([336, 125], 0, [first]).f)).toEqual([290, 101, 370, 141]);
    // 맞은편 벽에 붙은 것과는 상관이 없다
    expect(box(seat([336, 375], 0, [first]).f)).toEqual([296, 359, 376, 399]);
  });
  it('기둥은 벽 가운데에 걸치거나 벽 옆에 붙는다', () => {
    const p = (at: V) => seatSym(frame([0, 0], 30, 30), at, 0, ROOM, [], 10, true).f;
    expect(p([300, 103]).c).toEqual([300, 100]);
    expect(box(p([300, 118]))).toEqual([285, 101, 315, 131]);
    expect(p([103, 104]).c.map(Math.round)).toEqual([100, 100]);
  });
  it('벽이 없는 데서는 옆의 블록과 변을 맞댄다', () => {
    const o = frame([300, 250]);
    same(besideSym(frame([384, 253]), [o], 8)!, frame([380, 250]));
    same(besideSym(frame([303, 294]), [o], 8)!, frame([300, 290]));
    expect(besideSym(frame([420, 250]), [o], 8)).toBeNull();
    expect(besideSym(frame([384, 253], 80, 40, 0.3), [o], 8)).toBeNull();
    // 기울어진 줄에도 맞는다
    const t = frame([300, 250], 80, 40, 0.5);
    same(besideSym({ ...t, c: [300 + 83 * Math.cos(0.5), 250 + 83 * Math.sin(0.5)] }, [t], 8)!, { ...t, c: [300 + 80 * Math.cos(0.5), 250 + 80 * Math.sin(0.5)] });
  });
});

describe('돌리기, 뒤집기, 크기', () => {
  it('벽에 붙은 것을 45도씩 돌려도 벽에 닿아 있고, 여덟 번이면 제자리다', () => {
    let f = seatSym(frame([0, 0]), [300, 125], 0, ROOM, [], 14).f;
    const first = f;
    const backs: (Side | null)[] = [];
    for (let i = 0; i < 8; i++) {
      const r = spun(f, ROOM);
      f = r.f;
      backs.push(r.back);
      expect(box(f)[1]).toBeCloseTo(101, 1);
    }
    expect(backs).toEqual([null, 3, null, 2, null, 1, null, 0]);
    same(f, first);
    // 벽에서 떨어진 것은 45도의 배수로 맞춘다
    expect(spun(frame([300, 250]), ROOM)).toMatchObject({ back: null, f: { c: [300, 250] } });
    expect(spun(frame([300, 250], 80, 40, 0.3), ROOM).f.a).toBeCloseTo(Math.PI / 4);
    expect(spun(frame([300, 250], 80, 40, Math.PI / 4), ROOM).f.a).toBeCloseTo(Math.PI / 2);
  });
  it('뒤집어도 등은 벽에 그대로 있다', () => {
    for (const back of [0, 1, 2, 3] as Side[]) {
      const { f } = seatSym(frame([0, 0]), [300, 125], back, ROOM, [], 14);
      const to = flipped(f, ROOM);
      expect(to.flip).toBe(true);
      expect(box(to)).toEqual(box(f));
      expect(leans(to, ROOM)?.side).toBe(back);
      same(flipped(to, ROOM), f);
    }
  });
  it('손잡이는 45도마다, 그리고 비스듬한 벽과 나란한 데서만 멈춘다', () => {
    for (const [a, to] of [[0.3, 0], [0.5, 45], [1.4, 90], [-2.5, -135], [3.1, 180]]) expect(Math.abs(Math.sin((turned(frame([0, 0]), a, []).a - (to * Math.PI) / 180) / 2))).toBeLessThan(1e-6);
    const slope = wallsIn([wall('s', [0, 0, 300, 60])], 0, 0);
    expect(turned(frame([150, 60]), 0.17, slope).a).toBeCloseTo(Math.atan2(60, 300));
    // 멀리 있는 벽은 따르지 않는다
    expect(turned(frame([150, 400]), 0.17, slope).a).toBeCloseTo(0);
  });
  it('모서리를 끌면 맞은편이 그대로 있고, 벽에 붙은 것은 벽에서 떨어지지 않는다', () => {
    const f = frame([100, 100], 80, 40);
    expect(box(sized(f, 2, [180, 140], null, false))).toEqual([60, 80, 180, 140]);
    expect(box(sized(f, 0, [20, 60], null, false))).toEqual([20, 60, 140, 120]);
    // 폭과 높이를 따로
    expect(box(sized(f, 2, [200, 110], null, true))).toEqual([60, 80, 200, 110]);
    const on = seatSym(frame([0, 0]), [300, 125], 0, ROOM, [], 14).f;
    for (const i of [0, 1, 2, 3]) {
      const c = corners(on)[i];
      const to = sized(on, i, [c[0] + (i === 0 || i === 3 ? -40 : 40), c[1]], 0, false);
      expect(box(to)[1]).toBe(101);
      expect(to.w).toBeGreaterThan(80);
      expect(to.w / to.h).toBeCloseTo(2);
    }
    expect(sized(f, 2, [-500, -500], null, false).w).toBeGreaterThanOrEqual(4);
    // 돌리고 뒤집은 것도 맞은편 모서리가 그대로다
    const g = frame([100, 100], 80, 40, 0.7, true);
    const c = corners(g);
    const far = corners(sized(g, 1, [c[1][0] + 20, c[1][1] - 20], null, false));
    expect(far.some((p) => c.some((q) => dist(p, q) < 0.01))).toBe(true);
  });
  it('여럿은 모인 모양 그대로 돌고 뒤집힌다', () => {
    const l = [frame([100, 100]), frame([180, 100])];
    const t = together(l, 'turn');
    expect(t.map((f) => f.c.map(Math.round))).toEqual([[112, 72], [168, 128]]);
    expect(t[0].a).toBeCloseTo(Math.PI / 4);
    let all: Frame[] = l;
    for (let i = 0; i < 8; i++) all = together(all, 'turn');
    l.forEach((f, i) => same(all[i], f));
    const twice = together(together(l, 'flip'), 'flip');
    l.forEach((f, i) => same(twice[i], f));
    expect(together(l, 'flip').map((f) => f.c.map(Math.round))).toEqual([[180, 100], [100, 100]]);
  });
  it('줄지어 놓으면 맞붙는다', () => {
    const f = frame([100, 100]);
    expect(rowOf(f, [170, 5])).toMatchObject({ cols: 3, rows: 1, list: [{ c: [180, 100] }, { c: [260, 100] }] });
    expect(rowOf(f, [-85, 0]).list[0].c).toEqual([20, 100]);
    expect(rowOf(f, [160, 80])).toMatchObject({ cols: 3, rows: 3 });
    expect(rowOf(f, [160, 80]).list).toHaveLength(8);
    expect(rowOf(f, [30, 5]).list).toHaveLength(0);
    // 기울어진 블록은 그 기울기를 따라간다
    const s = rowOf(frame([0, 0], 80, 40, Math.PI / 2), [0, 80]).list[0];
    expect(s.c.map((n) => +n.toFixed(3))).toEqual([0, 80]);
    expect(rowOf(f, [1e6, 1e6]).list.length).toBeLessThanOrEqual(300);
  });
  it('늘어놓은 것은 바로 앞의 것을 거울에 비춘 모습이고, 끌 수 있다', () => {
    const f = frame([100, 100]);
    expect(rowOf(f, [170, 0]).list.map((q) => q.flip)).toEqual([true, false]);
    expect(rowOf(f, [170, 0], false).list.map((q) => q.flip)).toEqual([false, false]);
    // 맞닿은 변의 모서리가 서로 만난다
    const near = (a: Frame, b: Frame) => { const [p, q] = [corners(a), corners(b)]; return p.filter((x) => q.some((y) => dist(x, y) < 0.01)).length; };
    const down = rowOf(f, [0, 45]).list[0];
    expect(near(f, down)).toBe(2);
    // 책상의 앞변(위 모서리들)은 아래로 비치면 맨 아래로 간다
    expect(corners(down)[0]).toEqual([60, 160].map((n) => expect.closeTo(n, 3)));
    // 대각선의 것은 두 번 비춘 것이라 반 바퀴 돈 모습이다
    expect(rowOf(f, [80, 40]).list.map((q) => [q.flip, +Math.abs(q.a).toFixed(2)])).toEqual([[true, 0], [true, 3.14], [false, 3.14]]);
  });
  it('치수에 맞추면 벽에 붙은 채로 커지고, 맞붙은 줄은 맞붙은 채로 커진다', () => {
    // 긴 변 1800mm를 축척 15로 그리면 120이다
    const a = seatSym(frame([0, 0], 80, (80 * DESK.h) / DESK.w), [250, 125], 0, ROOM, [], 14).f;
    const l = [put('a', a), ...rowOf(a, [160, 0]).list.map((f, i) => put(`b${i}`, f))];
    const to = refit(l, 15, ROOM);
    expect(to.size).toBe(3);
    const b = ['a', 'b0', 'b1'].map((id) => box(to.get(id)!));
    expect(b.map((q) => q[1])).toEqual([101, 101, 101]);
    expect(b[0][2]).toBeCloseTo(b[1][0], 1);
    expect(b[1][2]).toBeCloseTo(b[2][0], 1);
    expect(b[0][2] - b[0][0]).toBeCloseTo(120, 1);
    // 하나만 골라도 맞붙은 것까지 바뀌고, 떨어져 있는 것은 그대로다
    const lone = put('lone', frame([300, 300], 80, (80 * DESK.h) / DESK.w));
    expect([...refit([...l, lone], 15, ROOM, new Set(['b0'])).keys()].sort()).toEqual(['a', 'b0', 'b1']);
    // 다시 하면 바뀌는 것이 없다
    expect(refit(l.map((o) => ({ ...o, s: resit(o.s, to.get(o.s.id)!) })), 15, ROOM).size).toBe(0);
    // 실제 크기를 모르거나 기둥처럼 마음대로 늘리는 것은 두고 간다
    expect(refit([put('u', frame([300, 250]), { ...DESK, mm: undefined, u: 40 }), put('p', frame([300, 250]), BASE[0])], 15, ROOM).size).toBe(0);
  });
  it('적은 치수가 없으면 어림한 크기로, 있으면 거기에 맞춰 놓는다', () => {
    expect(sizeOf(DESK, null)[0]).toBeCloseTo(88, 0);
    expect(sizeOf(DESK, 15)[0]).toBeCloseTo(120);
    expect(sizeOf({ ...DESK, mm: undefined, u: 33 }, 15)[0]).toBeCloseTo(33);
  });
});

describe('파티션', () => {
  /** 위와 왼쪽에 66 mm 파티션이 ㄱ자로 붙은 책상 */
  const CUBE: SymItem = { id: 'cad:cube', n: '파티션 책상', k: 'desk', at: 1, mm: 1800, ...artOf([[0, 0, 1200, 0, 1200, 1800, 0, 1800, 0, 0], [66, 1800, 66, 66, 1200, 66], [300, 300, 900, 300, 900, 900, 300, 900, 300, 300]])!.art };
  // 60 mm는 소파의 팔걸이처럼 다른 것일 때가 많다
  const SCREEN: SymItem = { id: 'std:screen', n: '파티션', k: 'desk', at: 0, mm: 1000, ...artOf([[0, 0, 1000, 0, 1000, 66, 0, 66, 0, 0]])!.art };
  // 종이 1이 10 mm다
  const cube = (c: V, a = 0, flip = false) => frameOf(symStroke(symOf(CUBE), frame(c, 120, 180, a, flip)));
  const screen = (c: V, a = 0) => frameOf(symStroke(symOf(SCREEN), frame(c, 100, 6.6, a)));
  it('변을 따라 붙은 66 mm 두 줄을 파티션으로 안다', () => {
    const [up, right, down, left] = lapOf(CUBE)!;
    expect([up * 1800, left * 1200].map(Math.round)).toEqual([66, 66]);
    expect([right, down]).toEqual([0, 0]);
    expect(lapOf(SCREEN)).toEqual([1, 0, 1, 0].map((n) => expect.closeTo(n, 1)));
    // 실제 크기를 모르거나 두 줄 사이가 다르면 아니다
    expect(lapOf({ ...CUBE, mm: undefined })).toBeUndefined();
    expect(lapOf({ ...CUBE, mm: 3000 })).toBeUndefined();
    expect(lapOf(DESK)).toBeUndefined();
    for (const s of BASE.filter((q) => !q.id.startsWith('std:part') && !q.id.includes('cube'))) expect(lapOf(s), s.n).toBeUndefined();
  });
  it('늘어놓으면 맞닿은 파티션끼리 겹치고, 파티션이 없는 변은 맞댄다', () => {
    const f = cube([100, 200]);
    // 위로: 파티션이 겹쳐 1800 + 1800 - 66
    expect(box(rowOf(f, [0, -100]).list[0])).toEqual([40, -63.4, 160, 116.6]);
    // 그다음 것은 파티션이 없는 변끼리 맞댄다
    expect(rowOf(f, [0, -400]).list.map((q) => +q.c[1].toFixed(1))).toEqual([26.6, -153.4]);
    expect(rowOf(f, [0, 200]).list[0].c[1]).toBeCloseTo(380);
    expect(rowOf(f, [-100, 0]).list[0].c[0]).toBeCloseTo(-13.4);
    // 뒤집지 않으면 파티션이 마주 보지 않아 겹치지 않는다
    expect(rowOf(f, [0, -100], false).list[0].c[1]).toBeCloseTo(20);
    // 파티션만 늘어놓을 때는 포개지지 않는다
    expect(rowOf(screen([0, 0]), [0, 7]).list[0].c[1]).toBeCloseTo(6.6);
  });
  it('옮기거나 새로 놓을 때도 파티션끼리 겹쳐 붙는다', () => {
    const f = cube([100, 200]);
    // 위에서 반 바퀴 돌려 마주 놓는다
    const over = besideSym({ ...cube([0, 0]), a: Math.PI, flip: true, c: [101, 24] }, [f], 8)!;
    expect(over.c.map((n) => +n.toFixed(1))).toEqual([100, 26.6]);
    // 파티션이 없는 변에는 맞댄다
    expect(besideSym({ ...cube([0, 0]), c: [222, 200] }, [f], 8)!.c[0]).toBeCloseTo(220);
    // 따로 놓는 파티션은 가까운 쪽으로 겹치거나 맞댄다
    expect(besideSym(screen([90, 107]), [f], 8)!.c[1]).toBeCloseTo(106.7);
    expect(besideSym(screen([90, 113]), [f], 8)!.c[1]).toBeCloseTo(113.3);
  });
  it('벽을 따라 놓을 때도 옆 책상의 파티션과 겹친다', () => {
    const at = (p: V, flip: boolean, others: Frame[]) => seatSym({ ...cube([0, 0]), flip }, p, 2, wallsIn([wall('w', [0, 0, 900, 0])], 0, 0), others, 10).f;
    // 등을 아래(파티션이 없는 변)로 대면 왼쪽의 파티션은 오른쪽으로 간다
    const first = at([300, 91], false, []);
    const next = at([410, 91], true, [first]);
    expect(Math.abs(next.c[0] - first.c[0])).toBeCloseTo(113.4);
  });
});

describe('도면의 블록', () => {
  it('쓸 만한 블록만 실제 크기와 함께 가져온다', async () => {
    const b = readFileSync(new URL('./fixtures/blocks.dxf', import.meta.url));
    const l = await readBlocks(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer, 'dxf', roughMeasure);
    const by = new Map(l.map((x) => [x.item.n, x]));
    // 빈 것, 이름 없는 것, 붙여 넣은 것, 점처럼 작은 것은 뺀다
    expect([...by.keys()].sort()).toEqual(['DOR_시험', 'TEST_CABINET', '뜻없는이름', '시험 의자', '시험 책상', '시험 회의 테이블', '안 쓰는 책장', '인치 소파'].sort());
    // 이름 없는 블록 안에 든 것까지 센다
    expect(by.get('시험 책상')).toMatchObject({ use: 4, on: true, item: { k: 'desk', mm: 1800, w: SIZE, b: '시험 책상' } });
    expect(by.get('시험 의자')).toMatchObject({ use: 4, on: true, item: { k: 'seat' } });
    expect(by.get('안 쓰는 책장')).toMatchObject({ use: 0, on: false, item: { k: 'store' } });
    expect(by.get('DOR_시험')!.on).toBe(false);
    expect(by.get('뜻없는이름')).toMatchObject({ on: false, item: { k: 'etc' } });
    // 인치로 그려 25.4배로 놓은 것도 mm로 안다
    expect(by.get('인치 소파')!.item.mm).toBeCloseTo(1524);
    // 기준점이 어디에 있었는지 적어 둔다. 모양의 왼쪽 아래다.
    const c = by.get('TEST_CABINET')!.item;
    expect([c.w, c.h, c.o]).toEqual([4000, 2000, [0, 2000]]);
    expect(l[0].use).toBeGreaterThanOrEqual(l[l.length - 1].use);
    // 책상의 등은 의자 반대쪽이다
    expect(backOf(by.get('시험 책상')!.item)).toBe(0);
  });
});

describe('블록 서랍', () => {
  const item = (id: string, at: number, n = id): SymItem => ({ ...DESK, id, n, at });
  it('블록마다 나중에 고친 것이 남고, 어느 쪽에서 합쳐도 같다', () => {
    const a: SymSave[] = [item('1', 10), item('2', 10), { id: '3', at: 30, gone: true }];
    const b: SymSave[] = [item('1', 20, '새 이름'), { id: '2', at: 15, gone: true }, item('3', 20), item('4', 5)];
    const m = mergeSymbols(a, b);
    expect(sameSymbols(m, mergeSymbols(b, a))).toBe(true);
    expect(m).toEqual(mergeSymbols(b, a));
    expect(shelf(m).filter((s) => s.at).map((s) => s.n)).toEqual(['새 이름', '4']);
    // 시각이 같아도 같은 것을 고른다
    expect(mergeSymbols([item('1', 5, 'ㄱ')], [item('1', 5, 'ㄴ')])).toEqual(mergeSymbols([item('1', 5, 'ㄴ')], [item('1', 5, 'ㄱ')]));
  });
  it('기본 블록도 고치거나 빼고 되살릴 수 있다', () => {
    const id = BASE[0].id;
    expect(shelf([])).toHaveLength(BASE.length);
    expect(shelf([{ id, at: 1, gone: true }])).toHaveLength(BASE.length - 1);
    expect(lostBase([{ id, at: 1, gone: true }]).map((s) => s.id)).toEqual([id]);
    const mine = shelf([{ ...BASE[0], n: '내 기둥', at: 2 }]);
    expect(mine.filter((s) => s.id === id).map((s) => s.n)).toEqual(['내 기둥']);
  });
});
