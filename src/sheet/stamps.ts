import { boxOf, type Box, type Stroke } from './ink';
import type { Look } from './look';
import type { Sym } from './symbols';

/*
 * 같은 가구가 수백 개 놓인 도면은 선을 하나씩 다시 긋느라 손가락을 따라오지 못한다.
 * 모양, 크기, 방향이 같은 것은 한 번만 그려 두고 도장처럼 찍는다. 배율이 바뀌면 새로 그린다.
 */
const SIDE = 1024;
/** 이보다 크게 보이는 것은 화면에 몇 개 없으므로 그대로 그린다(화소) */
const BIG = 256;
/** 한 화면에 기호가 이만큼 있을 때부터 찍는다 */
const FEW = 12;

interface Stamp { x: number; y: number; w: number; h: number; /** 도장의 왼쪽 위에서 기호의 첫 모서리까지 */ ox: number; oy: number }
type Drawn = Stroke & { y: Sym };
type Draw = (g: CanvasRenderingContext2D, s: Drawn) => void;

const arts = new WeakMap<Sym, number>();
const known = new Map<string, number>();
/** 모양이 같은지 가리는 번호. 저장했다가 다시 연 종이에서는 같은 모양도 저마다 다른 객체다. */
function artNo(y: Sym): number {
  let n = arts.get(y);
  if (n === undefined) {
    const key = JSON.stringify([y.w, y.h, y.l, y.f ?? 0]);
    n = known.get(key);
    if (n === undefined) known.set(key, (n = known.size));
    arts.set(y, n);
  }
  return n;
}

export class Stamps {
  private c: HTMLCanvasElement | null = null;
  private readonly at = new Map<string, Stamp>();
  private K = 0;
  private x = 0;
  private y = 0;
  private row = 0;

  /**
   * 찍을 것들의 도장을 미리 만든다. 만들면서 찍으면 도장 판을 그때마다 통째로 베끼게 되어 오히려 느리다.
   * @returns 도장을 찍을 획과 그 도장. 여기 없는 획은 그대로 그린다.
   */
  ready(list: readonly Drawn[], K: number, look: Look, soft: boolean, draw: Draw): ReadonlyMap<Stroke, Stamp> | null {
    if (list.length < FEW) return null;
    if (K !== this.K) this.clear(K);
    const out = new Map<Stroke, Stamp>();
    const pad = Math.ceil(look.px * K) * 2 + 2;
    for (const s of list) {
      // 글이 든 기호는 글꼴이 늦게 올 수 있어 찍지 않는다
      if (s.y.t) continue;
      const p = s.g!.p as number[];
      const b = boxOf(s);
      const w = Math.ceil((b[2] - b[0]) * K) + pad * 2;
      const h = Math.ceil((b[3] - b[1]) * K) + pad * 2;
      if (w > BIG || h > BIG) continue;
      const turn = [p[2] - p[0], p[3] - p[1], p[6] - p[0], p[7] - p[1]].map((n) => Math.round(n * K * 4)).join();
      const key = `${artNo(s.y)}|${turn}|${s.c}|${look.tone}|${soft ? 1 : 0}`;
      let m = this.at.get(key);
      if (!m) {
        const seat = this.seat(w, h);
        if (!seat) continue;
        m = { ...seat, w, h, ox: pad + Math.round((p[0] - b[0]) * K), oy: pad + Math.round((p[1] - b[1]) * K) };
        const g = this.sheet().getContext('2d')!;
        g.save();
        g.beginPath();
        g.rect(m.x, m.y, w, h);
        g.clip();
        g.setTransform(K, 0, 0, K, m.x + m.ox - p[0] * K, m.y + m.oy - p[1] * K);
        draw(g, s);
        g.restore();
        this.at.set(key, m);
      }
      out.set(s, m);
    }
    return out;
  }
  /** g는 쪽 좌표로 맞춰 둔 캔버스 */
  press(g: CanvasRenderingContext2D, s: Stroke, m: Stamp) {
    const t = g.getTransform();
    const p = s.g!.p as number[];
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.drawImage(this.sheet(), m.x, m.y, m.w, m.h, Math.round(t.a * p[0] + t.e) - m.ox, Math.round(t.d * p[1] + t.f) - m.oy, m.w, m.h);
    g.setTransform(t);
  }
  /** 화면을 닫을 때 그림 자리를 돌려준다 */
  drop() {
    if (this.c) this.c.width = this.c.height = 0;
    this.c = null;
    this.K = 0;
    this.at.clear();
  }

  private sheet(): HTMLCanvasElement {
    if (!this.c) {
      this.c = document.createElement('canvas');
      this.c.width = this.c.height = SIDE;
    }
    return this.c;
  }
  private clear(K: number) {
    if (this.c && this.at.size) this.c.getContext('2d')!.clearRect(0, 0, SIDE, SIDE);
    this.at.clear();
    this.x = this.y = this.row = 0;
    this.K = K;
  }
  /** 왼쪽부터 채우고 차면 다음 줄로 간다. 판이 다 찼으면 null */
  private seat(w: number, h: number): { x: number; y: number } | null {
    if (this.x + w > SIDE) { this.y += this.row; this.x = this.row = 0; }
    if (this.y + h > SIDE) return null;
    const at = { x: this.x, y: this.y };
    this.x += w;
    this.row = Math.max(this.row, h);
    return at;
  }
}

/** 화면에 걸친 것인지 */
export const inView = (b: Box, view?: Box) => !view || !(b[0] > view[2] || b[2] < view[0] || b[1] > view[3] || b[3] < view[1]);
