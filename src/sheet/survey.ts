import { areaOf, hug, mm2, netArea, retag, spotIn, tagFor, type Loop } from './area';
import { dimEnds, dimStroke, firstRow, normal, sameSpan, upright, type DimStyle } from './dims';
import type { Draft, Field } from './field';
import { tieOf } from './gaps';
import { lengthOf, rowSide } from './infer';
import { boxOf, place, type Stroke } from './ink';
import { crossed } from './measure';
import { roomStroke } from './rooms';
import type { Snapped } from './osnap';
import { dist, onWall, type V, type Wall } from './walls';

/*
 * 제도에서 거리와 면적을 재는 일. 재는 동안 값을 보이고, 확인을 누르면 치수나 방의 면적으로 적는다.
 * 좌표는 모두 첫 쪽의 좌표다.
 */
export type SurveyKind = 'dist' | 'space';
export interface SurveyInfo {
  k: SurveyKind;
  /** 잰 거리(mm). 아직 한 점뿐이면 null */
  mm: number | null;
  /** 전체와 뺀 면적(㎟) */
  all: number;
  out: number;
  /** 지금 긋는 것이 뺄 면적인지 */
  off: boolean;
  /** 찍거나 그은 것이 있는지 */
  any: boolean;
  /** 하나씩 찍고 있는 모서리의 수 */
  open: number;
  /** 둘레가 엇갈려 셈할 수 없다 */
  bad: boolean;
}
interface Host {
  field: () => Field;
  pages: () => Record<number, readonly Stroke[]>;
  high: () => number;
  style: () => DimStyle;
  /** 화면의 px을 종이의 길이로 */
  reach: (px: number) => number;
  snap: (p: V, prev?: V) => Snapped;
  /** 네모 안을 지나는 밑 도면의 선 */
  beneath: (b: [number, number, number, number]) => Wall[];
  commit: (d: Draft) => void;
  say: (text: string) => void;
  /** 꼭짓점을 잡았다 */
  held: () => void;
  changed: (i: SurveyInfo | null) => void;
}
/** 이만큼(px) 움직이면 그은 것이고, 점에서 이만큼 안이면 그 점을 잡은 것이다 */
const [MOVED, GRAB, HUG] = [12, 18, 30];
/** 꼭짓점을 잡으려고 누르고 있는 시간(ms) */
const HOLD = 300;

