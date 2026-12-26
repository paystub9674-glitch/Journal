import { uid } from '../core/model';
import { AREA_ALPHA, boxOf, enclosed, erase, lastUsed, paintInk, paintLabel, paintPattern, place, spanOf, tidy, type Box, type InkDoc, type Pattern, type Stroke } from './ink';
import { areaOf, BLUE, crossed, labels, lengthOf, stroke, type V } from './measure';
import { Feeler, isExact, tiltOf, wayOfPen, type Nib } from './nibs';
import { WetPencil } from './pencil';
import { GAP as BONE, Spine } from './ribbon';
import { drag, outline, recognize, type Geo } from './shapes';
import { Steady, type Tune } from './tune';
import type { Catch, PageSource, Spot } from './source';

export type Tool = 'hand' | 'pen' | 'mark' | 'erase' | 'lasso' | 'measure';
/** 자주 쓰는 펜 하나 */
export interface FavPen { nib: Nib | null; ink: string; size: number }
export interface PenSettings {
  tool: Tool;
  /** 새 펜의 종류. null이면 예전부터 있던 펜이다. */
  nib: Nib | null;
  favs: FavPen[];
  ink: string;
  size: number;
  markInk: string;
  markSize: number;
  eraser: number;
  /** 지우개가 획을 통째로 지운다 */
  whole: boolean;
  /** 손가락으로도 쓴다 */
  finger: boolean;
  /** 펜을 떼지 않고 기다리면 반듯한 도형으로 바꾼다 */
  snap: boolean;
  /** 잴 때 길이가 아니라 면적을 잰다 */
  area: boolean;
}
export const PEN_DEFAULTS: PenSettings = { tool: 'hand', nib: null, favs: [], ink: '#1d2321', size: 2.5, markInk: '#ffd400', markSize: 16, eraser: 14, whole: true, finger: false, snap: true, area: false };

export interface BoardInfo {
  page: number;
  pages: number;
  zoom: number;
  undo: boolean;
  redo: boolean;
}
/** 재고 있는 것 */
export interface GaugeInfo {
  page: number;
  points: number;
  /** 축척을 모르면 null. 아래 값들은 mm다. */
  scale: number | null;
  length: number;
  /** 마지막 점에서 첫 점까지. 둘레를 셈할 때 더한다. */
  closing: number;
  area: number;
  crossed: boolean;
  /** 눈으로 짚어 잰 것이면 화면 한 점의 길이(mm). 도면 좌표로 쟀으면 0 */
  rough: number;
}
/** 올가미로 고른 것 */
export interface PickInfo {
  count: number;
  /** 글자로 바꿀 수 있는 펜 획이 있는지 */
  words: boolean;
}
interface Hooks {
  pick: (i: PickInfo) => void;
  info: (i: BoardInfo) => void;
  gauge: (i: GaugeInfo) => void;
  changed: () => void;
  /** 손 도구일 때 펜이 닿으면 쓰기 도구로 바꾼다 */
  tool: (t: Tool) => void;
}

/** 쪽의 폭을 모두 이 값으로 맞춰 세로로 잇는다 */
const W = 1000;
const GAP = 14;
/** 올가미로 고른 것의 모서리를 잡는 거리(px) */
const GRIP = 9;
const GRIP_TOUCH = 22;
/** 이만큼 멈추면 도형으로 바꾼다. 멈춘 손도 조금은 떨리므로 HOLD_PX 안의 움직임은 멈춘 것으로 본다. */
const HOLD_MS = 400;
const HOLD_PX = 8;
const PALM_MS = 500;
/** 펜 끝이 갈 자리를 이만큼(ms) 앞질러 그린다. 길면 선이 펜에 붙지만 빗나간 선이 그려졌다 사라진다. */
const AHEAD = 20;
/** 보이는 쪽의 획이 이보다 많으면 움직이는 동안은 간단히 칠한다 */
const MANY = 400;

/** 점을 다시 잡거나 찍을 때 이만큼 가까우면 같은 자리로 본다(px) */
const CATCH_PX = 13;
const TOUCH_PX = 24;
const PRESS_MS = 320;
/** 이만큼 기울어진 것까지는 가로세로로 맞춘다 */
const LEVEL = (1.2 * Math.PI) / 180;

/** 점 하나를 찍거나 옮기는 중. on이 아니면 화면을 옮기려는 것일 수도 있다. */
interface Aim { pointer: number; index: number; from: { x: number; y: number }; at: { x: number; y: number }; on: boolean; touch: boolean; timer?: ReturnType<typeof setTimeout> }

interface Slot { s: number; y: number; h: number; pw: number; ph: number }
interface Part extends Spot { c: HTMLCanvasElement }
interface Live {
  pointer: number;
  pen: boolean;
  page: number;
  s: Stroke;
  /** 지우개면 지우기 전의 쪽들 */
  rub: Map<number, readonly Stroke[]> | null;
  /** 새 펜의 굵기를 정한다 */
  feel: Feeler | null;
  /** 떨림 거르개. 손떨림을 맞춘 새 펜에만 있다. */
  calm: Steady | null;
  /** 만년필과 볼펜, 연필의 뼈대를 만든다 */
  spine: Spine | null;
  /** 연필로 길게 문지를 때 지나간 데를 다시 칠하지 않는다 */
  wet: WetPencil | null;
  start: number;
  still: { x: number; y: number };
  timer?: ReturnType<typeof setTimeout>;
  geo?: { base: Geo; from: [number, number] };
  last: [number, number];
  ahead: number[];
}

/** 여러 쪽을 한 번에 고칠 수 있다. 되돌리기도 한 번에 된다. */
type Change = { page: number; before: readonly Stroke[]; after: readonly Stroke[] }[];
/** 올가미로 고른 획들. 자리는 page의 쪽 좌표로 잰다. */
interface Picked { page: number; ids: Map<number, Set<string>>; /** 기준 쪽의 좌표로 옮긴 획 */ list: Stroke[]; box: Box; /** 옮기거나 늘리는 중인 정도 */ k: number; dx: number; dy: number }
/** 올가미를 그리거나, 고른 것을 옮기거나, 모서리를 끌어 크기를 바꾸는 중 */
type Loop = { pointer: number; from: { x: number; y: number } } & ({ k: 'draw'; page: number; pts: V[] } | { k: 'move'; at: V } | { k: 'size'; fixed: V; span: number });
/** 복사해 둔 획. 다른 메모의 필기에도 붙일 수 있다. */
let clip: { list: Stroke[]; box: Box; wide: number } | null = null;

