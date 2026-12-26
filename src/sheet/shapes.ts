/** 손으로 그린 획을 반듯한 선과 도형으로 바꾼다. 좌표 단위와 상관없이 비율로만 판단한다. */
export type Geo =
  | { k: 'line' | 'arrow'; p: [number, number, number, number] }
  | { k: 'poly'; p: number[]; closed: boolean }
  /** 가운데, 반지름 둘, 기울기 */
  | { k: 'ellipse'; p: [number, number, number, number, number] }
  /** 가운데, 반지름, 시작각, 끝각(시작보다 크면 시계 방향) */
  | { k: 'arc'; p: [number, number, number, number, number] }
  /** 지나가는 점들. 그 사이는 매끄럽게 잇는다. */
  | { k: 'curve'; p: number[] };

type V = [number, number];
const dist = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const DEG = Math.PI / 180;

function offLine(p: V, a: V, b: V): number {
  const l = dist(a, b);
  return l ? Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / l : dist(p, a);
}

function resample(pts: V[], n: number): V[] {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
  const step = len / (n - 1);
  if (!step) return pts.slice(0, 1);
  const out: V[] = [pts[0]];
  let need = step;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1];
    const b = pts[i];
    let d = dist(a, b);
    while (d >= need && out.length < n) {
      const t = need / d;
      a = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      out.push(a);
      d = dist(a, b);
      need = step;
    }
    need -= d;
  }
  while (out.length < n) out.push(pts[pts.length - 1]);
  return out;
}

/** 꺾이는 점만 남긴다(Ramer–Douglas–Peucker) */
function corners(p: V[], eps: number): number[] {
  const keep = new Set([0, p.length - 1]);
  const cut = (a: number, b: number) => {
    let far = 0;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = offLine(p[i], p[a], p[b]);
      if (d > far) [far, at] = [d, i];
    }
    if (far > eps) {
      keep.add(at);
      cut(a, at);
      cut(at, b);
    }
  };
  cut(0, p.length - 1);
  return [...keep].sort((x, y) => x - y);
}

function hull(pts: V[]): V[] {
  const s = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: V[]) => {
    const h: V[] = [];
    for (const p of list) {
      while (h.length > 1 && (h[h.length - 1][0] - h[h.length - 2][0]) * (p[1] - h[h.length - 2][1]) - (h[h.length - 1][1] - h[h.length - 2][1]) * (p[0] - h[h.length - 2][0]) <= 0) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  return [...half(s), ...half(s.reverse())];
}
const area = (p: V[]) => Math.abs(p.reduce((n, a, i) => n + a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1], 0)) / 2;

/** 넓이가 가장 작은 둘레 사각형: 가운데, 반폭, 반높이, 기울기 */
function minRect(h: V[]) {
  let best = { a: Infinity, cx: 0, cy: 0, w: 0, h: 0, r: 0 };
  for (let i = 0; i < h.length; i++) {
    const r = Math.atan2(h[(i + 1) % h.length][1] - h[i][1], h[(i + 1) % h.length][0] - h[i][0]);
    const [c, s] = [Math.cos(r), Math.sin(r)];
    const u = h.map((p) => p[0] * c + p[1] * s);
    const v = h.map((p) => -p[0] * s + p[1] * c);
    const [u0, u1, v0, v1] = [Math.min(...u), Math.max(...u), Math.min(...v), Math.max(...v)];
    const a = (u1 - u0) * (v1 - v0);
    if (a < best.a) {
      const [mu, mv] = [(u0 + u1) / 2, (v0 + v1) / 2];
      best = { a, cx: mu * c - mv * s, cy: mu * s + mv * c, w: (u1 - u0) / 2, h: (v1 - v0) / 2, r };
    }
  }
  return best;
}

function biggestTriangle(h: V[]): V[] {
  let best: V[] = h.slice(0, 3);
  let max = 0;
  for (let i = 0; i < h.length; i++)
    for (let j = i + 1; j < h.length; j++)
      for (let k = j + 1; k < h.length; k++) {
        const a = area([h[i], h[j], h[k]]);
        if (a > max) [max, best] = [a, [h[i], h[j], h[k]]];
      }
  return best;
}

/** 가로세로에 가까우면 딱 맞춘다. a는 그대로 두고 b만 옮긴다. */
export function straighten(a: V, b: V, tol = 6): V {
  const r = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const near = Math.round(r / (Math.PI / 2)) * (Math.PI / 2);
  if (Math.abs(r - near) < tol * DEG) return Math.abs(Math.cos(near)) > 0.5 ? [b[0], a[1]] : [a[0], b[1]];
  const diag = Math.round(r / (Math.PI / 4)) * (Math.PI / 4);
  if (Math.abs(r - diag) < 3 * DEG) {
    const l = dist(a, b);
    return [a[0] + Math.cos(diag) * l, a[1] + Math.sin(diag) * l];
  }
  return b;
}

