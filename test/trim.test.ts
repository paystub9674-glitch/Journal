import { describe, expect, it } from 'vitest';
import { dimEnds } from '../src/sheet/dims';
import { fieldOf } from '../src/sheet/field';
import type { Stroke } from '../src/sheet/ink';
import { crossings, fillet, reside, sweep, type CutOptions, type Tried } from '../src/sheet/trim';
import type { V } from '../src/sheet/walls';
import { desk, dim, door, sym, wall } from './plan-dxf';

const H = 1e6;
const QUICK: CutOptions = { edge: false, body: false };
const [A, B, C, D]: V[] = [[100, 100], [500, 100], [500, 400], [100, 400]];
const room = () => wall([A, B, C, D], true);
const list = (t: Tried | null) => { if (!t || 'why' in t) throw new Error(t ? t.why : '아무것도 짚지 못함'); return t.draft.get(0)! as Stroke[]; };
/** 벽들의 자리를 작은 점부터 적은 것 */
const sides = (l: readonly Stroke[]) => fieldOf({ 0: l }, H).walls.map((w) => [w.a, w.b].map((p) => p.map(Math.round)).sort((x, y) => x[0] - y[0] || x[1] - y[1]).join('~')).sort();
const values = (l: readonly Stroke[]) => l.filter((s) => s.d).map((s) => [s.d!.v, s.d!.by ?? 'typed']);
const trim = (l: Stroke[], ...p: V[]) => sweep('trim', { 0: l }, H, p, 5, QUICK);
const extend = (l: Stroke[], p: V, o = QUICK) => sweep('extend', { 0: l }, H, [p], 5, o);
const at = (l: Stroke[], p: V) => { const w = fieldOf({ 0: l }, H).walls.find((q) => Math.abs((q.b[0] - q.a[0]) * (p[1] - q.a[1]) - (q.b[1] - q.a[1]) * (p[0] - q.a[0])) < 1 && p[0] >= Math.min(q.a[0], q.b[0]) - 1 && p[0] <= Math.max(q.a[0], q.b[0]) + 1 && p[1] >= Math.min(q.a[1], q.b[1]) - 1 && p[1] <= Math.max(q.a[1], q.b[1]) + 1)!; return { w, p }; };
const corner = (l: Stroke[], p: V, q: V, r = 0, keep = false) => fillet({ 0: l }, H, at(l, p), at(l, q), r, keep);

describe('획의 한 변 바꾸기', () => {
  const s = room();
  const lines = (l: Stroke[]) => l.map((q) => [q.g!.p.join(','), (q.g as { closed?: boolean }).closed ?? false]);
  it('닫힌 방의 한 변을 지우거나 가운데를 자르면 이어진 한 줄로 남는다', () => {
    expect(lines(reside(s, 0, []))).toEqual([['500,100,500,400,100,400,100,100', false]]);
    expect(lines(reside(s, 1, [[B, [500, 200]], [[500, 300], C]]))).toEqual([['500,300,500,400,100,400,100,100,500,100,500,200', false]]);
    expect(reside(s, 3, [[[100, 300], A]])[0].g!.p.join()).toBe('100,300,100,100,500,100,500,400,100,400');
    expect(lines(reside(s, 0, [[A, B]]))).toEqual([['500,100,500,400,100,400,100,100', true]]);
  });
  it('이어지지 않는 변은 따로 떼어 낸다', () => {
    expect(lines(reside(s, 0, [[A, [700, 100]]]))).toEqual([['500,100,500,400,100,400,100,100,700,100', false]]);
    const o = wall([A, B, C]);
    expect(lines(reside(o, 1, [[[500, 200], C]]))).toEqual([['100,100,500,100', false], ['500,200,500,400', false]]);
    expect(lines(reside(o, 0, []))).toEqual([['500,100,500,400', false]]);
    expect(reside(wall([A, B]), 0, [])).toEqual([]);
  });
});

