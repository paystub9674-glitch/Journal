import { describe, expect, it } from 'vitest';
import { DIM_KINDS, DIM_STYLE, dimEnds, dimParts, dimStroke, redim, restack, sameSpan, upright, type DimStyle } from '../src/sheet/dims';
import { dimsOf, fieldOf, fixDims, hitDim, type Draft } from '../src/sheet/field';
import { boxOf, erase, inkBounds, inkOn, newPaper, pageBox, place, roomOf, trails, type InkDoc, type Stroke } from '../src/sheet/ink';
import { Pad, type PadInfo } from '../src/sheet/pad';
import { recognize, type Geo } from '../src/sheet/shapes';
import { catchWall, cover, join, joints, linked, nextWall, openSide, partsOf, wallsIn, type V } from '../src/sheet/walls';

const H = 1123;
const wall = (id: string, p: number[], closed = false): Stroke => ({
  id, t: 'pen', c: '#000000', w: 2.5, at: 0, ms: 0, p: p.flatMap((n, i) => (i % 2 ? [n, 0.5] : [n])),
  g: p.length === 4 && !closed ? { k: 'line', p: p as [number, number, number, number] } : { k: 'poly', p, closed }
});
const ROOM = wall('room', [100, 100, 500, 100, 500, 400, 100, 400], true);
const PART = wall('part', [300, 100, 300, 400]);
const dim = (a: V, b: V, v: number, o: number, id: string, m?: 1) => dimStroke(...upright(a, b), { v, k: 'tick', o, ...(m ? { m } : {}) }, 16, { id });

describe('방 모양 읽기', () => {
  /** 사람이 그린 것처럼 떨리고 조금 덜 닫힌 선 */
  const hand = (c: V[], seed: number) => {
    let r = seed;
    const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
    const all = [...c, [c[0][0] + 5 * rnd(), c[0][1] + 5 * rnd()] as V];
    const out: number[][] = [];
    let [dx, dy] = [0, 0];
    for (let i = 1; i < all.length; i++) {
      const n = Math.max(4, Math.round(Math.hypot(all[i][0] - all[i - 1][0], all[i][1] - all[i - 1][1]) / 4));
      const [ex, ey] = [rnd() * 3, rnd() * 3];
      for (let k = 0; k < n; k++) {
        dx = dx * 0.85 + rnd() * 0.5;
        dy = dy * 0.85 + rnd() * 0.5;
        out.push([all[i - 1][0] + ((all[i][0] + ex - all[i - 1][0]) * k) / n + dx, all[i - 1][1] + ((all[i][1] + ey - all[i - 1][1]) * k) / n + dy]);
      }
    }
    return out;
  };
  const square = (g: Geo) => g.p.every((_, i) => i % 2 || Math.abs(g.p[i] - g.p[(i + 2) % g.p.length]) < 1e-6 || Math.abs(g.p[i + 1] - g.p[(i + 3) % g.p.length]) < 1e-6);
  const rooms: [string, V[]][] = [
    ['폭의 열 배인 복도', [[50, 50], [650, 50], [650, 110], [50, 110]]],
    ['폭의 열다섯 배인 복도', [[50, 50], [800, 50], [800, 100], [50, 100]]],
    ['세로 복도', [[50, 50], [100, 50], [100, 650], [50, 650]]],
    ['ㄱ자 방', [[100, 100], [500, 100], [500, 300], [300, 300], [300, 500], [100, 500]]],
    ['작은 단이 있는 방', [[100, 100], [400, 100], [400, 320], [360, 320], [360, 365], [100, 365]]],
    ['단이 여럿인 방', [[100, 100], [600, 100], [600, 160], [680, 160], [680, 450], [400, 450], [400, 520], [100, 520]]]
  ];
  for (const [name, c] of rooms) it(`${name}은 모서리 수대로 직각으로 읽는다`, () => {
    for (let s = 1; s <= 25; s++) {
      const g = recognize(hand(c, s * 7919), 8)!;
      expect(g?.k).toBe('poly');
      expect(g.p).toHaveLength(c.length * 2);
      expect(square(g)).toBe(true);
    }
  });
  it('같은 줄을 두 번 그은 것이나 납작한 눈 모양은 복도로 보지 않는다', () => {
    const twice = [...Array.from({ length: 60 }, (_, i) => [50 + i * 10, 100 + Math.sin(i) * 0.8]), ...Array.from({ length: 60 }, (_, i) => [640 - i * 10, 101 + Math.cos(i) * 0.8])];
    const eye = Array.from({ length: 80 }, (_, i) => [300 + 250 * Math.cos((i * Math.PI) / 40), 100 + 18 * Math.sin((i * Math.PI) / 40)]);
    for (const p of [twice, eye]) {
      const g = recognize(p, 8);
      expect(g?.k === 'poly' && g.closed && g.p.length === 8).toBe(false);
    }
  });
});