/** 꺾인 선의 각 변을 가로세로에 맞춘다 */
function squareUp(v: V[]): V[] {
  const out: V[] = [v[0]];
  for (let i = 1; i < v.length; i++) out.push(straighten(out[i - 1], v[i], 9));
  return out;
}

const flat = (v: V[]) => v.flat();
const N = 96;

/** 윤곽선까지의 가장 가까운 거리 */
const near = (q: V, line: V[]) => {
  let d = Infinity;
  for (let i = 1; i < line.length; i++) d = Math.min(d, seg(q, line[i - 1], line[i]));
  return d;
};
const mean = (n: number[]) => n.reduce((a, b) => a + b, 0) / (n.length || 1);
/** 그린 획과 도형이 얼마나 어긋나는지. 획에 없는 변이 도형에 있어도 어긋난 것으로 본다. */
function misfit(p: V[], g: Geo, D: number): number {
  const o = outline(g);
  return Math.max(mean(p.map((q) => near(q, o))), mean(resample(o, 48).map((q) => near(q, p)))) / D;
}

/**
 * @param still 끝에서 멈춰 있는 동안 펜이 떨린 폭. 이 안에 모인 점들은 하나로 본다.
 */
export function recognize(raw: number[][], still = 0): Geo | null {
  let src: V[] = raw.map((p) => [p[0], p[1]]);
  if (src.length < 3) return null;
  const last = src[src.length - 1];
  let cut = src.length - 1;
  while (cut > 0 && src.slice(cut).every((q) => dist(src[cut - 1], q) < still)) cut--;
  src = [...src.slice(0, cut), last];
  const xs = src.map((p) => p[0]);
  const ys = src.map((p) => p[1]);
  const D = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (!D || src.length < 3) return null;
  const p = resample(src, N);
  const [a, b] = [p[0], p[p.length - 1]];
  const chord = dist(a, b);
  let len = 0;
  for (let i = 1; i < p.length; i++) len += dist(p[i - 1], p[i]);

  if (chord > 0.8 * len && Math.max(...p.map((q) => offLine(q, a, b))) < 0.085 * chord) return { k: 'line', p: [...a, ...straighten(a, b)] };

  const arrow = asArrow(corners(p, 0.05 * D).map((i) => p[i]));
  if (arrow) return arrow;

  if (chord < 0.34 * D && len > 1.7 * D) {
    const g = closedShape(p, D, still, src);
    if (g) return g;
  }
  // 스스로 엇갈리는 획은 글씨로 본다
  if (tangled(p)) return null;
  const poly = asPoly(p, D);
  const arc = asArc(p, D);
  // 호와 꺾인 선이 모두 그럴듯하면 더 잘 맞는 쪽을 고른다. 모서리가 뚜렷하면 꺾인 선에, 변이 많으면 호에 점수를 준다.
  if (arc && (!poly || arc.off < poly.off + 0.001 * poly.g.p.length - 0.0015 * Math.max(-3, Math.min(3, poly.sharp)))) return arc.g;
  if (poly && poly.sharp > 0) return poly.g;
  return asCurve(p, D) ?? (poly && poly.sharp > -1.5 ? poly.g : null);
}

function tangled(p: V[]): boolean {
  const q = resample(p, 48);
  const side = (a: V, b: V, c: V) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i + 1 < q.length; i++)
    for (let j = i + 3; j + 1 < q.length; j++)
      if (side(q[i], q[i + 1], q[j]) * side(q[i], q[i + 1], q[j + 1]) < 0 && side(q[j], q[j + 1], q[i]) * side(q[j], q[j + 1], q[i + 1]) < 0) return true;
  return false;
}
/** 손떨림을 줄인다. 양 끝은 그대로 둔다. */
const soften = (p: V[], w: number) => p.map((q, i): V => {
  const r = Math.min(w, i, p.length - 1 - i);
  const part = p.slice(i - r, i + r + 1);
  return r ? [mean(part.map((v) => v[0])), mean(part.map((v) => v[1]))] : q;
});

const angle = (a: V, b: V) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const between = (u: number, v: number) => Math.abs(Math.atan2(Math.sin(v - u), Math.cos(v - u))) / DEG;

