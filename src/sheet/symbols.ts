import { uid } from '../core/model';
import type { Stroke } from './ink';
import { dist, hitWall, meet, onWall, unit, type V, type Wall } from './walls';

/*
 * 종이에 놓는 블록(가구, 설비, 직접 그린 것).
 * 모양은 긴 변을 SIZE로 맞춘 꺾인 선들이고, 놓인 자리는 g의 네 모서리(왼쪽 위, 오른쪽 위, 오른쪽 아래, 왼쪽 아래)가 정한다.
 * 이 기능이 없는 옛 앱에서는 같은 자리에 네모로 보이고, 옛 앱에서 옮기거나 늘려도 모양이 그 네모를 따라간다.
 */
export const SIZE = 4000;
export interface Art {
  /** 폭과 높이. 긴 쪽이 SIZE다. 왼쪽 위가 0이고 y는 아래로 간다. */
  w: number;
  h: number;
  /** 꺾인 선들. x, y가 번갈아 들어간다. */
  l: number[][];
  /** 칠하는 면 */
  f?: number[][];
  /** 글: 내용, 가운데 x, y, 글자 높이, 기울기 */
  t?: [string, number, number, number, number][];
}
/** 놓인 블록 */
export interface Sym extends Art {
  /** 서랍에서의 이름표. 크기를 다시 맞추거나 방향을 기억할 때 쓴다. */
  id: string;
  n: string;
  /** 긴 변의 실제 길이(mm). 모르면 없다. */
  mm?: number;
  /** AutoCAD 블록의 이름과 기준점(모양의 좌표) */
  b?: string;
  o?: V;
  /** 가로와 세로를 따로 늘릴 수 있다 */
  free?: true;
}
/** 서랍에 든 블록 하나 */
export interface SymItem extends Sym {
  k: KindId;
  /** 실제 크기를 모르는 블록의 긴 변이 종이에서 차지하는 길이 */
  u?: number;
  /** 벽에 댈 쪽. 없으면 모양을 보고 정한다. */
  back?: Side;
  /** 담거나 고친 시각 */
  at: number;
}
/** 0 위, 1 오른쪽, 2 아래, 3 왼쪽 */
export type Side = 0 | 1 | 2 | 3;

/* ---------- 종류 ---------- */
export const KINDS = [
  ['own', '직접 그린 것'], ['desk', '책상'], ['table', '탁자'], ['seat', '의자·소파·침대'], ['store', '수납'], ['gear', '가전과 집기'], ['wet', '위생'],
  ['build', '건물'], ['elec', '전기와 통신'], ['fire', '소방과 공조'], ['door', '문과 창'], ['etc', '외부와 그 밖']
] as const;
export type KindId = (typeof KINDS)[number][0];
export const kindName = (k: KindId) => KINDS.find(([id]) => id === k)![1];
/** 가구와 설비. 도면에서 가져올 때 미리 골라 둔다. */
export const GOODS: readonly KindId[] = ['desk', 'table', 'seat', 'store', 'gear', 'wet'];

const WORDS: [KindId, RegExp][] = [
  ['build', /elev|엘리베|승강기|^ev[\d_-]*$|core|코어|column|기둥|stair|계단|grid|axis|축선|_cen$|^cen_|^h-?\d{3}|beam|철골/],
  ['door', /^do+r|door|(?:^|[^a-z가-힣])문|(?:방화|자동|유리|출입|여닫이|미닫이)문|window|^win|창(?!고)|gate/],
  ['wet', /toilet|변기|세면|소변|대변|양변|wash|sink|싱크|개수대|urinal|lavator|basin|(?:^|[^a-z])wc|bidet|샤워|shower|bath/],
  ['desk', /desk|데스크|책상|(?:[가-힣]{2,})석$/],
  ['table', /table|테이블|탁자|회의|conf|meeting|^tb[l_-]/],
  ['seat', /chair|의자|체어|sofa|소파|쇼파|bench|벤치|stool|스툴|loveseat|^ch[_-]|(?:^|[^a-z])bed(?!side)|침대|매트리스/],
  ['store', /cabinet|캐비[넷닛]|closet|locker|락커|로커|사물함|shelf|shelv|선반|책장|서가|rack|옷장|옷걸이|hanger|wardrobe|dresser|수납|서랍|drawer|cred|크레덴|storage|bookcase|파일함|airdress|에어드레|스타일러/],
  ['elec', /outlet|콘센트|switch|스위치|분전|배전|panel_?board|통신함|단자함/],
  ['fire', /sprinkler|스프링|소화|감지기|detector|hydrant|에어컨|냉난방|fcu|diffuser|디퓨저/],
  ['gear', /(?:^|[^a-z])tv|television|monitor|모니터|refrig|fridge|냉장|printer|프린터|복합|복사|copier|copy|shredder|파쇄|세단기|projector|프로젝터|빔|정수기|purifier|water_?disp|plant|화분|식물|trash|휴지통|쓰레기|booth|부스|microwave|전자레인지|coffee|커피|자판기|vending|safe|금고|^fur|furniture|가구|집기/]
];
/** 블록 이름으로 짐작한 종류 */
export function kindOf(name: string): KindId {
  const s = name.toLowerCase();
  return WORDS.find(([, re]) => re.test(s))?.[0] ?? 'etc';
}

/* ---------- 놓인 자리 ---------- */
export interface Frame {
  /** 가운데 */
  c: V;
  /** 기울기. 모양의 오른쪽이 향하는 쪽(뒤집기 전) */
  a: number;
  w: number;
  h: number;
  /** 좌우로 뒤집었다 */
  flip: boolean;
  /** 파티션이 붙은 변이 있으면 그 두께 */
  lap?: Lap;
}
/** 위, 오른쪽, 아래, 왼쪽 변을 따라 붙은 파티션의 두께. 블록의 높이나 폭에 대한 비율이고, 없으면 0이다. */
export type Lap = readonly [number, number, number, number];
export interface SymAt { page: number; s: Stroke & { y: Sym } }

