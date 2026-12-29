import { clip } from './plate';
import { SIZE, type Frame, type SymItem } from './symbols';
import { segsIn, type Plate } from './under';

/*
 * PDF 도면의 선에서 블록과 닮은 그림을 찾아, 그 블록의 실제 크기로 축척을 짐작한다.
 * 먼저 닫힌 고리(변기의 둥근 테, 침대의 테두리)끼리 모양을 견주고, 닮았으면 블록 전체를 그 자리에 얹어 나머지 선도 맞는지 본다.
 * 벽에 붙어 있거나 다른 선이 섞여 있어도 되도록, 블록의 선이 도면에 있는지를 그 반대보다 무겁게 본다.
 */
export interface Hit {
  /** 블록의 이름표와 이름 */
  id: string;
  n: string;
  /** 놓인 자리(pt) */
  at: Frame;
  /** 이 블록대로라면 1pt가 몇 mm인지 */
  mm: number;
}
export interface Sought {
  /** 1pt가 실제로 몇 mm인지 */
  mm: number;
  hits: Hit[];
  score: number;
}

/** 크기가 웬만큼 정해져 있어 축척의 근거가 되는 종류. 문은 너비가 제각각이라 보지 않는다. */
const KINDS: Partial<Record<SymItem['k'], number>> = { wet: 1, seat: 0.8, table: 0.8, desk: 0.6, store: 0.45 };
/** 직접 그리거나 도면에서 가져온 블록 */
const mine = (s: SymItem) => !s.id.startsWith('std:');
const trust = (s: SymItem) => (mine(s) ? (s.k === 'door' ? 0 : 1) : KINDS[s.k] ?? 0);
/** 찾아볼 블록인지. 크기를 모르거나 마음대로 늘리는 것은 근거가 되지 않는다. */
export const useful = (s: SymItem) => !!s.mm && !s.free && trust(s) > 0;

/** 고리를 견줄 때 나누는 방향의 수. 네 방향으로 돌려 볼 수 있게 4의 배수다. */
const WAYS = 24;
/** 고리의 모양과 가로세로 비가 이만큼까지 달라도 견주어 본다 */
const [ODD, STRETCH] = [0.1, 1.17];
/** 블록 크기의 이만큼 안에 선이 있으면 맞는 것으로 본다 */
const SLACK = 0.045;
/** 그 자리에 있는 선이 블록의 선보다 이만큼 많으면 견주지 않는다 */
const CROWD = 2.4;
/** 같은 축척으로 보는 차이. 같은 물건도 제품마다 크기가 조금씩 다르다. */
const SAME = 0.075;
/** 도면의 축척으로 보는 범위(분모) */
const [LEAST, MOST] = [5, 2000];
const PT_MM = 25.4 / 72;
/** 한 번에 이만큼(ms) 셈하고 화면에 차례를 넘긴다 */
const TURN = 24;
/** 모두 이만큼(ms) 살피고 나면 그때까지 찾은 것으로 정한다. 많이 되풀이된 그림부터 보므로 뒤의 것은 덜 중요하다. */
const LONG = 5000;

type P = [number, number];
interface Ring { x: number; y: number; w: number; h: number; sig: Float64Array }

/** 점들이 닫힌 고리면 그 크기와 모양 */
function ringOf(p: ArrayLike<number>, n: number, from = 0): Ring | null {
  if (n < 4) return null;
  let [x0, y0, x1, y1, long] = [Infinity, Infinity, -Infinity, -Infinity, 0];
  for (let i = 0; i < n; i++) {
    const [x, y] = [p[(from + i) * 2], p[(from + i) * 2 + 1]];
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    if (i) long += Math.hypot(x - p[(from + i) * 2 - 2], y - p[(from + i) * 2 - 1]);
  }
  const [w, h] = [x1 - x0, y1 - y0];
  const e = from + n - 1;
  // 변기의 둥근 테처럼 물통 쪽이 트인 것도 고리로 본다
  if (!w || !h || Math.hypot(p[e * 2] - p[from * 2], p[e * 2 + 1] - p[from * 2 + 1]) > long * 0.3) return null;
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  const sig = new Float64Array(WAYS);
  for (let i = 0; i < n; i++) {
    const [a, b] = [from + i, from + ((i + 1) % n)];
    const [ax, ay, bx, by] = [((p[a * 2] - cx) * 2) / w, ((p[a * 2 + 1] - cy) * 2) / h, ((p[b * 2] - cx) * 2) / w, ((p[b * 2 + 1] - cy) * 2) / h];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.12));
    for (let k = 0; k < steps; k++) {
      const [x, y] = [ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps];
      const way = (Math.round((Math.atan2(y, x) / (2 * Math.PI)) * WAYS) + WAYS) % WAYS;
      sig[way] = Math.max(sig[way], Math.hypot(x, y));
    }
  }
  // 가운데를 둘러싸지 않는 것은 고리가 아니다
  if (sig.some((r) => !r)) return null;
  return { x: cx, y: cy, w, h, sig };
}