/** 여러 점을 지나는 직선: 가운데와 방향 */
function fitLine(p: V[]): { c: V; r: number } {
  const c: V = [mean(p.map((q) => q[0])), mean(p.map((q) => q[1]))];
  let [xx, xy, yy] = [0, 0, 0];
  for (const q of p) {
    xx += (q[0] - c[0]) ** 2;
    xy += (q[0] - c[0]) * (q[1] - c[1]);
    yy += (q[1] - c[1]) ** 2;
  }
  return { c, r: 0.5 * Math.atan2(2 * xy, xx - yy) };
}
function cross(a: { c: V; r: number }, b: { c: V; r: number }): V | null {
  const [ax, ay, bx, by] = [Math.cos(a.r), Math.sin(a.r), Math.cos(b.r), Math.sin(b.r)];
  const d = ax * by - ay * bx;
  if (Math.abs(d) < 0.25) return null;
  const t = ((b.c[0] - a.c[0]) * by - (b.c[1] - a.c[1]) * bx) / d;
  return [a.c[0] + ax * t, a.c[1] + ay * t];
}
/** 모서리가 둥글게 뭉개져도 변의 가운데 부분을 이은 자리에 꼭짓점을 둔다 */
function sharpen(p: V[], at: number[], D: number, closed: boolean): V[] {
  const sides = at.slice(1).map((j, i) => {
    const cut = Math.floor((j - at[i]) * 0.2);
    return fitLine(p.slice(at[i] + cut, j - cut + 1));
  });
  return at.slice(0, closed ? -1 : undefined).map((i, k) => {
    const [l, r] = [sides[k - 1] ?? (closed ? sides[sides.length - 1] : null), sides[k] ?? null];
    const x = l && r && cross(l, r);
    if (x) return dist(x, p[i]) < 0.12 * D ? x : p[i];
    const s = l && r ? null : (l ?? r);
    if (!s) return p[i];
    const t = (p[i][0] - s.c[0]) * Math.cos(s.r) + (p[i][1] - s.c[1]) * Math.sin(s.r);
    return [s.c[0] + Math.cos(s.r) * t, s.c[1] + Math.sin(s.r) * t];
  });
}
/** 점들이 나아가는 방향 */
function heading(p: V[]): number {
  const { r } = fitLine(p);
  const to = angle(p[0], p[p.length - 1]);
  return Math.cos(r - to) < 0 ? r + Math.PI : r;
}
/** 방향이 한곳에서 꺾였는지(1에 가까움), 넓게 휘었는지(0에 가까움) */
function crisp(p: V[], at: number[], closed: boolean): number {
  const n = p.length - 1;
  const get = (i: number) => p[closed ? ((i % n) + n) % n : Math.max(0, Math.min(n, i))];
  const list: number[] = [];
  for (let k = closed ? 0 : 1; k + 1 < at.length; k++) {
    const i = at[k];
    const [prev, next] = [k ? at[k - 1] : at[at.length - 2] - n, at[k + 1]];
    const w = Math.max(2, Math.min(8, Math.floor((i - prev) / 2.2), Math.floor((next - i) / 2.2)));
    const all = between(angle(get(prev), get(i)), angle(get(i), get(next)));
    // 꼭짓점 바로 옆 두 토막의 방향 차이
    const here = between(heading(Array.from({ length: w + 1 }, (_, m) => get(i - 1 - w + m))), heading(Array.from({ length: w + 1 }, (_, m) => get(i + 1 + m))));
    list.push(all ? here / all : 0);
  }
  return mean(list);
}
/** 변마다의 방향 차이 가운데 가장 작은 것 */
function bends(c: V[], closed: boolean): number {
  let min = 180;
  const n = c.length;
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) min = Math.min(min, between(angle(c[(i - 1 + n) % n], c[i]), angle(c[i], c[(i + 1) % n])));
  return min;
}

/** 꼭짓점의 번호와 자리. 손떨림 때문에 변 가운데에 생긴, 거의 꺾이지 않은 꼭짓점은 걷어낸다. */
function vertices(p: V[], eps: number, D: number, closed: boolean): { at: number[]; c: V[] } {
  let at = corners(p, eps * D);
  for (;;) {
    const c = sharpen(p, at, D, closed);
    let [min, k] = [16, -1];
    for (let i = 1; i + 1 < at.length; i++) {
      const b = between(angle(c[i - 1], c[i]), angle(c[i], c[(i + 1) % c.length]));
      if (b < min) [min, k] = [b, i];
    }
    if (k < 0 || at.length < 4) return { at, c };
    at = at.filter((_, i) => i !== k);
  }
}