describe('벽', () => {
  const walls = wallsIn([ROOM, PART], 0);
  it('닫힌 방은 벽 넷이고, 치수와 형광펜은 벽이 아니다', () => {
    expect(wallsIn([ROOM], 0)).toHaveLength(4);
    expect(wallsIn([dim([0, 0], [10, 0], 5, 0, 'd'), { ...PART, t: 'mark' }], 0)).toHaveLength(0);
  });
  it('칸막이가 닿은 데마다 나뉜다', () => {
    expect(joints(walls[0], walls)).toEqual([0.5]);
    expect(partsOf(walls[0], walls)).toEqual([{ a: [100, 100], b: [300, 100] }, { a: [300, 100], b: [500, 100] }]);
    expect(partsOf(walls[1], walls)).toHaveLength(1);
  });
  it('맞닿은 벽은 이어진 것으로 본다', () => {
    const far = wallsIn([ROOM, PART, wall('far', [700, 0, 700, 100])], 0);
    expect(linked('part', far)).toEqual(['part', 'room']);
    // 쪽 경계 아래에 그린 것도 이어진다
    expect(linked('a', [...wallsIn([wall('a', [10, 1000, 10, H + 50])], 0), ...wallsIn([wall('b', [10, 50, 90, 50])], 1, H)])).toEqual(['a', 'b']);
  });
  it('다음 벽은 한 바퀴 돌고 이어진 벽으로 넘어간다', () => {
    const done = new Set<string>();
    let w = walls[0];
    const order = [];
    for (;;) {
      done.add(w.id + w.i);
      const n = nextWall(w, walls, (x) => done.has(x.id + x.i));
      if (!n) break;
      order.push(n.id + n.i);
      w = n;
    }
    expect(order).toEqual(['room1', 'room2', 'room3', 'part0']);
  });
  it('치수를 놓을 쪽은 방의 바깥이다', () => {
    expect(openSide([100, 100], [500, 100], [0, -1], walls)).toBe(1);
    expect(openSide([100, 400], [500, 400], [0, -1], walls)).toBe(-1);
    // 칸막이 양쪽이 모두 방이면 넓은 쪽
    const two = wallsIn([ROOM, wall('p', [200, 100, 200, 400])], 0);
    expect(openSide([200, 400], [200, 100], [-1, 0], two)).toBe(-1);
  });
  it('벽에 덮인 비율', () => {
    expect(cover([100, 100], [500, 100], walls)).toBeCloseTo(1);
    expect(cover([100, 100], [900, 100], walls)).toBeCloseTo(0.5);
    expect(cover([100, 150], [500, 150], walls)).toBe(0);
  });
});

