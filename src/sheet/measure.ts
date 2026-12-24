import { uid } from '../core/model';
import type { Label, Stroke } from './ink';

/** 도면·사진 위에서 길이와 면적을 재는 계산. 좌표는 쪽 좌표이고, scale은 쪽 좌표 1이 실제로 몇 mm인지다. */
export type V = [number, number];

/** PDF의 쪽 좌표 1(1/72인치)이 종이에서 차지하는 길이(mm) */
export const PT = 25.4 / 72;
export const BLUE = '#1f6fd1';
/** 평 하나의 넓이(㎡) */
const PYEONG = 400 / 121;

const dist = (a: V, b: V) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const lengthOf = (p: readonly V[]) => p.reduce((n, q, i) => (i ? n + dist(p[i - 1], q) : 0), 0);

export function areaOf(p: readonly V[]): number {
  // 도면 좌표는 아주 클 수 있으므로 첫 점을 기준으로 셈해 자릿수를 잃지 않게 한다
  const [ox, oy] = p[0] ?? [0, 0];
  let n = 0;
  for (let i = 0; i < p.length; i++) {
    const [a, b] = [p[i], p[(i + 1) % p.length]];
    n += (a[0] - ox) * (b[1] - oy) - (b[0] - ox) * (a[1] - oy);
  }
  return Math.abs(n) / 2;
}

const side = (a: V, b: V, c: V) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));

/** 둘레가 스스로 엇갈리면 면적을 알 수 없다 */
export function crossed(p: readonly V[]): boolean {
  const n = p.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (!i && j === n - 1) continue;
      const [a, b, c, d] = [p[i], p[(i + 1) % n], p[j], p[(j + 1) % n]];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  return false;
}

const inside = (p: readonly V[], x: number, y: number) =>
  p.reduce((r, a, i) => {
    const b = p[(i + 1) % p.length];
    return a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] ? !r : r;
  }, false);

/** 면적을 적을 자리. ㄱ자처럼 무게중심이 밖으로 나가면 가장 넓은 가로줄의 가운데로 옮긴다. */
export function middle(p: readonly V[]): V {
  const [ox, oy] = p[0];
  let [cx, cy, n] = [0, 0, 0];
  for (let i = 0; i < p.length; i++) {
    const [a, b] = [p[i], p[(i + 1) % p.length]];
    const w = (a[0] - ox) * (b[1] - oy) - (b[0] - ox) * (a[1] - oy);
    cx += (a[0] + b[0] - 2 * ox) * w;
    cy += (a[1] + b[1] - 2 * oy) * w;
    n += w * 3;
  }
  if (n) [cx, cy] = [ox + cx / n, oy + cy / n];
  if (n && inside(p, cx, cy)) return [cx, cy];
  const ys = p.map((q) => q[1]);
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  let best: V = [p[0][0], p[0][1]];
  let wide = -1;
  for (let k = 1; k < 24; k++) {
    const y = y0 + ((y1 - y0) * k) / 24;
    const xs = p.flatMap((a, i) => {
      const b = p[(i + 1) % p.length];
      return a[1] > y !== b[1] > y ? [((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]] : [];
    }).sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2)
      if (xs[i + 1] - xs[i] > wide) [wide, best] = [xs[i + 1] - xs[i], [(xs[i] + xs[i + 1]) / 2, y]];
  }
  return best;
}

/* ---------- 적기 ---------- */
const ko = (n: number, d = 0) => n.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
/** 화면 한 점보다 잘게 읽을 수 없으므로 1·5·10 단위로 맞춘다 */
const coarse = (n: number, px: number) => {
  let step = 1;
  while (step < px) step *= String(step)[0] === '1' ? 5 : 2;
  return Math.round(n / step) * step;
};

/** rough: 도면 좌표가 아니라 눈으로 짚어 잰 값이면 화면 한 점이 몇 mm인지 */
export function mmText(mm: number, rough = 0): string {
  const v = rough ? coarse(mm, rough) : mm;
  return `${rough ? '~' : ''}${ko(v, v < 10 && !rough ? 1 : 0)} mm`;
}
export const mText = (mm: number) => `${ko(mm / 1000, 2)} m`;
export function areaText(mm2: number, rough = 0): string {
  const m2 = mm2 / 1e6;
  if (m2 < 0.1) return `${rough ? '~' : ''}${ko(mm2 / 100, m2 < 0.001 ? 1 : 0)} cm²`;
  return `${rough ? '~' : ''}${ko(m2, rough && m2 >= 10 ? 1 : 2)} m²`;
}
export const pyeong = (mm2: number) => `${ko(mm2 / 1e6 / PYEONG, mm2 < 1e8 ? 2 : 1)}평`;

/** 글자가 뒤집히지 않는 기울기. 세로 치수는 캐드처럼 아래에서 위로 읽는다. */
const upright = (a: V, b: V) => {
  const r = Math.atan2(b[1] - a[1], b[0] - a[0]);
  return r > Math.PI / 2 - 1e-6 ? r - Math.PI : r < -Math.PI / 2 - 1e-6 ? r + Math.PI : r;
};
const along = (a: V, b: V, s: string, h: number): Label => {
  const r = upright(a, b);
  return { s, x: (a[0] + b[0]) / 2 + Math.sin(r) * h * 0.85, y: (a[1] + b[1]) / 2 - Math.cos(r) * h * 0.85, h, a: r };
};

/**
 * 잰 것 위에 적을 글.
 * @param h 글자 높이(쪽 좌표)
 */
export function labels(p: readonly V[], area: boolean, scale: number, h: number, rough = 0): Label[] {
  if (area) {
    if (p.length < 3 || crossed(p)) return [];
    const [x, y] = middle(p);
    return [{ s: areaText(areaOf(p) * scale * scale, rough), x, y, h: h * 1.15, a: 0 }];
  }
  const out = p.slice(1).map((b, i) => along(p[i], b, mmText(dist(p[i], b) * scale, rough), h));
  if (p.length > 2) {
    const e = p[p.length - 1];
    const s = `= ${mmText(lengthOf(p) * scale, rough)}`;
    out.push({ s, x: e[0] + h * (0.9 + s.length * 0.3), y: e[1] + h * 1.1, h: h * 1.1, a: 0 });
  }
  return out;
}

/** 필기로 남길 치수선. 5.1까지의 앱에서는 글 없이 선으로만 보인다. */
export function stroke(p: readonly V[], area: boolean, scale: number, unit: number, rough = 0): Stroke {
  const f = (n: number) => +n.toFixed(7);
  const flat = p.flatMap(([x, y]) => [f(x), f(y)]);
  const closed = area ? [...p, p[0]] : p;
  return {
    id: uid(), t: 'pen', c: BLUE, w: 1.6 * unit,
    p: closed.flatMap(([x, y]) => [f(x), f(y), 0.5]),
    g: { k: 'poly', p: flat, closed: area },
    n: labels(p, area, scale, 14 * unit, rough).map((l) => ({ ...l, x: f(l.x), y: f(l.y), h: f(l.h), a: +l.a.toFixed(4) })),
    at: Date.now(), ms: 0
  };
}

/** 축척을 짧게 적는다 */
export function ratio(scale: number): string {
  const r = scale / PT;
  const n = Math.round(r);
  return `1:${n && Math.abs(r - n) / r < 0.005 ? ko(n) : ko(r, r < 100 ? 1 : 0)}`;
}