/** 꺾인 선 */
function asPoly(p: V[], D: number): { g: Geo; sharp: number; off: number } | null {
  const q = soften(p, 2);
  let best: { g: Geo; sharp: number; off: number; cost: number } | null = null;
  for (const eps of [0.035, 0.05, 0.065, 0.085]) {
    const { at, c } = vertices(q, eps, D, false);
    if (at.length < 3 || at.length > 13) continue;
    const legs = c.slice(1).map((v, i) => dist(v, c[i]));
    // 흉내 낸 획 수천 개에서 꺾인 선과 굽은 선이 가장 잘 갈린 식. 0보다 크면 꺾인 선이다.
    const sharp = 16.5 * crisp(p, at, false) + 7.4 * Math.max(0.25, 1 / (at.length - 1)) - 16;
    // 굽은 선은 작은 조각으로 잘게 나뉘므로 변이 짧거나 완만하면 꺾인 선으로 보지 않는다
    if (Math.min(...legs) < (at.length > 6 ? 0.07 : 0.1) * D || bends(c, false) < 28) continue;
    const g: Geo = { k: 'poly', p: flat(squareUp(c)), closed: false };
    const m = misfit(p, g, D);
    const cost = m + 0.0008 * (at.length - 2);
    if (m < 0.045 && (!best || cost < best.cost)) best = { g, sharp, off: m, cost };
  }
  return best;
}

/** 매끄러운 곡선. 적은 점으로 손떨림을 펴서 다시 잇는다. */
function asCurve(p: V[], D: number): Geo | null {
  const soft = soften(p, 5);
  for (let m = 4; m <= 8; m++) {
    const g: Geo = { k: 'curve', p: flat(Array.from({ length: m }, (_, i) => soft[Math.round((i * (p.length - 1)) / (m - 1))])) };
    const o = outline(g);
    const off = p.map((q) => near(q, o) / D);
    if (mean(off) < 0.016 && Math.max(...off) < 0.055) return g;
  }
  return null;
}

/** 긴 선을 긋고 끝에서 촉을 그린 모양 */
function asArrow(c: V[]): Geo | null {
  if (c.length < 3 || c.length > 6) return null;
  const [a, tip] = c;
  const shaft = dist(a, tip);
  const rest = c.slice(2);
  if (rest.some((q) => dist(q, tip) > 0.45 * shaft)) return null;
  const back = rest.filter((q) => {
    const along = ((q[0] - tip[0]) * (a[0] - tip[0]) + (q[1] - tip[1]) * (a[1] - tip[1])) / (shaft * (dist(q, tip) || 1));
    return dist(q, tip) > 0.07 * shaft && along > 0.3 && along < 0.99;
  });
  return back.length ? { k: 'arrow', p: [...a, ...straighten(a, tip)] } : null;
}

/** 원의 일부. 모든 점에 가장 잘 맞는 원을 찾는다. */
function asArc(p: V[], D: number): { g: Geo; off: number } | null {
  const o: V = [mean(p.map((v) => v[0])), mean(p.map((v) => v[1]))];
  let [xx, xy, yy, xz, yz] = [0, 0, 0, 0, 0];
  for (const v of p) {
    const [x, y] = [v[0] - o[0], v[1] - o[1]];
    const z = x * x + y * y;
    xx += x * x; xy += x * y; yy += y * y; xz += x * z; yz += y * z;
  }
  const d = 2 * (xx * yy - xy * xy);
  if (!d) return null;
  const [cx, cy] = [o[0] + (xz * yy - yz * xy) / d, o[1] + (yz * xx - xz * xy) / d];
  const c: V = [cx, cy];
  const r = mean(p.map((v) => dist(v, c)));
  if (r > 5 * D) return null;
  const from = angle(c, p[0]);
  // 한 점씩 따라가며 돈 각을 모아야 반 바퀴를 넘는 호의 방향을 헷갈리지 않는다
  let turn = 0;
  for (let i = 1; i < p.length; i++) {
    const t = angle(c, p[i]) - angle(c, p[i - 1]);
    turn += Math.atan2(Math.sin(t), Math.cos(t));
  }
  if (Math.abs(turn) < 25 * DEG || Math.abs(turn) > 345 * DEG) return null;
  const g: Geo = { k: 'arc', p: [cx, cy, r, from, from + turn] };
  const off = misfit(p, g, D);
  return off < 0.032 ? { g, off } : null;
}

