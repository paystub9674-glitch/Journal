import { dimStroke, upright, type DimKind } from '../src/sheet/dims';
import type { InkDoc, Stroke } from '../src/sheet/ink';
import { openStroke, type OpenKind } from '../src/sheet/opens';
import { roomStroke } from '../src/sheet/rooms';
import { artOf, symStroke, type Sym } from '../src/sheet/symbols';
import type { V } from '../src/sheet/walls';

/* 도면으로 내보내기를 시험할 때 쓰는 사무실 하나. 일부러 비율이 맞지 않게 그렸다. */
let no = 0;
export const wall = (p: V[], closed = false): Stroke => ({ id: `w${++no}`, t: 'pen', c: '#1d2321', w: 2.5, p: [], at: 1.7e12, ms: 0, g: p.length === 2 ? { k: 'line', p: p.flat() as [number, number, number, number] } : { k: 'poly', p: p.flat(), closed } });
export const dim = (a: V, b: V, v: number, o = 28, k: DimKind = 'tick', id?: string): Stroke => { const [p, q] = upright(a, b); return dimStroke(p, q, { v, k, o }, 16, id ? { id } : {}); };
export const door = (k: OpenKind, a: V, b: V, s: 1 | -1 = 1) => openStroke(k, { a, b, s, w: 2.5 });
export const pen = (pts: number[][], c = '#1d2321', t: 'pen' | 'mark' = 'pen', w = 2): Stroke => ({ id: `s${++no}`, t, c, w, p: pts.flatMap(([x, y]) => [x, y, 0.5]), at: 1.7e12, ms: 0 });
/** 앞이 아래인 책상. 상판과 서랍, 그리고 모서리 표시 */
export const desk: Sym = { id: 'desk', n: '책상', mm: 1400, ...artOf([[0, 0, 1400, 0, 1400, 700, 0, 700, 0, 0], [50, 50, 450, 50, 450, 650, 50, 650, 50, 50]])!.art };
/** AutoCAD에서 가져온 것처럼 이름과 기준점이 있고 글이 든 냉장고 */
export const fridge: Sym = { id: 'fridge', n: '냉장고', mm: 900, b: 'REF-900', o: [0, 3111], ...artOf([[0, 0, 900, 0, 900, 700, 0, 700, 0, 0]], [[0, 640, 900, 640, 900, 700, 0, 700]], [{ s: 'REF', x: 300, y: 300, h: 150, a: 0 }])!.art };
/** 크기를 모르는 화분 */
export const pot: Sym = { id: 'pot', n: '화분', ...artOf([[0, 50, 50, 0, 100, 50, 50, 100, 0, 50]])!.art };
export const sym = (y: Sym, c: V, w: number, h: number, a = 0, flip = false) => symStroke(y, { c, a, w, h, flip });

/** 바깥 9,600 × 6,000. 왼쪽 위 회의실 3,200 × 2,800, 그 아래 탕비실, 오른쪽은 사무실 */
export function office(): Stroke[] {
  const [A, B, C, D]: V[] = [[80, 80], [640, 80], [640, 420], [80, 420]];
  const [m, n]: V[] = [[300, 80], [300, 420]];
  const [p, q]: V[] = [[80, 260], [300, 260]];
  const k = 1400 / 9600 * 560;
  return [
    wall([A, B, C, D], true), wall([m, n]), wall([p, q]),
    dim(A, B, 9600, 60), dim(A, m, 3200), dim(B, C, 6000, 28, 'arrow'), dim(A, p, 2800, 28, 'dot'), dim(D, C, 9600, -28, 'mid'),
    door('swing', [300, 200], [300, 245], -1), door('double', [400, 420], [480, 420], -1), door('slide', [300, 300], [300, 360]), door('window', [420, 80], [560, 80]),
    dim([400, 420], [480, 420], 1600, 20, 'near'),
    roomStroke([190, 150], { n: '회의실', c: 2600 }), roomStroke([190, 330], { n: '탕비실', c: 0 }), roomStroke([470, 250], { n: '사무실', c: 2700 }),
    ...[0, 1, 2].map((i) => sym(desk, [640 - 1.25 - k / 4, 90 + k / 2 + i * k], k, k / 2, Math.PI / 2)),
    sym(fridge, [80 + 1.25 + 26, 420 - 1.25 - 20.2], 52, 40.4, Math.PI, true), sym(fridge, [200, 420 - 1.25 - 20.2], 52, 40.4, Math.PI),
    sym(pot, [330, 110], 24, 24),
    { ...pen([]), g: { k: 'ellipse', p: [520, 330, 18, 18, 0] } },
    pen([[100, 470], [120, 460], [140, 475], [160, 462], [200, 470]], '#c0392b'), pen([[95, 468], [205, 468]], '#ffd54a', 'mark', 14),
    { ...pen([[90, 500]]), w: 1.5, x: { s: '천장 누수 {확인}\n10/3 재방문', h: 16 } },
    { ...pen([]), g: { k: 'arrow', p: [230, 470, 300, 430] } }
  ];
}
export const docOf = (list: Stroke[]): InkDoc => ({ v: 1, pages: { 0: list }, size: [794, 1123] }) as unknown as InkDoc;

