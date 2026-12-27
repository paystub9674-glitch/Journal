import { describe, expect, it } from 'vitest';
import { Dxf, mtextOf, nameOf } from '../src/sheet/dxf';
import { onSheet, symStroke, type Frame } from '../src/sheet/symbols';
import { checkCad, settle, toDxf, wallLines } from '../src/sheet/todxf';
import { dist, type V } from '../src/sheet/walls';
import { anyPlan, desk, dim, docOf, door, fridge, office, pen, pot, sym, wall } from './plan-dxf';

type Tag = [number, string];
interface Ent { type: string; tags: Tag[]; in: string }
/** DXF를 읽어 살핀다. AutoCAD가 파일을 버리거나 고치겠다고 묻는 것들을 찾는다. */
function read(text: string) {
  const l = text.split('\r\n');
  expect(l.pop()).toBe('');
  expect(l.length % 2).toBe(0);
  const tags: Tag[] = Array.from({ length: l.length / 2 }, (_, i) => [+l[i * 2], l[i * 2 + 1]]);
  expect(tags[tags.length - 1]).toEqual([0, 'EOF']);
  for (const [c, v] of tags) {
    expect(Number.isInteger(c)).toBe(true);
    if (/NaN|Infinity|undefined|null|\[object/.test(v)) throw new Error(`잘못된 값 ${c} ${v}`);
  }
  const ents: Ent[] = [];
  let section = '';
  let block = '';
  tags.forEach(([c, v], i) => {
    if (c !== 0) return void ents[ents.length - 1]?.tags.push([c, v]);
    if (v === 'SECTION') section = tags[i + 1][1];
    if (v === 'BLOCK') block = tags.slice(i).find(([k]) => k === 2)![1];
    ents.push({ type: v, tags: [], in: section === 'BLOCKS' ? block : section });
  });
  const get = (e: Ent, c: number) => e.tags.find(([k]) => k === c)?.[1];
  const named = (t: string) => ents.filter((e) => e.type === t && e.in === 'TABLES').map((e) => get(e, 2)!);
  const [layers, styles, dims, lines, records, blocks] = [named('LAYER'), named('STYLE'), named('DIMSTYLE'), named('LTYPE'), named('BLOCK_RECORD'), ents.filter((e) => e.type === 'BLOCK').map((e) => get(e, 2)!)];
  for (const list of [layers, styles, dims, lines, records, blocks]) {
    expect(new Set(list.map((n) => n.toLowerCase())).size).toBe(list.length);
    for (const n of list) expect(n).toMatch(/^[^<>/\\":;?*|,=`]+$|^\*(Model_Space|Paper_Space|D\d+|Active)$/);
  }
  expect([...records].sort()).toEqual([...blocks].sort());
  const ids = ents.filter((e) => e.in !== 'HEADER').flatMap((e) => (e.type === 'DIMSTYLE' ? get(e, 105) : get(e, 5)) ?? []);
  expect(new Set(ids).size).toBe(ids.length);
  const seed = tags[tags.findIndex(([c, v]) => c === 9 && v === '$HANDSEED') + 1][1];
  expect(Math.max(...ids.map((h) => parseInt(h, 16)))).toBeLessThan(parseInt(seed, 16));
  for (const e of ents) {
    if (e.in === 'HEADER' || e.type === 'CLASS') continue;
    const owner = get(e, 330);
    if (owner && owner !== '0' && !ids.includes(owner)) throw new Error(`${e.type}의 임자 ${owner}가 없음`);
    if (get(e, 8) !== undefined && !layers.includes(get(e, 8)!)) throw new Error(`레이어 ${get(e, 8)}가 없음`);
    if (e.type === 'LAYER' && !lines.includes(get(e, 6)!)) throw new Error(`선 종류 ${get(e, 6)}가 없음`);
    if (e.type === 'MTEXT' && !styles.includes(get(e, 7)!)) throw new Error(`글자 스타일 ${get(e, 7)}가 없음`);
    if ((e.type === 'INSERT' || e.type === 'DIMENSION') && !blocks.includes(get(e, 2)!)) throw new Error(`블록 ${get(e, 2)}가 없음`);
    if (e.type === 'DIMENSION' && !dims.includes(get(e, 3)!)) throw new Error(`치수 스타일 ${get(e, 3)}가 없음`);
    if (e.type === 'LWPOLYLINE') expect(e.tags.filter(([c]) => c === 10)).toHaveLength(+get(e, 90)!);
    if (e.type === 'HATCH') expect(e.tags.filter(([c]) => c === 10)).toHaveLength(+get(e, 93)! + 1);
  }
  const model = ents.filter((e) => e.in === 'ENTITIES' && !['SECTION', 'ENDSEC'].includes(e.type));
  return {
    ents, model, get, blocks,
    of: (type: string, layer?: string) => model.filter((e) => e.type === type && (!layer || get(e, 8) === layer)),
    n: (e: Ent, c: number) => +get(e, c)!,
    head: (n: string) => tags[tags.findIndex(([c, v]) => c === 9 && v === n) + 1][1]
  };
}
const [A, B, C, D]: V[] = [[100, 100], [400, 100], [400, 320], [100, 320]];
const room = () => [wall([A, B, C, D], true), dim(A, B, 3600), dim(B, C, 4200)];

describe('DXF 쓰기', () => {
  it('이름에 쓰지 못하는 글자와 여러 줄 글의 표시를 바꾼다', () => {
    expect([nameOf('a/b:c*d|e'), nameOf('  '), nameOf('책상 1400×700')]).toEqual(['a_b_c_d_e', '이름없음', '책상 1400×700']);
    expect(mtextOf('천장 {누수}\n10\\3 ^2')).toBe('천장 \\{누수\\}\\P10\\\\3 ^ 2');
  });
  it('긴 글은 나누어 적고, 다시 이으면 그대로다', () => {
    const f = new Dxf();
    f.model.text('가'.repeat(700), [0, 0], 100);
    const { of } = read(f.toString([0, 0, 1, 1]));
    const parts = of('MTEXT')[0].tags.filter(([c]) => c === 1 || c === 3);
    expect(parts.map(([c]) => c)).toEqual([3, 3, 1]);
    expect(parts.map(([, v]) => v).join('')).toBe('가'.repeat(700));
  });
  it('같은 이름의 블록은 번호를 붙인다. 대소문자만 달라도 같은 이름이다.', () => {
    const f = new Dxf();
    expect(['DESK', 'desk', 'Desk'].map((n) => f.block(n).name)).toEqual(['DESK', 'desk_2', 'Desk_3']);
  });
  it('놓은 블록까지 셈하여 도면의 크기를 잰다', () => {
    const f = new Dxf();
    f.block('b', [100, 0]).space.line([100, 0], [300, 50]);
    f.model.insert('b', [1000, 1000], { turn: 90, sx: -1, sy: 1 });
    expect(f.model.box()!.map(Math.round)).toEqual([950, 800, 1000, 1000]);
  });
});

describe('도면으로 내보내기', () => {
  it('레이어의 색은 앱에서 보이는 색과 같다', () => {
    const f = read(toDxf(docOf(room()), '방'));
    const color = Object.fromEntries(f.ents.filter((e) => e.type === 'LAYER' && f.get(e, 2) !== '0' && f.get(e, 62)).map((e) => [f.get(e, 2), f.n(e, 62)]));
    expect(color).toMatchObject({ 벽: 3, 벽_어림: 3, 문창: 3, 가구: 253, 치수: 1, 글자: 7 });
  });
  it('벽은 벽마다 선 하나이고, 문이 놓인 자리만 끊는다', () => {
    const d = docOf([...room(), door('swing', [150, 100], [225, 100]), door('window', [250, 320], [350, 320])]);
    const f = read(toDxf(d, '방'));
    const lines = f.of('LINE', '벽').map((e) => [10, 20, 11, 21].map((c) => f.n(e, c)));
    expect(lines).toHaveLength(5);
    const long = lines.map(([x, y, X, Y]) => Math.hypot(X - x, Y - y)).sort((a, b) => a - b);
    // 창이 놓인 아래쪽 벽은 끊기지 않는다. 위쪽 벽은 놓인 문(제도에서 75는 750 mm)만큼 짧다.
    expect(long.slice(2)).toEqual([3600, 4200, 4200]);
    expect(long[0] + long[1]).toBe(2850);
    expect(f.of('INSERT', '문창').map((e) => f.get(e, 2)).sort()).toEqual(['문_여닫이_750', '창_1000']);
    // 맞춘 도면은 왼쪽 아래가 원점이다
    expect([Math.min(...lines.map((l) => Math.min(l[0], l[2]))), Math.min(...lines.map((l) => Math.min(l[1], l[3])))]).toEqual([0, 0]);
  });
  it('문은 경첩과 열리는 쪽이 종이에서와 같다', () => {
    for (const s of [1, -1] as const) for (const [a, b] of [[[150, 100], [225, 100]], [[225, 100], [150, 100]], [[400, 150], [400, 225]], [[100, 225], [100, 150]]] as [V, V][]) {
      const o = door('swing', a, b, s);
      const f = read(toDxf(docOf([...room(), o]), '방'));
      const e = f.of('INSERT', '문창')[0];
      const [turn, sy] = [(f.n(e, 50) * Math.PI) / 180, f.n(e, 42)];
      // 블록에서 문짝의 끝은 (0, 폭)이다
      const leaf = [-Math.sin(turn) * sy, Math.cos(turn) * sy];
      const p = o.g!.p as number[];
      const far = Array.from({ length: p.length / 2 }, (_, i): V => [p[i * 2] - a[0], p[i * 2 + 1] - a[1]]);
      const n: V = [-(b[1] - a[1]) / 75, (b[0] - a[0]) / 75];
      const best = far.map((q) => q[0] * n[0] + q[1] * n[1]).reduce((m, v) => (Math.abs(v) > Math.abs(m) ? v : m), 0);
      expect(Math.sign(leaf[0] * n[0] - leaf[1] * n[1])).toBe(Math.sign(best));
    }
  });
  it('적은 치수가 그대로 AutoCAD 치수가 된다', () => {
    const f = read(toDxf(docOf(office()), '사무실'));
    expect(f.of('DIMENSION').map((e) => [f.n(e, 42), f.get(e, 1)]).sort((a, b) => +a[0]! - +b[0]!)).toEqual([1600, 2800, 3200, 6000, 9600, 9600].map((v) => [v, undefined]));
    for (const e of f.of('DIMENSION')) {
      const [x, y] = [f.n(e, 14) - f.n(e, 13), f.n(e, 24) - f.n(e, 23)];
      expect(Math.hypot(x, y)).toBeCloseTo(f.n(e, 42), 4);
      expect(f.get(e, 8)).toBe('치수');
    }
    expect(f.of('INSERT', '문창').map((e) => f.get(e, 2))).toContain('문_양개_1600');
    // A3에 들어가는 가장 큰 축척이다
    expect(f.head('$DIMSCALE')).toBe('50');
    expect(f.head('$INSUNITS')).toBe('4');
  });
  it('5 mm까지 어긋난 치수는 적은 값을 보인다', () => {
    const m: V = [220, 320];
    const f = read(toDxf(docOf([wall([A, B, C, D], true), wall([[220, 200], m]), dim(D, m, 2500, -28), dim(m, C, 3096, -28), dim(A, B, 5600)]), '방'));
    expect(f.of('DIMENSION').map((e) => [f.n(e, 42), f.get(e, 1)])).toContainEqual([2504, '2,500']);
  });
  it('맞지 않는 치수가 있으면 맞춘 도면 없이 원본만 넣고, 그 치수는 빨갛게 둔다', () => {
    const list = [...room(), dim(D, C, 3500, -28, 'tick', 'bad')];
    const c = checkCad(docOf(list));
    expect([c.ok, c.fit!.clash.length]).toEqual([false, 1]);
    const f = read(toDxf(docOf(list), '방', c));
    expect(new Set(f.model.map((e) => f.get(e, 8)))).toEqual(new Set(['원본']));
    expect(f.of('DIMENSION')).toHaveLength(0);
    expect(f.of('MTEXT').filter((e) => f.get(e, 62) === '1').map((e) => f.get(e, 1)).sort()).toEqual(['3,500', '3,600']);
  });
  it('치수가 없거나 빈 종이여도 파일은 만들어진다', () => {
    expect(checkCad(docOf([wall([A, B])])).ok).toBe(false);
    const f = read(toDxf(docOf([wall([A, B]), door('swing', [150, 100], [195, 100])]), '방'));
    // 제도에서는 치수가 없어도 1이 10 mm다
    const l = f.of('LINE', '원본').map((e) => Math.abs(f.n(e, 11) - f.n(e, 10))).filter((n) => n > 1);
    expect(l.reduce((a, b) => a + b, 0)).toBeCloseTo((300 - 45) * 10, 0);
    expect(read(toDxf(docOf([]), '빈 종이')).model).toHaveLength(0);
  });
  it('손글씨와 형광펜, 친 글은 원본에 들어간다', () => {
    const f = read(toDxf(docOf(office()), '사무실'));
    const l = f.of('LWPOLYLINE', '원본');
    expect(l.some((e) => f.get(e, 420) === String(0xc0392b))).toBe(true);
    expect(f.of('MTEXT', '원본').map((e) => f.get(e, 1))).toContain('천장 누수 \\{확인\\}\\P10/3 재방문');
    // 형광펜은 두꺼운 선이고 글씨보다 먼저 놓여 밑에 깔린다
    const mark = f.model.findIndex((e) => f.get(e, 420) === String(0xffd54a));
    expect(mark).toBeGreaterThan(0);
    expect(mark).toBeLessThan(f.model.findIndex((e) => f.get(e, 420) === String(0xc0392b)));
  });
  it('겹쳐 그린 옆방의 벽은 한 번만 넣는다', () => {
    const [E, F]: V[] = [[700, 100], [700, 320]];
    const d = docOf([wall([A, B, C, D], true), wall([B, E, F, C], true), dim(A, B, 3600), dim(B, E, 3000), dim(A, D, 2400)]);
    const c = checkCad(d);
    const l = wallLines(c.fit!, c.field);
    expect(l.map((s) => dist(s.a, s.b)).sort((a, b) => a - b)).toEqual([2400, 2400, 2400, 3000, 3000, 3600, 3600]);
    expect(l.every((s) => s.known)).toBe(true);
  });
  it('치수가 없는 벽은 어림한 벽의 레이어에 둔다', () => {
    const d = docOf([wall([A, B, C, D], true), dim(A, B, 3600)]);
    const f = read(toDxf(d, '방'));
    expect([f.of('LINE', '벽').length, f.of('LINE', '벽_어림').length, checkCad(d).loose]).toEqual([2, 2, 2]);
  });
});

describe('가구를 실제 크기로', () => {
  const put = (list: ReturnType<typeof sym>[], more = room()) => {
    const c = checkCad(docOf([...more, ...list]));
    const m = settle(c.field.syms, c.fit!);
    return list.map((s) => [...m].find(([q]) => q.id === s.id)![1]);
  };
  const box = (f: Frame) => { const s = symStroke(desk, f); const p = s.g!.p as number[]; const [x, y] = [p.filter((_, i) => i % 2 === 0), p.filter((_, i) => i % 2)]; return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)].map((n) => Math.round(n * 10) / 10); };

  it('벽에 붙은 것은 벽에 붙은 채로 실제 크기가 된다', () => {
    // 왼쪽 벽과 위쪽 벽의 구석에, 반대로 작게 그렸다
    const [f] = put([sym(desk, [100 + 1.25 + 30, 100 + 1.25 + 15], 60, 30)]);
    expect(box(f)).toEqual([0, 0, 1400, 700]);
    // 오른쪽 벽에 등을 대고 돌려 놓았다
    const [g] = put([sym(desk, [400 - 1.25 - 15, 200], 60, 30, Math.PI / 2)]);
    const b = box(g);
    expect([b[2], b[2] - b[0], b[3] - b[1]]).toEqual([3600, 700, 1400]);
  });
  it('줄지어 놓은 것은 틈이나 겹침 없이 줄지어 있다', () => {
    const row = [0, 1, 2].map((i) => sym(desk, [101.25 + 25 + i * 50, 320 - 1.25 - 12.5], 50, 25));
    const b = put(row, [wall([A, B, C, D], true), dim(A, B, 9000), dim(B, C, 6000)]).map(box);
    expect(b.map((q) => [q[0], q[2], q[3]])).toEqual([[0, 1400, 6000], [1400, 2800, 6000], [2800, 4200, 6000]]);
  });
  it('크기를 모르거나 늘린 것은 종이에서 보이던 비율대로 둔다', () => {
    const [f, g] = put([sym(pot, [250, 200], 25, 25), sym(desk, [250, 260], 100, 20)], [wall([A, B, C, D], true), dim(A, B, 6000), dim(B, C, 4400)]);
    expect([f.w, f.h].map(Math.round)).toEqual([500, 500]);
    expect(g.w / g.h).toBeCloseTo(5, 1);
    expect(f.c.map(Math.round)).toEqual([3000, 2000]);
  });
  it('방 안에 놓은 것은 커져도 벽을 넘지 않고, 제자리에서 가깝다', () => {
    let seed = 5;
    const rnd = (a: number, b: number) => a + ((seed = (seed * 48271) % 2147483647) / 2147483647) * (b - a);
    for (let i = 0; i < 400; i++) {
      const [W, H] = [rnd(2000, 9000), rnd(2000, 9000)].map((n) => Math.round(n / 10) * 10);
      const w = rnd(20, 70);
      const quarter = Math.round(rnd(0, 3)) * (Math.PI / 2);
      const [x, y] = Math.abs(Math.sin(quarter)) > 0.5 ? [w / 4, w / 2] : [w / 2, w / 4];
      const at: V = [rnd(101.25 + x, 398.75 - x), rnd(101.25 + y, 318.75 - y)];
      const [f] = put([sym(desk, at, w, w / 2, quarter, rnd(0, 1) > 0.5)], [wall([A, B, C, D], true), dim(A, B, W), dim(B, C, H)]);
      const b = box(f);
      expect(Math.min(b[2] - b[0], b[3] - b[1])).toBeCloseTo(700, 0);
      expect(Math.min(b[0], b[1], W - b[2], H - b[3])).toBeGreaterThan(-0.2);
    }
  });
  it('블록은 원래 이름과 기준점을 쓰고, 뒤집은 것의 글은 바로 보인다', () => {
    const list = [sym(fridge, [200, 200], 52, 40.4), sym(fridge, [300, 200], 52, 40.4, 0.4, true), sym(desk, [200, 280], 60, 30, 0, true)];
    const d = docOf([...room(), ...list]);
    const f = read(toDxf(d, '방'));
    const e = f.of('INSERT', '가구');
    expect(e.map((q) => [f.get(q, 2), f.n(q, 41) > 0])).toEqual([['REF-900', true], ['REF-900_뒤집음', true], ['책상', false]]);
    // 놓인 자리에 기준점이 온다
    const c = checkCad(d);
    const m = settle(c.field.syms, c.fit!);
    const top = Math.max(...c.fit!.segs.flatMap((s) => [s.p[1], s.q[1]]));
    [...m].forEach(([s, frame], i) => {
      const [x, y] = onSheet(symStroke(s.y, frame))(...((s.y.o ?? [0, s.y.h]) as V));
      expect([f.n(e[i], 10), f.n(e[i], 20)].map((n) => Math.round(n))).toEqual([Math.round(x), Math.round(top - y)]);
    });
    // 실제 크기 그대로라 늘어나지 않았다
    for (const q of e) expect([Math.abs(f.n(q, 41)), f.n(q, 42)]).toEqual([1, 1]);
  });
});

it('획이 아주 많아도 파일이 만들어진다', () => {
  const many = Array.from({ length: 1500 }, (_, i) => pen(Array.from({ length: 60 }, (_, k) => [100 + (i % 40) * 12 + k * 0.2, 500 + Math.floor(i / 40) * 12 + Math.sin(k / 4) * 5])));
  const at = Date.now();
  const t = toDxf(docOf([...office(), ...many]), '빽빽한 종이');
  expect(Date.now() - at).toBeLessThan(4000);
  expect(t.length).toBeLessThan(6e6);
  expect(t.endsWith('EOF\r\n')).toBe(true);
});

describe('아무렇게나 그린 평면', () => {
  let seed = 77;
  const rnd = (a: number, b: number) => a + ((seed = (seed * 48271) % 2147483647) / 2147483647) * (b - a);
  const sound = (tilt: number, c: ReturnType<typeof checkCad>) => {
    for (const { s } of c.field.dims) {
      const e = c.fit!.dims.get(s.id)!;
      expect(Math.abs(dist(e.a, e.b) - s.d!.v)).toBeLessThan(5.01);
    }
    for (const s of c.fit!.segs) {
      const [u, v] = [Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]), Math.atan2(s.q[1] - s.p[1], s.q[0] - s.p[0])];
      // 1도 안쪽으로 기운 것은 반듯하게 편다
      expect(Math.abs(Math.atan2(Math.sin(u - v), Math.cos(u - v)))).toBeLessThan(Math.abs(tilt) < 0.021 ? 0.021 : 1e-3);
    }
  };
  it('맞게 적었으면 어긋났다고 하지 않고, 적은 값 그대로이며, 벽이 뒤집히지 않는다', () => {
    for (let i = 0; i < 250; i++) {
      const { list, tilt } = anyPlan(rnd);
      const d = docOf(list);
      const c = checkCad(d);
      if (!c.fit) continue;
      expect(c.fit.clash).toEqual([]);
      sound(tilt, c);
      if (i % 5 === 0) read(toDxf(d, '방', c));
    }
  });
  it('되는대로 적었으면 어긋난 데를 알리거나, 아니면 모두 적은 값 그대로다', () => {
    let [bad, good] = [0, 0];
    for (let i = 0; i < 400; i++) {
      const { list, tilt } = anyPlan(rnd, true);
      const c = checkCad(docOf(list));
      if (!c.fit) continue;
      if (c.ok) { good++; sound(tilt, c); continue; }
      bad++;
      for (const q of c.fit.clash) {
        expect(q.one.length + q.two.length).toBeGreaterThan(0);
        expect(Math.abs(Math.abs(q.one.reduce((n, d) => n + d.v, 0) - q.two.reduce((n, d) => n + d.v, 0)) - q.gap)).toBeLessThan(12);
      }
      if (i % 10 === 0) read(toDxf(docOf(list), '방', c));
    }
    expect(Math.min(bad, good)).toBeGreaterThan(60);
  });
});