describe('벽 붙이기', () => {
  const walls = wallsIn([ROOM], 0);
  const line = (...p: number[]): Geo => ({ k: 'line', p: p as [number, number, number, number] });
  it('못 미치거나 넘은 끝은 벽에 붙고 기울지 않는다', () => {
    expect(join(line(300, 109, 300, 407), walls, 15).g.p).toEqual([300, 100, 300, 400]);
    expect(join(line(112, 250, 491, 250), walls, 15).g.p).toEqual([100, 250, 500, 250]);
  });
  it('모서리가 먼저다. 가로세로인 선은 모서리에 높이를 맞춘다', () => {
    const { g, marks } = join(line(508, 107, 700, 107), walls, 15);
    expect(g.p).toEqual([500, 100, 700, 100]);
    expect(marks).toHaveLength(1);
  });
  it('비스듬한 선은 닿은 끝만 옮긴다', () => {
    const { g } = join(line(500, 392, 650, 480), walls, 15);
    expect(g.p).toEqual([500, 400, 650, 480]);
  });
  it('멀리 있는 벽에는 붙지 않는다', () => {
    expect(join(line(300, 150, 300, 350), walls, 15)).toEqual({ g: line(300, 150, 300, 350), marks: [] });
  });
  it('옆방은 벽을 함께 쓴다', () => {
    const next: Geo = { k: 'poly', p: [508, 104, 700, 104, 700, 300, 508, 300], closed: true };
    expect(join(next, walls, 15).g.p).toEqual([500, 100, 700, 100, 700, 300, 500, 300]);
  });
  it('치수를 잴 점은 모서리, 칸막이가 닿은 곳, 벽의 순서로 붙는다', () => {
    const all = wallsIn([ROOM, PART], 0);
    expect(catchWall([106, 95], all, 13)).toEqual({ at: [100, 100], k: 'end' });
    expect(catchWall([305, 108], all, 13)).toEqual({ at: [300, 100], k: 'end' });
    expect(catchWall([210, 108], all, 13)).toEqual({ at: [210, 100], k: 'near' });
    expect(catchWall([204, 392], all, 13, [200, 100])).toEqual({ at: [200, 400], k: 'perp' });
    expect(catchWall([700, 700], all, 13).k).toBe(null);
  });
});

describe('치수선', () => {
  it('옛 앱도 읽는 선과 숫자로 적는다', () => {
    const d = dim([500, 100], [100, 100], 3600, 28, 'd');
    expect(d.g).toEqual({ k: 'poly', p: [100, 72, 500, 72], closed: false });
    expect(d.n).toHaveLength(1);
    expect(d.n![0]).toMatchObject({ s: '3,600', x: 300, a: 0 });
    expect(dimEnds(d)).toMatchObject({ a: [100, 100], b: [500, 100] });
  });
  it('세로 치수의 숫자는 왼쪽에 아래에서 위로 적는다', () => {
    const d = dim([100, 100], [100, 400], 3000, 28, 'd');
    expect(d.g!.p).toEqual([72, 400, 72, 100]);
    expect(d.n![0].x).toBeLessThan(72);
    expect(d.n![0].a).toBeCloseTo(-Math.PI / 2);
  });
  it('옛 앱이 선과 숫자만 옮겨도 잰 자리가 어긋나지 않는다', () => {
    const d = dim([100, 100], [500, 100], 3600, 28, 'd');
    const old: Stroke = { ...d, g: { ...d.g!, p: d.g!.p.map((n) => n + 50) } as Geo };
    expect(dimEnds(old)).toMatchObject({ a: [150, 150], b: [550, 150] });
  });
  it('여섯 모양이 모두 치수선과 끝 표시를 가진다', () => {
    for (const [k] of DIM_KINDS) {
      const { lines, solids } = dimParts(dimStroke([100, 100], [500, 100], { v: 3600, k, o: 28 }, 16));
      expect(lines.length + solids.length).toBeGreaterThanOrEqual(3);
      expect(solids.length).toBe(k === 'arrow' || k === 'dot' ? 2 : 0);
      for (const [x, y] of [...lines, ...solids].flat()) expect(Number.isFinite(x + y)).toBe(true);
    }
    // 숫자가 가운데 들어갈 수 없이 짧으면 위에 적는다
    expect(dimStroke([0, 100], [30, 100], { v: 900, k: 'mid', o: 28 }, 16).n![0].y).toBeLessThan(72);
    expect(dimStroke([0, 100], [300, 100], { v: 900, k: 'mid', o: 28 }, 16).n![0].y).toBe(72);
  });
  it('크기를 바꿔도 글자와 벽까지의 거리는 그대로다', () => {
    const d = place(dim([100, 100], [500, 100], 3600, 28, 'd'), 2, 10, 20);
    expect(d.id).toBe('d');
    expect(d.g!.p).toEqual([210, 192, 1010, 192]);
    expect(d.n![0].h).toBe(16);
    expect(d.d!.v).toBe(3600);
  });
  it('나란한 것은 한 줄, 덮는 것은 바깥 줄이다. 손으로 옮긴 것은 그대로 둔다', () => {
    const list = [dim([100, 100], [500, 100], 4000, 28, 'all'), dim([100, 100], [300, 100], 2000, 28, 'l'), dim([300, 100], [500, 100], 2000, 28, 'r'), dim([100, 100], [500, 100], 4000, 200, 'far', 1), dim([100, 400], [500, 400], 4000, -28, 'low')];
    const m = restack(list);
    expect([...m.keys()]).toEqual(['all']);
    expect(m.get('all')!.d!.o).toBeGreaterThan(28 + 16);
    // 다시 해도 바뀌지 않는다
    expect(restack(list.map((s) => m.get(s.id) ?? s)).size).toBe(0);
  });
  it('짚으면 선과 숫자 어디로도 찾는다', () => {
    const { dims } = fieldOf({ 0: [ROOM, dim([100, 100], [500, 100], 3600, 28, 'd')] }, H);
    expect(hitDim(dims, [300, 60], 8)?.s.id).toBe('d');
    expect(hitDim(dims, [140, 74], 8)?.s.id).toBe('d');
    expect(hitDim(dims, [140, 40], 8)).toBe(null);
  });
  it('지우개가 닿으면 통째로 지운다', () => {
    const d = dim([100, 100], [500, 100], 3600, 28, 'd');
    expect(erase([d], 200, 72, 5, false)).toHaveLength(0);
    expect(trails(d).length).toBeGreaterThan(2);
  });
  it('테두리는 숫자의 방향을 따른다', () => {
    const [x0, y0, x1, y1] = boxOf(dim([100, 100], [500, 100], 3600, 28, 'd'));
    expect(x0).toBeGreaterThan(90);
    expect(x1).toBeLessThan(510);
    expect(y0).toBeGreaterThan(40);
    expect(y1).toBeLessThan(110);
  });
});

