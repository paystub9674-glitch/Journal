/*
 * 펜을 쓰는 사람의 손에 맞춘다. 살살·보통·세게 써 본 힘이 펜마다 정해 둔 굵기에 고루 퍼지게 하고, 천천히 그은 선이 떨린 만큼만 떨림을 거른다.
 * 새 펜에만 쓴다. 예전부터 있던 기본 펜은 그대로 둔다. 펜과 화면마다 다르므로 기기마다 따로 맞추고, 맞추지 않은 기기는 다른 기기의 값을 쓴다(core/hand.ts).
 */
export interface Tune {
  /** 살살, 보통, 세게 썼을 때의 힘(0~1) */
  soft: number;
  mid: number;
  hard: number;
  /** 천천히 그은 선이 흔들린 폭(px) */
  wobble: number;
  at: number;
}
/** 화면에서 잰 점 하나 */
export interface Dot { x: number; y: number; t: number; f: number; tilt?: number; way?: number }

/** 살살, 보통, 세게 쓴 것이 이 힘이 되게 한다 */
const AIM = [0.15, 0.45, 0.9];
/** 살살 쓴 것과 세게 쓴 것이 이만큼은 달라야 맞출 수 있다 */
const APART = 0.08;

export function forceOf(t: Tune | null | undefined, f: number): number {
  if (!t) return f;
  const from = [0, t.soft, t.mid, t.hard, Math.max(1, t.hard + 0.01)];
  const to = [0, ...AIM, 1];
  const i = Math.max(1, from.findIndex((x, k) => k > 0 && f <= x));
  const [a, b] = [from[i - 1], from[i]];
  return Math.min(1, to[i - 1] + ((to[i] - to[i - 1]) * (f - a)) / Math.max(1e-6, b - a));
}

const middle = (l: number[]) => [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) / 2)] ?? 0;
/** 펜이 닿고 떨어지는 동안의 힘은 뺀다 */
const pressed = (strokes: readonly Dot[][]) => middle(strokes.flatMap((s) => s.slice(Math.floor(s.length * 0.15), Math.ceil(s.length * 0.85))).map((d) => d.f));

/** 떨리지 않았다면 지났을 길에서 벗어난 정도. 앞뒤 0.12초를 고르게 편 길과 견준다. */
export function wobbleOf(strokes: readonly Dot[][]): number {
  const off: number[] = [];
  for (const s of strokes) {
    if (s.length < 12 || s[s.length - 1].t - s[0].t < 400) continue;
    for (const d of s) {
      if (d.t - s[0].t < 130 || s[s.length - 1].t - d.t < 130) continue;
      const near = s.filter((q) => Math.abs(q.t - d.t) <= 120);
      // 가까운 점들에 곧은 길을 맞추고 거기서 떨어진 거리를 잰다
      const n = near.length;
      const [mt, mx, my] = [near.reduce((a, q) => a + q.t, 0) / n, near.reduce((a, q) => a + q.x, 0) / n, near.reduce((a, q) => a + q.y, 0) / n];
      let [tt, tx, ty] = [0, 0, 0];
      for (const q of near) [tt, tx, ty] = [tt + (q.t - mt) ** 2, tx + (q.t - mt) * (q.x - mx), ty + (q.t - mt) * (q.y - my)];
      const [ex, ey] = [d.x - mx - (tx / (tt || 1)) * (d.t - mt), d.y - my - (ty / (tt || 1)) * (d.t - mt)];
      // 나아가는 방향의 빠르기 변화는 떨림이 아니다
      const v = Math.hypot(tx, ty) || 1;
      off.push(((-ty * ex + tx * ey) / v) ** 2);
    }
  }
  return off.length ? Math.sqrt(off.reduce((a, b) => a + b, 0) / off.length) : 0;
}

/** 네 칸에 써 본 것에서 맞출 값을 낸다. 맞출 수 없으면 까닭을 돌려준다. */
export function measure(soft: Dot[][], mid: Dot[][], hard: Dot[][], slow: Dot[][], now = Date.now()): Tune | string {
  const f = [pressed(soft), pressed(mid), pressed(hard)];
  if (f[2] - f[0] < APART) return '살살 쓴 것과 세게 쓴 것의 힘이 거의 같습니다. 두 칸을 다시 써 주세요';
  // 보통으로 쓴 힘이 둘 사이를 벗어나도 차례는 지킨다
  const gap = (f[2] - f[0]) * 0.2;
  return { soft: Math.max(0.01, f[0]), mid: Math.min(f[2] - gap, Math.max(f[0] + gap, f[1])), hard: f[2], wobble: wobbleOf(slow), at: now };
}

/** 이보다 덜 떨리면 거르지 않는다(px) */
const CALM = 0.3;
/** 이보다 느리면 천천히 긋는 것으로 본다(px/초) */
const SLOW = 60;
/**
 * 떨림 거르개(One Euro). 천천히 움직일 때는 많이, 빠르게 움직일 때는 거의 거르지 않으므로 글씨가 뒤처지지 않는다.
 * 거른 자리를 획에 적으므로 다른 기기에서도 똑같이 보인다.
 */
export class Steady {
  private at: Dot | null = null;
  private x = 0;
  private y = 0;
  private vx = 0;
  private vy = 0;
  private constructor(private cut: number) {}
  static of(t: Tune | null | undefined): Steady | null {
    return t && t.wobble > CALM ? new Steady(Math.max(1.2, 5 - (t.wobble - CALM) * 3.5)) : null;
  }
  next(x: number, y: number, t: number): { x: number; y: number } {
    const was = this.at;
    if (!was) [this.x, this.y] = [x, y];
    else if (t > was.t) {
      const dt = (t - was.t) / 1000;
      const k = (hz: number) => 1 - Math.exp(-2 * Math.PI * hz * dt);
      const v = k(1.6);
      this.vx += ((x - was.x) / dt - this.vx) * v;
      this.vy += ((y - was.y) / dt - this.vy) * v;
      const a = k(this.cut + Math.max(0, Math.hypot(this.vx, this.vy) - SLOW) * 0.07);
      this.x += (x - this.x) * a;
      this.y += (y - this.y) * a;
    }
    if (!was || t > was.t) this.at = { x, y, t, f: 0 };
    return { x: this.x, y: this.y };
  }
}