/** 파티션의 두께(mm). 이만큼 떨어진 나란한 두 줄이 변을 따라 이어지면 파티션으로 본다. */
const THICK = [63, 69] as const;
const laps = new WeakMap<Art, Lap | null>();
/** 블록의 변에 붙은 파티션. 책상끼리는 이 두께만큼 겹쳐, 파티션 하나를 사이에 두고 마주 놓는다. */
export function lapOf(y: Art & { mm?: number }): Lap | undefined {
  if (!y.mm) return undefined;
  let r = laps.get(y);
  if (r === undefined) laps.set(y, (r = findLap(y, SIZE / y.mm)));
  return r ?? undefined;
}
/** @param k 1 mm가 모양의 좌표로 얼마인지 */
function findLap(y: Art, k: number): Lap | null {
  const edge: [number, number][][] = [[], [], [], []];
  const deep: { d: number; at: [number, number] }[][] = [[], [], [], []];
  for (const l of y.l)
    for (let i = 2; i < l.length; i += 2) {
      const [ax, ay, bx, by] = [l[i - 2], l[i - 1], l[i], l[i + 1]];
      const [level, stand] = [Math.abs(ay - by) < 3 * k, Math.abs(ax - bx) < 3 * k];
      if (level === stand) continue;
      const at: [number, number] = level ? [Math.min(ax, bx), Math.max(ax, bx)] : [Math.min(ay, by), Math.max(ay, by)];
      const d = level ? [ay, null, y.h - ay, null] : [null, y.w - ax, null, ax];
      d.forEach((n, side) => {
        if (n === null) return;
        if (Math.abs(n) < 4 * k) edge[side].push(at);
        else if (n > THICK[0] * k && n < THICK[1] * k) deep[side].push({ d: n, at });
      });
    }
  const out = [0, 1, 2, 3].map((side) => {
    const [long, size] = side % 2 ? [y.h, y.w] : [y.w, y.h];
    if (long < 300 * k || spanned(edge[side]) < long * 0.6 || spanned(deep[side].map((q) => q.at)) < long * 0.6) return 0;
    // 모양은 정수로 적혀 있어 조금 어긋나므로 1 mm 단위로 되돌린다
    const mm = Math.round(deep[side].reduce((n, q) => n + q.d, 0) / deep[side].length / k);
    return Math.min(1, (mm * k) / size);
  });
  return out.some(Boolean) ? (out as unknown as Lap) : null;
}
/** 겹친 데를 한 번만 세어 이은 길이 */
function spanned(list: [number, number][]): number {
  let [sum, end] = [0, -Infinity];
  for (const [a, b] of [...list].sort((p, q) => p[0] - q[0])) {
    sum += Math.max(0, b - Math.max(a, end));
    end = Math.max(end, b);
  }
  return sum;
}

const INK = '#46515b';
export const isSym = (s: Stroke): s is Stroke & { y: Sym } => !!s.y && s.g?.k === 'poly' && s.g.p.length === 8;
export function corners({ c, a, w, h, flip }: Frame): [V, V, V, V] {
  const [x, y] = [Math.cos(a), Math.sin(a)];
  const at = (i: number, j: number): V => [c[0] + x * i * (flip ? -1 : 1) - y * j, c[1] + y * i * (flip ? -1 : 1) + x * j];
  return [at(-w / 2, -h / 2), at(w / 2, -h / 2), at(w / 2, h / 2), at(-w / 2, h / 2)];
}
export function frameOf(s: Stroke): Frame {
  const p = s.g!.p as number[];
  const [u, v]: V[] = [[p[2] - p[0], p[3] - p[1]], [p[6] - p[0], p[7] - p[1]]];
  const lap = s.y && lapOf(s.y);
  return { c: [(p[0] + p[4]) / 2, (p[1] + p[5]) / 2], a: Math.atan2(-v[0], v[1]), w: Math.hypot(...u), h: Math.hypot(...v), flip: u[0] * v[1] - u[1] * v[0] < 0, ...(lap && { lap }) };
}
const f3 = (n: number) => +n.toFixed(3);
/** 작게 놓을수록 가는 선으로 그려야 뭉치지 않는다 */
export const symWide = (s: Stroke) => {
  const p = s.g!.p as number[];
  return Math.min(1.2, Math.max(0.45, Math.max(Math.hypot(p[2] - p[0], p[3] - p[1]), Math.hypot(p[6] - p[0], p[7] - p[1])) / 34));
};
export function symStroke(y: Sym, f: Frame, more: Partial<Stroke> = {}): Stroke & { y: Sym } {
  const p = corners(f).flat().map(f3);
  const s: Stroke & { y: Sym } = {
    id: uid(), t: 'pen', c: INK, at: Date.now(), ms: 0, ...more, w: 1,
    p: [0, 1, 2, 3, 0].flatMap((i) => [p[i * 2], p[i * 2 + 1], 0.5]), g: { k: 'poly', p, closed: true }, y
  };
  s.w = f3(symWide(s));
  return s;
}
/** 자리만 바꾼 새 획 */
export const resit = (s: Stroke & { y: Sym }, f: Frame) => symStroke(s.y, f, { id: s.id, c: s.c, at: s.at });
/** 서랍의 것에서 종이에 적어 둘 것만 */
export function symOf({ id, n, w, h, l, f, t, mm, b, o, free }: SymItem): Sym {
  return { id, n, w, h, l, ...(f && { f }), ...(t && { t }), ...(mm && { mm }), ...(b && { b }), ...(o && { o }), ...(free && { free }) };
}