describe('벽과 치수를 함께', () => {
  const d = dim([100, 100], [500, 100], 4000, 28, 'd');
  const p = dim([300, 400], [300, 100], 3000, 28, 'p');
  it('벽을 지우면 거기서 잰 치수도 사라진다', () => {
    const before = { 0: [ROOM, PART, d, p] };
    const out = fixDims(before, new Map([[0, [ROOM, d, p]]]), H);
    expect(out.get(0)!.map((s) => s.id)).toEqual(['room', 'd']);
  });
  it('벽에 문 자리를 내도 치수는 남는다', () => {
    const cut = erase([ROOM, PART, d, p], 200, 100, 20, false);
    const out = fixDims({ 0: [ROOM, PART, d, p] }, new Map([[0, cut]]), H).get(0)!;
    expect(out.filter((s) => s.d).map((s) => s.id)).toEqual(['d', 'p']);
  });
  it('벽 없이 두 점을 잰 치수는 벽을 지워도 남는다', () => {
    const free = dim([120, 250], [280, 250], 1500, 0, 'free');
    const out = fixDims({ 0: [ROOM, PART, free] }, new Map([[0, [free]]]), H);
    expect(out.get(0)).toEqual([free]);
  });
  it('다음 쪽에 있는 벽과 치수도 맞춘다', () => {
    const low = wall('low', [100, 1100, 500, 1100]);
    const over = place(dim([100, 1100], [500, 1100], 4000, -40, 'o'), 1, 0, -H);
    const out = fixDims({ 0: [low], 1: [over] }, new Map([[0, []]]), H);
    expect(out.get(1)).toEqual([]);
  });
  it('고른 벽의 치수만 따라간다', () => {
    const f = fieldOf({ 0: [ROOM, PART, d, p] }, H);
    expect(dimsOf(f, new Set(['part'])).map((x) => x.s.id)).toEqual(['p']);
    expect(dimsOf(f, new Set(['room'])).map((x) => x.s.id)).toEqual(['d']);
  });
});

