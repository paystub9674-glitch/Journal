import { segsIn, type Plate, type Word } from './under';

/*
 * 도면에 적힌 치수(mm)와 그 치수선의 길이를 견주어 축척을 알아낸다.
 * 치수마다 짐작되는 축척을 모두 내놓게 하고, 가장 많은 치수가 가리키는 축척을 고른다.
 */
export interface Guess {
  /** 1pt가 실제로 몇 mm인지 */
  mm: number;
  /** 축척의 분모. 흔한 축척이 아니면(종이에 맞춰 뽑은 도면) null */
  per: number | null;
  /** 이 축척과 맞는 치수의 수 */
  hits: number;
}
export interface ScaleFound {
  /** 가장 그럴듯한 것부터 */
  list: Guess[];
  /** 살펴본 치수의 수 */
  all: number;
  /** 도면에 글로 적힌 축척의 분모(1/100 같은 것) */
  said: number[];
}

/** 종이의 1pt는 0.3528 mm다 */
export const PT_MM = 25.4 / 72;
const NICE = [1, 2, 5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 80, 100, 120, 125, 150, 180, 200, 250, 300, 350, 400, 450, 500, 600, 700, 750, 800, 900, 1000, 1200, 1500, 2000, 2500, 3000, 5000];
/** 흔한 축척과 이만큼 안에서 같으면 그 축척으로 본다 */
const NEAR = 0.004;
/** 치수를 적은 글. 앞뒤에 W=나 mm가 붙기도 한다. 반지름과 지름, 높이는 치수선이 없거나 다르게 놓인다. */
const NUMBER = /^(?:[WLwl]\s*[=:]\s*|±)?(\d{1,3}(?:,\d{3})+|\d{3,6})(?:\.0+)?\s*(?:mm)?$/;
const SAID = /1\s*[/:]\s*(\d{1,3}(?:,\d{3})|\d{1,4})(?!\d)/g;

export const valueOf = (s: string): number | null => {
  const m = NUMBER.exec(s.trim());
  const v = m ? +m[1].replace(/,/g, '') : 0;
  return v >= 100 && v <= 500_000 ? v : null;
};
export const niceOf = (mm: number): number | null => NICE.find((n) => Math.abs(mm / (n * PT_MM) - 1) < NEAR) ?? null;

interface Vote { mm: number; w: number; l: number; v: number }
/** 글자 곁의 치수선에서 짐작되는 길이들 */
function votes(p: Plate, q: Word, v: number): Vote[] {
  const [ux, uy] = [Math.cos(q.a), Math.sin(q.a)];
  // 글자의 가운데. 화면은 아래가 +라 글자는 글줄의 위쪽에 있다.
  const [cx, cy] = [q.x + (ux * q.w) / 2 + uy * q.h * 0.36, q.y + (uy * q.w) / 2 - ux * q.h * 0.36];
  const near = q.h * 2.6;
  const along = (x: number, y: number) => (x - cx) * ux + (y - cy) * uy;
  const across = (x: number, y: number) => (y - cy) * ux - (x - cx) * uy;
  /** 치수선이 놓인 높이마다, 그 위의 선 토막들 */
  const rows: { o: number; parts: [number, number][] }[] = [];
  const reach = q.w / 2 + q.h * 3;
  for (const [ax, ay, bx, by] of segsIn(p, [cx - reach, cy - reach, cx + reach, cy + reach], q.h * 0.5)) {
    const l = Math.hypot(bx - ax, by - ay);
    if (Math.abs(((bx - ax) * uy - (by - ay) * ux) / l) > 0.01) continue;
    const o = (across(ax, ay) + across(bx, by)) / 2;
    if (Math.abs(o) > near) continue;
    const [s, e] = [along(ax, ay), along(bx, by)].sort((m, n) => m - n) as [number, number];
    if (s > reach || e < -reach) continue;
    const row = rows.find((r) => Math.abs(r.o - o) < 0.12);
    if (row) row.parts.push([s, e]); else rows.push({ o, parts: [[s, e]] });
  }
  const out: Vote[] = [];
  for (const { o, parts } of rows) {
    // 글자 때문에 끊긴 치수선은 이어진 것으로 본다
    let [s, e] = [Math.min(...parts.filter(([a]) => a < 0).map(([a]) => a)), Math.max(...parts.filter(([, b]) => b > 0).map(([, b]) => b))];
    if (!Number.isFinite(s) || !Number.isFinite(e) || e - s < q.h) continue;
    const pad = q.h * 1.2;
    [s, e] = [s - pad, e + pad];
    const at = (t: number): [number, number] => [cx + ux * t - uy * o, cy + uy * t + ux * o];
    const [[ax, ay], [bx, by]] = [at(s), at(e)];
    /** 치수선에 보조선이 닿은 자리 */
    const ticks: number[] = [];
    for (const [px, py, qx, qy] of segsIn(p, [Math.min(ax, bx) - 1, Math.min(ay, by) - 1, Math.max(ax, bx) + 1, Math.max(ay, by) + 1], q.h * 0.6)) {
      const l = Math.hypot(qx - px, qy - py);
      if (Math.abs(((qx - px) * ux + (qy - py) * uy) / l) > 0.02) continue;
      const [m, n] = [across(px, py), across(qx, qy)];
      if (Math.min(m, n) - 1.2 > o || Math.max(m, n) + 1.2 < o) continue;
      ticks.push(along(px, py));
    }
    // 화살촉이 있으면 치수선은 화살촉만큼 짧다. 그래서 선의 끝은 보조선보다 덜 믿는다.
    const ends = parts.flat().filter((t) => ticks.every((n) => Math.abs(n - t) > 0.15));
    const side = (sign: 1 | -1) => {
      const pick = (l: number[], w: number) => l.filter((t) => t * sign > 0).sort((m, n) => (m - n) * sign).filter((t, i, l) => !i || Math.abs(t - l[i - 1]) > 0.15).slice(0, 5).map((t, i) => ({ t, w: w * 0.62 ** i }));
      return [...pick(ticks, 1), ...pick(ends, 0.45)];
    };
    // 글자 양쪽의 가까운 자리부터 짝지어 본다
    for (const a of side(-1)) for (const b of side(1)) {
      const l = b.t - a.t;
      if (l < q.h * 0.8) continue;
      // 치수 글은 치수선의 가운데에 놓인다. 옮겨 놓은 글은 조금 덜 믿는다.
      const off = Math.abs(a.t + b.t) / 2 / l;
      out.push({ mm: v / l, w: (Math.exp(-((off / 0.12) ** 2)) + 0.02) * a.w * b.w, l, v });
    }
  }
  return out.filter((x) => x.mm > PT_MM * 0.8 && x.mm < PT_MM * 6000);
}