export class Survey {
  k: SurveyKind | null = null;
  /** 거리의 두 끝 */
  ends: V[] = [];
  loops: Loop[] = [];
  /** 하나씩 찍고 있는 모서리 */
  open: V[] = [];
  /** 펜으로 두르는 중인 둘레 */
  path: V[] | null = null;
  /** 누르기 전에 미리 보이는 다음 점 */
  next: V | null = null;
  private off = false;
  private from: V | null = null;
  private moved = false;
  /** 잡고 있는 점 */
  private grip: { i: number; j: number } | null = null;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private host: Host) {}

  start(k: SurveyKind | null) {
    this.k = k;
    this.clear();
  }
  get busy() {
    return this.ends.length + this.loops.length + this.open.length > 0;
  }
  /** 지금 긋는 것이 뺄 면적인지. 전체를 먼저 정해야 뺄 수 있다. */
  get excluding() {
    return this.off && this.loops.some((l) => !l.out);
  }
  /** 그은 것과 긋는 중인 것 */
  get rings(): Loop[] {
    const now = this.path && this.path.length > 2 ? this.path : this.open.length > 1 ? [...this.open, ...(this.next ? [this.next] : [])] : null;
    return now && now.length > 2 ? [...this.loops, { p: now, out: this.excluding }] : this.loops;
  }
  exclude(off: boolean) {
    this.off = off;
    this.open = [];
    this.tell();
  }
  clear() {
    this.ends = [];
    this.loops = [];
    this.open = [];
    this.path = this.next = this.from = this.grip = null;
    this.off = false;
    this.tell();
  }
  /** 마지막에 찍거나 그은 것을 지운다. 지울 것이 없으면 false */
  undo(): boolean {
    if (!this.k || !this.busy) return false;
    if (this.k === 'dist') this.ends.pop();
    else if (this.open.length) this.open.pop();
    else if (!this.loops.pop()!.out) this.off = false;
    this.next = null;
    this.tell();
    return true;
  }

  /* ---------- 손짓 ---------- */
  hover(p: V) {
    const prev = this.k === 'dist' ? (this.ends.length === 1 ? this.ends[0] : null) : this.open[this.open.length - 1];
    this.next = prev ? this.host.snap(p, prev).at : null;
    if (prev) this.tell();
  }
  down(p: V, wide = GRAB) {
    const r = this.host.reach(wide);
    this.from = p;
    this.moved = false;
    this.next = null;
    const all = this.k === 'dist' ? [this.ends.length > 1 ? this.ends : []] : this.loops.map((l) => l.p);
    let best = r;
    let grip: Survey['grip'] = null;
    all.forEach((l, i) => l.forEach((q, j) => { const d = dist(p, q); if (d < best) { best = d; grip = { i, j }; } }));
    clearTimeout(this.timer);
    // 뺄 곳은 방의 모서리에서부터 두를 때가 많다. 꼭짓점은 잠깐 누르고 있어야 잡힌다.
    if (this.k === 'space') { if (grip) this.timer = setTimeout(() => { if (this.from && !this.moved) { this.grip = grip; this.host.held(); } }, HOLD); return; }
    this.grip = grip;
    if (grip) return;
    this.ends = this.ends.length === 1 ? [this.ends[0], this.host.snap(p, this.ends[0]).at] : [this.host.snap(p).at];
    this.tell();
  }
  move(p: V) {
    if (!this.from || (!this.moved && dist(p, this.from) < this.host.reach(MOVED))) return;
    const g = this.grip;
    if (this.k === 'dist') {
      if (g) this.ends[g.j] = this.host.snap(p, this.ends[1 - g.j]).at;
      else this.ends = [this.ends[0], this.host.snap(p, this.ends[0]).at];
    } else if (g) this.loops[g.i] = { ...this.loops[g.i], p: this.loops[g.i].p.map((q, j) => (j === g.j ? this.host.snap(p).at : q)) };
    else {
      if (!this.moved) { this.path = [this.from]; this.open = []; }
      this.path!.push(p);
    }
    this.moved = true;
    this.tell();
  }
  up(p: V) {
    clearTimeout(this.timer);
    const { grip, moved, path } = this;
    this.from = this.grip = this.path = null;
    if (this.k === 'space' && !grip) {
      if (moved) {
        const loop = path && this.round(path);
        if (loop) this.push(loop);
        else this.host.say('잴 곳의 둘레를 한 바퀴 둘러 주세요');
      } else {
        const last = this.open[this.open.length - 1];
        const at = this.host.snap(p, last).at;
        if (this.open.length > 2 && dist(at, this.open[0]) < this.host.reach(GRAB)) this.shut();
        else if (!last || dist(at, last) > this.host.reach(4)) this.open.push(at);
      }
    }
    this.tell();
  }
  /** 긋던 것을 버린다 */
  drop() {
    clearTimeout(this.timer);
    if (!this.from) return;
    if (this.k === 'dist' && !this.grip) this.ends = [];
    this.from = this.grip = this.path = null;
    this.tell();
  }
  /** 두른 둘레를 벽과 블록, 밑 도면의 선에 맞춘다 */
  private round(path: V[]): V[] | null {
    const r = this.host.reach(HUG);
    const field = this.host.field();
    const [xs, ys] = [path.map((p) => p[0]), path.map((p) => p[1])];
    const more = this.host.beneath([Math.min(...xs) - r, Math.min(...ys) - r, Math.max(...xs) + r, Math.max(...ys) + r]);
    return hug(path, more.length ? { ...field, walls: [...field.walls, ...more] } : field, r);
  }
  /** 찍어 온 모서리를 이어 둘레 하나로 닫는다 */
  private shut() {
    const p = this.open;
    this.open = [];
    this.next = null;
    if (p.length > 2 && !crossed(p)) this.push(p);
  }
  private push(p: V[]) {
    const out = this.excluding;
    this.loops = [...this.loops, { p, out }];
    // 전체를 정했으면 다음은 뺄 곳이다
    if (!out) this.off = true;
  }

  /* ---------- 적기 ---------- */
  /** 잰 것을 도면에 적는다. @returns 적었는지 */
  keep(): boolean {
    if (this.k === 'space' && this.open.length > 2 && !crossed(this.open)) this.shut();
    const ok = this.k === 'dist' ? this.keepDist() : this.keepArea();
    if (ok) this.clear();
    return ok;
  }
  private put(page: number, change: (l: readonly Stroke[]) => readonly Stroke[]) {
    this.host.commit(new Map([[page, change(this.host.pages()[page] ?? [])]]));
  }
  private keepDist(): boolean {
    if (this.ends.length < 2 || dist(this.ends[0], this.ends[1]) < 1) return false;
    const [a, b] = upright(this.ends[0], this.ends[1]);
    const field = this.host.field();
    if (field.dims.some((d) => sameSpan(d.s, a, b))) { this.host.say('이미 치수가 적힌 곳입니다'); return false; }
    const st = this.host.style();
    const n = normal(a, b);
    const wall = field.walls.some((w) => onWall(a, w).d < 1 && onWall(b, w).d < 1);
    const s = dimStroke(a, b, { v: lengthOf(a, b), k: st.k, o: wall ? rowSide(field, a, b, n, false) * firstRow(st) : 0, by: 'guess' }, st.h);
    // 크기가 정해진 블록의 폭을 쟀으면 어림한 값이 아니다
    const t = tieOf(s, field);
    const own = t?.k === 'own' ? field.syms.find((o) => o.s.id === t.id) : null;
    if (own?.s.y.mm && !own.s.y.free) s.d!.by = 'exact';
    const page = Math.max(0, Math.floor((dimEnds(s).a[1] + dimEnds(s).b[1]) / 2 / this.host.high()));
    this.put(page, (l) => [...l, page ? place(s, 1, 0, -page * this.host.high()) : s]);
    return true;
  }
  private keepArea(): boolean {
    if (!this.loops.some((l) => !l.out) || netArea(this.loops) <= 0) return false;
    const m = areaOf(this.loops);
    const h = this.host.high();
    const { rooms } = this.host.field();
    const old = tagFor(this.loops, rooms);
    if (old) {
      const s = retag(old.s, { ...old.s.r!, m });
      this.put(old.page, (l) => l.map((q) => (q.id === s.id ? (old.page ? place(s, 1, 0, -old.page * h) : s) : q)));
      return true;
    }
    let at = spotIn(this.loops);
    let s = roomStroke(at, { n: '', c: 0, m });
    // 다른 방 이름과 겹치지 않게 그 아래에 적는다
    for (let i = 0; i < 6; i++) {
      const b = boxOf(s);
      const hit = rooms.map((o) => boxOf(o.s)).find((q) => q[0] < b[2] && q[2] > b[0] && q[1] < b[3] && q[3] > b[1]);
      if (!hit) break;
      at = [at[0], hit[3] + (b[3] - b[1]) / 2 + 4];
      s = { ...roomStroke(at, s.r!), id: s.id };
    }
    const page = Math.max(0, Math.floor(at[1] / h));
    this.put(page, (l) => [...l, page ? place(s, 1, 0, -page * h) : s]);
    return true;
  }

  private tell() {
    if (!this.k) return this.host.changed(null);
    const rings = this.rings;
    const bad = this.open.length > 2 && !this.path && crossed([...this.open, ...(this.next ? [this.next] : [])]);
    const all = this.k === 'space' && !bad ? mm2(rings.filter((l) => !l.out)) : 0;
    const to = this.ends[1] ?? this.next;
    this.host.changed({
      k: this.k, mm: this.k === 'dist' && this.ends[0] && to ? lengthOf(this.ends[0], to) : null,
      all, out: all ? all - mm2(rings) : 0, off: this.excluding, any: this.busy, open: this.open.length, bad
    });
  }
}