/* ---------- 도면의 고리 ---------- */
interface Group { r: Ring; at: P[] }
/** 도면의 닫힌 고리들. 같은 크기와 모양은 한데 묶는다. */
function ringsIn(p: Plate): Group[] {
  const most = Math.min(p.w, p.h) * 0.4;
  const rings: Ring[] = [];
  const add = (r: Ring | null) => { if (r && Math.max(r.w, r.h) >= 3 && Math.min(r.w, r.h) >= 1.5 && Math.max(r.w, r.h) <= most) rings.push(r); };
  /** 끝이 열린 선들. 끝이 맞닿은 것끼리 이으면 고리가 되기도 한다. */
  const open: number[][] = [];
  for (let i = 0; i < p.fill.length; i++) {
    if (p.fill[i]) continue;
    const [s, e] = [p.from[i], p.from[i + 1]];
    const gap = Math.hypot(p.xy[s * 2] - p.xy[e * 2 - 2], p.xy[s * 2 + 1] - p.xy[e * 2 - 1]);
    if (gap < 0.05 && e - s > 3) add(ringOf(p.xy, e - s, s));
    else {
      let long = 0;
      for (let j = s + 1; j < e && long <= most; j++) long = Math.max(long, Math.hypot(p.xy[j * 2] - p.xy[j * 2 - 2], p.xy[j * 2 + 1] - p.xy[j * 2 - 1]));
      if (long <= most) open.push(Array.from(p.xy.subarray(s * 2, e * 2)));
    }
  }
  /** 끝점의 자리마다 거기서 끝나는 선들 */
  const ends = new Map<string, number[]>();
  const key = (x: number, y: number) => `${Math.round(x * 5)} ${Math.round(y * 5)}`;
  open.forEach((l, i) => { for (const k of [key(l[0], l[1]), key(l[l.length - 2], l[l.length - 1])]) { const had = ends.get(k); if (had) had.push(i); else ends.set(k, [i]); } });
  const used = new Uint8Array(open.length);
  const back = (l: number[]) => { const out: number[] = []; for (let i = l.length - 2; i >= 0; i -= 2) out.push(l[i], l[i + 1]); return out; };
  for (let i = 0; i < open.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let line = open[i];
    let parts = 1;
    // 두 선만 만나는 끝을 따라 이어 간다
    for (let turn = 0; turn < 2; turn++) {
      while (parts < 64) {
        const [x, y] = [line[line.length - 2], line[line.length - 1]];
        const next = (ends.get(key(x, y)) ?? []).filter((j) => !used[j]);
        if (next.length !== 1) break;
        used[next[0]] = 1;
        const l = open[next[0]];
        line = [...line, ...(key(l[0], l[1]) === key(x, y) ? l : back(l)).slice(2)];
        parts++;
      }
      line = back(line);
    }
    add(ringOf(line, line.length / 2));
  }
  const groups = new Map<string, Group>();
  for (const r of rings) {
    const k = [Math.round(r.w * 4), Math.round(r.h * 4), ...Array.from(r.sig, (n) => Math.round(n * 8))].join();
    const g = groups.get(k);
    if (!g) groups.set(k, { r, at: [[r.x, r.y]] });
    else if (!g.at.some(([x, y]) => Math.abs(x - r.x) + Math.abs(y - r.y) < 0.5)) g.at.push([r.x, r.y]);
  }
  // 많이 되풀이된 것일수록 블록일 것 같다
  return [...groups.values()].sort((a, b) => b.at.length - a.at.length).slice(0, 2500);
}

