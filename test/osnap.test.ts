import { describe, expect, it } from 'vitest';
import { fieldOf } from '../src/sheet/field';
import type { Stroke } from '../src/sheet/ink';
import { guides, hold, roundsOf, snapTo, SNAPS, spotAt, spotsOf, TRACK, type Spot } from '../src/sheet/osnap';
import type { V } from '../src/sheet/walls';
import { desk, door, sym, wall } from './plan-dxf';

const H = 1e6;
const at = (l: Stroke[]) => { const pages = { 0: l }; const f = fieldOf(pages, H); return { walls: f.walls, spots: spotsOf(f, roundsOf(pages, H)) }; };
const room = wall([[100, 100], [500, 100], [500, 400], [100, 400]], true);
const part = wall([[300, 100], [300, 250]]);
const x = (l: Stroke[], held: Spot[] = [], more = {}) => ({ ...at(l), held, snaps: SNAPS, track: TRACK, ...more });
const near = (n: V) => n.map((v) => +v.toFixed(2));

describe('OSNAP', () => {
  it('끝점, 중간점, 칸막이가 닿은 데, 중심을 찾는다', () => {
    const { spots } = at([room, part, door('swing', [130, 100], [220, 100]), sym(desk, [400, 300], 100, 50)]);
    const find = (p: V) => spotAt(p, 8, spots, SNAPS);
    expect(find([103, 97])).toMatchObject({ at: [100, 100], k: 'end' });
    expect(find([300, 104])).toMatchObject({ at: [300, 100], k: 'end' });
    expect(find([500, 252])).toMatchObject({ at: [500, 250], k: 'mid' });
    expect(find([222, 103])).toMatchObject({ at: [220, 100], k: 'end' });
    expect(find([175, 103])).toMatchObject({ at: [175, 100], k: 'mid' });
    expect(find([401, 302])).toMatchObject({ at: [400, 300], k: 'center' });
    expect(find([351, 274])).toMatchObject({ k: 'end' });
    expect(find([200, 300])).toBeNull();
    const l = [wall([[100, 100], [500, 100]]), wall([[250, 50], [250, 300]])];
    expect(spotAt([253, 98], 8, at(l).spots, SNAPS)).toMatchObject({ at: [250, 100], k: 'cross' });
  });
  it('둥근 선의 중심과 끝도 찾는다', () => {
    const arc = { ...wall([[0, 0], [1, 1]]), g: { k: 'arc' as const, p: [200, 200, 50, 0, Math.PI / 2] as [number, number, number, number, number] } };
    const { spots } = at([arc]);
    expect(spots.map((s) => [s.k, ...near(s.at)])).toEqual([['end', 250, 200], ['end', 200, 250], ['mid', 235.36, 235.36], ['center', 200, 200]]);
  });
  it('끈 것에는 달라붙지 않는다', () => {
    const { spots } = at([room]);
    expect(spotAt([300, 103], 8, spots, { ...SNAPS, mid: false })).toBeNull();
    expect(spotAt([100, 100], 8, spots, { ...SNAPS, on: false })).toBeNull();
    expect(snapTo([102, 103], 8, x([room], [], { snaps: { ...SNAPS, on: false } }))).toEqual({ at: [102, 103], k: null, rays: [] });
  });
  it('점이 없으면 벽 위에 붙는다', () => {
    expect(snapTo([200, 104], 8, x([room]))).toMatchObject({ at: [200, 100], k: 'near' });
    expect(snapTo([200, 250], 8, x([room]))).toMatchObject({ at: [200, 250], k: null });
  });
});

describe('Object Snap Tracking', () => {
  const l = [wall([[100, 100], [300, 100]]), wall([[600, 200], [600, 500]])];
  const { spots } = at(l);
  const [a, b] = [spotAt([300, 100], 5, spots, SNAPS)!, spotAt([600, 200], 5, spots, SNAPS)!];
  it('잡아 둔 끝점의 연장선과 가로세로 추적선 위에 놓인다', () => {
    expect(snapTo([450, 103], 8, x(l, [a]))).toEqual({ at: [450, 100], k: 'track', rays: [{ from: [300, 100], to: [450, 100] }] });
    expect(snapTo([304, 300], 8, x(l, [a]))).toMatchObject({ at: [300, 300], k: 'track' });
    expect(snapTo([450, 103], 8, x(l))).toMatchObject({ k: null });
    expect(snapTo([304, 300], 8, x(l, [a], { track: { on: false, all: false } }))).toMatchObject({ k: null });
    expect(snapTo([450, 103], 8, x(l, [a], { track: { on: false, all: false } }))).toMatchObject({ at: [450, 100], k: 'track' });
    expect(snapTo([450, 103], 8, x(l, [a], { track: { on: false, all: false }, snaps: { ...SNAPS, ext: false } }))).toMatchObject({ k: null });
  });
  it('두 추적선이나 추적선과 벽이 만나는 데가 먼저다', () => {
    const s = snapTo([596, 104], 8, x(l, [a, b]));
    expect(near(s.at)).toEqual([600, 100]);
    expect(s.k).toBe('cross');
    expect(s.rays).toHaveLength(2);
    const w = snapTo([597, 303], 8, x([...l, wall([[100, 300], [200, 300]])], [{ at: [200, 300], k: 'end', out: [[1, 0]] }]));
    expect(near(w.at)).toEqual([600, 300]);
    expect(w.k).toBe('cross');
  });
  it('45도로도 따라가게 할 수 있다', () => {
    expect(snapTo([402, 199], 8, x(l, [a]))).toMatchObject({ k: null });
    const s = snapTo([402, 199], 8, x(l, [a], { track: { on: true, all: true } }));
    expect(near(s.at)).toEqual([400.5, 200.5]);
  });
  it('머문 점은 넷까지 잡고, 다시 머물면 놓는다', () => {
    const p = (n: number): Spot => ({ at: [n, 0], k: 'end', out: [] });
    expect(hold([], p(1))).toEqual([p(1)]);
    expect(hold([p(1), p(2)], p(1))).toEqual([p(2)]);
    expect(hold([10, 20, 30, 40].map(p), p(50)).map((s) => s.at[0])).toEqual([20, 30, 40, 50]);
  });
});

describe('제도펜이 멈출 길이', () => {
  const l = [wall([[100, 100], [300, 100]])];
  it('펜 끝에 가까운 점과 나란해지면 멈춘다', () => {
    expect(guides([100, 300], [1, 0], [296, 104], 8, x(l))).toEqual([{ l: 200, from: [300, 100], k: 'end' }]);
    expect(guides([100, 300], [1, 0], [296, 300], 8, x(l))).toEqual([]);
  });
  it('잡아 둔 점과는 멀어도 나란히 멈춘다', () => {
    const held = [spotAt([300, 100], 5, at(l).spots, SNAPS)!];
    expect(guides([100, 300], [1, 0], [296, 300], 8, x(l, held))).toEqual([{ l: 200, from: [300, 100], k: 'end' }]);
    const u = [Math.SQRT1_2, Math.SQRT1_2] as V;
    expect(guides([100, 0], u, [0, 0], 8, x(l, held)).map((g) => +g.l.toFixed(1))).toEqual([141.4, 282.8]);
    expect(guides([100, 300], [1, 0], [296, 300], 8, x(l, held, { track: { on: false, all: false } }))).toEqual([]);
  });
});
