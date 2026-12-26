import { Lead } from './pencil';
import { forceOf, type Tune } from './tune';

/** 새 펜들. 만년필은 방향과 힘, 기울기에 따라, 볼펜과 붓펜은 힘과 빠르기에 따라 굵기가 달라진다. 연필은 굵기가 그대로이고 눕히면 옆면으로 칠한다(pencil.ts). 예전부터 있던 펜은 여기 없고, 그리는 방법도 그대로다. */
export type Nib = 'fountain' | 'ball' | 'pencil' | 'brush';

/** 펜의 이름과, 7.3까지 쓴 획을 그리는 방법 */
interface Look {
  name: string;
  /** 시작과 끝이 뾰족해지는 길이(굵기의 배수) */
  tipIn: number;
  tipOut: number;
  smoothing: number;
  streamline: number;
}
export const NIBS: Record<Nib, Look> = {
  fountain: { name: '만년필', tipIn: 0, tipOut: 1.6, smoothing: 0.6, streamline: 0.42 },
  ball: { name: '볼펜', tipIn: 0, tipOut: 0, smoothing: 0.5, streamline: 0.36 },
  pencil: { name: '연필', tipIn: 0, tipOut: 0.8, smoothing: 0.5, streamline: 0.34 },
  brush: { name: '붓펜', tipIn: 0.8, tipOut: 4.5, smoothing: 0.7, streamline: 0.5 }
};
/** 펜이 지나간 자리를 그대로 따라 그리는 펜(ribbon.ts, pencil.ts). 이 펜으로 쓴 획에는 v: 2를 적는다. */
export const isExact = (n: Nib | null | undefined) => n === 'fountain' || n === 'ball' || n === 'pencil';

/** 힘과 빠르기로 굵기를 정하는 펜 */
interface Feel {
  /** 가장 살살 눌렀을 때와 가장 세게 눌렀을 때의 굵기 비율 */
  lo: number;
  hi: number;
  /** 1보다 작으면 살짝 눌러도 빨리 굵어진다 */
  curve: number;
  /** 빠르게 그을 때 가늘어지는 정도 */
  speed: number;
  /** 굵기가 따라오는 데 걸리는 시간(ms). 길수록 부드럽게 변한다. */
  lag: number;
  /** 처음 닿을 때의 굵기 */
  start: number;
}
const FEELS: Record<Exclude<Nib, 'fountain' | 'pencil'>, Feel> = {
  ball: { lo: 0.84, hi: 1.12, curve: 1, speed: 0.07, lag: 18, start: 0.95 },
  brush: { lo: 0.16, hi: 2, curve: 1.1, speed: 0.46, lag: 42, start: 0.32 }
};
/** 이 빠르기(px/ms)부터는 더 가늘어지지 않는다 */
const FAST = 2.2;

/** 만년필로 점을 찍은 굵기 */
const DOT = 0.75;
/** 힘과 기울기를 재지 못하는 마우스와 손가락은 가볍게 쥐고 쓴 것으로 본다 */
const EASY = { force: 0.3, tilt: 0.55 };
/** 이만큼 나아가야 방향을 새로 잰다(px) */
const TURN = 1.5;
/** 획의 첫머리는 이 비율로 가늘게 시작한다 */
const TIP = 0.6;
/**
 * 굵기가 따라오는 더딘 정도. 획 앞머리에서는 바로 따라와 짧은 획에도 굵고 가는 맛이 있고, 길게 그으면 천천히 변한다.
 * @param run 획이 시작된 데서 온 거리(px)
 */
const slack = (run: number) => 3 + 22 * Math.min(1, Math.max(0, (run - 28) / 20));
/**
 * 만년필의 굵기 비율. 내려긋는 획은 굵고 올려 긋는 획은 가늘다. 빠르기는 보지 않으므로 급히 써도 획이 흐려지지 않는다.
 * @param down 나아가는 방향. 똑바로 내려그으면 1, 가로면 0, 올려 그으면 -1
 * @param tilt 펜이 누운 정도(라디안). 똑바로 세우면 0
 */
export const fountain = (down: number, force: number, tilt: number) =>
  Math.max(0.45, force, (0.39 + 0.664 * force + 0.9 * Math.max(0, tilt - 0.2)) * (0.54 + 0.46 * down));

/** 펜이 누운 정도(라디안). 재지 못하면 undefined */
export function tiltOf(e: { altitudeAngle?: number; tiltX?: number; tiltY?: number }): number | undefined {
  const [x, y] = [e.tiltX ?? 0, e.tiltY ?? 0].map((d) => Math.tan((Math.min(89, Math.abs(d)) * Math.PI) / 180));
  const t = e.altitudeAngle === undefined ? Math.atan(Math.hypot(x, y)) : Math.PI / 2 - e.altitudeAngle;
  // 손으로 쥔 펜이 꼭 0일 수는 없다. 기울기를 모르는 펜이 0을 보낸다.
  return t > 0.001 ? t : undefined;
}

/** 펜의 몸통이 기운 쪽(라디안). 오른쪽이 0, 아래가 π/2다. 재지 못하면 undefined */
export function wayOfPen(e: { azimuthAngle?: number; tiltX?: number; tiltY?: number }): number | undefined {
  if (e.azimuthAngle !== undefined) return e.azimuthAngle;
  const [x, y] = [e.tiltX ?? 0, e.tiltY ?? 0].map((d) => Math.tan((Math.max(-89, Math.min(89, d)) * Math.PI) / 180));
  return x || y ? Math.atan2(y, x) : undefined;
}

