import type { Catch } from '../source';
import { STEP, type Drawing } from './drawing';

const CURVE = 12;
/** 한 자리에서 살펴볼 선의 수. 빽빽한 곳에서 멈칫하지 않게 한다. */
const MAX = 90;

/**
 * 도면 좌표 (x, y)에서 r 안에 있는 끝점·교점·중간점·수선의 발을 찾는다. 없으면 가장 가까운 선 위의 점을 준다.
 * @param from 바로 앞에 찍은 점. 있으면 수선의 발도 찾는다.
 */
export function snapTo(d: Drawing, x: number, y: number, r: number, from?: [number, number]): Catch | null {
  const { xy, ops, items, styles } = d;
  let best: Catch | null = null;
  let rank = Infinity;
  const offer = (k: Catch['k'], px: number, py: number, weight: number) => {
    const n = Math.hypot(px - x, py - y);
    if (n > r || n * weight >= rank) return;
    rank = n * weight;
    best = { k, x: px, y: py };
  };
  const segs: number[] = [];
  let on: Catch | null = null;
  let gap = r;

  const line = (ax: number, ay: number, bx: number, by: number, whole: boolean) => {
    if (Math.max(ax, bx) < x - r || Math.min(ax, bx) > x + r || Math.max(ay, by) < y - r || Math.min(ay, by) > y + r) return;
    const [ux, uy] = [bx - ax, by - ay];
    const l = ux * ux + uy * uy;
    if (!l) return;
    const t = Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy) / l));
    const [nx, ny] = [ax + ux * t, ay + uy * t];
    const n = Math.hypot(nx - x, ny - y);
    if (n > r) return;
    if (n < gap) [gap, on] = [n, { k: 'near', x: nx, y: ny }];
    if (whole) {
      if (l > r * r * 9) offer('mid', (ax + bx) / 2, (ay + by) / 2, 1.3);
      if (from) {
        const f = ((from[0] - ax) * ux + (from[1] - ay) * uy) / l;
        // 앞의 점이 이 선 위에 있으면 수선이 없다
        if (f > 0 && f < 1 && Math.hypot(ax + ux * f - from[0], ay + uy * f - from[1]) > r) offer('perp', ax + ux * f, ay + uy * f, 1.1);
      }
    }
    if (segs.length < MAX * 4) segs.push(ax, ay, bx, by);
  };

  for (let i = 0; i < items.length; i += STEP) {
    if (items[i + 5] > x + r || items[i + 7] < x - r || items[i + 6] > y + r || items[i + 8] < y - r) continue;
    const s = styles[items[i]];
    // 해치 무늬와 글자, 가림 면은 잴 것이 아니다
    if (s.kind === 2 || s.hatch || s.mask) continue;
    let p = items[i + 1];
    let [cx, cy, sx, sy] = [0, 0, 0, 0];
    const end = items[i + 4];
    for (let o = items[i + 3]; o < end; o++) {
      const op = ops[o];
      if (op === 3) {
        line(cx, cy, sx, sy, true);
        [cx, cy] = [sx, sy];
        continue;
      }
      const [X, Y] = [xy[p], xy[p + 1]];
      p += 2;
      if (op === 0) [sx, sy] = [X, Y];
      else if (op === 1) line(cx, cy, X, Y, true);
      else {
        const [bx, by, ex, ey] = [xy[p], xy[p + 1], xy[p + 2], xy[p + 3]];
        p += 4;
        let [ax, ay] = [cx, cy];
        for (let k = 1; k <= CURVE; k++) {
          const t = k / CURVE;
          const u = 1 - t;
          const qx = u * u * u * cx + 3 * u * u * t * X + 3 * u * t * t * bx + t * t * t * ex;
          const qy = u * u * u * cy + 3 * u * u * t * Y + 3 * u * t * t * by + t * t * t * ey;
          line(ax, ay, qx, qy, false);
          [ax, ay] = [qx, qy];
        }
        offer('end', ex, ey, 1);
        [cx, cy] = [ex, ey];
        continue;
      }
      offer('end', X, Y, 1);
      [cx, cy] = [X, Y];
    }
  }

  for (let i = 0; i < segs.length; i += 4)
    for (let j = i + 4; j < segs.length; j += 4) {
      const [ax, ay, bx, by] = [segs[i], segs[i + 1], segs[i + 2], segs[i + 3]];
      const [ux, uy, vx, vy] = [bx - ax, by - ay, segs[j + 2] - segs[j], segs[j + 3] - segs[j + 1]];
      const q = ux * vy - uy * vx;
      if (Math.abs(q) < 1e-9 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) continue;
      const t = ((segs[j] - ax) * vy - (segs[j + 1] - ay) * vx) / q;
      const w = ((segs[j] - ax) * uy - (segs[j + 1] - ay) * ux) / q;
      if (t > -1e-6 && t < 1 + 1e-6 && w > -1e-6 && w < 1 + 1e-6) offer('cross', ax + ux * t, ay + uy * t, 1.05);
    }
  return best ?? on;
}

/* ---------- 단위 ---------- */
export type Unit = 'mm' | 'cm' | 'm' | 'in' | 'ft';
export const UNITS: Record<Unit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
const CODES: Record<number, Unit> = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm', 21: 'ft' };

/**
 * 도면에 적힌 단위(INSUNITS)를 고른다. 없으면 mm로 본다.
 * 서식 파일의 단위를 그대로 둔 채 mm로 그린 도면이 흔하므로, 크기가 터무니없으면 mm로 본다.
 * @param size 도면이 차지하는 긴 변(도면 단위)
 */
export function unitOf(code: number | undefined, size: number): { unit: Unit; sure: boolean } {
  const unit = CODES[code ?? 0];
  if (!unit) return { unit: 'mm', sure: false };
  const far = unit === 'in' || unit === 'ft' ? 300_000 : 1_500_000;
  return unit !== 'mm' && size * UNITS[unit] > far && size > 1000 ? { unit: 'mm', sure: false } : { unit, sure: true };
}
