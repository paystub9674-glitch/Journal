/*
 * 펜이 지나간 자리를 굵기가 변하는 매끄러운 띠로 만든다. 만년필과 볼펜이 쓴다(ink.ts의 v: 2).
 * 펜 끝에서 뒤처지거나 끝이 갈고리처럼 휘지 않게, 양 끝은 펜이 닿고 떨어진 자리 그대로다.
 */

/** 뼈대로 삼을 점의 간격(px). 이보다 촘촘한 점은 평균을 내어 떨림을 던다. 길게 잡으면 천천히 쓴 작은 글씨의 갈고리와 굽이까지 지워진다. */
export const GAP = 1.25;

/** 쓰는 동안 뼈대를 만든다. p의 맨 끝에는 늘 지금 펜이 있는 자리가 온다. */
export class Spine {
  private sum = [0, 0];
  private n = 0;
  /** 마지막으로 뼈대에 점을 넣을 때 펜이 있던 자리 */
  private at: [number, number] | null = null;
  /** @param gap 쪽 좌표로 잰 점의 간격 */
  constructor(private gap: number) {}
  add(p: number[], x: number, y: number, r: number) {
    if (!p.length) return void p.push(x, y, r);
    this.at ??= [p[0], p[1]];
    if (p.length > 3) p.length -= 3;
    this.sum = [this.sum[0] + x, this.sum[1] + y];
    this.n++;
    if (Math.hypot(x - this.at[0], y - this.at[1]) >= this.gap) {
      p.push(this.sum[0] / this.n, this.sum[1] / this.n, r);
      this.sum = [0, 0];
      this.n = 0;
      this.at = [x, y];
    }
    p.push(x, y, r);
  }
}

/** 뼈대를 잘게 나눈 점. (dx, dy)는 그 자리에서 나아가는 방향이다. */
interface Bead { x: number; y: number; r: number; dx: number; dy: number }
type V3 = [number, number, number];

/** 끝을 둥글릴 때 반원을 나누는 수 */
const CAP = 8;
/** 둥근 끝을 가진 고리 하나. 늘 같은 쪽으로 돌아서 겹쳐 칠해도 구멍이 나지 않는다. */
function loop(b: readonly Bead[]): number[][] {
  const out: number[][] = [];
  const cap = ({ x, y, r, dx, dy }: Bead, way: 1 | -1) => {
    for (let i = 0; i <= CAP; i++) {
      const [c, s] = [Math.cos((Math.PI * i) / CAP) * r * way, Math.sin((Math.PI * i) / CAP) * r * way];
      out.push([x + dy * c + dx * s, y - dx * c + dy * s]);
    }
  };
  for (let i = 1; i + 1 < b.length; i++) out.push([b[i].x + b[i].dy * b[i].r, b[i].y - b[i].dx * b[i].r]);
  cap(b[b.length - 1], 1);
  for (let i = b.length - 2; i > 0; i--) out.push([b[i].x - b[i].dy * b[i].r, b[i].y + b[i].dx * b[i].r]);
  cap(b[0], -1);
  return out;
}

/** 이웃한 점의 가운데를 지나는 곡선을 화면에서 매끄러워 보일 만큼 나눈다 */
function beads(c: readonly V3[], w: number): Bead[] {
  if (c.length === 1) return [{ x: c[0][0], y: c[0][1], r: c[0][2], dx: 1, dy: 0 }];
  const out: Bead[] = [];
  const mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  if (c.length === 2) c = [c[0], mid(c[0], c[1]), c[1]];
  for (let i = 1; i + 1 < c.length; i++) {
    const a = i === 1 ? c[0] : mid(c[i - 1], c[i]);
    const b = c[i];
    const e = i + 2 === c.length ? c[i + 1] : mid(c[i], c[i + 1]);
    const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], e[0] - b[0], e[1] - b[1]];
    const bend = Math.hypot(vx - ux, vy - uy, a[2] - 2 * b[2] + e[2]) / 4;
    const turn = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
    const n = Math.min(16, Math.max(1, Math.ceil(Math.max(Math.sqrt(bend / (w * 0.012)), turn / 0.35))));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) {
      const t = k / n;
      const [p, q, s] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
      let [dx, dy] = [ux * (1 - t) + vx * t, uy * (1 - t) + vy * t];
      const l = Math.hypot(dx, dy);
      // 온 길로 곧장 되돌아가는 자리에는 방향이 없다
      [dx, dy] = l > 1e-9 ? [dx / l, dy / l] : [ux / (Math.hypot(ux, uy) || 1), uy / (Math.hypot(ux, uy) || 1)];
      out.push({ x: a[0] * p + b[0] * q + e[0] * s, y: a[1] * p + b[1] * q + e[1] * s, r: a[2] * p + b[2] * q + e[2] * s, dx, dy });
    }
  }
  return out;
}

/**
 * 띠의 윤곽. 겹쳐 칠하는 고리들로 돌려준다. 거의 모두 하나이고, 굵기보다 급하게 꺾인 데서만 나뉜다.
 * @param p x, y, 굵기 비율의 절반이 번갈아 든 뼈대
 * @param w 굵기
 * @param inset 가장자리를 안으로 들이는 폭. 아주 가는 데서도 심은 남긴다.
 */
export function ribbon(p: readonly number[], w: number, inset = 0): number[][][] {
  const c: V3[] = [];
  for (let i = 0; i < p.length; i += 3) {
    const was = c[c.length - 1];
    const r = Math.max(p[i + 2] * w * 0.3, p[i + 2] * w - inset);
    if (was && Math.hypot(p[i] - was[0], p[i + 1] - was[1]) < w * 0.02) was[2] = Math.max(was[2], r);
    else c.push([p[i], p[i + 1], r]);
  }
  if (!c.length) return [];
  const all = beads(c, w);
  const out: number[][][] = [];
  let run = [all[0]];
  for (let i = 1; i < all.length; i++) {
    const [a, b] = [all[i - 1], all[i]];
    const [x, y] = [b.x - a.x, b.y - a.y];
    // 안쪽 가장자리가 거꾸로 가거나 한 번에 확 꺾이면 접힌 것이다. 거기서 끊고 둥근 끝끼리 겹친다.
    const [ex, ey] = [b.dy * b.r - a.dy * a.r, a.dx * a.r - b.dx * b.r];
    const along = x * x + y * y;
    const fold = Math.abs(ex * x + ey * y) >= along || a.dx * b.dx + a.dy * b.dy < 0.5;
    if (!fold) { run.push(b); continue; }
    out.push(loop(run));
    const l = Math.sqrt(along);
    if (l > 0) out.push(loop([{ ...a, dx: x / l, dy: y / l }, { ...b, dx: x / l, dy: y / l }]));
    run = [b];
  }
  out.push(loop(run));
  return out;
}