/** 아무렇게나 나눈 평면. 치수는 군데군데만 적는다. wrong이면 값을 되는대로 적는다. */
export function anyPlan(rnd: (a: number, b: number) => number, wrong = false): { list: Stroke[]; tilt: number } {
  const say = (v: number) => (wrong && rnd(0, 1) < 0.4 ? Math.round((v * rnd(0.2, 2)) / 10) * 10 : v);
  const tilt = rnd(0, 1) < 0.15 ? rnd(-0.7, 0.7) : 0;
  const R = ([x, y]: V): V => [400 + (x - 300) * Math.cos(tilt) - (y - 300) * Math.sin(tilt), 400 + (x - 300) * Math.sin(tilt) + (y - 300) * Math.cos(tilt)];
  const [n, m] = [Math.round(rnd(1, 4)), Math.round(rnd(1, 3))];
  const cut = (k: number, a: number, b: number, u: number) => Array.from({ length: k }, () => Math.round(rnd(a, b) / u) * u).reduce((l, d) => [...l, l[l.length - 1] + d], [0]);
  const [X, Y] = [cut(n, 1500, 8000, 5), cut(m, 1500, 7000, 5)];
  const [x, y] = [cut(n, 70, 260, 1), cut(m, 70, 240, 1)];
  const at = (i: number, j: number): V => R([x[i], y[j]]);
  const list = [wall([at(0, 0), at(n, 0), at(n, m), at(0, m)], true)];
  for (let i = 1; i < n; i++) list.push(wall([at(i, 0), at(i, m)]));
  for (let j = 1; j < m; j++) list.push(wall([at(0, j), at(n, j)]));
  for (let i = 0; i < n; i++) if (rnd(0, 1) < 0.7) { const j = Math.round(rnd(0, m)); list.push(dim(at(i, j), at(i + 1, j), say(X[i + 1] - X[i]))); }
  for (let j = 0; j < m; j++) if (rnd(0, 1) < 0.7) { const i = Math.round(rnd(0, n)); list.push(dim(at(i, j), at(i, j + 1), say(Y[j + 1] - Y[j]))); }
  if (rnd(0, 1) < 0.5) { list.push(dim(at(0, 0), at(n, 0), X[n], 60)); }
  for (let i = 0; i < n; i++) if (rnd(0, 1) < 0.6) {
    const j = Math.round(rnd(0, m)); const w = rnd(14, 34); const s = x[i] + rnd(10, x[i + 1] - x[i] - 10 - w);
    const [a, b] = rnd(0, 1) > 0.5 ? [R([s, y[j]]), R([s + w, y[j]])] : [R([s + w, y[j]]), R([s, y[j]])];
    list.push(door((['swing', 'double', 'slide', 'window'] as const)[Math.floor(rnd(0, 3.99))], a, b, rnd(0, 1) > 0.5 ? 1 : -1));
    if (rnd(0, 1) < 0.3) { list.push(dim(a, b, Math.round(rnd(600, Math.min(1800, (X[i + 1] - X[i]) * 0.8)) / 10) * 10, 12)); }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const c = R([(x[i] + x[i + 1]) / 2, (y[j] + y[j + 1]) / 2]);
    if (rnd(0, 1) < 0.5) list.push(roomStroke(c, { n: '회의실', c: 2700 }));
    if (rnd(0, 1) < 0.5) list.push(sym([desk, fridge, pot][Math.floor(rnd(0, 2.99))], [c[0] + rnd(-15, 15), c[1] + rnd(-15, 15)], 30, 30 * (rnd(0, 1) > 0.5 ? 0.5 : 0.777), rnd(0, 1) < 0.7 ? tilt : rnd(-3, 3), rnd(0, 1) > 0.5));
  }
  return { list, tilt };
}
