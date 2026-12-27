import { uid } from '../core/model';
import { dimEnds, dimStroke, dimText, firstRow, normal, redim, upright, type DimStyle } from './dims';
import { fixDims, type Draft, type Field } from './field';
import { place, type Stroke } from './ink';
import { MM } from './look';
import type { Guide } from './osnap';
import { dist, meet, onWall, openSide, TOUCH, unit, type V } from './walls';

/*
 * 제도펜. 방향을 긋고 길이를 적으면 그 길이의 벽과 치수가 함께 놓이고, 그 끝에서 다음 선이 이어진다.
 * 방향은 늘 45도 단위다. 좌표는 모두 첫 쪽의 좌표이고, 종이 1은 MM밀리미터다.
 */
const HALF = Math.SQRT1_2;
/** 오른쪽부터 시계 방향으로 45도씩. 가로세로는 꼭 맞게 떨어져야 하므로 삼각함수로 셈하지 않는다. */
const WAYS: V[] = [[1, 0], [HALF, HALF], [0, 1], [-HALF, HALF], [-1, 0], [-HALF, -HALF], [0, -1], [HALF, -HALF]];
export const wayOf = ([x, y]: V): V => WAYS[(Math.round(Math.atan2(y, x) / (Math.PI / 4)) + 8) % 8];
/**
 * 펜의 움직임에서 방향을 읽는다(화면의 px). 콕 누를 때도 펜은 조금 미끄러지므로, 뚜렷이 그은 것만 그은 방향으로 읽고 나머지는 끝점에서 가리킨 쪽으로 읽는다.
 * @param end 이어 그릴 끝점. 첫 선이면 null
 * @returns to는 방향, drawn은 그은 것으로 보았는지
 */
export function readWay(end: V | null, from: V, at: V, drawn = false): { to: V; drawn: boolean } {
  const move: V = [at[0] - from[0], at[1] - from[1]];
  const long = Math.hypot(...move);
  // 끝점에 대고 그었으면 짧아도 그은 것이다. 끝점과 펜을 댄 데가 조금 어긋나 있어 가리킨 쪽으로 읽으면 틀린다.
  if (!end || drawn || long >= (dist(end, from) < AT_END ? DRAWN / 2 : DRAWN)) return { to: move, drawn: true };
  return { to: [at[0] - end[0], at[1] - end[1]], drawn: false };
}
/** 이만큼(px) 움직이면 그은 것이고, 끝점에서 이만큼 안이면 끝점에 댄 것이다 */
const DRAWN = 40;
export const AT_END = 34;
/** 길이를 적지 않고 그은 만큼 둘 때 끊는 단위(mm) */
const ROUND = 10;
/** 시작점에서 이만큼(mm) 안에 닿았는데 꼭 맞지 않으면 알린다 */
const [NEAR, FAR] = [6, 300];
const f3 = (n: number) => +n.toFixed(3);

/** 한 번에 고를 수 있는 길이 */
export interface Stop { label: string; mm: number }
export interface LineInfo {
  /** 선이나 방향이 바뀔 때마다 달라진다 */
  n: number;
  /** 다음 선의 방향을 기다리는 중. 아니면 길이를 적는 중이다. */
  waiting: boolean;
  /** 이미 놓은 선의 수 */
  lines: number;
  text: string;
  typed: boolean;
  /** 손으로 그은 길이 */
  drawn: string;
  stops: Stop[];
  /** 시작점과 조금 어긋났을 때 알릴 말 */
  note: string;
}
/** 달라붙을 길이(종이의 좌표). from은 그 길이와 나란한 점 */
export type Halt = Pick<Guide, 'l'> & Partial<Guide>;
const LEVEL = '시작점과 나란히';
interface Host {
  /** a에서 u 쪽으로 긋다가 펜 끝 p에 가까운 점과 나란해지는 길이들 */
  halts: (a: V, u: V, p: V, first: V | null) => Halt[];
  /** 달라붙게 해 두었는지 */
  snapping: () => boolean;
  pages: () => Record<number, readonly Stroke[]>;
  field: () => Field;
  /** 쪽 하나의 높이 */
  high: () => number;
  style: () => DimStyle;
  pen: () => { c: string; w: number };
  commit: (d: Draft) => void;
  changed: (i: LineInfo | null) => void;
}

export class LinePen {
  /** 지나온 점들. 마지막 점에서 다음 선이 나간다. */
  private pts: V[] = [];
  /** 놓은 치수. 적지 않은 선은 null */
  private dims: (string | null)[] = [];
  private way: V | null = null;
  /** 그은 길이(mm) */
  private drawn = 0;
  private typed: string | null = null;
  /** 펜을 아직 떼지 않았다 */
  private moving = false;
  private n = 0;