/**
 * 쓰는 동안 점마다 굵기를 정한다. 돌려주는 값은 굵기 비율의 절반이라 0.5면 고른 굵기 그대로다. 연필만은 심을 세우고 눕힌 정도를 적는다.
 * 시각과 거리로 따지므로 펜이 점을 촘촘히 보내든 듬성듬성 보내든 같은 모양이 된다.
 */
export class Feeler {
  private f: number;
  private at: { x: number; y: number; t: number } | null = null;
  private v = 0;
  /** 만년필이 방향을 마지막으로 잰 자리와 그 방향 */
  private from = { x: 0, y: 0 };
  private down: number | null = null;
  private run = 0;
  private first: number | null = null;
  private lead: Lead | null = null;

  /** @param real 누르는 힘을 재는 펜인지 */
  constructor(private nib: Nib, private real: boolean, private tune: Tune | null = null) {
    if (nib === 'pencil') this.lead = new Lead();
    this.f = nib === 'fountain' ? DOT : nib === 'pencil' ? 1 : FEELS[nib].start;
  }
  private get out() {
    return Math.min(1, Math.max(0.03, this.f / 2));
  }
  get now() {
    return this.out;
  }
  /** @param way 펜의 몸통이 기운 쪽. 연필만 본다. */
  next(x: number, y: number, t: number, force: number, tilt?: number, way?: number): number {
    if (this.lead) {
      this.f = this.lead.next(t, this.real ? tilt : undefined, way) * 2;
      return this.out;
    }
    if (this.real) force = forceOf(this.tune, force);
    const was = this.at;
    const dt = was ? Math.max(0, t - was.t) : 0;
    const far = was ? Math.hypot(x - was.x, y - was.y) : 0;
    if (this.nib === 'fountain') this.slant(x, y, dt, far, this.real ? force : EASY.force, (this.real && tilt) || EASY.tilt);
    else if (this.nib !== 'pencil') this.squeeze(FEELS[this.nib], dt, far, force);
    if (!was || dt > 0) this.at = { x, y, t };
    return this.out;
  }
  /** 만년필은 어느 쪽으로 가는지 알고 나서야 첫 점의 굵기가 정해진다. 정해지면 획의 첫 점에 적는다. */
  settle(p: number[]) {
    if (this.first === null) return;
    p[2] = this.first / 2;
    this.first = null;
  }
  private squeeze({ lo, hi, curve, speed, lag, start }: Feel, dt: number, far: number, force: number) {
    if (dt > 0) this.v += (far / dt - this.v) * (1 - Math.exp(-dt / 24));
    const slow = Math.min(1, speed * (this.real ? 1 : 1.5)) * Math.min(1, this.v / FAST);
    const want = (lo + (hi - lo) * Math.min(1, Math.max(0, force)) ** curve) * (1 - slow);
    if (!this.at) this.f = want * start;
    else this.f += (want - this.f) * (1 - Math.exp(-dt / lag));
  }
  private slant(x: number, y: number, dt: number, far: number, force: number, tilt: number) {
    if (!this.at) return void (this.from = { x, y });
    const go = Math.hypot(x - this.from.x, y - this.from.y);
    if (go >= TURN) {
      this.down = (y - this.from.y) / go;
      this.from = { x, y };
    }
    // 방향을 모르는 동안은 점을 찍은 굵기 그대로다
    if (this.down === null) return;
    const want = fountain(this.down, force, tilt);
    if (!this.run) {
      this.first = want * TIP;
      this.f = want;
    }
    this.run += far;
    // 멈춰 있으면 굵기도 멈춘다
    this.f += (want - this.f) * (1 - Math.exp(-Math.sqrt(dt * far) / slack(this.run)));
  }
}

/* ---------- 7.3까지 쓴 연필의 결 ---------- */
const TILE = 128;
let grain: Uint8ClampedArray | null = null;
/** 종이 결처럼 군데군데 빈 무늬. 언제나 같은 무늬가 나온다. */
function noise(): Uint8ClampedArray {
  if (grain) return grain;
  let seed = 20261;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const raw = Float32Array.from({ length: TILE * TILE }, rnd);
  const at = (x: number, y: number) => raw[((y + TILE) % TILE) * TILE + ((x + TILE) % TILE)];
  grain = new Uint8ClampedArray(TILE * TILE);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++) {
      const soft = (at(x, y) * 2 + at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) / 6;
      grain[y * TILE + x] = Math.max(0, Math.min(1, (soft - 0.3) * 2.6)) * 255;
    }
  return grain;
}
const inks = new Map<string, CanvasPattern>();
/** 색을 입힌 연필 결. size는 결 하나의 크기(쪽 좌표)다. */
export function pencil(g: CanvasRenderingContext2D, color: string, size: number): CanvasPattern | string {
  const key = `${color} ${size.toPrecision(3)}`;
  let p = inks.get(key);
  if (!p) {
    const c = document.createElement('canvas');
    c.width = c.height = TILE;
    const t = c.getContext('2d')!;
    const d = t.createImageData(TILE, TILE);
    const n = parseInt(color.slice(1), 16);
    noise().forEach((a, i) => d.data.set([(n >> 16) & 255, (n >> 8) & 255, n & 255, a], i * 4));
    t.putImageData(d, 0, 0);
    const made = g.createPattern(c, 'repeat');
    if (!made) return color;
    made.setTransform(new DOMMatrix().scale(size));
    if (inks.size > 60) inks.clear();
    inks.set(key, (p = made));
  }
  return p;
}