/** 모양의 좌표를 종이로 옮긴다 */
export function onSheet(s: Stroke & { y: Sym }): (x: number, y: number) => V {
  const p = s.g!.p as number[];
  const { w, h } = s.y;
  const [ux, uy, vx, vy] = [(p[2] - p[0]) / w, (p[3] - p[1]) / w, (p[6] - p[0]) / h, (p[7] - p[1]) / h];
  return (x, y) => [p[0] + ux * x + vx * y, p[1] + uy * x + vy * y];
}
const ways = (s: Stroke & { y: Sym }, list: readonly number[][]): V[][] => {
  const to = onSheet(s);
  return list.map((l) => Array.from({ length: l.length / 2 }, (_, i) => to(l[i * 2], l[i * 2 + 1])));
};
export const symLines = (s: Stroke & { y: Sym }) => ways(s, s.y.l);
export const symFills = (s: Stroke & { y: Sym }) => ways(s, s.y.f ?? []);
/** 글마다 놓일 자리와 높이, 기울기. 뒤집은 블록에서도 글은 바로 쓴다. */
export function symTexts(s: Stroke & { y: Sym }): { s: string; x: number; y: number; h: number; a: number }[] {
  const f = frameOf(s);
  const to = onSheet(s);
  return (s.y.t ?? []).map(([t, x, y, h, a]) => {
    const [X, Y] = to(x, y);
    let r = f.a + (f.flip ? -a : a);
    // 거꾸로 읽지 않게 한다
    r = Math.atan2(Math.sin(r), Math.cos(r));
    if (r > Math.PI / 2 + 0.01 || r <= -Math.PI / 2 + 0.01) r += Math.PI;
    return { s: t, x: X, y: Y, h: (h * f.h) / s.y.h, a: r };
  });
}

/** 블록의 네모 안이나 그 둘레 r 안인지 */
export function inSym(f: Frame, p: V, r = 0): boolean {
  const [x, y] = local(f, p);
  return Math.abs(x) <= f.w / 2 + r && Math.abs(y) <= f.h / 2 + r;
}
/** 가운데에서 블록의 오른쪽과 아래쪽으로 얼마나 떨어져 있는지. 뒤집기는 셈하지 않는다. */
export function local(f: Pick<Frame, 'c' | 'a'>, p: V): V {
  const [dx, dy, x, y] = [p[0] - f.c[0], p[1] - f.c[1], Math.cos(f.a), Math.sin(f.a)];
  return [dx * x + dy * y, -dx * y + dy * x];
}
export function hitSym(syms: readonly SymAt[], p: V, r: number): SymAt | null {
  let best: SymAt | null = null;
  let least = Infinity;
  for (const o of syms) {
    const f = frameOf(o.s);
    // 큰 탁자 위에 놓인 작은 것을 먼저 잡는다
    if (inSym(f, p, r) && f.w * f.h <= least) [best, least] = [o, f.w * f.h];
  }
  return best;
}

/* ---------- 크기 ---------- */
/** 치수를 적지 않은 종이에서 어림하는 축척(종이 1이 몇 mm인지). 여닫이문을 놓을 때의 너비와 맞춘 값이다. */
export const PLAIN_SCALE = 900 / 44;
/** 폭이 794인 종이(210 mm)에서 1이 인쇄하면 몇 mm인지 */
const PRINT = 210 / 794;
/**
 * 새로 놓을 때의 폭과 높이
 * @param per 제도의 출력 축척. 콘센트처럼 실제 크기가 없는 블록은 인쇄했을 때 늘 같은 크기로 보이게 놓는다.
 */
export function sizeOf(it: SymItem, scale: number | null, per?: number): V {
  const long = Math.min(4000, Math.max(4, it.mm ? it.mm / (scale ?? PLAIN_SCALE) : (it.u ?? 40) * (per && scale ? (PRINT * per) / scale : 1)));
  return [(it.w / SIZE) * long, (it.h / SIZE) * long];
}

/* ---------- 벽 ---------- */
const OUT: V[] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
/** 벽에 댈 쪽을 짐작한다. 곧은 선이 가장 길게 놓인 쪽이고, 비슷하면 긴 변이다. */
export function backOf(y: Art): Side {
  const near = SIZE * 0.02;
  const sum = [0, 0, 0, 0];
  for (const l of y.l)
    for (let i = 2; i < l.length; i += 2) {
      const [ax, ay, bx, by] = [l[i - 2], l[i - 1], l[i], l[i + 1]];
      if (Math.max(ay, by) < near) sum[0] += Math.abs(bx - ax);
      if (Math.min(ax, bx) > y.w - near) sum[1] += Math.abs(by - ay);
      if (Math.min(ay, by) > y.h - near) sum[2] += Math.abs(bx - ax);
      if (Math.max(ax, bx) < near) sum[3] += Math.abs(by - ay);
    }
  const score = sum.map((n, i) => Math.min(1, n / (i % 2 ? y.h : y.w)) + ((y.w >= y.h) === (i % 2 === 0) ? 0.15 : 0) - i * 0.01);
  return score.indexOf(Math.max(...score)) as Side;
}
const angleTo = (side: Side, flip: boolean, d: V) => Math.atan2(d[1], d[0]) - Math.atan2(OUT[side][1], OUT[side][0] * (flip ? -1 : 1));
/** 그 방향을 보고 있는 쪽 */
export function sideTo(f: Frame, d: V): Side {
  const [x, y] = local({ c: [0, 0], a: f.a }, d);
  const by = OUT.map(([i, j]) => x * i * (f.flip ? -1 : 1) + y * j);
  return by.indexOf(Math.max(...by)) as Side;
}
/** 그쪽 변에 붙은 파티션의 두께. all은 블록 전체가 파티션 하나인 것 */
const lapTo = (f: Frame, d: V) => {
  const side = sideTo(f, d);
  const k = f.lap?.[side] ?? 0;
  return { k: k * (side % 2 ? f.w : f.h), all: k > 0.9 };
};
/**
 * a의 d 쪽에 b를 댈 때 겹치는 만큼들. 책상의 파티션끼리 맞닿으면 늘 겹치고, 따로 놓는 파티션은 겹치거나 맞댄다.
 */
