import { forceOf, type Tune } from './tune';

/** 새 펜들. 힘과 빠르기에 따라 굵기가 달라진다. 예전부터 있던 펜은 여기 없고, 그리는 방법도 그대로다. */
export type Nib = 'fountain' | 'ball' | 'pencil' | 'brush';

interface Feel {
  name: string;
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
  /** 시작과 끝이 뾰족해지는 길이(굵기의 배수) */
  tipIn: number;
  tipOut: number;
  smoothing: number;
  streamline: number;
}
export const NIBS: Record<Nib, Feel> = {
  fountain: { name: '만년필', lo: 0.38, hi: 1.6, curve: 0.85, speed: 0.36, lag: 26, start: 0.6, tipIn: 0, tipOut: 1.6, smoothing: 0.6, streamline: 0.42 },
  ball: { name: '볼펜', lo: 0.84, hi: 1.12, curve: 1, speed: 0.07, lag: 18, start: 0.95, tipIn: 0, tipOut: 0, smoothing: 0.5, streamline: 0.36 },
  pencil: { name: '연필', lo: 0.62, hi: 1.4, curve: 0.9, speed: 0.1, lag: 30, start: 0.85, tipIn: 0, tipOut: 0.8, smoothing: 0.5, streamline: 0.34 },
  brush: { name: '붓펜', lo: 0.16, hi: 2, curve: 1.1, speed: 0.46, lag: 42, start: 0.32, tipIn: 0.8, tipOut: 4.5, smoothing: 0.7, streamline: 0.5 }
};

/** 이 빠르기(px/ms)부터는 더 가늘어지지 않는다 */
const FAST = 2.2;

/**
 * 쓰는 동안 점마다 굵기를 정한다. 돌려주는 값은 굵기 비율의 절반이라 0.5면 고른 굵기 그대로다.
 * 시각으로 따지므로 펜이 점을 촘촘히 보내든 듬성듬성 보내든 같은 모양이 된다.
 */
export class Feeler {
  private f: number;
  private at: { x: number; y: number; t: number } | null = null;
  private v = 0;
  private feel: Feel;

  /** @param real 누르는 힘을 재는 펜인지. 마우스와 손가락은 빠르기로만 굵기를 바꾼다. */
  constructor(nib: Nib, private real: boolean, private tune: Tune | null = null) {
    this.feel = NIBS[nib];
    this.f = this.feel.start;
  }
  private get out() {
    return Math.min(1, Math.max(0.03, this.f / 2));
  }
  get now() {
    return this.out;
  }
  next(x: number, y: number, t: number, force: number): number {
    const { lo, hi, curve, speed, lag, start } = this.feel;
    if (this.real) force = forceOf(this.tune, force);
    const was = this.at;
    const dt = was ? Math.max(0, t - was.t) : 0;
    if (was && dt > 0) {
      const v = Math.hypot(x - was.x, y - was.y) / dt;
      this.v += (v - this.v) * (1 - Math.exp(-dt / 24));
    }
    const slow = Math.min(1, speed * (this.real ? 1 : 1.5)) * Math.min(1, this.v / FAST);
    const want = (lo + (hi - lo) * Math.min(1, Math.max(0, force)) ** curve) * (1 - slow);
    if (!was) this.f = want * start;
    else this.f += (want - this.f) * (1 - Math.exp(-dt / lag));
    if (!was || dt > 0) this.at = { x, y, t };
    return this.out;
  }
}

/* ---------- 연필의 결 ---------- */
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
