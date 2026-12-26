import { uid } from '../core/model';
import { dimEnds, dimStroke, dimText, firstRow, normal, redim, sameSpan, upright, type DimKind, type DimStyle } from './dims';
import { fixDims, hitDim, type As, type Draft, type Field } from './field';
import { place, type Stroke } from './ink';
import { clearSide, hitOpen, openEnds, type OpenAt } from './opens';
import { cover, dist, hitWall, nextWall, onWall, openSide, partsOf, unit, type V, type Wall } from './walls';

/** 숫자판에 보일 것 */
export interface PadInfo {
  /** 재는 벽이 바뀔 때마다 달라진다 */
  n: number;
  text: string;
  /** 새로 적은 값이 있는지 */
  typed: boolean;
  /** 이미 적어 둔 치수인지 */
  has: boolean;
  /** 벽 전체를 재면 true, 칸막이 사이 한 칸이면 false. 나눌 것이 없으면 null */
  whole: boolean | null;
  next: boolean;
  /** 벽이 아니라 문이나 창의 너비를 적는 중인지 */
  open: boolean;
}
interface Host {
  pages: () => Record<number, readonly Stroke[]>;
  field: () => Field;
  /** 쪽 하나의 높이 */
  high: () => number;
  style: () => DimStyle;
  /** 화면에 보이는 모습 */
  as?: As;
  /** 그 너비로 다시 놓은 문이나 창(첫 쪽의 좌표). 실제 크기로 그리지 않는 종이거나 넓힐 수 없으면 null */
  widen?: (o: OpenAt, mm: number) => Stroke | null;
  commit: (d: Draft) => void;
  changed: (i: PadInfo | null) => void;
}
interface Target { a: V; b: V; wall: Wall | null; /** 문이나 창 */ open: boolean; /** 짚은 자리 */ p: V; id: string; old: { page: number; s: Stroke } | null }

/** 벽을 짚어 치수를 적는 일. 좌표는 모두 첫 쪽의 좌표다. */
export class Pad {
  private at: Target | null = null;
  private typed: string | null = null;
  private whole = true;
  private n = 0;
  /** 적지 않고 '다음 벽'으로 지나온 자리. 다시 돌아오지 않는다. */
  private passed: { a: V; b: V }[] = [];
  /** 적는 중인 값을 넣어 본 모습. 저장하면 이대로 남는다. */
  preview: Draft | null = null;
  /** 적은 너비로 넓힌 문의 두 끝 */
  private wider: { a: V; b: V } | null = null;

  constructor(private host: Host) {}

  get open() {
    return !!this.at;
  }
  get typing() {
    return !!this.typed;
  }
  /** 적고 있는 치수 */
  get id(): string | null {
    return this.at?.id ?? null;
  }
  /** 재고 있는 자리 */
  get span(): { a: V; b: V } | null {
    return (this.preview && this.wider) || this.at;
  }