function lapsAt(a: Frame, b: Frame, d: V): number[] {
  if (!a.lap || !b.lap || Math.abs(Math.sin(2 * (a.a - b.a))) > 0.03) return [0];
  const [x, y] = [lapTo(a, d), lapTo(b, [-d[0], -d[1]])];
  const k = Math.min(x.k, y.k);
  return !k || (x.all && y.all) ? [0] : x.all || y.all ? [0, k] : [k];
}

export interface Seated { f: Frame; /** 붙은 벽. 붙지 않았으면 null */ wall: Wall | null; /** 벽 모서리나 옆의 블록에도 맞닿았다 */ tight: boolean }
/**
 * p에 가운데가 오게 놓되, 벽 가까이면 등을 벽에 붙이고 방향을 맞춘다. 모서리나 옆의 블록이 가까우면 거기에도 맞댄다.
 * @param reach 이만큼 떨어진 데까지 달라붙는다
 */
export function seatSym(f: Frame, p: V, back: Side, walls: readonly Wall[], others: readonly Frame[], reach: number, free = false): Seated {
  const loose = { f: { ...f, c: p }, wall: null, tight: false };
  const deep = free ? Math.max(f.w, f.h) : back % 2 ? f.w : f.h;
  const wall = hitWall(walls.filter((w) => dist(w.a, w.b) > 6), p, deep / 2 + reach);
  if (!wall) return loose;
  const u = unit(wall.a, wall.b);
  const l = dist(wall.a, wall.b);
  const rel: V = [p[0] - wall.a[0], p[1] - wall.a[1]];
  const off = rel[0] * -u[1] + rel[1] * u[0];
  const n: V = off >= 0 ? [-u[1], u[0]] : [u[1], -u[0]];
  let t = rel[0] * u[0] + rel[1] * u[1];
  // 벽의 옆이 아니라 끝을 지나친 데면 붙이지 않는다
  if (t < -reach || t > l + reach) return loose;
  let a: number;
  let side = back;
  if (free) {
    // 기둥이나 계단은 등이 없으므로 지금 방향에서 가장 가까운 쪽으로 벽과 나란히 돌린다
    const to = Math.atan2(u[1], u[0]);
    a = to + Math.round((f.a - to) / (Math.PI / 2)) * (Math.PI / 2);
    side = sideTo({ ...f, a }, [-n[0], -n[1]]);
  } else a = angleTo(side, f.flip, [-n[0], -n[1]]);
  const [depth, wide] = side % 2 ? [f.w, f.h] : [f.h, f.w];
  let y = depth / 2 + wall.w / 2;
  if (free) {
    // 벽 가운데에 걸치거나, 벽의 안팎에 붙는다
    if (Math.abs(off) < y / 2) y = 0;
    else if (Math.abs(Math.abs(off) - y) > reach) return { f: { ...f, a, c: p }, wall: null, tight: false };
  }
  let tight = false;
  let best = reach;
  const was = t;
  const offer = (to: number) => { if (Math.abs(to - was) < best) [best, t, tight] = [Math.abs(to - was), to, true]; };
  const r = wide / 2;
  /** 넘어갈 수 없는 모서리 */
  const stops: [number, number][] = [];
  for (const o of walls) {
    if (o === wall) continue;
    const v = unit(o.a, o.b);
    if (Math.abs(u[0] * v[1] - u[1] * v[0]) < 0.3) continue;
    const x = meet(wall.a, u, o.a, v);
    if (!x || onWall(x, o).d > 1.5 || onWall(x, wall).d > 1.5) continue;
    // 블록이 놓일 쪽으로 뻗은 벽만 걸린다
    if (Math.max(...[o.a, o.b].map((q) => (q[0] - x[0]) * n[0] + (q[1] - x[1]) * n[1])) < 2) continue;
    stops.push([(x[0] - wall.a[0]) * u[0] + (x[1] - wall.a[1]) * u[1], o.w / 2]);
  }
  for (const [s, g] of stops) {
    offer(s + g + r);
    offer(s - g - r);
    if (free) offer(s);
  }
  for (const s of [0, l]) { offer(s + r); offer(s - r); }
  for (const o of others) {
    const q = corners(o).map((c): V => [(c[0] - wall.a[0]) * u[0] + (c[1] - wall.a[1]) * u[1], (c[0] - wall.a[0]) * n[0] + (c[1] - wall.a[1]) * n[1]]);
    const [lo, hi] = [Math.min(...q.map((c) => c[1])), Math.max(...q.map((c) => c[1]))];
    // 같은 쪽 벽에 붙어 있는 것만
    if (lo < -1 || lo > wall.w / 2 + reach || hi < 0) continue;
    for (const k of lapsAt(o, { ...f, a }, u)) offer(Math.max(...q.map((c) => c[0])) + r - k);
    for (const k of lapsAt(o, { ...f, a }, [-u[0], -u[1]])) offer(Math.min(...q.map((c) => c[0])) - r + k);
  }
  // 모서리를 뚫고 나가지 않게 한다
  if (!free || y) for (const [s, g] of stops) if (Math.abs(t - s) < g + r - 0.01 && !(free && Math.abs(t - s) < 0.01)) { t = was >= s ? s + g + r : s - g - r; tight = true; }
  return { f: { ...f, a: turnIn(a), c: [wall.a[0] + u[0] * t + n[0] * y, wall.a[1] + u[1] * t + n[1] * y] }, wall, tight };
}
/**
 * 벽에서 떨어진 데서는 나란한 블록과 변을 맞댄다. 옆으로 나란히 놓을 때 끝을 맞추기도 한다.
 * @returns 맞춘 자리. 가까운 것이 없으면 null
 */