/* ---------- 블록 ---------- */
interface Shape {
  s: SymItem;
  /** 견줄 고리, 그 고리에서 떨어진 점들, 그 가운데 고리와 나란하지 않은 것이 얼마나 되는지(0~1) */
  rings: { r: Ring; rest: boolean[]; own: number }[];
  pts: P[];
  /** 선을 모두 이은 길이 */
  long: number;
  segs: [number, number, number, number][];
}
const away = (x: number, y: number, ax: number, ay: number, bx: number, by: number) => {
  const l = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = l ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l)) : 0;
  return Math.hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t);
};
const shapes = new WeakMap<SymItem, Shape | null>();
function shapeOf(s: SymItem): Shape | null {
  let out = shapes.get(s);
  if (out !== undefined) return out;
  const segs = s.l.flatMap((l) => { const o: Shape['segs'] = []; for (let i = 2; i < l.length; i += 2) o.push([l[i - 2], l[i - 1], l[i], l[i + 1]]); return o; });
  const all = segs.reduce((n, [a, b, c, d]) => n + Math.hypot(c - a, d - b), 0);
  const step = all / 170;
  const line: P[] = [];
  let left = step / 2;
  for (const [a, b, c, d] of segs) {
    const l = Math.hypot(c - a, d - b);
    for (; left < l; left += step) line.push([a + ((c - a) * left) / l, b + ((d - b) * left) / l]);
    left -= l;
  }
  // 띄엄띄엄 보아야 맞지 않는 것을 일찍 안다
  const pts = Array.from({ length: 7 }, (_, i) => line.filter((_p, j) => j % 7 === i)).flat();
  const rings = s.l.flatMap((l) => {
    const r = ringOf(l, l.length / 2);
    if (!r || r.w < s.w * 0.3 || r.h < s.h * 0.3) return [];
    const gap = pts.map(([x, y]) => { let n = Infinity; for (let i = 2; i < l.length; i += 2) n = Math.min(n, away(x, y, l[i - 2], l[i - 1], l[i], l[i + 1])); return n; });
    const share = (least: number) => gap.filter((n) => n >= SIZE * least).length / gap.length;
    // 네모 하나뿐인 책상은 어디에나 맞고, 두 겹 네모는 벽으로 둘러싼 방과 가리기 어렵다
    return share(0.012) >= 0.22 && share(0.07) >= 0.04 ? [{ r, rest: gap.map((n) => n >= SIZE * 0.012), own: Math.min(1, share(0.07) / 0.2) }] : [];
  });
  out = rings.length && segs.length < 2500 ? { s, rings, pts, long: all, segs } : null;
  shapes.set(s, out);
  return out;
}