  /** 짚은 자리에 벽이나 문, 치수가 있는지 */
  hits(p: V, r: number): boolean {
    const { walls, dims, opens } = this.host.field();
    return !!hitWall(walls, p, r) || !!hitDim(dims, p, r, this.host.as) || !!hitOpen(opens, p, r);
  }
  /** 짚은 자리에 치수나 문, 벽이 있으면 숫자판을 연다. 없으면 적던 것을 남기고 닫는다. */
  tap(p: V, r: number): boolean {
    this.save();
    this.passed = [];
    const { walls, dims, opens } = this.host.field();
    const w = hitWall(walls, p, r);
    const far = w ? onWall(p, w).d : r;
    // 문은 벽 위에 있으므로 벽과 거의 같은 거리면 문을 짚은 것이다
    const o = hitOpen(opens, p, Math.min(r, far + 1));
    const d = hitDim(dims, p, o ? Math.min(o.d, far) : far, this.host.as);
    if (d) this.dim(d);
    else if (o) this.set(o.o.a, o.o.b, walls.find((x) => cover(o.o.a, o.o.b, [x]) > 0.3) ?? null, mid(o.o), true);
    else if (w) this.onto(w, p);
    else this.close();
    return !!(d || o || w);
  }
  /** 이미 적은 치수를 고친다. 없는 치수면 false */
  edit(id: string): boolean {
    this.save();
    this.passed = [];
    const d = this.host.field().dims.find((q) => q.s.id === id);
    if (d) this.dim(d);
    return !!d;
  }
  private dim(d: Field['dims'][number]) {
    const { walls, opens } = this.host.field();
    const { a, b } = dimEnds(d.s);
    const own = walls.find((x) => cover(a, b, [x]) > 0.3) ?? null;
    const open = opens.some((x) => sameSpan(d.s, x.a, x.b));
    if (!open && own && partsOf(own, walls).length > 1) this.whole = sameSpan2({ a, b }, own);
    this.aim({ a, b, wall: own, open, p: mid({ a, b }), id: d.s.id, old: d });
  }
  /** 두 점 사이를 잰다 */
  between(a: V, b: V) {
    this.save();
    const { walls } = this.host.field();
    const wall = walls.find((w) => onWall(a, w).d < 1 && onWall(b, w).d < 1) ?? null;
    this.set(a, b, wall, a);
  }
  /** 벽 전체나, 짚은 자리의 한 칸 */
  private onto(w: Wall, p: V) {
    const parts = partsOf(w, this.host.field().walls);
    const q = this.whole || parts.length < 2 ? w : parts.reduce((m, x) => (onWall(p, x).d < onWall(p, m).d ? x : m));
    this.set(q.a, q.b, w, p);
  }
  private set(p: V, q: V, wall: Wall | null, at: V, open = this.host.field().opens.some((o) => sameSpan2(o, { a: p, b: q }))) {
    const [a, b] = upright(p, q);
    const old = this.host.field().dims.find((d) => sameSpan(d.s, a, b)) ?? null;
    this.aim({ a, b, wall, open, p: at, id: old?.s.id ?? uid(), old });
  }
  private aim(t: Target) {
    this.at = t;
    this.typed = null;
    this.preview = null;
    this.n++;
    this.tell();
  }

  /** 벽 전체와 칸막이 사이 한 칸을 오간다. 다음 벽에서도 그대로 쓴다. */
  setWhole(whole: boolean) {
    const t = this.at;
    if (!t?.wall || t.open) return;
    this.save();
    this.whole = whole;
    this.onto(t.wall, t.p);
  }
  /** 값을 바로 적고 닫는다 */
  enter(v: number) {
    if (!this.at) return;
    this.type(String(v));
    this.close();
  }
  key(d: string) {
    if (!this.at) return;
    this.type(((this.typed ?? '') + d).replace(/^0+/, '').slice(0, 6));
  }
  back() {
    if (this.at) this.type(this.typed === null ? '' : this.typed.slice(0, -1));
  }
  /** 적던 값을 버린다 */
  clear() {
    this.typed = null;
    this.preview = null;
    this.tell();
  }
  private type(s: string) {
    this.typed = s;
    this.preview = s ? this.write(+s) : null;
    this.tell();
  }
  /** 값을 적어 넣은 쪽들 */
  private write(v: number): Draft {
    const t = this.at!;
    const pages = this.host.pages();
    const h = this.host.high();
    // 문과 창은 적은 너비로 바로 바뀐다. 벽은 치수대로 맞추기를 눌러야 바뀐다.
    const door = t.open ? this.host.field().opens.find((o) => sameSpan2(o, t)) : undefined;
    const to = (door && this.host.widen?.(door, v)) ?? null;
    const [a, b] = to ? upright(openEnds(to).a, openEnds(to).b) : [t.a, t.b];
    this.wider = to && { a, b };
    const put = (page: number, change: (l: readonly Stroke[]) => readonly Stroke[]) => {
      const next: Draft = new Map();
      if (to && door) next.set(door.page, (pages[door.page] ?? []).map((s) => (s.id === to.id ? (door.page ? place(to, 1, 0, -door.page * h) : to) : s)));
      return fixDims(pages, next.set(page, change(next.get(page) ?? pages[page] ?? [])), h);
    };
    if (t.old) {
      const { page } = t.old;
      const down = page * h;
      return put(page, (l) => l.map((s) => (s.id !== t.id ? s : to ? dimStroke([a[0], a[1] - down], [b[0], b[1] - down], { ...s.d!, v }, s.n![0].h, { id: s.id, c: s.c, w: s.w, at: s.at }) : redim(s, { v }))));
    }
    const st = this.host.style();
    const n = normal(t.a, t.b);
    const o = t.wall ? this.side(t, n) * firstRow(st) : 0;
    const s = dimStroke(a, b, { v, k: st.k, o }, st.h, { id: t.id });
    const page = Math.max(0, Math.floor((a[1] + b[1]) / 2 / h));
    return put(page, (l) => [...l, page ? place(s, 1, 0, -page * h) : s]);
  }
  /** 같은 벽에 적은 치수가 있으면 그쪽에 이어 놓고, 없으면 트인 쪽에 놓는다. 문의 너비는 문짝과 겹치지 않는 쪽이 먼저다. */
  private side({ a, b, open }: Target, n: V): number {
    const { walls, dims, opens } = this.host.field();
    const o = open && opens.find((x) => sameSpan2(x, { a, b }));
    const clear = o && clearSide(o.s, n);
    if (clear) return clear;
    const u = unit(a, b);
    const kin = dims.find(({ s }) => {
      const e = dimEnds(s);
      const v = unit(e.a, e.b);
      return s.d!.o && Math.abs(u[0] * v[1] - u[1] * v[0]) < 0.02 && Math.abs((e.a[0] - a[0]) * n[0] + (e.a[1] - a[1]) * n[1]) < 1.5
        && cover(a, b, walls.filter((w) => cover(e.a, e.b, [w]) > 0.05)) > 0.05;
    });
    return kin ? Math.sign(kin.s.d!.o) : openSide(a, b, n, walls);
  }