export function besideSym(f: Frame, others: readonly Frame[], reach: number): Frame | null {
  let best: { f: Frame; d: number } | null = null;
  for (const o of others) {
    const turn = Math.abs(Math.sin(f.a - o.a));
    if (turn > 0.03 && turn < 0.9995) continue;
    const [w, h] = turn < 0.5 ? [f.w, f.h] : [f.h, f.w];
    const [x, y] = local(o, f.c);
    const [gx, gy] = [Math.abs(x) - (o.w + w) / 2, Math.abs(y) - (o.h + h) / 2];
    if (gx > reach || gy > reach) continue;
    const side = (n: number) => (n < 0 ? -1 : 1);
    // 떨어진 쪽으로 맞대고, 다른 쪽은 끝이나 가운데를 맞춘다
    const flush = gx > gy;
    const [u, v] = [Math.cos(o.a), Math.sin(o.a)];
    const gap = flush ? gx : gy;
    const lap = lapsAt(o, f, flush ? [side(x) * u, side(x) * v] : [-side(y) * v, side(y) * u]).reduce((m, k) => (Math.abs(gap + k) < Math.abs(gap + m) ? k : m));
    if (Math.abs(gap + lap) > reach) continue;
    const even = (n: number, a: number, b: number) => [0, (a - b) / 2, (b - a) / 2].map((to) => ({ to, d: Math.abs(to - n) })).sort((p, q) => p.d - q.d)[0];
    const to: V = flush ? [side(x) * ((o.w + w) / 2 - lap), y] : [x, side(y) * ((o.h + h) / 2 - lap)];
    const e = flush ? even(y, o.h, h) : even(x, o.w, w);
    if (e.d < reach) to[flush ? 1 : 0] = e.to;
    const d = Math.hypot(to[0] - x, to[1] - y);
    if (best && best.d <= d) continue;
    best = { d, f: { ...f, c: [o.c[0] + u * to[0] - v * to[1], o.c[1] + v * to[0] + u * to[1]] } };
  }
  return best?.f ?? null;
}
const turnIn = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** 가운데에서 n 쪽으로 블록이 닿는 거리 */
const girth = (f: Frame, n: V) => {
  const [x, y] = local({ c: [0, 0], a: f.a }, n);
  return (Math.abs(x) * f.w + Math.abs(y) * f.h) / 2;
};
/** 닿아 있는 벽. 비스듬히 놓여 모서리만 닿은 것도 든다. n은 벽에서 블록으로 */
function rests(f: Frame, walls: readonly Wall[]): { wall: Wall; at: V; n: V } | null {
  for (const wall of walls) {
    const { at, d } = onWall(f.c, wall);
    if (d < 0.5 || d > Math.max(f.w, f.h) + wall.w) continue;
    const n: V = [(f.c[0] - at[0]) / d, (f.c[1] - at[1]) / d];
    const u = unit(wall.a, wall.b);
    // 벽의 끝을 비스듬히 본 것은 기댄 것이 아니다
    if (Math.abs(n[0] * u[0] + n[1] * u[1]) > 0.02) continue;
    if (Math.abs(d - girth(f, n) - wall.w / 2) < 1.2) return { wall, at, n };
  }
  return null;
}
/** 변이 그쪽을 똑바로 보고 있는지 */
const square = (f: Frame, n: V) => Math.min(...local({ c: [0, 0], a: f.a }, n).map(Math.abs)) < 0.03;
/** 등을 대고 있는 벽과 그 쪽 */
export function leans(f: Frame, walls: readonly Wall[]): { wall: Wall; side: Side } | null {
  for (let left = [...walls]; left.length; ) {
    const on = rests(f, left);
    if (!on) return null;
    if (square(f, on.n)) return { wall: on.wall, side: sideTo(f, [-on.n[0], -on.n[1]]) };
    left = left.slice(left.indexOf(on.wall) + 1);
  }
  return null;
}

/** 블록은 이만큼씩만 돌아간다 */
export const STEP = Math.PI / 4;
/** 45도 돌린다. 벽에 닿아 있으면 돌린 뒤에도 벽에 닿는다. back은 돌려서 벽에 댄 쪽이고, 모서리만 닿으면 null이다. */
export function spun(f: Frame, walls: readonly Wall[]): { f: Frame; back: Side | null } {
  const on = rests(f, walls);
  // 비스듬한 벽에 붙은 것이 아니면 45도의 배수로 맞춘다
  const next = { ...f, a: turnIn(on ? f.a + STEP : (Math.floor(f.a / STEP + 0.02) + 1) * STEP) };
  if (!on) return { f: next, back: null };
  const { at, n, wall } = on;
  const y = girth(next, n) + wall.w / 2;
  return { f: { ...next, c: [at[0] + n[0] * y, at[1] + n[1] * y] }, back: square(next, n) ? sideTo(next, [-n[0], -n[1]]) : null };
}
/** 좌우로 뒤집는다. 벽에 붙어 있으면 등은 그대로 두고 벽을 따라 뒤집는다. */
export function flipped(f: Frame, walls: readonly Wall[]): Frame {
  const on = leans(f, walls);
  return on && on.side % 2 ? { ...f, flip: !f.flip, a: turnIn(f.a + Math.PI) } : { ...f, flip: !f.flip };
}
/** 손잡이로 돌린다. 45도마다 멈추고, 가까운 벽이 비스듬하면 그 벽과 나란한 데서도 멈춘다. */
export function turned(f: Frame, a: number, walls: readonly Wall[]): Frame {
  const near = walls.map((w) => ({ w, d: onWall(f.c, w).d })).filter((x) => x.d < Math.max(f.w, f.h)).sort((x, y) => x.d - y.d)[0]?.w;
  const by = (from: number, step: number) => from + Math.round((a - from) / step) * step;
  const all = [by(0, STEP), ...(near ? [by(Math.atan2(near.b[1] - near.a[1], near.b[0] - near.a[0]), STEP * 2)] : [])];
  return { ...f, a: turnIn(all.sort((x, y) => Math.abs(turnIn(a - x)) - Math.abs(turnIn(a - y)))[0]) };
}