/** 도면·종이를 보여 주고 필기를 받는 판. 화면 틀(React)과 떨어져 스스로 그린다. */
export class Board {
  private base = document.createElement('canvas');
  private top = document.createElement('canvas');
  private wet = document.createElement('canvas');
  /** 이 기기에서 맞춘 필압과 손떨림 */
  tune: Tune | null = null;
  private slots: Slot[] = [];
  private v = { k: 1, x: 0, y: 0 };
  private fitted = { k: 0, x: 0, y: 0 };
  private vw = 0;
  private vh = 0;
  private low = new Map<number, Spot & { c: HTMLCanvasElement }>();
  private lowBusy = new Set<number>();
  private hi = new Map<number, Part>();
  private hiJob: AbortController | null = null;
  private hiTimer?: ReturnType<typeof setTimeout>;
  private frame = 0;
  /** 화면을 옮기거나 지우는 중. 획이 많으면 그동안은 가장자리를 부드럽게 칠하지 않는다. */
  private rush = false;
  private touches = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; cx: number; cy: number; k: number; x: number; y: number } | null = null;
  private trail: { x: number; y: number; t: number }[] = [];
  private fling = 0;
  private live: Live | null = null;
  private penAt = 0;
  private tapAt = { t: 0, x: 0, y: 0 };
  private past: Change[] = [];
  private picked: Picked | null = null;
  private loop: Loop | null = null;
  private lastPick = '';
  /** 폭을 화면에 가득 채웠는지 */
  private wide = false;
  private future: typeof this.past = [];
  private gone = new AbortController();
  private ro: ResizeObserver;
  /** 판의 크기를 마지막으로 잰 때의 창 크기 */
  private win = '';
  /** 방금 재기를 켜거나 껐다. 한눈에 보던 도면은 바뀐 높이에 다시 맞추어 가리는 곳이 없게 한다. */
  private turned = false;
  private lastInfo = '';
  /** 재려고 찍은 점들과, 다음 점이 놓일 자리 */
  private spots: { page: number; pts: V[] } = { page: 0, pts: [] };
  private next: { page: number; xy: V; k: Catch['k'] | null } | null = null;
  private aim: Aim | null = null;
  private lastGauge = '';

  constructor(private root: HTMLElement, private src: PageSource, readonly doc: InkDoc, public o: PenSettings, private readOnly: boolean, private hook: Hooks) {
    for (const c of [this.base, this.top]) {
      c.className = 'board-layer';
      root.append(c);
    }
    this.top.style.touchAction = 'none';
    this.wide = src.kind === 'paper';
    this.layout();
    const signal = this.gone.signal;
    const on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void) => this.top.addEventListener(k, f, { signal, passive: false });
    on('pointerdown', this.down);
    on('pointermove', this.move);
    on('pointerup', this.up);
    on('pointercancel', this.cancel);
    on('wheel', this.wheel);
    on('pointerleave', () => { if (!this.aim && this.next) { this.next = null; this.drawLive(); } });
    on('contextmenu', (e) => e.preventDefault());
    // 일부 안드로이드에서 펜으로 쓸 때 화면이 끌리는 것을 막는다
    on('touchstart', (e) => e.preventDefault());
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(root);
    this.resize();
    this.top.style.cursor = this.idle;
  }

  /** 도구나 굵기를 바꾼다 */
  use(o: PenSettings) {
    const was = this.o;
    this.o = o;
    if (was.tool === o.tool && was.area === o.area) return;
    this.top.style.cursor = this.idle;
    if (was.tool === 'lasso') this.unpick();
    this.turned = was.tool !== o.tool && (was.tool === 'measure' || o.tool === 'measure');
    if (this.turned) setTimeout(() => (this.turned = false), 300);
    if (was.tool !== o.tool) this.gaugeClear();
    else this.spotsChanged();
  }

  destroy() {
    this.gone.abort();
    this.ro.disconnect();
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.fling);
    clearTimeout(this.hiTimer);
    clearTimeout(this.live?.timer);
    clearTimeout(this.aim?.timer);
    this.hiJob?.abort();
    this.base.remove();
    this.top.remove();
  }

  /* ---------- 자리 ---------- */
  private layout() {
    let y = 0;
    this.slots = this.src.pages.map((p) => {
      const s = W / p.w;
      const r = { s, y, h: p.h * s, pw: p.w, ph: p.h };
      y += r.h + this.gap;
      return r;
    });
  }
  /** 종이는 쪽 사이가 벌어지지 않고 이어진다 */
  private get paper() {
    return this.src.kind === 'paper';
  }
  private get gap() {
    return this.paper ? 0 : GAP;
  }
  /** 보고 있는 데보다 늘 한 화면 넘게 아래가 비어 있게 종이를 잇는다 */
  private stretch() {
    if (!this.paper || !this.vh) return;
    const need = Math.ceil((this.v.y + (this.vh / this.v.k) * 2) / this.slots[0].h) + 1;
    if (need > this.slots.length) this.setPages(need);
  }
  private get tall() {
    const l = this.slots[this.slots.length - 1];
    return l.y + l.h;
  }
  private get flow() {
    return this.src.kind === 'paper' || this.slots.length > 1;
  }
  private get measuring() {
    return this.o.tool === 'measure';
  }
  private get idle() {
    return this.measuring || this.o.tool === 'lasso' ? 'crosshair' : '';
  }
  private get cad() {
    return this.src.kind === 'dwg' || this.src.kind === 'dxf';
  }

  private resize() {
    const first = !this.vw;
    // 창은 그대로인데 아래 칸(잰 값 등)이 바뀌어 판의 높이만 달라졌으면, 보고 있던 것을 조금도 움직이지 않는다
    const win = `${innerWidth} ${innerHeight}`;
    const still = !first && win === this.win && this.root.clientWidth === this.vw && (this.flow || !this.turned);
    this.turned = false;
    this.win = win;
    // 맞춰 둔 채로 창 크기만 바뀌었으면 새 크기에 다시 맞춘다
    const whole = first || (this.v.k === this.fitted.k && this.v.x === this.fitted.x && (this.paper || this.v.y === this.fitted.y));
    const mid = { x: this.v.x + this.vw / 2 / this.v.k, y: this.v.y + this.vh / 2 / this.v.k };
    this.vw = this.root.clientWidth;
    this.vh = this.root.clientHeight;
    if (!this.vw || !this.vh) return;
    const dpr = this.dpr;
    // clientWidth는 반올림한 값이라 실제 화면의 점보다 한 점 많을 수 있다. 그러면 필기가 줄어 보이며 번진다.
    const { width: wide, height: high } = getComputedStyle(this.root);
    for (const c of [this.base, this.top]) {
      c.width = Math.round(parseFloat(wide) * dpr);
      c.height = Math.round(parseFloat(high) * dpr);
    }
    if (still) this.moved(true);
    else if (whole) this.fit(!first);
    else {
      this.v.x = mid.x - this.vw / 2 / this.v.k;
      this.v.y = mid.y - this.vh / 2 / this.v.k;
      this.moved();
    }
  }
  /** 화소가 촘촘해서 가장자리를 부드럽게 칠해도 흐려 보이지 않는 화면 */
  private get fine() {
    return this.dpr >= 1.5;
  }
  /** 필기를 어떻게 칠할지. 옮기는 동안 연필은 늘 한 겹으로 칠하고, 획이 많으면 다른 펜도 부드럽게 칠하지 않는다. */
  private get how() {
    const many = this.rush && this.visible().reduce((n, i) => n + (this.doc.pages[i]?.length ?? 0), 0) > MANY;
    return { soft: this.fine && !many, quick: this.rush };
  }
  private get dpr() {
    return Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  }

  private homeBox(): Box {
    const h = this.src.home;
    const s = this.slots[0].s;
    return h ? [h[0] * s, h[1] * s, h[2] * s, h[3] * s] : [0, 0, W, this.slots[0].h];
  }
  private fitK() {
    const pad = 12;
    if (this.wide) return this.vw / W;
    if (this.flow) {
      const wide = this.slots[0].h < W;
      return Math.min((this.vw - (this.vw > 700 ? 2 * pad : 0)) / W, wide ? 1.6 : 1.05);
    }
    const [x0, y0, x1, y1] = this.homeBox();
    return Math.min((this.vw - pad) / (x1 - x0), (this.vh - pad) / (y1 - y0));
  }
  /** @param keep 이어진 쪽에서 보던 자리를 지킨다 */
  fit(keep = false) {
    const k = this.fitK();
    const mid = this.v.y + this.vh / 2 / this.v.k;
    const [x0, y0, x1, y1] = this.flow ? [0, 0, W, 0] : this.homeBox();
    const top = this.paper ? 0 : -8 / k;
    this.v = { k, x: (x0 + x1) / 2 - this.vw / 2 / k, y: this.flow ? (keep ? Math.max(top, mid - this.vh / 2 / k) : top) : (y0 + y1) / 2 - this.vh / 2 / k };
    this.moved();
    this.fitted = { ...this.v };
  }
  /** 좌우 여백 없이 화면에 가득 채운다. 한 장뿐인 문서와 사진은 다시 누르면 전체가 보인다. 캐드 도면은 늘 전체를 보인다. */
  fill() {
    const full = this.wide && this.v.k === this.fitted.k;
    const still = this.v.k === this.fitted.k;
    this.wide = !this.cad && (this.flow || !full);
    this.fit(true);
    if (this.paper) this.seek(still);
  }
  /**
   * 필기가 하나도 보이지 않는 곳이면 가장 가까운 필기가 있는 자리로 옮긴다.
   * 필기 바로 아래의 빈자리에 쓰려던 것일 수 있으므로, 이미 맞춰져 있을 때(close)가 아니면 한 화면 넘게 떨어졌을 때만 옮긴다.
   */
  private seek(close: boolean) {
    const h = this.vh / this.v.k;
    const [top, end] = [this.v.y, this.v.y + h];
    let near: [number, number] | null = null;
    let least = Infinity;
    for (const [i, { y, s: k }] of this.slots.entries())
      for (const s of this.doc.pages[i] ?? []) {
        const b = boxOf(s);
        const [y0, y1] = [b[1] * k + y, b[3] * k + y];
        const d = Math.max(0, y0 - end, top - y1);
        if (d < least) [least, near] = [d, [y0, y1]];
      }
    if (!near || !least || (!close && least < h)) return;
    // 가장 가까운 줄이 화면 가운데에 오게 한다
    this.v.y = Math.max(0, (near[0] + near[1]) / 2 - h / 2);
    this.moved();
    this.fitted = { ...this.v };
  }
  zoomBy(f: number, cx = this.vw / 2, cy = this.vh / 2) {
    const fit = this.fitK();
    const k = Math.min(Math.max(this.v.k * f, fit * (this.cad ? 0.1 : 0.5)), fit * (this.cad ? 2000 : 16));
    this.v.x += cx / this.v.k - cx / k;
    this.v.y += cy / this.v.k - cy / k;
    this.v.k = k;
    this.moved();
  }
  goPage(i: number) {
    const s = this.slots[Math.max(0, Math.min(this.slots.length - 1, i))];
    this.v.y = this.paper ? s.y : s.y - 8 / this.v.k;
    this.moved();
  }

  /** 화면 밖으로 완전히 나가지 않게 붙들고 다시 그린다. @param pin 자리를 바꾸지 않고 다시 그리기만 한다 */
  private moved(pin = false) {
    this.stretch();
    const { k } = this.v;
    const [w, h] = [this.vw / k, this.vh / k];
    const T = this.tall;
    if (this.cad && !pin) {
      this.v.x = Math.min(Math.max(this.v.x, -w * 0.8), W - w * 0.2);
      this.v.y = Math.min(Math.max(this.v.y, -h * 0.8), T - h * 0.2);
    } else if (!pin) {
      this.v.x = W <= w + 0.01 ? (W - w) / 2 : Math.min(Math.max(this.v.x, -w * 0.1), W - w * 0.9);
      this.v.y = this.paper ? Math.max(this.v.y, 0) : !this.flow && T <= h ? (T - h) / 2 : Math.min(Math.max(this.v.y, -Math.min(h * 0.1, 60 / k)), Math.max(-8 / k, T - h * 0.7));
    }
    this.hiJob?.abort();
    this.hiJob = null;
    // 끄는 동안 다시 그리기 시작하면 화면이 끊기므로 손을 떼거나 한참 멈출 때까지 기다린다
    this.settle(this.touches.size ? 450 : 140);
    this.rush = true;
    this.redraw();
  }
  private settle(ms: number) {
    clearTimeout(this.hiTimer);
    this.hiTimer = setTimeout(() => {
      this.clean();
      void this.sharpen();
    }, ms);
  }
  /** 다 움직였으면 거칠게 칠해 둔 획을 다시 칠한다 */
  private clean() {
    if (!this.rush) return;
    const rough = (this.fine && !this.how.soft) || Object.values(this.doc.pages).some((l) => l.some((s) => s.b === 'pencil'));
    this.rush = false;
    if (rough) this.redraw();
  }

  private visible(): number[] {
    const y0 = this.v.y;
    const y1 = y0 + this.vh / this.v.k;
    return this.slots.flatMap((s, i) => (s.y < y1 && s.y + s.h > y0 ? [i] : []));
  }

  /* ---------- 그리기 ---------- */
  redraw = () => {
    if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  };

  /** 새로 쓴 획만 덧그린다. 획이 많은 쪽에서도 펜을 뗄 때마다 멈칫하지 않는다. */
  private stamp(page: number, s: Stroke) {
    const g = this.base.getContext('2d')!;
    const z = this.v.k * this.dpr;
    const { s: f, y, h } = this.slots[page];
    const [X, Y] = [-this.v.x * z, (y - this.v.y) * z];
    const top = this.paper ? Math.max(0, -this.v.y * z) : Y;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.beginPath();
    g.rect(X, top, W * z, this.paper ? this.base.height - top : h * z);
    g.clip();
    g.setTransform(f * z, 0, 0, f * z, X, Y);
    paintInk(g, [s], undefined, { soft: this.fine });
    g.restore();
  }

  private draw() {
    if (!this.vw) return;
    const g = this.base.getContext('2d')!;
    const how = this.how;
    const dpr = this.dpr;
    const { k, x, y } = this.v;
    const seen = this.visible();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.base.width, this.base.height);
    if (this.paper) this.drawPaper(g, seen, how);
    else for (const i of seen) {
      const s = this.slots[i];
      const K = s.s * k * dpr;
      const X = -x * k * dpr;
      const Y = (s.y - y) * k * dpr;
      const [pw, ph] = [W * k * dpr, s.h * k * dpr];
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.save();
      g.beginPath();
      g.rect(X, Y, pw, ph);
      g.fillStyle = '#fff';
      g.fill();
      g.clip();
      g.imageSmoothingQuality = 'medium';
      const low = this.low.get(i);
      if (low) g.drawImage(low.c, X + low.x * K, Y + low.y * K, (low.c.width * K) / low.k, (low.c.height * K) / low.k);
      const hi = this.hi.get(i);
      // 멀리서 본 그림이 아니면 선명한 조각을 덮어 그린다
      if (hi && hi.k > (low?.k ?? 0)) {
        const f = K / hi.k;
        const same = Math.abs(f - 1) < 1e-6;
        const [hx, hy] = [X + hi.x * K, Y + hi.y * K];
        g.drawImage(hi.c, same ? Math.round(hx) : hx, same ? Math.round(hy) : hy, hi.c.width * f, hi.c.height * f);
      }
      g.setTransform(K, 0, 0, K, X, Y);
      paintInk(g, this.doc.pages[i] ?? [], [-X / K, -Y / K, (this.base.width - X) / K, (this.base.height - Y) / K], { skip: this.moving(i), ...how });
      g.restore();
    }
    if (!this.paper) void this.fillLow(seen);
    this.tell(seen);
    if (this.measuring) {
      this.drawLive();
      this.tellGauge();
    } else if (this.picked) this.drawLive();
  }
  /** 종이는 그림을 만들어 두지 않고 바로 그린다. 쪽 경계에 걸친 획과 무늬가 끊기지 않는다. */
  private drawPaper(g: CanvasRenderingContext2D, seen: number[], how: { soft: boolean; quick: boolean }) {
    const { k, x, y } = this.v;
    const dpr = this.dpr;
    const { s, pw, ph } = this.slots[0];
    const K = s * k * dpr;
    const X = -x * k * dpr;
    const top = Math.max(0, -y * k * dpr);
    g.save();
    g.beginPath();
    g.rect(X, top, W * k * dpr, this.base.height - top);
    g.fillStyle = '#fff';
    g.fill();
    g.clip();
    const Y = (i: number) => (this.slots[i].y - y) * k * dpr;
    for (const i of seen) {
      g.setTransform(K, 0, 0, K, X, Y(i));
      paintPattern(g, this.doc.bg ?? 'blank', pw, ph, i === 0);
    }
    for (const i of Object.keys(this.doc.pages).map(Number).sort((a, b) => a - b)) {
      const list = this.doc.pages[i];
      if (!list?.length || !this.slots[i]) continue;
      const view: Box = [-X / K, -Y(i) / K, (this.base.width - X) / K, (this.base.height - Y(i)) / K];
      const [y0, y1] = spanOf(list);
      if (y1 < view[1] || y0 > view[3]) continue;
      g.setTransform(K, 0, 0, K, X, Y(i));
      paintInk(g, list, view, { skip: this.moving(i), ...how });
    }
    g.restore();
  }

  private tell(seen: number[]) {
    const mid = this.v.y + this.vh / 2 / this.v.k;
    const page = seen.find((i) => this.slots[i].y + this.slots[i].h + this.gap > mid) ?? seen[seen.length - 1] ?? 0;
    const info: BoardInfo = { page, pages: this.paper ? 1 : this.slots.length, zoom: Math.round((this.v.k / this.fitK()) * 100), undo: !!this.past.length || !!this.spots.pts.length, redo: !!this.future.length };
    const key = JSON.stringify(info);
    if (key !== this.lastInfo) this.hook.info(info);
    this.lastInfo = key;
  }

  /** 옮기거나 확대하는 동안 보여 줄 쪽 전체 그림 */
  private async fillLow(seen: number[]) {
    for (const i of [...seen, (seen[seen.length - 1] ?? 0) + 1, (seen[0] ?? 0) - 1]) {
      const p = this.src.pages[i];
      if (!p || this.low.has(i) || this.lowBusy.size) continue;
      this.lowBusy.add(i);
      // 멀리 떨어진 객체가 있는 도면은 처음 볼 자리만 그려야 옮길 때 흐려지지 않는다
      const [x0, y0, x1, y1] = this.src.home ?? [0, 0, p.w, p.h];
      const [w, h] = [x1 - x0, y1 - y0];
      const k = Math.min(Math.sqrt((this.cad ? 3_000_000 : 1_600_000) / (w * h)), (this.cad ? 2400 : 1600) / Math.max(w, h));
      const at: Spot = { k, x: x0, y: y0 };
      const c = canvas(w * k, h * k);
      try {
        await this.src.render(i, c, at, 1, this.gone.signal);
        this.low.set(i, { ...at, c });
        for (const old of [...this.low.keys()].filter((n) => !this.visible().includes(n)))
          if (this.low.size > 14) this.low.delete(old);
      } catch {
        // 한 쪽을 못 그려도 다른 쪽과 필기는 볼 수 있게 빈 쪽으로 둔다
        if (!this.gone.signal.aborted) this.low.set(i, { k: 1e-9, x: 0, y: 0, c: canvas(1, 1) });
      }
      this.lowBusy.delete(i);
      if (!this.gone.signal.aborted) this.redraw();
      return;
    }
  }

  /** 멈춘 자리를 화면 해상도로 다시 그린다 */
  private async sharpen() {
    if (this.paper) return;
    const job = (this.hiJob = new AbortController());
    const dpr = this.dpr;
    const { k, x, y } = this.v;
    const seen = this.visible();
    for (const i of [...this.hi.keys()]) if (!seen.includes(i)) this.hi.delete(i);
    for (const i of seen) {
      const s = this.slots[i];
      const K = s.s * k * dpr;
      const [X, Y] = [-x * k * dpr, (s.y - y) * k * dpr];
      const x0 = Math.max(0, Math.floor(X));
      const y0 = Math.max(0, Math.floor(Y));
      const w = Math.min(this.base.width, Math.ceil(X + W * k * dpr)) - x0;
      const h = Math.min(this.base.height, Math.ceil(Y + s.h * k * dpr)) - y0;
      if (w < 1 || h < 1) continue;
      const at: Spot = { k: K, x: (x0 - X) / K, y: (y0 - Y) / K };
      const old = this.hi.get(i);
      if (old && old.k === at.k && old.x === at.x && old.y === at.y && old.c.width === w && old.c.height === h) continue;
      const c = canvas(w, h);
      try {
        await this.src.render(i, c, at, dpr, job.signal);
      } catch {
        if (job.signal.aborted) return;
        continue;
      }
      if (job.signal.aborted || this.gone.signal.aborted) return;
      this.hi.set(i, { ...at, c });
      this.redraw();
    }
  }

  private drawLive() {
    const g = this.top.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.top.width, this.top.height);
    const l = this.live;
    if (!l) return this.measuring ? this.drawGauge(g) : this.drawPick(g);
    const s = this.slots[l.page];
    const K = s.s * this.v.k * this.dpr;
    g.setTransform(K, 0, 0, K, -this.v.x * this.v.k * this.dpr, (s.y - this.v.y) * this.v.k * this.dpr);
    if (l.rub) {
      g.beginPath();
      g.arc(l.last[0], l.last[1], this.rubR(l.page), 0, 7);
      g.fillStyle = 'rgb(255 255 255 / 0.5)';
      g.fill();
      g.lineWidth = 1.5 / K;
      g.strokeStyle = '#636363';
      g.stroke();
    } else if (l.wet && !l.geo) {
      if (this.wet.width !== this.top.width || this.wet.height !== this.top.height) Object.assign(this.wet, { width: this.top.width, height: this.top.height });
      l.wet.paint(g, this.wet, l.s, l.ahead);
    } else paintInk(g, [{ ...l.s, p: l.ahead.length && !l.geo ? [...l.s.p, ...l.ahead] : l.s.p }], undefined, { live: true, soft: this.fine });
  }

  /* ---------- 입력 ---------- */
  private at(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const b = this.top.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }
  private toPage(page: number, p: { x: number; y: number }): [number, number] {
    const s = this.slots[page];
    const y = (this.v.y + p.y / this.v.k - s.y) / s.s;
    // 종이는 아래로 끝이 없고 위로는 첫 쪽의 꼭대기까지다
    return [Math.min(Math.max((this.v.x + p.x / this.v.k) / s.s, 0), s.pw), this.paper ? Math.max(y, -s.y / s.s) : Math.min(Math.max(y, 0), s.ph)];
  }
  private pageAt(p: { y: number }) {
    const y = this.v.y + p.y / this.v.k;
    const i = this.slots.findIndex((s) => y < s.y + s.h + this.gap / 2);
    return i < 0 ? this.slots.length - 1 : i;
  }
  private rubR(page: number) {
    return this.o.eraser / (this.v.k * this.slots[page].s);
  }

  private down = (e: PointerEvent) => {
    e.preventDefault();
    const p = this.at(e);
    const pen = e.pointerType === 'pen';
    cancelAnimationFrame(this.fling);
    try {
      this.top.setPointerCapture(e.pointerId);
    } catch { /* 시험에서 만든 입력은 붙잡을 수 없다 */ }
    if (pen) {
      this.penAt = performance.now();
      this.touches.clear();
      this.pinch = null;
    } else if (e.pointerType === 'touch') {
      // 펜으로 쓰는 동안 닿은 손바닥은 무시한다
      if (this.live?.pen || performance.now() - this.penAt < PALM_MS) return;
      this.touches.set(e.pointerId, p);
      if (this.touches.size === 2) {
        this.drop();
        this.dropAim();
        this.dropLoop();
        this.startPinch();
        return;
      }
      if (this.touches.size > 2) return;
    }
    if (this.live || this.loop) return;
    if (this.measuring && (pen || e.button === 0) && !this.aim) return this.aimDown(e, p);
    const write = !this.readOnly && (pen || (e.button === 0 && this.o.tool !== 'hand' && (e.pointerType === 'mouse' || this.o.finger)));
    if (!write) {
      // 고른 것은 손가락으로도 끌 수 있다
      if (e.pointerType === 'touch' && !this.readOnly && this.picked && this.grab(p, true)) return this.loopDown(e, p);
      this.touches.set(e.pointerId, p);
      this.trail = [{ ...p, t: e.timeStamp }];
      this.top.style.cursor = 'grabbing';
      return;
    }
    const wipe = pen && (e.buttons & 34) > 0;
    if (this.o.tool === 'lasso' && !wipe) return this.loopDown(e, p);
    this.unpick();
    if (pen && this.o.tool === 'hand') this.hook.tool('pen');
    const tool = this.o.tool === 'hand' ? 'pen' : this.o.tool;
    const page = this.pageAt(p);
    const xy = this.toPage(page, p);
    const unit = 1 / (this.v.k * this.slots[page].s);
    const mark = tool === 'mark';
    // 도면은 크기가 제각각이라 화면에서 보이는 굵기로, 문서와 종이는 종이에 대한 굵기로 쓴다
    const w = (mark ? this.o.markSize : this.o.size) * (this.cad ? unit : this.slots[page].pw / 800);
    const rub = tool === 'erase' || wipe;
    const nib = tool === 'pen' ? this.o.nib : null;
    const feel = nib && !rub ? new Feeler(nib, pen, this.tune) : null;
    const calm = feel && pen ? Steady.of(this.tune) : null;
    calm?.next(p.x, p.y, e.timeStamp);
    this.live = {
      pointer: e.pointerId, pen, page, last: xy, ahead: [],
      rub: rub ? new Map() : null, feel, calm, spine: feel && isExact(nib) ? new Spine(BONE * unit) : null, wet: nib === 'pencil' && !rub ? new WetPencil() : null,
      start: e.timeStamp, still: p,
      s: { id: uid(), t: mark ? 'mark' : 'pen', c: mark ? this.o.markInk : this.o.ink, w, p: [...xy, this.press(feel, e)], ...(nib ? { b: nib } : {}), ...(isExact(nib) ? { v: 2 } : {}), at: Date.now(), ms: 0 }
    };
    if (rub) this.rub(xy);
    else this.armHold();
    this.drawLive();
  };

  /** 필압 자리에 적을 값. 새 펜은 그때그때 정한 굵기를 적는다. */
  private press(feel: Feeler | null, e: PointerEvent) {
    const f = this.force(e);
    if (!feel) return f;
    const p = this.at(e);
    return feel.next(p.x, p.y, e.timeStamp, f, tiltOf(e), wayOfPen(e));
  }
  private grow(l: Live, [x, y]: [number, number], r: number) {
    l.feel?.settle(l.s.p);
    if (l.spine) l.spine.add(l.s.p, x, y, r);
    else l.s.p.push(x, y, r);
  }
  private force = (e: PointerEvent) => (e.pointerType === 'pen' ? Math.min(1, e.pressure || 0.05) : 0.5);

  private move = (e: PointerEvent) => {
    if (e.pointerType === 'pen') this.penAt = performance.now();
    const l = this.live;
    const p = this.at(e);
    if (l && l.pointer === e.pointerId) {
      const evs = e.getCoalescedEvents?.() ?? [];
      const list = evs.length ? evs : [e];
      if (l.rub) {
        for (const x of list) this.rub(this.toPage(l.page, this.at(x)));
        this.redraw();
      } else if (l.geo) {
        l.last = this.toPage(l.page, p);
        this.shape(l, drag(l.geo.base, l.geo.from, l.last));
      } else {
        for (const x of list) {
          const q = this.at(x);
          this.grow(l, this.toPage(l.page, l.calm?.next(q.x, q.y, x.timeStamp) ?? q), this.press(l.feel, x));
        }
        l.s = { ...l.s };
        l.last = this.toPage(l.page, p);
        l.ahead = (l.pen ? (e.getPredictedEvents?.() ?? []) : []).filter((x) => x.timeStamp - e.timeStamp <= AHEAD).flatMap((x) => [...this.toPage(l.page, this.at(x)), l.feel ? l.feel.now : this.force(x) || 0.3]);
        // 거르느라 조금 뒤처진 선을 펜 끝까지 이어 보인다
        if (l.calm) l.ahead.unshift(...l.last, l.feel!.now);
        if (Math.hypot(p.x - l.still.x, p.y - l.still.y) > HOLD_PX) {
          l.still = p;
          this.armHold();
        }
      }
      this.drawLive();
      return;
    }
    if (this.loop?.pointer === e.pointerId) return this.loopMove(p);
    if (this.measuring && this.aimMove(e, p)) return;
    const was = this.touches.get(e.pointerId);
    if (!was) return;
    this.touches.set(e.pointerId, p);
    if (this.pinch) return this.doPinch();
    if (this.touches.size !== 1) return;
    this.v.x -= (p.x - was.x) / this.v.k;
    this.v.y -= (p.y - was.y) / this.v.k;
    this.trail = [...this.trail.filter((t) => e.timeStamp - t.t < 90), { ...p, t: e.timeStamp }];
    this.moved();
  };

  private up = (e: PointerEvent) => {
    const l = this.live;
    if (l && l.pointer === e.pointerId) {
      clearTimeout(l.timer);
      this.live = null;
      if (e.pointerType === 'touch') this.touches.delete(e.pointerId);
      if (l.pen) this.penAt = performance.now();
      if (l.rub) {
        if (l.rub.size) this.commit([...l.rub].map(([page, before]) => ({ page, before, after: this.doc.pages[page] ?? [] })));
      } else {
        if (l.calm && !l.geo) this.grow(l, l.last, l.feel!.now);
        const unit = 1 / (this.v.k * this.slots[l.page].s);
        const before = this.doc.pages[l.page] ?? [];
        const s: Stroke = { ...l.s, ms: Math.round(e.timeStamp - l.start), p: tidy(l.s.p, unit * 0.5) };
        const [ready, n] = [!this.frame, this.slots.length];
        this.commit([{ page: l.page, before, after: [...before, s] }]);
        if (ready && n === this.slots.length && !this.picked) {
          cancelAnimationFrame(this.frame);
          this.frame = 0;
          this.stamp(l.page, s);
          // 모두 다시 그리지 않으므로 되돌리기 단추가 켜지게 따로 알린다
          this.tell(this.visible());
          this.drawLive();
          return;
        }
      }
      this.rush = false;
      this.draw();
      this.drawLive();
      return;
    }
    if (this.loop?.pointer === e.pointerId) return this.loopUp(e);
    if (this.aim?.pointer === e.pointerId) return this.aimUp(e);
    const was = this.touches.get(e.pointerId);
    this.touches.delete(e.pointerId);
    this.top.style.cursor = this.idle;
    // 움직인 뒤라면(moved가 작업을 비워 둔다) 손을 떼자마자 선명하게 그린다
    if (was && !this.hiJob) this.settle(100);
    if (this.pinch) {
      this.pinch = null;
      this.trail = [];
      return;
    }
    if (!was) return;
    this.release(e, was);
  };
  private cancel = (e: PointerEvent) => {
    // 쓰던 펜 획은 살리고, 손가락 획은 두 손가락 조작의 시작이었을 수 있으므로 버린다
    if (this.live?.pointer === e.pointerId && !this.live.pen) this.drop();
    if (this.aim?.pointer === e.pointerId) this.dropAim();
    if (this.loop?.pointer === e.pointerId) this.dropLoop();
    this.trail = [];
    this.up(e);
  };

  private release(e: PointerEvent, at: { x: number; y: number }) {
    const a = this.trail[0];
    const b = this.trail[this.trail.length - 1];
    const dt = b && a ? b.t - a.t : 0;
    if (dt < 10 || e.timeStamp - b.t > 60) {
      if (e.pointerType === 'touch' && e.type === 'pointerup' && this.trail.length < 3) this.tap(e, at);
      return;
    }
    let [vx, vy] = [(b.x - a.x) / dt, (b.y - a.y) / dt];
    if (e.pointerType !== 'touch' || Math.hypot(vx, vy) < 0.25) return;
    let t = performance.now();
    const step = (now: number) => {
      const d = Math.min(now - t, 40);
      t = now;
      this.v.x -= (vx * d) / this.v.k;
      this.v.y -= (vy * d) / this.v.k;
      const f = Math.exp(-d / 260);
      [vx, vy] = [vx * f, vy * f];
      this.moved();
      if (Math.hypot(vx, vy) > 0.03) this.fling = requestAnimationFrame(step);
    };
    this.fling = requestAnimationFrame(step);
  }
  /** 손가락으로 두 번 두드리면 확대하고, 확대된 상태면 처음으로 돌아간다 */
  private tap(e: PointerEvent, p: { x: number; y: number }) {
    if (e.timeStamp - this.tapAt.t < 320 && Math.hypot(p.x - this.tapAt.x, p.y - this.tapAt.y) < 30) {
      this.tapAt.t = 0;
      if (this.v.k > this.fitK() * 1.3) this.fit(true);
      else this.zoomBy(2.5, p.x, p.y);
    } else this.tapAt = { t: e.timeStamp, ...p };
  }

  /* ---------- 재기 ---------- */
  /** 쪽 좌표 1이 실제로 몇 mm인지. 모르면 null */
  scaleOf(page: number): number | null {
    return this.doc.scale?.[page] ?? (this.src.unit ? this.src.unit.mm[this.src.unit.unit] : null);
  }
  setScale(mm: number, pages: number[]) {
    this.doc.scale = { ...this.doc.scale, ...Object.fromEntries(pages.map((p) => [p, mm])) };
    if (!this.readOnly) this.hook.changed();
    this.tellGauge();
    this.drawLive();
  }
  /** 도면은 좌표를 그대로 읽으므로 달라붙은 점의 값이 정확하다 */
  private roughness(page: number, scale: number) {
    return this.cad ? 0 : scale / (this.v.k * this.slots[page].s);
  }
  get points() {
    return this.spots.pts.length;
  }
  gaugeClear() {
    this.spots = { page: 0, pts: [] };
    this.next = null;
    this.dropAim();
    this.spotsChanged();
  }
  gaugeBack() {
    this.spots.pts.pop();
    this.spotsChanged();
  }
  private spotsChanged() {
    this.tellGauge();
    this.drawLive();
    this.tell(this.visible());
  }
  /** 잰 것을 치수선으로 남긴다 */
  gaugeKeep(): boolean {
    const { page, pts } = this.spots;
    const scale = this.scaleOf(page);
    if (this.readOnly || !scale || pts.length < (this.o.area ? 3 : 2) || (this.o.area && crossed(pts))) return false;
    const before = this.doc.pages[page] ?? [];
    const unit = 1 / (this.v.k * this.slots[page].s);
    this.commit([{ page, before, after: [...before, stroke(pts, this.o.area, scale, unit, this.roughness(page, scale))] }]);
    this.gaugeClear();
    return true;
  }
  /** 축척을 맞추려고 찍은 두 점 사이가 실제로 mm이다 */
  calibrate(mm: number, all: boolean): boolean {
    const { page, pts } = this.spots;
    const n = lengthOf(pts.slice(0, 2));
    if (pts.length < 2 || !n || !(mm > 0)) return false;
    this.setScale(mm / n, all ? this.slots.map((_, i) => i) : [page]);
    this.gaugeClear();
    return true;
  }
  private tellGauge() {
    const { pts } = this.spots;
    const page = pts.length ? this.spots.page : this.pageAt({ y: this.vh / 2 });
    const scale = this.scaleOf(page);
    const k = scale ?? 0;
    const info: GaugeInfo = {
      page, points: pts.length, scale, length: lengthOf(pts) * k,
      closing: pts.length > 2 ? lengthOf([pts[pts.length - 1], pts[0]]) * k : 0, area: pts.length > 2 ? areaOf(pts) * k * k : 0,
      crossed: crossed(pts), rough: scale ? this.roughness(page, scale) : 0
    };
    const key = JSON.stringify(info);
    if (key !== this.lastGauge) this.hook.gauge(info);
    this.lastGauge = key;
  }

  private toScreen(page: number, [x, y]: V): V {
    const s = this.slots[page];
    return [(x * s.s - this.v.x) * this.v.k, (y * s.s + s.y - this.v.y) * this.v.k];
  }
  /** 다음 점이 놓일 자리. 선 끝이나 교점에 달라붙고, 없으면 앞 점과 가로세로를 맞춘다. */
  private catchAt(p: { x: number; y: number }, page: number, index: number, straight: boolean, reach = CATCH_PX): { page: number; xy: V; k: Catch['k'] | null } {
    const xy = this.toPage(page, p);
    const { pts } = this.spots;
    const prev = pts.length && this.spots.page === page ? pts[index < 0 ? pts.length - 1 : index - 1] : undefined;
    const c = straight ? null : this.src.snap?.(xy[0], xy[1], reach / (this.v.k * this.slots[page].s), prev);
    if (c && c.k !== 'near') return { page, xy: [c.x, c.y], k: c.k };
    if (prev) {
      const r = Math.atan2(xy[1] - prev[1], xy[0] - prev[0]);
      const step = straight ? Math.PI / 4 : Math.PI / 2;
      const to = Math.round(r / step) * step;
      if (straight || (!c && Math.abs(r - to) < LEVEL)) {
        const l = Math.hypot(xy[0] - prev[0], xy[1] - prev[1]) * Math.cos(r - to);
        return { page, xy: [prev[0] + Math.cos(to) * l, prev[1] + Math.sin(to) * l], k: null };
      }
    }
    return c ? { page, xy: [c.x, c.y], k: c.k } : { page, xy, k: null };
  }

  private aimDown(e: PointerEvent, p: { x: number; y: number }) {
    // 도구 단추에 남은 초점을 거둬 Enter로 남길 수 있게 한다
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const page = this.pageAt(p);
    const touch = e.pointerType === 'touch';
    const near = touch ? TOUCH_PX : CATCH_PX;
    let index = -1;
    let gap = near;
    if (page === this.spots.page)
      this.spots.pts.forEach((q, i) => {
        const [x, y] = this.toScreen(page, q);
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < gap) [gap, index] = [d, i];
      });
    // 이미 찍은 점을 잡았거나 펜이면 바로 자리를 잡는다. 아니면 화면을 옮기려는 것인지 지켜본다.
    const a: Aim = { pointer: e.pointerId, index, from: p, at: p, on: e.pointerType === 'pen', touch };
    this.aim = a;
    if (!a.on) {
      this.touches.set(e.pointerId, p);
      this.trail = [{ ...p, t: e.timeStamp }];
      if (touch) a.timer = setTimeout(() => {
        if (this.aim !== a || a.on) return;
        a.on = true;
        this.touches.delete(a.pointer);
        this.aimAt(a, false);
      }, PRESS_MS);
    } else this.aimAt(a, e.shiftKey);
  }
  /** @returns 화면을 옮기는 손짓이 아니면 true */
  private aimMove(e: PointerEvent, p: { x: number; y: number }): boolean {
    const a = this.aim;
    if (!a) {
      if (e.pointerType === 'touch' || this.touches.size) return false;
      this.next = this.catchAt(p, this.pageAt(p), -1, e.shiftKey);
      this.drawLive();
      return true;
    }
    if (a.pointer !== e.pointerId) return false;
    a.at = p;
    if (!a.on) {
      if (Math.hypot(p.x - a.from.x, p.y - a.from.y) < 6) return true;
      clearTimeout(a.timer);
      if (a.index < 0) {
        this.aim = null;
        this.next = null;
        this.top.style.cursor = 'grabbing';
        return false;
      }
      a.on = true;
      this.touches.delete(a.pointer);
    }
    this.aimAt(a, e.shiftKey);
    return true;
  }
  private aimAt(a: Aim, straight: boolean) {
    const page = a.index < 0 ? this.pageAt(a.at) : this.spots.page;
    this.next = this.catchAt(a.at, page, a.index, straight);
    if (a.index >= 0) this.spots.pts[a.index] = this.next.xy;
    this.drawLive();
    if (a.index >= 0) this.tellGauge();
  }
  private aimUp(e: PointerEvent) {
    const a = this.aim!;
    clearTimeout(a.timer);
    this.touches.delete(a.pointer);
    this.trail = [];
    // 찍어 둔 점을 누르기만 한 것이면 그대로 둔다
    if (a.index < 0) {
      const page = this.pageAt(a.at);
      const { xy } = this.catchAt(a.at, page, -1, e.shiftKey, a.touch && !a.on ? TOUCH_PX : CATCH_PX);
      if (this.spots.page !== page) this.spots = { page, pts: [] };
      const last = this.spots.pts[this.spots.pts.length - 1];
      if (!last || Math.hypot(last[0] - xy[0], last[1] - xy[1]) > 0) this.spots.pts.push(xy);
    }
    this.aim = null;
    this.next = null;
    this.top.style.cursor = this.idle;
    this.spotsChanged();
  }
  private dropAim() {
    clearTimeout(this.aim?.timer);
    this.aim = null;
    this.next = null;
  }

  private drawGauge(g: CanvasRenderingContext2D) {
    const { page, pts } = this.spots;
    const aim = this.aim;
    const next = this.next;
    // 이미 있는 점을 옮길 때는 이어질 점이 따로 없다
    const end = pts[pts.length - 1];
    const more = next && !(aim && aim.index >= 0) && end && next.page === page && (next.xy[0] !== end[0] || next.xy[1] !== end[1]);
    const all = more ? [...pts, next.xy] : pts;
    const area = this.o.area;
    const P = all.map((q) => this.toScreen(page, q));
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.lineJoin = g.lineCap = 'round';
    const path = (close: boolean) => {
      g.beginPath();
      P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      if (close) g.closePath();
    };
    if (P.length > 1) {
      if (area && P.length > 2) {
        path(true);
        g.globalAlpha = AREA_ALPHA;
        g.fillStyle = BLUE;
        g.fill();
        g.globalAlpha = 1;
      }
      for (const [w, c] of [[5, 'rgb(255 255 255 / 0.75)'], [2, BLUE]] as const) {
        path(area && P.length > 2);
        g.lineWidth = w;
        g.strokeStyle = c;
        g.stroke();
      }
      const scale = this.scaleOf(page);
      if (scale) {
        const s = this.slots[page].s * this.v.k;
        for (const l of labels(all, area, scale, 14 / s, this.roughness(page, scale))) {
          const [x, y] = this.toScreen(page, [l.x, l.y]);
          paintLabel(g, { ...l, x, y, h: l.h * s }, BLUE);
        }
      }
    }
    const held = aim && aim.index >= 0 && aim.on ? aim.index : -1;
    pts.forEach((q, i) => {
      if (i === held) return;
      const [x, y] = this.toScreen(page, q);
      g.beginPath();
      g.arc(x, y, 4.5, 0, 7);
      g.fillStyle = '#fff';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = BLUE;
      g.stroke();
    });
    if (!next) return;
    const [x, y] = this.toScreen(next.page, next.xy);
    if (aim?.on && aim.touch) this.drawLens(g, aim.at, [x, y]);
    catchMark(g, x, y, next.k);
  }
  /** 손가락에 가린 자리를 옆에 크게 보여 준다 */
  private drawLens(g: CanvasRenderingContext2D, finger: { x: number; y: number }, [x, y]: V) {
    const R = 62;
    const Z = 2.4;
    const cx = Math.min(Math.max(finger.x, R + 8), this.vw - R - 8);
    const cy = finger.y > R * 2 + 60 ? finger.y - R - 52 : finger.y + R + 60;
    g.save();
    g.beginPath();
    g.arc(cx, cy, R, 0, 7);
    g.fillStyle = '#fff';
    g.fill();
    g.save();
    g.clip();
    g.imageSmoothingEnabled = false;
    const d = this.dpr;
    const half = R / Z;
    g.drawImage(this.base, (x - half) * d, (y - half) * d, half * 2 * d, half * 2 * d, cx - R, cy - R, R * 2, R * 2);
    g.restore();
    g.lineWidth = 2.5;
    g.strokeStyle = '#636363';
    g.stroke();
    g.beginPath();
    g.moveTo(cx - 16, cy);
    g.lineTo(cx + 16, cy);
    g.moveTo(cx, cy - 16);
    g.lineTo(cx, cy + 16);
    g.lineWidth = 1.5;
    g.strokeStyle = BLUE;
    g.stroke();
    g.restore();
  }

  private startPinch() {
    const [a, b] = [...this.touches.values()];
    this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, ...this.v };
  }
  private doPinch() {
    const q = this.pinch!;
    const [a, b] = [...this.touches.values()];
    if (!a || !b) return;
    this.v = { k: q.k, x: q.x - ((a.x + b.x) / 2 - q.cx) / q.k, y: q.y - ((a.y + b.y) / 2 - q.cy) / q.k };
    this.zoomBy(Math.hypot(a.x - b.x, a.y - b.y) / q.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
  }

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    if (this.live || this.loop) return;
    const u = e.deltaMode === 1 ? 32 : 1;
    const p = this.at(e);
    if (e.ctrlKey || e.metaKey || !this.flow) return this.zoomBy(Math.exp(-e.deltaY * u * (e.ctrlKey && Math.abs(e.deltaY) < 40 ? 0.01 : 0.0015)), p.x, p.y);
    this.v.x += ((e.shiftKey ? e.deltaY : e.deltaX) * u) / this.v.k;
    this.v.y += ((e.shiftKey ? 0 : e.deltaY) * u) / this.v.k;
    this.moved();
  };

  /* ---------- 쓰기 ---------- */
  private drop() {
    clearTimeout(this.live?.timer);
    const l = this.live;
    for (const [page, before] of l?.rub ?? []) this.doc.pages[page] = before as Stroke[];
    this.live = null;
    this.drawLive();
    this.redraw();
  }
  private armHold() {
    const l = this.live!;
    clearTimeout(l.timer);
    if (!this.o.snap) return;
    l.timer = setTimeout(() => {
      if (this.live !== l || l.geo) return;
      const b = boxOf({ ...l.s, w: 0 });
      if (Math.hypot(b[2] - b[0], b[3] - b[1]) * this.v.k * this.slots[l.page].s < 20) return;
      const pts: number[][] = [];
      for (let i = 0; i < l.s.p.length; i += 3) pts.push([l.s.p[i], l.s.p[i + 1]]);
      const g = recognize(pts, HOLD_PX / (this.v.k * this.slots[l.page].s));
      if (!g) return;
      l.geo = { base: g, from: l.last };
      this.shape(l, g);
      this.drawLive();
    }, HOLD_MS);
  }
  private shape(l: Live, g: Geo) {
    l.s = { ...l.s, g, p: outline(g).flatMap(([x, y]) => [x, y, 0.5]) };
  }
  private rub(to: [number, number]) {
    const l = this.live!;
    const r = this.rubR(l.page);
    const n = Math.max(1, Math.min(60, Math.ceil(Math.hypot(to[0] - l.last[0], to[1] - l.last[1]) / r)));
    for (const [i, dy] of this.around(l.page, Math.min(l.last[1], to[1]) - r, Math.max(l.last[1], to[1]) + r)) {
      const before = this.doc.pages[i];
      let list = before as readonly Stroke[];
      for (let q = 1; q <= n; q++) list = erase(list, l.last[0] + ((to[0] - l.last[0]) * q) / n, l.last[1] + ((to[1] - l.last[1]) * q) / n - dy, r, this.o.whole);
      if (list === before) continue;
      if (!l.rub!.has(i)) l.rub!.set(i, before);
      this.doc.pages[i] = list as Stroke[];
    }
    l.last = to;
    this.rush = true;
    this.redraw();
  }
  /** page의 쪽 좌표로 y0에서 y1 사이에 닿는 획이 있는 쪽들과, 그 쪽이 page보다 얼마나 아래에 있는지. 종이가 아니면 그 쪽뿐이다. */
  private around(page: number, y0: number, y1: number): [number, number][] {
    if (!this.paper) return this.doc.pages[page]?.length ? [[page, 0]] : [];
    const h = this.slots[0].ph;
    return Object.keys(this.doc.pages).map(Number).sort((a, b) => a - b).flatMap((i): [number, number][] => {
      if (!this.doc.pages[i]?.length) return [];
      const dy = (i - page) * h;
      const [a, b] = spanOf(this.doc.pages[i]);
      return a + dy <= y1 && b + dy >= y0 ? [[i, dy]] : [];
    });
  }

  private commit(c: Change) {
    this.past.push(c);
    if (this.past.length > 200) this.past.shift();
    this.future = [];
    this.put(c.map(({ page, after }) => [page, after]));
  }
  private put(list: [number, readonly Stroke[]][]) {
    for (const [page, l] of list) {
      if (l.length) this.doc.pages[page] = l as Stroke[];
      else delete this.doc.pages[page];
    }
    if (this.paper) this.setPages(Math.max(this.slots.length, lastUsed(this.doc) + 2));
    this.hook.changed();
    this.redraw();
  }
  private setPages(n: number) {
    this.doc.n = n;
    this.layout();
  }
  undo = () => this.spots.pts.length ? this.gaugeBack() : this.step(this.past, this.future, 'before');
  redo = () => this.step(this.future, this.past, 'after');
  private step(from: typeof this.past, to: typeof this.past, side: 'before' | 'after') {
    const x = this.live || this.loop ? undefined : from.pop();
    if (!x) return;
    this.unpick();
    to.push(x);
    this.put(x.map((c) => [c.page, c[side]]));
    if (!x.some((c) => this.visible().includes(c.page))) this.goPage(x[0].page);
  }
  /** 그 쪽의 필기를 모두 지운다. 종이는 쪽이 따로 없으므로 전부 지운다. */
  clearPage(page: number) {
    this.unpick();
    const pages = this.paper ? Object.keys(this.doc.pages).map(Number) : [page];
    const c = pages.flatMap((i) => (this.doc.pages[i]?.length ? [{ page: i, before: this.doc.pages[i], after: [] }] : []));
    if (c.length) this.commit(c);
  }

  /* ---------- 올가미 ---------- */
  /** 옮기는 동안 원래 자리에는 그리지 않을 획 */
  private moving(page: number): ReadonlySet<string> | undefined {
    const q = this.picked;
    return q && (q.k !== 1 || q.dx || q.dy) ? q.ids.get(page) : undefined;
  }
  /** 고른 획과, 그 획이 든 쪽이 기준 쪽보다 얼마나 아래인지 */
  private chosen(): { page: number; dy: number; s: Stroke }[] {
    const q = this.picked;
    if (!q) return [];
    const h = this.slots[q.page].ph;
    return [...q.ids].flatMap(([page, ids]) => (this.doc.pages[page] ?? []).filter((s) => ids.has(s.id)).map((s) => ({ page, dy: (page - q.page) * h, s })));
  }
  /** 고른 획을 기준 쪽의 좌표로 */
  get strokes(): Stroke[] {
    return this.picked?.list ?? [];
  }
  private pick(page: number, ids: Map<number, Set<string>>) {
    this.picked = { page, ids, list: [], box: [0, 0, 0, 0], k: 1, dx: 0, dy: 0 };
    const l = (this.picked.list = this.chosen().map(({ s, dy }) => (dy ? place(s, 1, 0, dy) : s)));
    if (!l.length) this.picked = null;
    else {
      // 굵기의 세 배로 넉넉히 잡은 여유를 줄여 획에 가깝게 두른다
      this.picked.box = l.map((s): Box => { const b = boxOf(s); const r = s.x ? 0 : s.w * 2; return [b[0] + r, b[1] + r, b[2] - r, b[3] - r]; })
        .reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
    }
    this.pickChanged();
  }
  private pickChanged() {
    const l = this.strokes;
    const info: PickInfo = { count: l.length, words: l.some((s) => s.t === 'pen' && !s.g && !s.x) };
    const key = JSON.stringify(info);
    if (key !== this.lastPick) this.hook.pick(info);
    this.lastPick = key;
    this.redraw();
    this.drawLive();
  }
  unpick() {
    if (!this.picked && !this.loop) return;
    this.picked = this.loop = null;
    this.pickChanged();
  }
  private pickBox(): Box {
    const { box: b, k, dx, dy } = this.picked!;
    return [b[0] * k + dx, b[1] * k + dy, b[2] * k + dx, b[3] * k + dy];
  }
  /** 잰 치수는 늘리면 값이 틀리므로 크기를 바꾸지 않는다 */
  private get sizable() {
    return !this.strokes.some((s) => s.n);
  }
  /** 고른 것의 화면 자리. 가는 획도 잡을 수 있게 조금 넓힌다. */
  private pickScreen(): [V, V] {
    const [x0, y0, x1, y1] = this.pickBox();
    const a = this.toScreen(this.picked!.page, [x0, y0]);
    const b = this.toScreen(this.picked!.page, [x1, y1]);
    return [[a[0] - 8, a[1] - 8], [b[0] + 8, b[1] + 8]];
  }
  /** 닿은 자리가 모서리면 그 모서리의 번호, 안쪽이면 'in', 밖이면 null */
  private grab(p: { x: number; y: number }, touch: boolean): number | 'in' | null {
    if (!this.picked) return null;
    const [a, b] = this.pickScreen();
    const near = touch ? GRIP_TOUCH : GRIP + 4;
    if (this.sizable) {
      const i = ([[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]] as V[]).findIndex(([x, y]) => Math.hypot(x - p.x, y - p.y) <= near);
      if (i >= 0) return i;
    }
    return p.x >= a[0] && p.x <= b[0] && p.y >= a[1] && p.y <= b[1] ? 'in' : null;
  }
  private loopDown(e: PointerEvent, p: { x: number; y: number }) {
    const on = this.grab(p, e.pointerType === 'touch');
    const base = { pointer: e.pointerId, from: p };
    if (on === null) {
      this.unpick();
      const page = this.pageAt(p);
      this.loop = { ...base, k: 'draw', page, pts: [this.toPage(page, p)] };
    } else if (on === 'in') this.loop = { ...base, k: 'move', at: this.free(this.picked!.page, p) };
    else {
      const b = this.picked!.box;
      const fixed: V = [on === 0 || on === 3 ? b[2] : b[0], on < 2 ? b[3] : b[1]];
      this.loop = { ...base, k: 'size', fixed, span: Math.hypot(b[2] - b[0], b[3] - b[1]) };
    }
    this.drawLive();
  }
  /** 쪽 밖으로도 나가는 쪽 좌표 */
  private free(page: number, p: { x: number; y: number }): V {
    const s = this.slots[page];
    return [(this.v.x + p.x / this.v.k) / s.s, (this.v.y + p.y / this.v.k - s.y) / s.s];
  }
  private loopMove(p: { x: number; y: number }) {
    const l = this.loop!;
    const q = this.picked;
    if (l.k === 'draw') l.pts.push(this.toPage(l.page, p));
    else if (q) {
      const at = this.free(q.page, p);
      const { pw, ph } = this.slots[q.page];
      const b = q.box;
      if (l.k === 'move') {
        // 가운데가 종이를 벗어나지 않게 한다
        const [cx, cy] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
        q.dx = Math.min(Math.max(cx + at[0] - l.at[0], 0), pw) - cx;
        q.dy = (this.paper ? Math.max(cy + at[1] - l.at[1], (b[3] - b[1]) / 2 - q.page * ph) : Math.min(Math.max(cy + at[1] - l.at[1], 0), ph)) - cy;
      } else if (l.span) {
        const far: V = [l.fixed[0] === b[0] ? b[2] : b[0], l.fixed[1] === b[1] ? b[3] : b[1]];
        // 대각선 쪽으로 얼마나 끌었는지로 크기를 정한다
        const dot = (at[0] - l.fixed[0]) * (far[0] - l.fixed[0]) + (at[1] - l.fixed[1]) * (far[1] - l.fixed[1]);
        q.k = Math.min(12, Math.max(0.15, dot / l.span ** 2));
        q.dx = l.fixed[0] * (1 - q.k);
        q.dy = l.fixed[1] * (1 - q.k);
      }
      this.redraw();
    }
    this.drawLive();
  }
  private loopUp(e: PointerEvent) {
    const l = this.loop!;
    const p = this.at(e);
    this.loop = null;
    if (l.k === 'draw') {
      const ids = new Map<number, Set<string>>();
      const ys = l.pts.map((q) => q[1]);
      if (Math.hypot(p.x - l.from.x, p.y - l.from.y) > 6 || l.pts.length > 6)
        for (const [i, dy] of this.around(l.page, Math.min(...ys), Math.max(...ys))) {
          const poly = l.pts.map(([x, y]) => [x, y - dy]);
          const got = this.doc.pages[i].filter((s) => enclosed(s, poly));
          if (got.length) ids.set(i, new Set(got.map((s) => s.id)));
        }
      return this.pick(l.page, ids);
    }
    const q = this.picked;
    if (!q) return;
    const { k, dx, dy } = q;
    if (k === 1 && !dx && !dy) return this.drawLive();
    this.change((s) => place(s, k, dx, dy));
  }
  private dropLoop() {
    if (!this.loop) return;
    this.loop = null;
    if (this.picked) Object.assign(this.picked, { k: 1, dx: 0, dy: 0 });
    this.redraw();
    this.drawLive();
  }
  /** 고른 획을 바꾼다. f는 기준 쪽의 좌표로 받은 획을 바꿔 돌려준다. null이면 지운다. */
  private change(f: (s: Stroke) => Stroke | null, more: Stroke[] = []) {
    const q = this.picked;
    if (!q) return;
    const h = this.slots[q.page].ph;
    const next = new Map<number, Stroke[]>();
    const at = (i: number) => next.get(i) ?? next.set(i, [...(this.doc.pages[i] ?? [])]).get(i)!;
    const ids = new Map<number, Set<string>>();
    const mark = (i: number, id: string) => ids.set(i, (ids.get(i) ?? new Set()).add(id));
    /** 기준 쪽의 좌표로 된 획이 시작하는 쪽 */
    const home = (s: Stroke) => (this.paper ? Math.max(0, q.page + Math.floor(s.p[1] / h)) : q.page);
    const settle = (s: Stroke, i: number) => (i === q.page ? s : place(s, 1, 0, (q.page - i) * h));
    for (const { page, dy, s } of this.chosen()) {
      const list = at(page);
      const j = list.findIndex((x) => x.id === s.id);
      const out = f(dy ? place(s, 1, 0, dy) : s);
      const to = out ? home(out) : page;
      // 같은 쪽에 남으면 겹친 차례를 지킨다
      if (out && to === page) list[j] = settle(out, to);
      else {
        list.splice(j, 1);
        if (out) at(to).push(settle(out, to));
      }
      if (out) mark(to, out.id);
    }
    if (more.length) ids.clear();
    for (const s of more) {
      const to = home(s);
      at(to).push(settle(s, to));
      mark(to, s.id);
    }
    // 새로 고르기 전에 옮기던 값을 비워야 옮긴 자리에 한 번 더 옮겨 그리지 않는다
    Object.assign(q, { k: 1, dx: 0, dy: 0 });
    this.commit([...next].map(([page, after]) => ({ page, before: this.doc.pages[page] ?? [], after })));
    this.pick(q.page, ids);
  }
  pickDelete() {
    this.change(() => null);
  }
  pickColor(c: string) {
    this.change((s) => ({ ...s, c }));
  }
  /** 고른 획을 담아 둔다. 다른 메모의 필기에도 붙일 수 있다. */
  pickCopy() {
    const q = this.picked;
    if (q) clip = { list: this.strokes, box: q.box, wide: this.slots[q.page].pw };
    return !!q;
  }
  /** 고른 것을 바로 옆에 하나 더 만들고, 만든 것을 고른다 */
  pickTwin() {
    if (!this.pickCopy()) return;
    const d = 24 / (this.v.k * this.slots[this.picked!.page].s);
    this.change((s) => s, clip!.list.map((s) => ({ ...place(s, 1, d, d), id: uid() })));
  }
  get canPaste() {
    return !!clip;
  }
  /** 담아 둔 획을 보고 있는 자리 가운데에 붙인다 */
  paste() {
    if (!clip || this.readOnly) return;
    const mid = { x: this.vw / 2, y: this.vh / 2 };
    const page = this.pageAt(mid);
    const [x, y] = this.toPage(page, mid);
    const k = this.cad ? 1 : this.slots[page].pw / clip.wide;
    const [a, b] = [(clip.box[0] + clip.box[2]) / 2, (clip.box[1] + clip.box[3]) / 2];
    this.picked = { page, ids: new Map(), list: [], box: [0, 0, 0, 0], k: 1, dx: 0, dy: 0 };
    this.change((s) => s, clip.list.map((s) => ({ ...place(s, s.n ? 1 : k, x - a * (s.n ? 1 : k), y - b * (s.n ? 1 : k)), id: uid() })));
  }
  /** 고른 펜 획을 그 자리의 글자로 바꾼다 */
  pickText(text: string) {
    const q = this.picked;
    const from = this.strokes.filter((s) => s.t === 'pen' && !s.g && !s.x);
    const words = text.trim();
    if (!q || !from.length || !words) return;
    const b = from.map(boxOf).reduce((m, c) => [Math.min(m[0], c[0]), Math.min(m[1], c[1]), Math.max(m[2], c[2]), Math.max(m[3], c[3])]);
    const pad = Math.max(...from.map((s) => s.w)) * 3;
    const one: Stroke = { id: uid(), t: 'pen', c: from[0].c, w: from[0].w, p: [b[0] + pad, b[1] + pad, 0.5], x: { s: words, h: 100 }, at: Date.now(), ms: 0 };
    // 쓴 글씨가 차지하던 폭과 높이에 맞춘다
    const t = boxOf(one);
    const h = 100 * Math.min((b[2] - b[0] - pad * 2) / (t[2] - t[0]), (b[3] - b[1] - pad * 2) / (t[3] - t[1]));
    const least = 14 / (this.v.k * this.slots[q.page].s);
    const gone = new Set(from.map((s) => s.id));
    this.change((s) => (gone.has(s.id) ? null : s), [{ ...one, x: { s: words, h: Math.max(h, least) } }]);
  }
  private drawPick(g: CanvasRenderingContext2D) {
    const l = this.loop;
    const q = this.picked;
    const d = this.dpr;
    if (q && (q.k !== 1 || q.dx || q.dy)) {
      const s = this.slots[q.page];
      const K = s.s * this.v.k * d;
      g.setTransform(K * q.k, 0, 0, K * q.k, (-this.v.x * this.v.k + q.dx * s.s * this.v.k) * d, ((s.y - this.v.y) * this.v.k + q.dy * s.s * this.v.k) * d);
      paintInk(g, this.strokes, undefined, { soft: this.fine });
    }
    g.setTransform(d, 0, 0, d, 0, 0);
    g.lineJoin = g.lineCap = 'round';
    const line = (path: () => void) => {
      for (const [w, c, dash] of [[4, 'rgb(255 255 255 / 0.8)', []], [1.6, BLUE, [6, 5]]] as [number, string, number[]][]) {
        g.beginPath();
        path();
        g.setLineDash(dash);
        g.lineWidth = w;
        g.strokeStyle = c;
        g.stroke();
      }
      g.setLineDash([]);
    };
    if (l?.k === 'draw') line(() => l.pts.forEach((pt, i) => { const [x, y] = this.toScreen(l.page, pt); if (i) g.lineTo(x, y); else g.moveTo(x, y); }));
    if (!q) return;
    const [a, b] = this.pickScreen();
    line(() => g.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]));
    if (!this.sizable) return;
    for (const [x, y] of [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]]) {
      g.beginPath();
      g.arc(x, y, 6, 0, 7);
      g.fillStyle = '#fff';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = BLUE;
      g.stroke();
    }
  }
  setPattern(bg: Pattern) {
    this.doc.bg = bg;
    this.low.clear();
    this.hi.clear();
    this.hook.changed();
    this.moved();
  }
}