  /** 적던 값을 남긴다 */
  save() {
    const d = this.preview;
    this.preview = null;
    this.typed = null;
    if (d) this.host.commit(d);
  }
  close() {
    this.save();
    if (!this.at) return;
    this.at = null;
    this.tell();
  }
  /** 적어 둔 치수를 지운다 */
  drop() {
    const t = this.at;
    this.at = this.typed = this.preview = null;
    if (t?.old) this.host.commit(new Map([[t.old.page, (this.host.pages()[t.old.page] ?? []).filter((s) => s.id !== t.id)]]));
    this.tell();
  }
  /** 이어진 벽 가운데 아직 치수가 없는 다음 자리로 가는 일. 문이나 창이면 가까운 다른 문이나 창 */
  private following(): (() => void) | null {
    const t = this.at;
    if (!t) return null;
    const { walls, dims, opens } = this.host.field();
    if (t.open) {
      const rest = opens.filter((o) => !dims.some((d) => sameSpan(d.s, o.a, o.b)) && ![t, ...this.passed].some((x) => sameSpan2(o, x)));
      const o = rest.sort((x, y) => dist(mid(x), mid(t)) - dist(mid(y), mid(t)))[0];
      return o ? () => this.set(o.a, o.b, walls.find((x) => cover(o.a, o.b, [x]) > 0.3) ?? null, mid(o), true) : null;
    }
    if (!t.wall) return null;
    const free = (w: Wall) => (this.whole ? [w] : partsOf(w, walls)).filter((q) => !dims.some((d) => sameSpan(d.s, q.a, q.b)) && ![t, ...this.passed].some((x) => sameSpan2(q, x)));
    const w = free(t.wall).length && !this.whole ? t.wall : nextWall(t.wall, walls, (x) => !free(x).length);
    const q = w && free(w)[0];
    return q ? () => this.onto(w, mid(q)) : null;
  }
  next() {
    const to = this.following();
    if (this.at) this.passed.push(this.at);
    this.save();
    if (to) to();
    else this.close();
  }

  /** 종이의 치수를 모두 한 모양으로 바꾼다 */
  restyle(k: DimKind, h: number) {
    this.save();
    const pages = this.host.pages();
    const draft: Draft = new Map();
    for (const [i, list] of Object.entries(pages)) if (list.some((s) => s.d)) draft.set(+i, list.map((s) => (s.d ? redim(s, { k }, h) : s)));
    if (draft.size) this.host.commit(fixDims(pages, draft, this.host.high()));
  }

  private tell() {
    const t = this.at;
    if (!t) return this.host.changed(null);
    const parts = t.wall && !t.open ? partsOf(t.wall, this.host.field().walls).length : 1;
    const v = this.typed ?? (t.old ? String(t.old.s.d!.v) : '');
    this.host.changed({ n: this.n, text: v && dimText(+v), typed: !!this.typed, has: !!t.old, whole: parts > 1 ? sameSpan2(t, t.wall!) : null, next: !!this.following(), open: t.open });
  }
}
const mid = ({ a, b }: { a: V; b: V }): V => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const sameSpan2 = (x: { a: V; b: V }, y: { a: V; b: V }) => {
  return (dist(x.a, y.a) < 1.5 && dist(x.b, y.b) < 1.5) || (dist(x.a, y.b) < 1.5 && dist(x.b, y.a) < 1.5);
};