/** 모서리의 번호(왼쪽 위부터 시계 방향)마다 가운데에서 보는 쪽 */
export const CORNER: V[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
/**
 * 모서리를 p로 끌어 크기를 바꾼다. 맞은편 모서리는 그대로 두고, 벽에 붙은 것은 벽에서 떨어지지 않는다.
 * @param free 폭과 높이를 따로 바꾼다
 */
export function sized(f: Frame, i: number, p: V, back: Side | null, free: boolean, least = 4): Frame {
  const [sx, sy] = CORNER[i];
  const fix: V = [(-sx * f.w) / 2, (-sy * f.h) / 2];
  if (back !== null) {
    if (back % 2) fix[0] = ((back === 1 ? 1 : -1) * (f.flip ? -1 : 1) * f.w) / 2;
    else fix[1] = ((back === 2 ? 1 : -1) * f.h) / 2;
  }
  const from: V = [(sx * f.w) / 2 - fix[0], (sy * f.h) / 2 - fix[1]];
  const at = local(f, p);
  const to: V = [at[0] - fix[0], at[1] - fix[1]];
  let [kx, ky] = [from[0] ? to[0] / from[0] : 1, from[1] ? to[1] / from[1] : 1];
  if (!free) kx = ky = (to[0] * from[0] + to[1] * from[1]) / (from[0] ** 2 + from[1] ** 2);
  const lim = (k: number, n: number) => Math.min(4000 / n, Math.max(least / n, k));
  if (free) [kx, ky] = [lim(kx, f.w), lim(ky, f.h)];
  else kx = ky = lim(kx, Math.max(f.w, f.h));
  const c: V = [fix[0] * (1 - kx), fix[1] * (1 - ky)];
  const [u, v] = [Math.cos(f.a), Math.sin(f.a)];
  return { ...f, w: f.w * kx, h: f.h * ky, c: [f.c[0] + u * c[0] - v * c[1], f.c[1] + v * c[0] + u * c[1]] };
}
/** 여럿을 함께 45도 돌리거나(turn) 뒤집는다. 저마다 도는 것이 아니라 모인 모양 그대로 바뀐다. */
export function together(list: readonly Frame[], how: 'turn' | 'flip'): Frame[] {
  const { a } = list[0];
  const zero = { c: [0, 0] as V, a };
  const pts = list.flatMap((f) => corners(f)).map((p) => local(zero, p));
  const mid: V = [avg(pts, 0), avg(pts, 1)];
  const [u, v] = [Math.cos(a), Math.sin(a)];
  return list.map((f) => {
    const at = local(zero, f.c);
    const [x, y] = [at[0] - mid[0], at[1] - mid[1]];
    const [dx, dy]: V = how === 'turn' ? [(x - y) * Math.SQRT1_2, (x + y) * Math.SQRT1_2] : [-x, y];
    const c: V = [u * (mid[0] + dx) - v * (mid[1] + dy), v * (mid[0] + dx) + u * (mid[1] + dy)];
    return how === 'turn' ? { ...f, c, a: turnIn(f.a + STEP) } : { ...f, c, a: turnIn(2 * a - f.a), flip: !f.flip };
  });
}

/* ---------- 줄지어 놓기와 크기 맞추기 ---------- */
/**
 * 손잡이를 d만큼 끌었을 때 더 놓을 것들의 자리. 블록의 가로와 세로 방향으로 맞붙여 늘어놓고, 파티션끼리 맞닿으면 겹친다.
 * @param mirror 하나 걸러 하나씩 앞의 것을 거울에 비춘 모습으로 놓는다
 */
export function rowOf(f: Frame, d: V, mirror = true): { list: Frame[]; cols: number; rows: number } {
  const [x, y] = local({ c: [0, 0], a: f.a }, d);
  const [u, v] = [Math.cos(f.a), Math.sin(f.a)];
  /** 그쪽으로 놓일 것들이 처음 것에서 떨어진 거리 */
  const places = (n: number, size: number, way: V) => {
    const out = [0];
    // 하나 걸러 뒤집으면 맞닿는 변이 번갈아 바뀐다
    const other = mirror ? { ...f, a: f.a + Math.PI } : f;
    const back: V = [-way[0], -way[1]];
    for (let i = 1; i <= 60; i++) {
      const lap = mirror ? Math.min(...lapsAt(f, other, i % 2 ? way : back)) : Math.min(...lapsAt(f, f, way));
      const step = size - lap;
      const at = out[i - 1] + step;
      if (at - step / 2 > Math.abs(n)) break;
      out.push(at);
    }
    return out.map((q) => q * Math.sign(n));
  };
  const [xs, ys] = [places(x, f.w, [u * Math.sign(x), v * Math.sign(x)]), places(y, f.h, [-v * Math.sign(y), u * Math.sign(y)])];
  const list: Frame[] = [];
  ys.forEach((dy, j) => xs.forEach((dx, i) => {
    if ((!i && !j) || list.length >= 300) return;
    const [side, over] = mirror ? [i % 2 > 0, j % 2 > 0] : [false, false];
    list.push({ ...f, c: [f.c[0] + u * dx - v * dy, f.c[1] + v * dx + u * dy], flip: side === over ? f.flip : !f.flip, a: over ? turnIn(f.a + Math.PI) : f.a });
  }));
  return { list, cols: xs.length, rows: ys.length };
}

/**
 * 치수에 맞는 크기로 바꾼 자리들. 맞붙여 놓은 것은 함께 늘리고, 벽에 붙은 것은 벽에 붙은 채로 둔다.
 * @param only 이것과, 이것에 맞붙은 것만 바꾼다
 */
export function refit(list: readonly SymAt[], scale: number, walls: readonly Wall[], only?: ReadonlySet<string>): Map<string, Frame> {
  const all = list.filter(({ s }) => s.y.mm && !s.y.free).map(({ s }) => ({ s, f: frameOf(s), k: s.y.mm! / scale / Math.max(...sides(s)) }));
  const out = new Map<string, Frame>();
  const seen = new Set<string>();
  for (const one of all) {
    if (seen.has(one.s.id)) continue;
    const group = [one];
    seen.add(one.s.id);
    for (let i = 0; i < group.length; i++)
      for (const o of all) if (!seen.has(o.s.id) && Math.abs(o.k / one.k - 1) < 0.03 && Math.abs(Math.sin(2 * (o.f.a - one.f.a))) < 0.03 && touch(group[i].f, o.f)) {
        seen.add(o.s.id);
        group.push(o);
      }
    if (Math.abs(one.k - 1) < 0.005 || (only && !group.some((g) => only.has(g.s.id)))) continue;
    const pts = group.flatMap((g) => corners(g.f));
    let base: V = [avg(pts, 0), avg(pts, 1)];
    for (const g of group) {
      const on = leans(g.f, walls);
      if (!on) continue;
      // 벽에 닿은 줄의 가운데를 붙들고 늘린다
      const u = unit(on.wall.a, on.wall.b);
      const { at, d } = onWall(g.f.c, on.wall);
      const n: V = [(g.f.c[0] - at[0]) / d, (g.f.c[1] - at[1]) / d];
      const t = (base[0] - at[0]) * u[0] + (base[1] - at[1]) * u[1];
      base = [at[0] + u[0] * t + (n[0] * on.wall.w) / 2, at[1] + u[1] * t + (n[1] * on.wall.w) / 2];
      break;
    }
    for (const { s, f, k } of group) out.set(s.id, { ...f, w: f.w * k, h: f.h * k, c: [base[0] + (f.c[0] - base[0]) * k, base[1] + (f.c[1] - base[1]) * k] });
  }
  return out;
}
const sides = (s: Stroke): V => { const f = frameOf(s); return [f.w, f.h]; };
const avg = (p: readonly V[], i: 0 | 1) => (Math.min(...p.map((q) => q[i])) + Math.max(...p.map((q) => q[i]))) / 2;
/** 변이 맞닿아 있는지. 모서리만 닿은 것은 아니다. */
export function touch(a: Frame, b: Frame): boolean {
  const q = corners(b).map((p) => local(a, p));
  const [x0, x1, y0, y1] = [Math.min(...q.map((p) => p[0])), Math.max(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[1]))];
  const [x, y] = [Math.min(x1, a.w / 2) - Math.max(x0, -a.w / 2), Math.min(y1, a.h / 2) - Math.max(y0, -a.h / 2)];
  return x > -1 && y > -1 && Math.max(x, y) > 2;
}

