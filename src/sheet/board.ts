import { uid } from '../core/model';
import { AREA_ALPHA, boxOf, erase, paintInk, paintLabel, tidy, type Box, type InkDoc, type Pattern, type Stroke } from './ink';
import { areaOf, BLUE, crossed, labels, lengthOf, stroke, type V } from './measure';
import { drag, outline, recognize, type Geo } from './shapes';
import type { Catch, PageSource, Spot } from './source';

export type Tool = 'hand' | 'pen' | 'mark' | 'erase' | 'measure';
export interface PenSettings {
  tool: Tool;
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
export const PEN_DEFAULTS: PenSettings = { tool: 'hand', ink: '#1d2321', size: 2.5, markInk: '#ffd400', markSize: 16, eraser: 14, whole: true, finger: false, snap: true, area: false };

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
interface Hooks {
  info: (i: BoardInfo) => void;
  gauge: (i: GaugeInfo) => void;
  changed: () => void;
  /** 손 도구일 때 펜이 닿으면 쓰기 도구로 바꾼다 */
  tool: (t: Tool) => void;
}

/** 쪽의 폭을 모두 이 값으로 맞춰 세로로 잇는다 */
const W = 1000;
const GAP = 14;
/** 이만큼 멈추면 도형으로 바꾼다. 멈춘 손도 조금은 떨리므로 HOLD_PX 안의 움직임은 멈춘 것으로 본다. */
const HOLD_MS = 400;
const HOLD_PX = 8;
const PALM_MS = 500;

/** 점을 다시 잡거나 찍을 때 이만큼 가까우면 같은 자리로 본다(px) */
const CATCH_PX = 13;
const TOUCH_PX = 24;
const PRESS_MS = 320;
/** 이만큼 기울어진 것까지는 가로세로로 맞춘다 */
const LEVEL = (1.2 * Math.PI) / 180;

/** 점 하나를 찍거나 옮기는 중. on이 아니면 화면을 옮기려는 것일 수도 있다. */
interface Aim { pointer: number; index: number; from: { x: number; y: number }; at: { x: number; y: number }; on: boolean; touch: boolean; timer?: ReturnType<typeof setTimeout> }

interface Slot { s: number; y: number; h: number }
interface Part extends Spot { c: HTMLCanvasElement }
interface Live {
  pointer: number;
  pen: boolean;
  page: number;
  s: Stroke;
  rub: readonly Stroke[] | null;
  start: number;
  still: { x: number; y: number };
  timer?: ReturnType<typeof setTimeout>;
  geo?: { base: Geo; from: [number, number] };
  last: [number, number];
  ahead: number[];
}

/** 도면·종이를 보여 주고 필기를 받는 판. 화면 틀(React)과 떨어져 스스로 그린다. */
export class Board {
  private base = document.createElement('canvas');
  private top = document.createElement('canvas');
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
  private touches = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; cx: number; cy: number; k: number; x: number; y: number } | null = null;
  private trail: { x: number; y: number; t: number }[] = [];
  private fling = 0;
  private live: Live | null = null;
  private penAt = 0;
  private tapAt = { t: 0, x: 0, y: 0 };
  private past: { page: number; before: readonly Stroke[]; after: readonly Stroke[] }[] = [];
  private future: typeof this.past = [];
  private gone = new AbortController();
  private ro: ResizeObserver;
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
      const r = { s, y, h: p.h * s };
      y += r.h + GAP;
      return r;
    });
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
    return this.measuring ? 'crosshair' : '';
  }
  private get cad() {
    return this.src.kind === 'dwg' || this.src.kind === 'dxf';
  }

  private resize() {
    // 맞춰 둔 채로 창 크기만 바뀌었으면 새 크기에 다시 맞춘다
    const whole = !this.vw || (this.v.k === this.fitted.k && this.v.x === this.fitted.x && this.v.y === this.fitted.y);
    const mid = { x: this.v.x + this.vw / 2 / this.v.k, y: this.v.y + this.vh / 2 / this.v.k };
    this.vw = this.root.clientWidth;
    this.vh = this.root.clientHeight;
    if (!this.vw || !this.vh) return;
    const dpr = this.dpr;
    for (const c of [this.base, this.top]) {
      c.width = Math.round(this.vw * dpr);
      c.height = Math.round(this.vh * dpr);
    }
    if (whole) this.fit();
    else {
      this.v.x = mid.x - this.vw / 2 / this.v.k;
      this.v.y = mid.y - this.vh / 2 / this.v.k;
      this.moved();
    }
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
    if (this.flow) {
      const wide = this.slots[0].h < W;
      return Math.min((this.vw - (this.vw > 700 ? 2 * pad : 0)) / W, wide ? 1.6 : 1.05);
    }
    const [x0, y0, x1, y1] = this.homeBox();
    return Math.min((this.vw - pad) / (x1 - x0), (this.vh - pad) / (y1 - y0));
  }
  fit() {
    const k = this.fitK();
    const [x0, y0, x1, y1] = this.flow ? [0, 0, W, 0] : this.homeBox();
    this.v = { k, x: (x0 + x1) / 2 - this.vw / 2 / k, y: this.flow ? -8 / k : (y0 + y1) / 2 - this.vh / 2 / k };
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
    this.v.y = s.y - 8 / this.v.k;
    this.moved();
  }

  /** 화면 밖으로 완전히 나가지 않게 붙들고 다시 그린다 */
  private moved() {
    const { k } = this.v;
    const [w, h] = [this.vw / k, this.vh / k];
    const T = this.tall;
    if (this.cad) {
      this.v.x = Math.min(Math.max(this.v.x, -w * 0.8), W - w * 0.2);
      this.v.y = Math.min(Math.max(this.v.y, -h * 0.8), T - h * 0.2);
    } else {
      this.v.x = W <= w ? (W - w) / 2 : Math.min(Math.max(this.v.x, -w * 0.1), W - w * 0.9);
      this.v.y = !this.flow && T <= h ? (T - h) / 2 : Math.min(Math.max(this.v.y, -Math.min(h * 0.1, 60 / k)), Math.max(-8 / k, T - h * 0.7));
    }
    this.hiJob?.abort();
    this.hiJob = null;
    // 끄는 동안 다시 그리기 시작하면 화면이 끊기므로 손을 떼거나 한참 멈출 때까지 기다린다
    this.settle(this.touches.size ? 450 : 140);
    this.redraw();
  }
  private settle(ms: number) {
    clearTimeout(this.hiTimer);
    this.hiTimer = setTimeout(() => void this.sharpen(), ms);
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

  private draw() {
    if (!this.vw) return;
    const g = this.base.getContext('2d')!;
    const dpr = this.dpr;
    const { k, x, y } = this.v;
    const seen = this.visible();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.base.width, this.base.height);
    for (const i of seen) {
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
      paintInk(g, this.doc.pages[i] ?? [], [-X / K, -Y / K, (this.base.width - X) / K, (this.base.height - Y) / K]);
      g.restore();
    }
    void this.fillLow(seen);
    this.tell(seen);
    if (this.measuring) {
      this.drawLive();
      this.tellGauge();
    }
  }

  private tell(seen: number[]) {
    const mid = this.v.y + this.vh / 2 / this.v.k;
    const page = seen.find((i) => this.slots[i].y + this.slots[i].h + GAP > mid) ?? seen[seen.length - 1] ?? 0;
    const info: BoardInfo = { page, pages: this.slots.length, zoom: Math.round((this.v.k / this.fitK()) * 100), undo: !!this.past.length || !!this.spots.pts.length, redo: !!this.future.length };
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
    if (!l) return this.measuring ? this.drawGauge(g) : undefined;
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
    } else paintInk(g, [{ ...l.s, p: l.ahead.length && !l.geo ? [...l.s.p, ...l.ahead] : l.s.p }]);
  }

  /* ---------- 입력 ---------- */
  private at(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const b = this.top.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  }
  private toPage(page: number, p: { x: number; y: number }): [number, number] {
    const s = this.slots[page];
    const { w, h } = this.src.pages[page];
    return [
      Math.min(Math.max((this.v.x + p.x / this.v.k) / s.s, 0), w),
      Math.min(Math.max((this.v.y + p.y / this.v.k - s.y) / s.s, 0), h)
    ];
  }
  private pageAt(p: { y: number }) {
    const y = this.v.y + p.y / this.v.k;
    const i = this.slots.findIndex((s) => y < s.y + s.h + GAP / 2);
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
        this.startPinch();
        return;
      }
      if (this.touches.size > 2) return;
    }
    if (this.live) return;
    if (this.measuring && (pen || e.button === 0) && !this.aim) return this.aimDown(e, p);
    const write = !this.readOnly && (pen || (e.button === 0 && this.o.tool !== 'hand' && (e.pointerType === 'mouse' || this.o.finger)));
    if (!write) {
      this.touches.set(e.pointerId, p);
      this.trail = [{ ...p, t: e.timeStamp }];
      this.top.style.cursor = 'grabbing';
      return;
    }
    if (pen && this.o.tool === 'hand') this.hook.tool('pen');
    const tool = this.o.tool === 'hand' ? 'pen' : this.o.tool;
    const page = this.pageAt(p);
    const xy = this.toPage(page, p);
    const unit = 1 / (this.v.k * this.slots[page].s);
    const mark = tool === 'mark';
    // 도면은 크기가 제각각이라 화면에서 보이는 굵기로, 문서와 종이는 종이에 대한 굵기로 쓴다
    const w = (mark ? this.o.markSize : this.o.size) * (this.cad ? unit : this.src.pages[page].w / 800);
    const rub = tool === 'erase' || (pen && (e.buttons & 34) > 0);
    this.live = {
      pointer: e.pointerId, pen, page, last: xy, ahead: [],
      rub: rub ? (this.doc.pages[page] ?? []) : null,
      start: e.timeStamp, still: p,
      s: { id: uid(), t: mark ? 'mark' : 'pen', c: mark ? this.o.markInk : this.o.ink, w, p: [...xy, this.force(e)], at: Date.now(), ms: 0 }
    };
    if (rub) this.rub(xy);
    else this.armHold();
    this.drawLive();
  };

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
        for (const x of list) l.s.p.push(...this.toPage(l.page, this.at(x)), this.force(x));
        l.s = { ...l.s };
        l.last = this.toPage(l.page, p);
        l.ahead = (l.pen ? (e.getPredictedEvents?.() ?? []) : []).slice(0, 2).flatMap((x) => [...this.toPage(l.page, this.at(x)), this.force(x) || 0.3]);
        if (Math.hypot(p.x - l.still.x, p.y - l.still.y) > HOLD_PX) {
          l.still = p;
          this.armHold();
        }
      }
      this.drawLive();
      return;
    }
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
        const after = this.doc.pages[l.page] ?? [];
        if (after !== l.rub) this.commit(l.page, l.rub, after);
      } else {
        const unit = 1 / (this.v.k * this.slots[l.page].s);
        const before = this.doc.pages[l.page] ?? [];
        const s: Stroke = { ...l.s, ms: Math.round(e.timeStamp - l.start), p: tidy(l.s.p, unit * 0.5) };
        this.commit(l.page, before, [...before, s]);
      }
      this.draw();
      this.drawLive();
      return;
    }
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
      if (this.v.k > this.fitK() * 1.3) this.fit();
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
    this.commit(page, before, [...before, stroke(pts, this.o.area, scale, unit, this.roughness(page, scale))]);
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
    if (this.live) return;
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
    if (l?.rub) this.doc.pages[l.page] = l.rub as Stroke[];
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
    let list = this.doc.pages[l.page] as readonly Stroke[] | undefined;
    if (list?.length)
      for (let i = 1; i <= n; i++) list = erase(list!, l.last[0] + ((to[0] - l.last[0]) * i) / n, l.last[1] + ((to[1] - l.last[1]) * i) / n, r, this.o.whole);
    if (list) this.doc.pages[l.page] = list as Stroke[];
    l.last = to;
    this.redraw();
  }

  private commit(page: number, before: readonly Stroke[], after: readonly Stroke[]) {
    this.past.push({ page, before, after });
    if (this.past.length > 200) this.past.shift();
    this.future = [];
    this.put(page, after);
  }
  private put(page: number, list: readonly Stroke[]) {
    if (list.length) this.doc.pages[page] = list as Stroke[];
    else delete this.doc.pages[page];
    // 종이 마지막 쪽에 쓰기 시작하면 다음 쪽을 미리 붙인다
    if (this.src.kind === 'paper' && list.length && page === (this.doc.n ?? 1) - 1) this.setPages(page + 2);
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
    const x = this.live ? undefined : from.pop();
    if (!x) return;
    to.push(x);
    this.put(x.page, x[side]);
    if (!this.visible().includes(x.page)) this.goPage(x.page);
  }
  clearPage(page: number) {
    const before = this.doc.pages[page] ?? [];
    if (before.length) this.commit(page, before, []);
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