describe('Trim', () => {
  const part = () => wall([[250, 100], [250, 400]]);
  it('짚은 토막을 다른 벽과 만나는 데까지 지운다', () => {
    expect(sides(list(trim([room(), part()], [150, 101])))).toEqual(['100,100~100,400', '100,400~500,400', '250,100~250,400', '250,100~500,100', '500,100~500,400']);
  });
  it('여럿을 지나가면 모두 자르고, 만나는 벽이 없으면 그 변을 지운다', () => {
    expect(sides(list(trim([room(), part()], [150, 100], [150, 400])))).toHaveLength(5);
    expect(sides(list(trim([room(), wall([[600, 100], [600, 400]])], [600, 200])))).toHaveLength(4);
    expect(sides(list(trim([room()], [300, 100])))).toEqual(['100,100~100,400', '100,400~500,400', '500,100~500,400']);
    expect(trim([room()], [300, 200])).toBeNull();
  });
  it('엇갈린 두 벽은 튀어나온 쪽만 자른다', () => {
    const l = [wall([[100, 100], [400, 100]]), wall([[300, 50], [300, 300]])];
    expect(sides(list(trim(l, [350, 100])))).toEqual(['100,100~300,100', '300,50~300,300']);
    expect(sides(list(trim(l, [300, 70])))).toEqual(['100,100~400,100', '300,100~300,300']);
  });
  it('닿지 않는 경계도 늘여서 쓰거나, 블록의 둘레를 경계로 쓸 수 있다', () => {
    const l = [wall([[100, 100], [500, 100]]), wall([[300, 200], [300, 300]])];
    expect(sides(list(sweep('trim', { 0: l }, H, [[400, 100]], 5, { edge: true, body: false })))).toEqual(['100,100~300,100', '300,200~300,300']);
    const b = [wall([[100, 100], [500, 100]]), sym(desk, [300, 100], 140, 70)];
    expect(sides(list(sweep('trim', { 0: b }, H, [[300, 100]], 5, { edge: false, body: true })))).toEqual(['100,100~230,100', '370,100~500,100']);
  });
  it('적힌 치수는 남은 길이로 다시 재어 노랗게 적는다', () => {
    const d = dim(A, B, 4000);
    const l = list(trim([room(), part(), d, dim(B, C, 3000)], [150, 100]));
    expect(values(l)).toEqual([[2500, 'guess'], [3000, 'typed']]);
    expect(l.find((s) => s.d)!.id).toBe(d.id);
    // 가운데를 자르면 양쪽에 하나씩
    const two = list(trim([room(), part(), wall([[350, 100], [350, 400]]), d], [300, 100]));
    expect(values(two)).toEqual([[1500, 'guess'], [1500, 'guess']]);
    expect(two.filter((s) => s.d).map((s) => { const { a, b } = dimEnds(s); return [a[0], b[0]].map(Math.round); })).toEqual(expect.arrayContaining([[100, 250], [350, 500]]));
    // 아직 맞추지 않은 벽이면 적은 값을 비율대로 나눈다
    expect(values(list(trim([room(), part(), dim(A, B, 8000)], [150, 100])))).toEqual([[5000, 'guess']]);
  });
  it('잘린 벽에 있던 문도 없어진다', () => {
    const l = list(trim([room(), part(), door('swing', [130, 100], [220, 100]), door('swing', [300, 100], [390, 100])], [240, 100]));
    expect(l.filter((s) => s.o)).toHaveLength(1);
  });
});