/* ---------- 모양 만들기 ---------- */
/** 처음 솎을 때 벗어나도 되는 거리. 긴 변이 2 m인 가구에서 3 mm쯤이다. */
const LOOSE = 6;
/** 블록 하나에 담는 숫자의 수. 넘으면 더 솎는다. */
const MOST = 3200;
/** 칠한 면이 이보다 넓으면 테두리만 그린다. 색을 옅게 깐 가구가 새까맣게 되지 않는다. */
const DARK = 0.12;

/**
 * 선과 면, 글로 블록의 모양을 만든다. 좌표는 y가 아래로 가는 임의의 단위다. 그려진 것이 없으면 null
 * @returns 모양과, 받은 좌표에서 모양의 좌표로 옮기는 값
 */
export function artOf(lines: readonly number[][], fills: readonly number[][] = [], texts: readonly { s: string; x: number; y: number; h: number; a: number }[] = []): { art: Art; x: number; y: number; k: number } | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const grow = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const l of [...lines, ...fills]) for (let i = 0; i + 1 < l.length; i += 2) grow(l[i], l[i + 1]);
  // 글만 있는 것은 서랍에 담지 않는다
  const long = Math.max(x1 - x0, y1 - y0);
  if (!(long > 0) || !Number.isFinite(long)) return null;
  const k = SIZE / long;
  const to = (l: readonly number[]) => l.map((n, i) => (n - (i % 2 ? y0 : x0)) * k);
  // 선 하나뿐이어도 폭과 높이가 0이 되지 않게 한다
  const [w, h] = [Math.max(40, Math.round((x1 - x0) * k)), Math.max(40, Math.round((y1 - y0) * k))];
  let f = fills.map(to).filter((l) => l.length >= 6);
  const rest = lines.map(to);
  if (f.reduce((n, l) => n + area(l), 0) > w * h * DARK) {
    rest.push(...f.map((l) => [...l, l[0], l[1]]));
    f = [];
  }
  let l = thin(rest, LOOSE);
  for (let e = LOOSE * 1.7, i = 0; i < 5 && count(l) > MOST; i++, e *= 1.7) l = thin(rest, e);
  if (count(l) > MOST) {
    let n = 0;
    l = l.filter((q) => (n += q.length) <= MOST);
  }
  const t = texts.map(({ s, x, y, h: high, a }): NonNullable<Art['t']>[number] => [s.slice(0, 40), Math.round((x - x0) * k), Math.round((y - y0) * k), Math.round(high * k), f3(a)])
    .filter((q) => q[1] > -SIZE * 0.1 && q[2] > -SIZE * 0.1 && q[1] < w + SIZE * 0.1 && q[2] < h + SIZE * 0.1 && q[3] > 0).slice(0, 12);
  f = f.map((q) => q.map(Math.round)).slice(0, 200);
  return { art: { w, h, l, ...(f.length && { f }), ...(t.length && { t }) }, x: x0, y: y0, k };
}
const count = (l: readonly number[][]) => l.reduce((n, q) => n + q.length, 0);
const area = (l: readonly number[]) => {
  let n = 0;
  for (let i = 0; i < l.length; i += 2) {
    const j = (i + 2) % l.length;
    n += l[i] * l[j + 1] - l[j] * l[i + 1];
  }
  return Math.abs(n) / 2;
};
const longOf = (l: readonly number[]) => {
  let n = 0;
  for (let i = 2; i < l.length; i += 2) n += Math.hypot(l[i] - l[i - 2], l[i + 1] - l[i - 1]);
  return n;
};