/** 적힌 치수로 축척을 알아낸다 */
export function findScale(p: Plate): ScaleFound {
  const said = new Set<number>();
  for (const w of p.words) for (const m of w.s.matchAll(SAID)) {
    const n = +m[1].replace(',', '');
    if (NICE.includes(n) && n >= 5) said.add(n);
  }
  const all: Vote[][] = [];
  for (const w of p.words) {
    const v = valueOf(w.s);
    const l = v ? votes(p, w, v) : [];
    if (l.length) all.push(l);
  }
  const total = all.length;
  const list: Guess[] = [];
  let left = all;
  while (left.length && list.length < 3) {
    /** 0.4%씩 나눈 칸에 모인 표. 한 치수는 칸마다 한 번만 센다. */
    const bins = new Map<number, number>();
    for (const l of left) {
      const own = new Map<number, number>();
      for (const x of l) for (const d of [-1, 0, 1]) {
        const b = Math.round(Math.log(x.mm) / NEAR) + d;
        own.set(b, Math.max(own.get(b) ?? 0, x.w * (d ? 0.7 : 1)));
      }
      for (const [b, w] of own) bins.set(b, (bins.get(b) ?? 0) + w);
    }
    // 표가 비슷하면 도면에 적힌 축척이나 흔한 축척을 고른다
    const score = (b: number, w: number) => { const n = niceOf(Math.exp(b * NEAR)); return w * (n && said.has(n) ? 1.35 : n ? 1.12 : 1); };
    let [best, most] = [0, 0];
    for (const [b, w] of bins) if (score(b, w) > most) [best, most] = [b, score(b, w)];
    const mid = Math.exp(best * NEAR);
    /** 치수마다 이 축척에 가장 가까운 것 */
    const agree = (l: Vote[], mm: number, tol: number) => l.filter((x) => Math.abs(x.mm / mm - 1) < tol && x.w > 0.05).sort((a, b) => b.w - a.w)[0];
    const hits = left.flatMap((l) => agree(l, mid, NEAR * 2.2) ?? []);
    if (!hits.length) break;
    // 긴 치수일수록 재는 오차가 작다
    const mm = hits.reduce((n, x) => n + x.v, 0) / hits.reduce((n, x) => n + x.l, 0);
    const per = niceOf(mm);
    const real = per ? per * PT_MM : mm;
    // 짧은 치수는 선 굵기만큼 어긋날 수 있어 조금 더 너그럽게 센다
    const ok = (l: Vote[]) => l.some((x) => x.w > 0.05 && Math.abs(x.l * real - x.v) < Math.max(x.v * 0.008, real * 0.35));
    const n = left.filter(ok).length;
    if (list.length && n < Math.max(3, total * 0.08)) break;
    list.push({ mm: real, per, hits: n });
    left = left.filter((l) => !ok(l));
  }
  return { list, all: total, said: [...said].sort((a, b) => a - b) };
}