describe('벽 일부 지우기', () => {
  it('닿은 데만 끊고 나머지는 반듯한 선으로 남는다', () => {
    const [a, b] = erase([PART], 300, 250, 20, false);
    expect(a.g!.k).toBe('line');
    expect(a.g!.p[3]).toBeLessThan(230);
    expect(b.g!.p[1]).toBeGreaterThan(270);
    expect([b.g!.p[2], b.g!.p[3]]).toEqual([300, 400]);
  });
  it('방에 문 자리를 내면 한 줄로 이어진 벽이 된다', () => {
    const out = erase([ROOM], 300, 100, 30, false);
    expect(out).toHaveLength(1);
    const g = out[0].g as Extract<Geo, { k: 'poly' }>;
    expect(g.closed).toBe(false);
    expect(g.p).toHaveLength(12);
    expect(g.p[1]).toBe(100);
    expect(g.p[g.p.length - 1]).toBe(100);
  });
  it('모서리에서 시작해도 셋으로 갈라지지 않는다', () => {
    expect(erase([ROOM], 100, 100, 20, false)).toHaveLength(1);
    expect(erase(erase([ROOM], 300, 100, 20, false), 300, 400, 20, false)).toHaveLength(2);
  });
});

describe('넓어지는 종이', () => {
  const paper = (list: Stroke[]): InkDoc => ({ ...newPaper(), pages: { 0: list } });
  it('A4 폭 안에서만 쓰면 그대로다', () => {
    expect(roomOf(newPaper())).toEqual([0, 0, 794]);
    expect(roomOf(paper([ROOM]))).toEqual([0, 0, 794]);
    expect(pageBox(paper([ROOM]), 0, 794, H)).toEqual([0, 0, 794, H]);
  });
  it('넘어간 쪽으로만 넉넉히 넓어진다', () => {
    const [x0, y0, x1] = roomOf(paper([ROOM, wall('r', [700, 100, 900, 100])]));
    expect([x0, y0]).toEqual([0, 0]);
    expect(x1).toBeGreaterThan(920);
    expect(roomOf(paper([wall('u', [100, -50, 100, 300])]))[1]).toBeLessThan(-60);
  });
  it('위로 넘긴 것도 첫 쪽의 그림에 들어간다', () => {
    const d = paper([wall('u', [100, -200, 300, -200])]);
    expect(inkBounds(d)![1]).toBeCloseTo(-201.25);
    expect(inkOn(d, 0, H)).toHaveLength(1);
    expect(inkOn(d, 1, H)).toHaveLength(0);
  });
});