/** 달라붙은 자리의 표시. 캐드의 객체 스냅과 같은 모양이다. */
function catchMark(g: CanvasRenderingContext2D, x: number, y: number, k: Catch['k'] | null) {
  const r = 6.5;
  g.beginPath();
  if (k === 'end') g.rect(x - r, y - r, r * 2, r * 2);
  else if (k === 'mid') {
    g.moveTo(x, y - r);
    g.lineTo(x + r, y + r * 0.8);
    g.lineTo(x - r, y + r * 0.8);
    g.closePath();
  } else if (k === 'cross') {
    g.moveTo(x - r, y - r);
    g.lineTo(x + r, y + r);
    g.moveTo(x + r, y - r);
    g.lineTo(x - r, y + r);
  } else if (k === 'perp') {
    g.moveTo(x - r, y - r);
    g.lineTo(x - r, y + r);
    g.lineTo(x + r, y + r);
    g.moveTo(x - r, y);
    g.lineTo(x, y);
    g.lineTo(x, y + r);
  } else if (k === 'near') {
    g.moveTo(x - r, y - r);
    g.lineTo(x + r, y - r);
    g.lineTo(x - r, y + r);
    g.lineTo(x + r, y + r);
    g.closePath();
  } else g.arc(x, y, 3.5, 0, 7);
  g.lineWidth = 4.5;
  g.strokeStyle = 'rgb(255 255 255 / 0.85)';
  g.stroke();
  g.lineWidth = 2;
  g.strokeStyle = BLUE;
  g.stroke();
}

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}