  constructor(private host: Host) {}

  /** 이어서 그리는 중인지 */
  get open() {
    return this.pts.length > 0;
  }
  /** 길이를 적는 중인지 */
  get asking() {
    return !!this.way && !this.moving;
  }
  /** 놓은 선의 수 */
  get lines() {
    return this.dims.length;
  }
  get typing() {
    return !!this.typed;
  }
  get from(): V | null {
    return this.pts[this.pts.length - 1] ?? null;
  }
  get first(): V | null {
    return this.pts[0] ?? null;
  }
  /** 지금 길이(mm) */
  get long() {
    return this.typed ? +this.typed : this.drawn;
  }
  /** 놓일 선 */
  get span(): { a: V; b: V } | null {
    const a = this.from;
    return a && this.way && this.long > 0 ? { a, b: this.end(this.long) } : null;
  }

  start(p: V) {
    this.pts = [[f3(p[0]), f3(p[1])]];
    this.dims = [];
    this.turnTo(null);
  }
  /**
   * 방향과 길이를 잡는다.
   * @param v 끝점에서 펜까지, 또는 펜으로 그은 만큼. 길이는 이것의 방향 쪽 길이다.
   * @param reach 멈출 자리에 이만큼 가까우면 달라붙는다
   * @param to 방향을 따로 읽은 것
   * @returns 달라붙은 자리
   */
  aim(v: V, reach: number, done: boolean, to = v): Halt | null {
    const { way, mm, stop } = this.peek(v, reach, to);
    this.way = way;
    this.typed = null;
    this.moving = !done;
    this.drawn = mm;
    if (done) this.n++;
    this.tell();
    return stop;
  }
  /** 그 자리에서 펜을 떼면 놓일 방향과 길이 */
  peek(v: V, reach: number, to = v): { way: V; mm: number; stop: Halt | null } {
    const way = wayOf(to);
    const l = v[0] * way[0] + v[1] * way[1];
    const a = this.from!;
    const near = ({ l: x }: Halt) => Math.abs(x - l);
    const stop = this.host.halts(a, way, [a[0] + v[0], a[1] + v[1]], this.pts.length > 2 ? this.first : null)
      .concat(this.host.snapping() ? this.stops(way).filter((s) => s.label !== LEVEL).map((s): Halt => ({ l: s.mm / MM })) : [])
      .filter((x) => near(x) < reach).sort((x, y) => near(x) - near(y))[0] ?? null;
    return { way, mm: stop ? Math.round(stop.l * MM) : Math.max(ROUND, Math.round((l * MM) / ROUND) * ROUND), stop };
  }
  key(d: string) {
    if (this.asking) this.type(((this.typed ?? '') + d).replace(/^0+/, '').slice(0, 6));
  }
  back() {
    if (this.asking) this.type((this.typed ?? '').slice(0, -1));
  }
  /** 맞은편 벽까지처럼 셈해 둔 길이를 고른다 */
  take(mm: number) {
    if (this.asking) this.type(String(mm));
  }
  private type(s: string) {
    this.typed = s || null;
    this.tell();
  }

  /** 지금 선을 놓고 다음 방향을 기다린다. 시작점으로 돌아왔으면 끝낸다. */
  next(): void {
    if (!this.span) return;
    this.put();
    const [a, b] = [this.first!, this.from!];
    if (this.pts.length > 3 && dist(a, b) < TOUCH) return this.end0();
    this.turnTo(null);
  }
  /** 적던 선을 놓고 끝낸다 */
  close() {
    if (!this.open) return;
    if (this.asking && this.span) this.put();
    this.end0();
  }
  /** 긋던 선을 버린다. 긋던 것이 없으면 이어 그리기를 끝낸다. */
  drop() {
    if (this.way) this.turnTo(null);
    else this.end0();
    // 시작점만 찍어 둔 것은 남길 것이 없다
    if (this.pts.length === 1) this.end0();
  }
  clear() {
    this.type('');
  }
  /** 방금 놓은 선이 되돌려졌다. 그 앞의 점에서 다시 잇는다. */
  undone() {
    this.pts.pop();
    this.dims.pop();
    if (this.pts.length < 2) this.end0();
    else this.turnTo(null);
  }
  private end0() {
    if (!this.pts.length) return;
    this.pts = [];
    this.dims = [];
    this.way = this.typed = null;
    this.moving = false;
    this.host.changed(null);
  }
  private turnTo(way: V | null) {
    this.way = way;
    this.typed = null;
    this.moving = false;
    this.n++;
    this.tell();
  }