describe('숫자판', () => {
  const desk = (list: Stroke[], style: DimStyle = DIM_STYLE) => {
    const pages: Record<number, readonly Stroke[]> = { 0: list };
    const seen: { info: PadInfo | null } = { info: null };
    const pad = new Pad({
      pages: () => pages, field: () => fieldOf(pages, H), high: () => H, style: () => style,
      commit: (d: Draft) => { for (const [i, l] of d) pages[i] = l; }, changed: (i) => { seen.info = i; }
    });
    const dims = () => pages[0].filter((s) => s.d);
    return { pad, seen, dims, type: (s: string) => [...s].forEach((c) => pad.key(c)) };
  };
  it('벽을 재며 연달아 적는다', () => {
    const { pad, seen, dims, type } = desk([ROOM]);
    expect(pad.tap([300, 108], 15)).toBe(true);
    expect(seen.info).toMatchObject({ text: '', has: false, whole: null, next: true });
    type('0056');
    pad.key('00');
    expect(seen.info!.text).toBe('5,600');
    expect(dims()).toHaveLength(0);
    pad.next();
    type('3000');
    pad.next();
    pad.next();
    pad.next();
    expect(pad.open).toBe(false);
    expect(dims().map((s) => s.d!.v)).toEqual([5600, 3000]);
    expect(dims().every((s) => sameSpan(s, [100, 100], [500, 100]) || sameSpan(s, [500, 100], [500, 400]))).toBe(true);
    // 바깥쪽에 놓인다
    expect(dims()[0].g!.p[1]).toBeLessThan(100);
    expect(dims()[1].g!.p[0]).toBeGreaterThan(500);
  });
  it('여섯 자리까지만 받고, 비우거나 0이면 적지 않는다', () => {
    const { pad, seen, dims, type } = desk([ROOM]);
    pad.tap([300, 100], 15);
    type('12345678');
    expect(seen.info!.text).toBe('123,456');
    for (let i = 0; i < 6; i++) pad.back();
    type('0');
    pad.close();
    expect(dims()).toHaveLength(0);
  });
  it('적은 값을 고치고 지운다. 비우고 닫으면 전의 값이 남는다', () => {
    const { pad, seen, dims, type } = desk([ROOM, dim([100, 100], [500, 100], 5600, 28, 'd')]);
    pad.tap([300, 58], 10);
    expect(seen.info).toMatchObject({ text: '5,600', has: true, typed: false });
    pad.back();
    expect(seen.info!.text).toBe('');
    pad.close();
    expect(dims()[0].d!.v).toBe(5600);
    pad.tap([300, 100], 10);
    type('5700');
    pad.close();
    expect(dims().map((s) => [s.id, s.d!.v, s.n![0].s])).toEqual([['d', 5700, '5,700']]);
    pad.tap([300, 100], 10);
    pad.drop();
    expect(dims()).toHaveLength(0);
  });
  it('칸막이 사이만 재면 다음 벽도 칸마다 넘어간다', () => {
    const { pad, seen, dims, type } = desk([ROOM, PART]);
    pad.tap([150, 100], 10);
    expect(seen.info!.whole).toBe(true);
    pad.setWhole(false);
    expect(seen.info!.whole).toBe(false);
    type('2000');
    pad.next();
    type('2100');
    pad.next();
    expect(dims().map((s) => s.d!.v)).toEqual([2000, 2100]);
    expect(pad.span).toMatchObject({ a: [500, 400], b: [500, 100] });
    pad.tap([150, 100], 10);
    pad.setWhole(true);
    type('4100');
    pad.close();
    const [l, r, all] = dims().map((s) => s.g!.p[1]);
    expect(l).toBe(r);
    expect(all).toBeLessThan(l);
  });
  it('두 점 사이를 재면 벽이면 바깥에, 허공이면 그 자리에 놓는다', () => {
    const { pad, dims, type } = desk([ROOM]);
    pad.between([300, 400], [100, 400]);
    type('2000');
    pad.between([100, 250], [500, 250]);
    type('4000');
    pad.close();
    expect(dims()[0].g!.p).toEqual([100, 428, 300, 428]);
    expect(dims()[1].g!.p).toEqual([100, 250, 500, 250]);
    expect(dims()[1].d!.o).toBe(0);
  });
  it('모양을 바꾸면 종이의 치수가 모두 바뀌고 줄 간격도 맞춘다', () => {
    const { pad, dims } = desk([ROOM, PART, dim([100, 100], [300, 100], 2000, 28, 'l'), dim([100, 100], [500, 100], 4000, 53.6, 'all')]);
    pad.restyle('dot', 22);
    expect(dims().every((s) => s.d!.k === 'dot' && s.n![0].h === 22)).toBe(true);
    expect(Math.abs(dims()[1].d!.o - dims()[0].d!.o)).toBeCloseTo(22 * 1.6);
  });
  it('손으로 옮긴 치수선은 값을 고쳐도 그 자리에 있다', () => {
    const far = redim(dim([100, 100], [500, 100], 5600, 28, 'd'), { o: 90, m: 1 });
    const { pad, dims, type } = desk([ROOM, far]);
    pad.tap([300, 100], 10);
    type('5700');
    pad.close();
    expect(dims()[0].d).toEqual({ v: 5700, k: 'tick', o: 90, m: 1 });
  });
});