/* ---------- 견주기 ---------- */
/** 블록의 고리를 돌리고(90도씩) 뒤집었을 때의 모양과 얼마나 다른지 */
function odd(a: Ring, b: Ring, turn: number, flip: boolean): number {
  let n = 0;
  for (let k = 0; k < WAYS; k++) {
    const i = (k - (turn * WAYS) / 4 + WAYS) % WAYS;
    n += Math.abs(a.sig[k] - b.sig[flip ? (WAYS / 2 - i + WAYS) % WAYS : i]);
  }
  return n / WAYS;
}
interface Match { shape: Shape; mm: number; score: number; own: number; /** 고리의 가운데에서 블록의 가운데까지 */ off: P; /** 같은 그림이 되풀이된 자리 가운데 정말 이 블록인 것의 수 */ times: number; f: Omit<Frame, 'c'>; exact: boolean }
/** 블록을 그 고리의 자리에 얹어 본다 */
function lay(p: Plate, g: Group, at: P, shape: Shape, of: Shape['rings'][number], turn: number, flip: boolean): Match | null {
  const { s } = shape;
  const [rw, rh] = turn % 2 ? [of.r.h, of.r.w] : [of.r.w, of.r.h];
  const [kx, ky] = [g.r.w / rw, g.r.h / rh];
  if (Math.max(kx, ky) / Math.min(kx, ky) > STRETCH) return null;
  const k = Math.sqrt(kx * ky);
  const mm = s.mm! / SIZE / k;
  if (mm < PT_MM * LEAST || mm > PT_MM * MOST) return null;
  const a = (turn * Math.PI) / 2;
  const [cos, sin, side] = [Math.round(Math.cos(a)), Math.round(Math.sin(a)), flip ? -1 : 1];
  const spin = (x: number, y: number): P => { const [i, j] = [(x - s.w / 2) * k * side, (y - s.h / 2) * k]; return [cos * i - sin * j, sin * i + cos * j]; };
  const [ox, oy] = spin(of.r.x, of.r.y);
  const [cx, cy] = [at[0] - ox, at[1] - oy];
  const [hw, hh] = turn % 2 ? [(s.h * k) / 2, (s.w * k) / 2] : [(s.w * k) / 2, (s.h * k) / 2];
  const slack = Math.max(0.3, Math.max(hw, hh) * 2 * SLACK);
  const near = segsIn(p, [cx - hw - slack, cy - hh - slack, cx + hw + slack, cy + hh + slack]);
  if (!near.length || near.length > 1500) return null;
  // 선이 빽빽한 데는 무엇을 얹어도 맞는 것처럼 보인다
  let ink = 0;
  for (const [ax, ay, bx, by] of near) {
    const c = clip([cx - hw, cy - hh, cx + hw, cy + hh], ax, ay, bx, by);
    if (c) ink += Math.hypot(c[2] - c[0], c[3] - c[1]);
  }
  if (ink > shape.long * k * CROWD) return null;
  let [hit, rest, all] = [0, 0, 0];
  let miss = shape.pts.length * 0.22;
  for (let i = 0; i < shape.pts.length; i++) {
    const q = spin(...shape.pts[i]);
    const [x, y] = [q[0] + cx, q[1] + cy];
    const on = near.some(([ax, ay, bx, by]) => away(x, y, ax, ay, bx, by) < slack);
    if (of.rest[i]) { all++; if (on) rest++; }
    if (on) hit++; else if (--miss < 0) return null;
  }
  if (rest / all < 0.68) return null;
  /** 블록이 차지한 자리에 있는, 블록에는 없는 선이 적을수록 좋다 */
  const own = shape.segs.map(([ax, ay, bx, by]) => [...spin(ax, ay), ...spin(bx, by)]);
  let [seen, mine] = [0, 0];
  const step = Math.max(hw, hh) / 14;
  for (const [ax, ay, bx, by] of near) {
    const l = Math.hypot(bx - ax, by - ay);
    const n = Math.min(60, Math.ceil(l / step));
    for (let i = 0; i < n; i++) {
      const [x, y] = [ax + ((bx - ax) * (i + 0.5)) / n - cx, ay + ((by - ay) * (i + 0.5)) / n - cy];
      if (Math.abs(x) > hw * 0.92 || Math.abs(y) > hh * 0.92) continue;
      seen++;
      if (own.some(([px, py, qx, qy]) => away(x, y, px, py, qx, qy) < slack * 1.4)) mine++;
    }
  }
  const back = seen ? mine / seen : 0;
  if (back < 0.5) return null;
  return { shape, mm, own: of.own, score: (hit / shape.pts.length) * 0.3 + (rest / all) * 0.4 + back * 0.3, off: [-ox, -oy], times: 1, f: { a, w: s.w * k, h: s.h * k, flip }, exact: Math.abs(kx / ky - 1) < 0.012 };
}

/** 고리의 크기가 같은 자리마다 블록도 맞는지 몇 군데를 보고, 모두 몇 번 되풀이되었는지 어림한다 */
function repeats(g: Group, again: (at: P) => Match | null): number {
  const rest = g.at.slice(1);
  if (!rest.length) return 1;
  const some = rest.filter((_, i) => i % Math.ceil(rest.length / 5) === 0);
  return 1 + (rest.length * some.filter((at) => (again(at)?.score ?? 0) > 0.74).length) / some.length;
}

/** @param alive 꺼지면 그만둔다 */
export async function seekBlocks(p: Plate, items: readonly SymItem[], alive: () => boolean = () => true): Promise<Sought[]> {
  const shapes = items.filter(useful).flatMap((s) => shapeOf(s) ?? []);
  const groups = p.fill.length && shapes.length ? ringsIn(p) : [];
  const found: { g: Group; list: Match[] }[] = [];
  const start = performance.now();
  let t = start;
  for (const g of groups) {
    const list: Match[] = [];
    for (const shape of shapes) {
      let best: { m: Match; again: (at: P) => Match | null } | null = null;
      for (const of of shape.rings) for (let turn = 0; turn < 4; turn++) for (const flip of [false, true]) {
        if (odd(g.r, of.r, turn, flip) > ODD) continue;
        const m = lay(p, g, g.at[0], shape, of, turn, flip);
        if (m && m.score > (best?.m.score ?? 0.74)) best = { m, again: (at) => lay(p, g, at, shape, of, turn, flip) };
      }
      if (best) list.push({ ...best.m, times: repeats(g, best.again) });
    }
    if (list.length) found.push({ g, list });
    if (performance.now() - t > TURN) {
      await new Promise((ok) => setTimeout(ok));
      if (!alive()) return [];
      t = performance.now();
      if (t - start > LONG) break;
    }
  }
  return vote(found);
}