/** 끝이 맞닿은 선을 잇고, e보다 덜 벗어나는 점과 이미 그은 선에 겹치는 선을 뺀다. 긴 것부터 돌려준다. */
export function thin(lines: readonly number[][], e: number): number[][] {
  const big = lines.filter((l) => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 1 < l.length; i += 2) { x0 = Math.min(x0, l[i]); y0 = Math.min(y0, l[i + 1]); x1 = Math.max(x1, l[i]); y1 = Math.max(y1, l[i + 1]); }
    return l.length >= 4 && Math.max(x1 - x0, y1 - y0) > e * 1.5;
  });
  const list = chain(big, Math.max(1, e / 4)).map((l) => rdp(l, e).map(Math.round)).sort((a, b) => longOf(b) - longOf(a));
  // 겹친 선은 가까운 칸에 든 선하고만 견준다
  const cell = Math.max(60, e * 4);
  const grid = new Map<string, number[][]>();
  const each = (a: number[], f: (key: string) => void) => {
    const n = Math.max(1, Math.ceil(Math.hypot(a[2] - a[0], a[3] - a[1]) / (cell / 2)));
    const seen = new Set<string>();
    for (let i = 0; i <= n; i++) {
      const [x, y] = [Math.floor((a[0] + ((a[2] - a[0]) * i) / n) / cell), Math.floor((a[1] + ((a[3] - a[1]) * i) / n) / cell)];
      for (let p = x - 1; p <= x + 1; p++) for (let q = y - 1; q <= y + 1; q++) { const key = `${p},${q}`; if (!seen.has(key)) { seen.add(key); f(key); } }
    }
  };
  const covered = (x: number, y: number) => (grid.get(`${Math.floor(x / cell)},${Math.floor(y / cell)}`) ?? []).some((s) => {
    const [ux, uy] = [s[2] - s[0], s[3] - s[1]];
    const n = ux * ux + uy * uy;
    const t = n ? Math.max(0, Math.min(1, ((x - s[0]) * ux + (y - s[1]) * uy) / n)) : 0;
    return Math.hypot(x - s[0] - ux * t, y - s[1] - uy * t) <= e * 0.9;
  });
  return list.filter((l) => {
    let fresh = false;
    for (let i = 2; i < l.length && !fresh; i += 2) {
      const n = Math.max(1, Math.ceil(Math.hypot(l[i] - l[i - 2], l[i + 1] - l[i - 1]) / (e * 2)));
      for (let q = 0; q <= n && !fresh; q++) fresh = !covered(l[i - 2] + ((l[i] - l[i - 2]) * q) / n, l[i - 1] + ((l[i + 1] - l[i - 1]) * q) / n);
    }
    if (fresh) for (let i = 2; i < l.length; i += 2) {
      const s = [l[i - 2], l[i - 1], l[i], l[i + 1]];
      each(s, (key) => { const at = grid.get(key); if (at) at.push(s); else grid.set(key, [s]); });
    }
    return fresh;
  });
}
/** 끝점이 r 안에서 만나는 선들을 한 줄로 잇는다 */
function chain(lines: readonly number[][], r: number): number[][] {
  const left = lines.map((l) => [...l]);
  const used = new Uint8Array(left.length);
  const cell = r * 2;
  const ends = new Map<string, number[]>();
  const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  left.forEach((l, i) => { for (const [x, y] of [[l[0], l[1]], [l[l.length - 2], l[l.length - 1]]]) { const k = key(x, y); const at = ends.get(k); if (at) at.push(i); else ends.set(k, [i]); } });
  /** 이 자리에서 이어질 아직 쓰지 않은 선. 거꾸로 이어야 하면 뒤집어 준다. */
  const next = (x: number, y: number): number[] | null => {
    const [p, q] = [Math.floor(x / cell), Math.floor(y / cell)];
    for (let i = p - 1; i <= p + 1; i++) for (let j = q - 1; j <= q + 1; j++)
      for (const n of ends.get(`${i},${j}`) ?? []) {
        if (used[n]) continue;
        const l = left[n];
        const head = Math.hypot(l[0] - x, l[1] - y) < r;
        if (!head && Math.hypot(l[l.length - 2] - x, l[l.length - 1] - y) >= r) continue;
        used[n] = 1;
        return head ? l : back(l);
      }
    return null;
  };
  const out: number[][] = [];
  left.forEach((l, i) => {
    if (used[i]) return;
    used[i] = 1;
    let now = l;
    const shut = () => now.length > 4 && Math.hypot(now[0] - now[now.length - 2], now[1] - now[now.length - 1]) < r;
    for (let pass = 0; pass < 2; pass++) {
      for (let more: number[] | null; !shut() && (more = next(now[now.length - 2], now[now.length - 1])); ) for (let q = 2; q < more.length; q++) now.push(more[q]);
      now = back(now);
    }
    out.push(now);
  });
  return out;
}
const back = (l: readonly number[]) => {
  const o: number[] = [];
  for (let i = l.length - 2; i >= 0; i -= 2) o.push(l[i], l[i + 1]);
  return o;
};
/** 이어진 점 가운데 선에서 e보다 덜 벗어난 것을 뺀다 */
export function rdp(p: readonly number[], e: number): number[] {
  const n = p.length / 2;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const todo = [[0, n - 1]];
  while (todo.length) {
    const [a, b] = todo.pop()!;
    const [ax, ay, bx, by] = [p[a * 2], p[a * 2 + 1], p[b * 2], p[b * 2 + 1]];
    const [ux, uy] = [bx - ax, by - ay];
    const l = ux * ux + uy * uy;
    let [far, at] = [e, -1];
    for (let i = a + 1; i < b; i++) {
      // 갔다가 되돌아온 선도 있으므로, 곧은 줄이 아니라 두 점 사이의 토막에서 잰다
      const [x, y] = [p[i * 2] - ax, p[i * 2 + 1] - ay];
      const t = l ? Math.max(0, Math.min(1, (x * ux + y * uy) / l)) : 0;
      const d = Math.hypot(x - ux * t, y - uy * t);
      if (d > far) [far, at] = [d, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    todo.push([a, at], [at, b]);
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1]);
  return out;
}