/** 이보다 길쭉하면 복도처럼 좁은 방이다(반폭과 대각선의 비) */
const NARROW = 0.09;
function closedShape(raw: V[], D: number, still: number, src: V[]): Geo | null {
  const p = join(raw);
  const h = hull(p);
  if (h.length < 3) return null;
  const R = minRect(h);
  const thin = Math.min(R.w, R.h);
  // 같은 줄을 두 번 그은 것까지 네모로 보지는 않는다
  if (thin < Math.max(0.02 * D, still * 0.6)) return null;
  if (thin < NARROW * D) {
    const g = rect(R, p);
    return misfit(p, g, D) < 0.02 && ends(p, R) ? g : null;
  }
  // 단순한 도형부터 놓고, 꼭짓점이 늘어날수록 그만큼 더 잘 맞아야 고른다
  let best: { g: Geo; cost: number } | null = null;
  const add = (g: Geo, extra: number) => {
    const m = misfit(p, g, D);
    if (m < 0.048 && (!best || m + extra < best.cost)) best = { g, cost: m + extra };
  };
  add(ellipse(R, p), 0);
  add(rect(R, p), 0);
  add(triangle(biggestTriangle(h)), 0.002);
  // 모서리에서 시작해야 첫 변이 둘로 갈라지지 않는다
  const start = p.reduce((m, q, i) => (dist(q, [R.cx, R.cy]) > dist(p[m], [R.cx, R.cy]) ? i : m), 0);
  const q = soften([...p.slice(-3), ...p, ...p.slice(0, 3)], 2).slice(3, -3);
  const loop = [...q.slice(start), ...q.slice(0, start + 1)];
  for (const eps of [0.04, 0.055, 0.075, 0.095]) {
    const { at, c } = vertices(loop, eps, D, true);
    const n = at.length - 1;
    if (n < 3 || n > 12) continue;
    const legs = c.map((q, i) => dist(q, c[(i + 1) % n]));
    if (Math.min(...legs) < 0.07 * D || bends(c, true) < 24 || crisp(loop, at, true) < 0.7) continue;
    const sq = n > 4 ? squareLoop(c, D) : c;
    // 모두 직각인 방은 꼭짓점이 많아도 흔한 모양이다
    add(n === 3 ? triangle(c) : { k: 'poly', p: flat(sq), closed: true }, 0.003 + (sq === c ? 0.004 : 0.002) * (n - 3));
  }
  const one = (best as { g: Geo } | null)?.g ?? null;
  const steps = stepped(join(resample(src, FINE)), D);
  // 작은 단은 전체에 견주어 짧아 위에서는 펴져 버린다. 단을 살린 쪽이 어긋난 데가 뚜렷이 적으면 그쪽을 고른다.
  if (!steps || !one) return steps ?? one;
  // 변이 많은데 어딘가 기울었으면 직각인 방을 비뚤게 그린 것일 때가 많다
  const askew = one.k === 'poly' && one.p.length > 8 && !level(one.p);
  return worst(p, steps) < worst(p, one) * (askew ? 1.4 : 0.62) ? steps : one;
}

const level = (p: number[]) => p.every((_, i) => i % 2 || Math.abs(p[i] - p[(i + 2) % p.length]) < 1e-6 || Math.abs(p[i + 1] - p[(i + 3) % p.length]) < 1e-6);
const FINE = 360;
/** 가장 많이 어긋난 곳 */
const worst = (p: V[], g: Geo) => {
  const o = outline(g);
  return Math.max(...p.map((q) => near(q, o)));
};
/** 모든 벽이 가로세로인 방을 나아가는 방향으로 읽는다. 벽이 여섯 개가 넘을 때만 쓴다. */
function stepped(p: V[], D: number): Geo | null {
  const q = soften([...p.slice(-6), ...p, ...p.slice(0, 6)], 3).slice(6, -6);
  const n = q.length;
  const at = (i: number) => q[((i % n) + n) % n];
  // 0 오른쪽, 1 아래, 2 왼쪽, 3 위
  const way = q.map((_, i) => ((Math.round(angle(at(i - 4), at(i + 4)) / (Math.PI / 2)) % 4) + 4) % 4);
  let runs: { d: number; from: number; to: number }[] = [];
  const first = way.findIndex((d, i) => d !== way[(i - 1 + n) % n]);
  if (first < 0) return null;
  for (let k = 0; k < n; k++) {
    const d = way[(first + k) % n];
    const l = runs[runs.length - 1];
    if (l?.d === d) l.to = first + k;
    else runs.push({ d, from: first + k, to: first + k });
  }
  const size = (r: (typeof runs)[number]) => r.to - r.from + 1;
  // 잠깐 흔들린 방향은 앞뒤 벽에 넘긴다
  const least = Math.max(4, Math.round(n * 0.013));
  for (;;) {
    if (runs.length < 6) return null;
    const i = runs.reduce((m, r, k) => (size(r) < size(runs[m]) ? k : m), 0);
    if (size(runs[i]) >= least) break;
    const l = runs[(i - 1 + runs.length) % runs.length];
    const r = runs[(i + 1) % runs.length];
    if (l === r) return null;
    const cut = runs[i];
    runs = runs.filter((x) => x !== cut);
    // 앞뒤가 같은 방향이면 한 벽이다. 처음과 끝에 걸친 것은 번호가 이어지게 옮긴다.
    if (l.d === r.d) {
      const span = (((r.to - l.from) % n) + n) % n;
      l.to = l.from + span;
      runs = runs.filter((x) => x !== r);
    }
  }
  if (runs.length % 2 || runs.length > 16 || runs.some((r, i) => (r.d + runs[(i + 1) % runs.length].d) % 2 === 0)) return null;
  const sides = runs.map((r) => {
    const trim = Math.floor(size(r) * 0.2);
    const pts = Array.from({ length: size(r) - trim * 2 }, (_, k) => at(r.from + trim + k));
    const flat = r.d % 2 === 0;
    const [a, b] = [pts[0], pts[pts.length - 1]];
    const lean = Math.atan2(Math.abs(flat ? b[1] - a[1] : b[0] - a[0]), Math.abs(flat ? b[0] - a[0] : b[1] - a[1]) || 1e-9) / DEG;
    // 긴 벽이 기울었으면 비스듬한 방이다
    return { flat, at: mean(pts.map((v) => v[flat ? 1 : 0])), ok: dist(a, b) < 0.2 * D || lean < 12 };
  });
  if (sides.some((x) => !x.ok)) return null;
  const c = sides.map((x, i): V => {
    const l = sides[(i - 1 + sides.length) % sides.length];
    return x.flat ? [l.at, x.at] : [x.at, l.at];
  });
  if (c.some((v, i) => dist(v, c[(i + 1) % c.length]) < 0.03 * D)) return null;
  const g: Geo = { k: 'poly', p: flat(c), closed: true };
  return misfit(p, g, D) < 0.02 && worst(p, g) < 0.05 * D ? g : null;
}