/** 그림마다 짐작한 축척을 모아, 가장 많은 그림이 가리키는 것부터 고른다 */
function vote(found: { g: Group; list: Match[] }[]): Sought[] {
  const out: Sought[] = [];
  let left = found;
  while (left.length && out.length < 3) {
    let best: { score: number; from: { g: Group; m: Match }[] } = { score: 0, from: [] };
    for (const mid of left.flatMap((x) => x.list.map((m) => Math.log(m.mm)))) {
      let score = 0;
      const from: typeof best.from = [];
      for (const { g, list } of left) {
        const near = list.filter((m) => Math.abs(Math.log(m.mm) - mid) < SAME);
        if (!near.length) continue;
        const m = near.reduce((a, b) => (weigh(b) > weigh(a) ? b : a));
        from.push({ g, m });
        score += weigh(m);
      }
      if (score > best.score) best = { score, from };
    }
    if (best.score < 0.5) break;
    // 직접 가져온 블록과 똑같은 그림이 있으면 그것만으로 셈한다. 나머지는 제품마다 크기가 달라 어림이다.
    const sure = best.from.filter(({ m }) => mine(m.shape.s) && m.exact && m.score > 0.95);
    const base = (sure.length ? sure : best.from).map(({ m }) => ({ v: m.mm, w: weigh(m) ** 2 })).sort((a, b) => a.v - b.v);
    const half = base.reduce((n, b) => n + b.w, 0) / 2;
    let sum = 0;
    const mid = base.findIndex((b) => (sum += b.w) >= half);
    const even = Math.abs(sum - half) < 1e-9 && base[mid + 1];
    // 크기만 같고 다른 그림이 섞여 있으면 본 것만 센다
    const hits = best.from.flatMap(({ g, m }) => (m.times > g.at.length * 0.6 ? g.at : g.at.slice(0, 1)).map(([x, y]): Hit => ({ id: m.shape.s.id, n: m.shape.s.n, at: { ...m.f, c: [x + m.off[0], y + m.off[1]] }, mm: m.mm })));
    out.push({ mm: even ? (base[mid].v + even.v) / 2 : base[mid].v, hits: apart(hits).slice(0, 300), score: best.score });
    const used = new Set(best.from.map(({ g }) => g));
    left = left.filter((x) => !used.has(x.g));
  }
  return out;
}
/** 겨우 맞은 것은 아주 조금만 믿는다. 선이 많은 도면에서는 아무 블록이나 겨우 맞는 데가 꼭 있다. 같은 그림이 여러 곳에 있으면 더 믿는다. */
const firm = (score: number) => Math.min(1, Math.max(0, (score - 0.72) / 0.22)) ** 1.5;
const weigh = (m: Match) => firm(m.score) * Math.sqrt(m.times) * m.own * trust(m.shape.s) * (mine(m.shape.s) && m.exact ? 1.6 : 1);
/** 한 그림을 고리마다 따로 찾은 것은 하나로 센다 */
function apart(hits: Hit[]): Hit[] {
  const out: Hit[] = [];
  for (const h of hits) if (!out.some((o) => Math.hypot(o.at.c[0] - h.at.c[0], o.at.c[1] - h.at.c[1]) < Math.min(h.at.w, h.at.h, o.at.w, o.at.h) * 0.5)) out.push(h);
  return out;
}

/** 찾은 블록을 '양변기 3개, 세면대 2개'처럼 적는다 */
export function namesOf(hits: readonly Hit[], most = 3): string {
  const n = new Map<string, number>();
  for (const h of hits) { const name = h.n.replace(/\s+\d[\d×x]*$/, ''); n.set(name, (n.get(name) ?? 0) + 1); }
  const list = [...n].sort((a, b) => b[1] - a[1]);
  return list.slice(0, most).map(([name, c]) => `${name} ${c}개`).join(', ') + (list.length > most ? ' 등' : '');
}
