/** 손으로 그린 획을 반듯한 선과 도형으로 바꾼다. 좌표 단위와 상관없이 비율로만 판단한다. */
export type Geo =
  | { k: 'line' | 'arrow'; p: [number, number, number, number] }
  | { k: 'poly'; p: number[]; closed: boolean }
  /** 가운데, 반지름 둘, 기울기 */
  | { k: 'ellipse'; p: [number, number, number, number, number] }
  /** 가운데, 반지름, 시작각, 끝각(시작보다 크면 시계 방향) */
  | { k: 'arc'; p: [number, number, number, number, number] };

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
function corners(p: V[], eps: number): V[] {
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
  return [...keep].sort((x, y) => x - y).map((i) => p[i]);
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

export function recognize(raw: number[][]): Geo | null {
  const src: V[] = raw.map((p) => [p[0], p[1]]);
  const xs = src.map((p) => p[0]);
  const ys = src.map((p) => p[1]);
  const D = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (!D || src.length < 3) return null;
  const p = resample(src, 72);
  const [a, b] = [p[0], p[p.length - 1]];
  const chord = dist(a, b);
  let len = 0;
  for (let i = 1; i < p.length; i++) len += dist(p[i - 1], p[i]);

  if (chord > 0.85 * len && Math.max(...p.map((q) => offLine(q, a, b))) < 0.07 * chord) return { k: 'line', p: [...a, ...straighten(a, b)] };

  const arrow = asArrow(corners(p, 0.05 * D));
  if (arrow) return arrow;

  if (chord < 0.28 * D && len > 2 * D * 0.9) return closedShape(p, D);

  const c = corners(p, 0.045 * D);
  const legs = c.slice(1).map((q, i) => dist(q, c[i]));
  // 굽은 선은 작은 조각으로 잘게 나뉘므로 변이 짧으면 꺾인 선으로 보지 않는다
  if (c.length >= 3 && c.length <= 6 && Math.min(...legs) > 0.16 * D && bends(c) > 38) return { k: 'poly', p: flat(squareUp(c)), closed: false };
  return asArc(p, chord);
}

/** 가장 완만하게 꺾인 곳의 각도 */
function bends(c: V[]): number {
  let min = 180;
  for (let i = 1; i + 1 < c.length; i++) {
    const u = Math.atan2(c[i][1] - c[i - 1][1], c[i][0] - c[i - 1][0]);
    const v = Math.atan2(c[i + 1][1] - c[i][1], c[i + 1][0] - c[i][0]);
    min = Math.min(min, Math.abs(Math.atan2(Math.sin(v - u), Math.cos(v - u))) / DEG);
  }
  return min;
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

function asArc(p: V[], chord: number): Geo | null {
  const [a, m, b] = [p[0], p[Math.floor(p.length / 2)], p[p.length - 1]];
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  if (!d) return null;
  const q = (v: V) => v[0] ** 2 + v[1] ** 2;
  const cx = (q(a) * (m[1] - b[1]) + q(m) * (b[1] - a[1]) + q(b) * (a[1] - m[1])) / d;
  const cy = (q(a) * (b[0] - m[0]) + q(m) * (a[0] - b[0]) + q(b) * (m[0] - a[0])) / d;
  const r = dist([cx, cy], a);
  if (r > 6 * chord || p.some((v) => Math.abs(dist(v, [cx, cy]) - r) > 0.07 * Math.min(r, chord))) return null;
  const from = Math.atan2(a[1] - cy, a[0] - cx);
  const turn = (t: number) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const mid = turn(Math.atan2(m[1] - cy, m[0] - cx) - from);
  const end = turn(Math.atan2(b[1] - cy, b[0] - cx) - from);
  return { k: 'arc', p: [cx, cy, r, from, mid < end ? from + end : from + end - 2 * Math.PI] };
}

function closedShape(p: V[], D: number): Geo | null {
  const h = hull(p);
  if (h.length < 3) return null;
  const A = area(h);
  // 스스로 여러 번 꼬인 낙서는 도형이 아니다
  if (area(p) < 0.72 * A) return null;
  const R = minRect(h);
  if (Math.min(R.w, R.h) < 0.06 * D) return null;
  const tri = biggestTriangle(h);

  if (area(tri) / A > 0.76) {
    let t = tri;
    // 밑변이 거의 가로면 가로로 맞춘다
    for (let i = 0; i < 3; i++) {
      const [q, r] = [t[i], t[(i + 1) % 3]];
      if (Math.abs(q[1] - r[1]) < 0.12 * Math.abs(q[0] - r[0])) {
        const y = (q[1] + r[1]) / 2;
        t = t.map((v) => (v === q || v === r ? [v[0], y] : v));
        break;
      }
    }
    return { k: 'poly', p: flat(t), closed: true };
  }
  const fill = A / R.a;
  // 모서리를 확인해 마름모·평행사변형을 타원과 가려낸다
  const start = p.reduce((m, q, i) => (dist(q, [R.cx, R.cy]) > dist(p[m], [R.cx, R.cy]) ? i : m), 0);
  const loop = [...p.slice(start), ...p.slice(0, start + 1)];
  const c = corners(loop, 0.05 * D).slice(0, -1);
  const off = (q: V, poly: V[]) => Math.min(...poly.map((v, i) => seg(q, v, poly[(i + 1) % poly.length])));

  if (fill > 0.885) return rect(R);
  if (c.length === 4) {
    const err = p.reduce((n, q) => n + off(q, c), 0) / p.length;
    if (err < 0.018 * D) return { k: 'poly', p: flat(c), closed: true };
  }
  const [cr, sr] = [Math.cos(R.r), Math.sin(R.r)];
  const miss = p.reduce((n, q) => {
    const [x, y] = [q[0] - R.cx, q[1] - R.cy];
    return n + Math.abs(Math.hypot((x * cr + y * sr) / R.w, (-x * sr + y * cr) / R.h) - 1);
  }, 0) / p.length;
  if (miss < 0.11) return ellipse(R, p);
  if (c.length >= 5 && c.length <= 8 && p.reduce((n, q) => n + off(q, c), 0) / p.length < 0.018 * D) return { k: 'poly', p: flat(c), closed: true };
  return null;
}

function seg(q: V, a: V, b: V): number {
  const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
  const t = l ? Math.max(0, Math.min(1, ((q[0] - a[0]) * (b[0] - a[0]) + (q[1] - a[1]) * (b[1] - a[1])) / l)) : 0;
  return dist(q, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
}

function rect(R: ReturnType<typeof minRect>): Geo {
  let { w, h, r } = R;
  const near = Math.round(r / (Math.PI / 2)) * (Math.PI / 2);
  if (Math.abs(r - near) < 9 * DEG) r = near;
  if (Math.abs(w - h) < 0.08 * Math.max(w, h)) w = h = (w + h) / 2;
  const [c, s] = [Math.cos(r), Math.sin(r)];
  const at = (u: number, v: number): V => [R.cx + u * c - v * s, R.cy + u * s + v * c];
  return { k: 'poly', p: flat([at(-w, -h), at(w, -h), at(w, h), at(-w, h)]), closed: true };
}

function ellipse(R: ReturnType<typeof minRect>, p: V[]): Geo {
  if (Math.abs(R.w - R.h) < 0.14 * Math.max(R.w, R.h)) {
    const r = p.reduce((n, q) => n + dist(q, [R.cx, R.cy]), 0) / p.length;
    return { k: 'ellipse', p: [R.cx, R.cy, r, r, 0] };
  }
  const near = Math.round(R.r / (Math.PI / 2)) * (Math.PI / 2);
  return { k: 'ellipse', p: [R.cx, R.cy, R.w, R.h, Math.abs(R.r - near) < 12 * DEG ? near : R.r] };
}

/** 바꾼 도형을 펜을 떼기 전에 끌어서 고친다. from은 바뀐 순간의 펜 자리 */
export function drag(g: Geo, from: V, to: V): Geo {
  if (g.k === 'line' || g.k === 'arrow') return { ...g, p: [g.p[0], g.p[1], ...straighten([g.p[0], g.p[1]], to, 4)] };
  if (g.k === 'poly' && !g.closed) {
    const n = g.p.length;
    return { ...g, p: [...g.p.slice(0, n - 2), ...straighten([g.p[n - 4], g.p[n - 3]], to, 4)] };
  }
  let c: V;
  if (g.k === 'poly') {
    const m = g.p.length / 2;
    c = [g.p.reduce((n, v, i) => (i % 2 ? n : n + v), 0) / m, g.p.reduce((n, v, i) => (i % 2 ? n + v : n), 0) / m];
  } else c = [g.p[0], g.p[1]];
  const k = Math.max(0.05, dist(to, c) / (dist(from, c) || 1));
  if (g.k === 'poly') return { ...g, p: g.p.map((v, i) => c[i % 2] + (v - c[i % 2]) * k) };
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

/** 화살촉 양 끝 */
export function head(g: Geo, w: number): [V, V] {
  const [x0, y0, x1, y1] = g.p;
  const l = Math.hypot(x1 - x0, y1 - y0);
  const n = Math.min(Math.max(w * 5, l * 0.1), l * 0.5, w * 12);
  const r = Math.atan2(y1 - y0, x1 - x0);
  const at = (t: number): V => [x1 - Math.cos(r + t) * n, y1 - Math.sin(r + t) * n];
  return [at(0.45), at(-0.45)];
}