/** 좁은 네모의 양 끝이 뭉툭한지. 끝이 뾰족하면 눈 모양이거나 왔다 갔다 한 글씨다. */
function ends(p: V[], R: ReturnType<typeof minRect>): boolean {
  const long = R.w > R.h;
  const [c, s] = [Math.cos(R.r), Math.sin(R.r)];
  const [half, wide] = long ? [R.w, R.h] : [R.h, R.w];
  return [-1, 1].every((d) => {
    const v = p.flatMap((q) => {
      const [x, y] = [q[0] - R.cx, q[1] - R.cy];
      const [u, w] = [x * c + y * s, -x * s + y * c];
      const [a, b] = long ? [u, w] : [w, u];
      return a * d > half * 0.86 ? [b] : [];
    });
    return v.length > 1 && Math.max(...v) - Math.min(...v) > wide * 1.1;
  });
}

/** 덜 닫혔거나 지나친 끝을 조금씩 옮겨 한 바퀴를 잇는다 */
function join(p: V[]): V[] {
  const n = p.length;
  const m = Math.round(n * 0.12);
  const gap: V = [(p[n - 1][0] - p[0][0]) / 2, (p[n - 1][1] - p[0][1]) / 2];
  return p.map((q, i): V => {
    const k = i < m ? 1 - i / m : i >= n - m ? -(i - (n - 1 - m)) / m : 0;
    return [q[0] + gap[0] * k, q[1] + gap[1] * k];
  });
}

/** 밑변이 거의 가로면 가로로 맞춘다 */
function triangle(t: V[]): Geo {
  for (let i = 0; i < 3; i++) {
    const [q, r] = [t[i], t[(i + 1) % 3]];
    if (Math.abs(q[1] - r[1]) < 0.14 * Math.abs(q[0] - r[0])) {
      const y = (q[1] + r[1]) / 2;
      return { k: 'poly', p: flat(t.map((v) => (v === q || v === r ? [v[0], y] : v))), closed: true };
    }
  }
  return { k: 'poly', p: flat(t), closed: true };
}

/** 모든 변이 가로세로에 가까운 도형(ㄱ자, ㄷ자 평면 등)은 직각으로 맞춘다. 짧은 변은 손이 조금만 떨려도 많이 기울므로 넉넉히 본다. */
function squareLoop(c: V[], D: number): V[] {
  const n = c.length;
  const side = c.map((q, i) => {
    const r = c[(i + 1) % n];
    const t = between(angle(q, r), 0) % 90;
    if (Math.min(t, 90 - t) > (dist(q, r) < 0.2 * D ? 26 : 14)) return null;
    return Math.abs(r[0] - q[0]) > Math.abs(r[1] - q[1]) ? { flat: true, at: (q[1] + r[1]) / 2 } : { flat: false, at: (q[0] + r[0]) / 2 };
  });
  if (side.some((s, i) => !s || s.flat === side[(i + 1) % n]?.flat)) return c;
  return c.map((_, i) => {
    const [l, r] = [side[(i - 1 + n) % n]!, side[i]!];
    return l.flat ? [r.at, l.at] : [l.at, r.at];
  });
}