  /** 지금 방향으로 mm만큼 간 자리. 시작점이나 벽의 모서리와 같은 자리면 그 좌표를 그대로 쓴다. */
  private end(mm: number): V {
    const [a, u] = [this.from!, this.way!];
    const p: V = [f3(a[0] + (u[0] * mm) / MM), f3(a[1] + (u[1] * mm) / MM)];
    const same = [this.first!, ...this.host.field().walls.flatMap((w) => [w.a, w.b])].find((q) => dist(p, q) < TOUCH);
    return same && dist(same, a) > TOUCH ? [...same] : p;
  }
  /** 이 방향으로 가다가 시작점과 나란해지거나 벽에 닿는 길이 */
  private stops(u = this.way!): Stop[] {
    const [a, s] = [this.from!, this.first!];
    const out: Stop[] = [];
    const far = (p: V): V => [(p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1], Math.abs((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0])];
    if (this.pts.length > 2) {
      const [l, off] = far(s);
      if (l > 1) out.push({ label: off < TOUCH ? '시작점까지' : LEVEL, mm: Math.round(l * MM) });
    }
    let least = Infinity;
    for (const w of this.host.field().walls) {
      const x = meet(a, u, w.a, unit(w.a, w.b));
      // 나란한 벽은 그 끝까지
      const at = x ? (onWall(x, w).d < TOUCH ? [x] : []) : [w.a, w.b].filter((p) => far(p)[1] < TOUCH);
      for (const p of at) { const [l] = far(p); if (l > 1 && l < least) least = l; }
    }
    const mm = Math.round(least * MM);
    if (Number.isFinite(least) && !out.some((q) => Math.abs(q.mm - mm) < 2)) out.push({ label: '벽까지', mm });
    return out;
  }

  private put() {
    const { a, b } = this.span!;
    const pages = this.host.pages();
    const h = this.host.high();
    const { c, w } = this.host.pen();
    const at = Date.now();
    const next = new Map<number, Stroke[]>();
    const add = (s: Stroke, y: number) => {
      const page = Math.max(0, Math.floor(y / h));
      next.set(page, [...(next.get(page) ?? pages[page] ?? []), page ? place(s, 1, 0, -page * h) : s]);
    };
    add({ id: uid(), t: 'pen', c, w, p: [...a, 0.5, ...b, 0.5], g: { k: 'line', p: [...a, ...b] }, at, ms: 0 }, a[1]);
    let dim: string | null = null;
    if (this.typed) {
      const st = this.host.style();
      const [p, q] = upright(a, b);
      dim = uid();
      add(dimStroke(p, q, { v: +this.typed, k: st.k, o: openSide(p, q, normal(p, q), this.host.field().walls) * firstRow(st) }, st.h, { id: dim, at }), (a[1] + b[1]) / 2);
    }
    this.pts.push(b);
    this.dims.push(dim);
    this.outward(next, pages, h);
    this.host.commit(fixDims(pages, next, h));
  }
  /** 이어 그린 선이 꺾이면 치수를 모두 바깥쪽에 놓는다. 손으로 옮긴 치수는 그대로 둔다. */
  private outward(next: Map<number, Stroke[]>, pages: Record<number, readonly Stroke[]>, h: number) {
    const ids = new Set(this.dims);
    const mid = this.pts.reduce((m, p): V => [m[0] + p[0] / this.pts.length, m[1] + p[1] / this.pts.length], [0, 0] as V);
    for (const page of new Set([...next.keys(), ...Object.keys(pages).map(Number)])) {
      const list = next.get(page) ?? pages[page];
      const to = list.map((s) => {
        if (!s.d || s.d.m || !ids.has(s.id)) return s;
        const { a, n } = dimEnds(s);
        const out = (a[0] - mid[0]) * n[0] + (a[1] + page * h - mid[1]) * n[1];
        return Math.abs(out) < 1 || out > 0 === s.d.o > 0 ? s : redim(s, { o: -s.d.o });
      });
      if (to.some((s, i) => s !== list[i])) next.set(page, to);
    }
  }

  private tell() {
    if (!this.open) return this.host.changed(null);
    const span = this.span;
    const off = span && this.pts.length > 2 ? Math.round(dist(span.b, this.first!) * MM) : 0;
    this.host.changed({
      n: this.n, waiting: !this.asking, lines: this.pts.length - 1, text: this.typed ? dimText(+this.typed) : '', typed: !!this.typed, drawn: dimText(this.drawn),
      stops: this.asking ? this.stops() : [], note: this.typed && off >= NEAR && off <= FAR ? `시작점과 ${off} mm 어긋납니다` : ''
    });
  }
}