describe('Extend', () => {
  const l = () => [wall([[100, 100], [300, 100]]), wall([[500, 50], [500, 400]]), dim([100, 100], [300, 100], 2000)];
  it('가까운 끝을 다음 벽까지 늘이고, 치수를 새로 잰다', () => {
    const now = list(extend(l(), [280, 100]));
    expect(sides(now)).toEqual(['100,100~500,100', '500,50~500,400']);
    expect(values(now)).toEqual([[4000, 'guess']]);
  });
  it('그쪽에 닿을 것이 없으면 까닭을 알린다', () => {
    expect(extend(l(), [120, 100])).toEqual({ why: '그쪽에 닿을 선이 없습니다' });
    const short = [wall([[100, 100], [300, 100]]), wall([[500, 200], [500, 400]])];
    expect(extend(short, [280, 100])).toHaveProperty('why');
    expect(sides(list(extend(short, [280, 100], { edge: true, body: false })))).toContain('100,100~500,100');
  });
  it('이어 그린 방의 벽도 모서리 너머로 늘인다', () => {
    const now = list(extend([room(), wall([[700, 50], [700, 500]])], [480, 100]));
    expect(sides(now)).toEqual(['100,100~100,400', '100,100~700,100', '100,400~500,400', '500,100~500,400', '700,50~700,500']);
  });
});

describe('Fillet', () => {
  it('떨어진 두 벽을 모서리로 잇고, 넘친 쪽은 자른다', () => {
    const a = [wall([[100, 100], [300, 100]]), wall([[400, 200], [400, 400]])];
    expect(sides(list(corner(a, [250, 100], [400, 300])))).toEqual(['100,100~400,100', '400,100~400,400']);
    const b = [wall([[100, 100], [500, 100]]), wall([[400, 50], [400, 400]])];
    expect(sides(list(corner(b, [250, 100], [400, 300])))).toEqual(['100,100~400,100', '400,100~400,400']);
  });
  it('반지름을 주면 모서리가 둥글어진다', () => {
    const l = list(corner([room(), dim(A, B, 4000)], [300, 100], [500, 250], 50));
    expect(sides(l)).toEqual(['100,100~100,400', '100,100~450,100', '100,400~500,400', '500,150~500,400']);
    const g = l.find((s) => s.g!.k === 'arc')!;
    const [cx, cy, r, from, to] = g.g!.p as number[];
    expect([cx, cy, r]).toEqual([450, 150, 50]);
    expect([from, to].map((n) => +(n / Math.PI).toFixed(3))).toEqual([-0.5, 0]);
    expect(values(l)).toEqual([[3500, 'guess']]);
    expect(list(corner([room()], [300, 100], [500, 250], 50, true)).filter((s) => s.g!.k === 'poly' && (s.g as { closed: boolean }).closed)).toHaveLength(1);
  });
  it('네 벽을 차례로 이으면 닫힌 방이 된다', () => {
    let l: Stroke[] = [wall([[110, 100], [480, 100], [500, 380]].slice(0, 2) as V[]), wall([[500, 120], [500, 380]]), wall([[490, 400], [120, 400]]), wall([[100, 390], [100, 110]])];
    l = list(corner(l, [300, 100], [500, 250]));
    l = list(corner(l, [500, 250], [300, 400]));
    l = list(corner(l, [300, 400], [100, 250]));
    l = list(corner(l, [100, 250], [300, 100]));
    expect(sides(l)).toEqual(['100,100~100,400', '100,100~500,100', '100,400~500,400', '500,100~500,400']);
  });
  it('할 수 없는 것은 까닭을 알린다', () => {
    expect(corner([room()], [300, 100], [300, 400])).toEqual({ why: '나란한 선은 모서리로 이을 수 없습니다' });
    expect(corner([room()], [300, 100], [500, 250])).toEqual({ why: '이미 모서리로 이어져 있습니다' });
    expect(corner([room()], [300, 100], [500, 250], 900)).toHaveProperty('why');
    expect(corner([room()], [300, 100], [200, 100])).toHaveProperty('why');
  });
});

it('펜으로 그은 길이 벽을 건넌 자리', () => {
  const { walls } = fieldOf({ 0: [room(), wall([[250, 100], [250, 400]])] }, H);
  expect(crossings([50, 200], [600, 200], walls).map((p) => p.map(Math.round))).toEqual([[100, 200], [250, 200], [500, 200]]);
});