function seg(q: V, a: V, b: V): number {
  const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
  const t = l ? Math.max(0, Math.min(1, ((q[0] - a[0]) * (b[0] - a[0]) + (q[1] - a[1]) * (b[1] - a[1])) / l)) : 0;
  return dist(q, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
}

function rect(R: ReturnType<typeof minRect>, p: V[]): Geo {
  const near = Math.round(R.r / (Math.PI / 2)) * (Math.PI / 2);
  const r = Math.abs(R.r - near) < 11 * DEG ? near : R.r;
  const [c, s] = [Math.cos(r), Math.sin(r)];
  const q = p.map((v): V => [(v[0] - R.cx) * c + (v[1] - R.cy) * s, -(v[0] - R.cx) * s + (v[1] - R.cy) * c]);
  // 가장 바깥 점이 아니라 변마다 점들의 가운데에 선을 놓는다
  const side = (f: (v: V) => number, list: V[]) => (list.length ? mean(list.map(f)) : 0);
  const u = q.filter((v) => Math.abs(v[0] / R.w) > Math.abs(v[1] / R.h));
  const w = q.filter((v) => !u.includes(v));
  let [x0, x1] = [side((v) => v[0], u.filter((v) => v[0] < 0)), side((v) => v[0], u.filter((v) => v[0] >= 0))];
  let [y0, y1] = [side((v) => v[1], w.filter((v) => v[1] < 0)), side((v) => v[1], w.filter((v) => v[1] >= 0))];
  if (Math.abs(x1 - x0 - (y1 - y0)) < 0.09 * Math.max(x1 - x0, y1 - y0)) {
    const h = (x1 - x0 + y1 - y0) / 4;
    const [mx, my] = [(x0 + x1) / 2, (y0 + y1) / 2];
    [x0, x1, y0, y1] = [mx - h, mx + h, my - h, my + h];
  }
  const at = (a: number, b: number): V => [R.cx + a * c - b * s, R.cy + a * s + b * c];
  return { k: 'poly', p: flat([at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]), closed: true };
}

function ellipse(R: ReturnType<typeof minRect>, p: V[]): Geo {
  if (Math.abs(R.w - R.h) < 0.17 * Math.max(R.w, R.h)) {
    const r = mean(p.map((q) => dist(q, [R.cx, R.cy])));
    return { k: 'ellipse', p: [R.cx, R.cy, r, r, 0] };
  }
  const [c, s] = [Math.cos(R.r), Math.sin(R.r)];
  // 바깥 점에 맞춘 크기를 점들의 가운데로 줄인다
  const k = mean(p.map((q) => {
    const [x, y] = [q[0] - R.cx, q[1] - R.cy];
    return Math.hypot((x * c + y * s) / R.w, (-x * s + y * c) / R.h);
  }));
  const near = Math.round(R.r / (Math.PI / 2)) * (Math.PI / 2);
  return { k: 'ellipse', p: [R.cx, R.cy, R.w * k, R.h * k, Math.abs(R.r - near) < 14 * DEG ? near : R.r] };
}

/** 바꾼 도형을 펜을 떼기 전에 끌어서 고친다. from은 바뀐 순간의 펜 자리 */
export function drag(g: Geo, from: V, to: V): Geo {
  if (g.k === 'line' || g.k === 'arrow') return { ...g, p: [g.p[0], g.p[1], ...straighten([g.p[0], g.p[1]], to, 4)] };
  if (g.k === 'poly' && !g.closed) {
    const n = g.p.length;
    return { ...g, p: [...g.p.slice(0, n - 2), ...straighten([g.p[n - 4], g.p[n - 3]], to, 4)] };
  }
  if (g.k === 'curve') {
    const a: V = [g.p[0], g.p[1]];
    const end: V = [g.p[g.p.length - 2], g.p[g.p.length - 1]];
    // 시작한 자리를 붙잡아 두고 끝이 펜을 따라오게 돌리고 늘린다
    const [ux, uy, vx, vy] = [end[0] - a[0], end[1] - a[1], to[0] - a[0], to[1] - a[1]];
    const l = ux * ux + uy * uy;
    const size = Math.max(...g.p.map((v, i) => Math.abs(v - a[i % 2])));
    if (l > (0.2 * size) ** 2) {
      const [m, n] = [(ux * vx + uy * vy) / l, (ux * vy - uy * vx) / l];
      return { ...g, p: g.p.map((_, i) => (i % 2 ? a[1] + (g.p[i - 1] - a[0]) * n + (g.p[i] - a[1]) * m : a[0] + (g.p[i] - a[0]) * m - (g.p[i + 1] - a[1]) * n)) };
    }
  }
  let c: V;
  if (g.k === 'poly' || g.k === 'curve') {
    const m = g.p.length / 2;
    c = [g.p.reduce((n, v, i) => (i % 2 ? n : n + v), 0) / m, g.p.reduce((n, v, i) => (i % 2 ? n + v : n), 0) / m];
  } else c = [g.p[0], g.p[1]];
  const k = Math.max(0.05, dist(to, c) / (dist(from, c) || 1));
  if (g.k === 'poly' || g.k === 'curve') return { ...g, p: g.p.map((v, i) => c[i % 2] + (v - c[i % 2]) * k) };
  if (g.k === 'ellipse') return { ...g, p: [c[0], c[1], g.p[2] * k, g.p[3] * k, g.p[4]] };
  const arc = g.p as [number, number, number, number, number];
  return { k: 'arc', p: [c[0], c[1], arc[2] * k, arc[3], arc[4]] };
}

/** 도형의 윤곽을 점으로 */
export function outline(g: Geo): V[] {
  if (g.k === 'line' || g.k === 'arrow') return [[g.p[0], g.p[1]], [g.p[2], g.p[3]]];
  if (g.k === 'poly') {
    const v: V[] = [];
    for (let i = 0; i < g.p.length; i += 2) v.push([g.p[i], g.p[i + 1]]);
    return g.closed ? [...v, v[0]] : v;
  }
  if (g.k === 'curve') return smooth(g.p);
  const n = 64;
  if (g.k === 'arc') {
    const [cx, cy, r, a, b] = g.p as [number, number, number, number, number];
    return Array.from({ length: n + 1 }, (_, i): V => [cx + Math.cos(a + ((b - a) * i) / n) * r, cy + Math.sin(a + ((b - a) * i) / n) * r]);
  }
  const [cx, cy, rx, ry, t] = g.p as [number, number, number, number, number];
  return Array.from({ length: n + 1 }, (_, i): V => {
    const u = Math.cos((i / n) * 2 * Math.PI) * rx;
    const v = Math.sin((i / n) * 2 * Math.PI) * ry;
    return [cx + u * Math.cos(t) - v * Math.sin(t), cy + u * Math.sin(t) + v * Math.cos(t)];
  });
}

/** 점들을 지나는 매끄러운 선(Catmull–Rom). 간격이 달라도 고리가 생기지 않는 방식을 쓴다. */
function smooth(flatPts: number[]): V[] {
  const k: V[] = [];
  for (let i = 0; i < flatPts.length; i += 2) k.push([flatPts[i], flatPts[i + 1]]);
  const out: V[] = [k[0]];
  const mirror = (a: V, b: V): V => [2 * a[0] - b[0], 2 * a[1] - b[1]];
  for (let i = 0; i + 1 < k.length; i++) {
    const q = [k[i - 1] ?? mirror(k[i], k[i + 1]), k[i], k[i + 1], k[i + 2] ?? mirror(k[i + 1], k[i])];
    const t = [0];
    for (let j = 1; j < 4; j++) t.push(t[j - 1] + Math.max(1e-9, Math.sqrt(dist(q[j - 1], q[j]))));
    const mix = (a: V, b: V, ta: number, tb: number, x: number): V => [(a[0] * (tb - x) + b[0] * (x - ta)) / (tb - ta), (a[1] * (tb - x) + b[1] * (x - ta)) / (tb - ta)];
    for (let j = 1; j <= 14; j++) {
      const x = t[1] + ((t[2] - t[1]) * j) / 14;
      const [a, b, c] = [mix(q[0], q[1], t[0], t[1], x), mix(q[1], q[2], t[1], t[2], x), mix(q[2], q[3], t[2], t[3], x)];
      out.push(mix(mix(a, b, t[0], t[2], x), mix(b, c, t[1], t[3], x), t[1], t[2], x));
    }
  }
  return out;
}

/** 화살촉 양 끝 */
export function head(g: Geo, w: number): [V, V] {
  const [x0, y0, x1, y1] = g.p;
  const l = Math.hypot(x1 - x0, y1 - y0);
  const n = Math.min(Math.max(w * 5, l * 0.1), l * 0.5, w * 12);
  const r = Math.atan2(y1 - y0, x1 - x0);
  const at = (t: number): V => [x1 - Math.cos(r + t) * n, y1 - Math.sin(r + t) * n];
  return [at(0.45), at(-0.45)];
}
