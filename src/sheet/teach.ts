import type { Sample } from '../core/hand';
import { hash } from '../core/records';
import type { Stroke } from './ink';

/*
 * 고쳐 준 글씨에서 배운다. 인식기(ML Kit)는 사람마다 따로 가르칠 수 없으므로, 인식기가 읽은 뒤에 그 결과를 고친다.
 *   모양: 고쳐 준 글씨와 거의 같은 모양이면 그 글로 읽는다.
 *   후보: 인식기가 내놓은 다른 후보에 배운 낱말이 있으면 그것을 고른다.
 *   버릇: 같은 것을 두 번 넘게 똑같이 틀렸으면 그 글자를 바꾼다.
 * 맞게 읽은 것을 망치지 않는 것이 먼저이므로, 읽은 글과 비슷하지 않은 글로는 바꾸지 않는다.
 */

/* ---------- 모양 ---------- */
/** 글씨 높이를 100으로 했을 때 점 사이의 간격 */
const STEP = 11;

type Line = readonly Pick<Stroke, 'p'>[];
/** 높이를 100으로 맞추고, 획을 따라 고른 간격으로 점을 다시 찍는다 */
export function shapeOf(list: Line): number[][] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { p } of list)
    for (let i = 0; i < p.length; i += 3) {
      [x0, x1] = [Math.min(x0, p[i]), Math.max(x1, p[i])];
      [y0, y1] = [Math.min(y0, p[i + 1]), Math.max(y1, p[i + 1])];
    }
  // '一'처럼 납작한 글씨도 끝없이 커지지 않게 한다
  const k = 100 / Math.max(y1 - y0, (x1 - x0) / 8, 1e-6);
  return list.map(({ p }) => {
    const pts: [number, number][] = [];
    for (let i = 0; i < p.length; i += 3) pts.push([(p[i] - x0) * k, (p[i + 1] - y0) * k]);
    let long = 0;
    for (let i = 1; i < pts.length; i++) long += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const n = Math.max(1, Math.round(long / STEP));
    const out = [pts[0]];
    let [i, gone] = [1, 0];
    for (let j = 1; j <= n; j++) {
      const at = (long * j) / n;
      while (i < pts.length - 1 && gone + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) < at) {
        gone += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        i++;
      }
      if (i >= pts.length) break;
      const [a, b] = [pts[i - 1], pts[i]];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const t = Math.min(1, Math.max(0, (at - gone) / d));
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    return out.flat().map(Math.round);
  });
}

/** 점마다 자리와 나아가는 방향 */
interface Path { x: number[]; y: number[]; u: number[]; v: number[]; w: number; /** 무게 가운데와 퍼진 정도 */ about: number[] }
const paths = new WeakMap<number[][], Path>();
function pathOf(shape: number[][]): Path {
  let r = paths.get(shape);
  if (r) return r;
  r = { x: [], y: [], u: [], v: [], w: 0, about: [] };
  for (const s of shape) {
    const n = s.length / 2;
    for (let i = 0; i < n; i++) {
      const [a, b] = [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
      const [dx, dy] = [s[b * 2] - s[a * 2], s[b * 2 + 1] - s[a * 2 + 1]];
      const d = Math.hypot(dx, dy) || 1;
      r.x.push(s[i * 2]);
      r.y.push(s[i * 2 + 1]);
      r.u.push(dx / d);
      r.v.push(dy / d);
      r.w = Math.max(r.w, s[i * 2]);
    }
  }
  const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);
  const [cx, cy, w] = [mean(r.x), mean(r.y), Math.max(20, r.w)];
  r.about = [cx / w, cy / 100, Math.sqrt(mean(r.x.map((x) => (x - cx) ** 2))) / w, Math.sqrt(mean(r.y.map((y) => (y - cy) ** 2))) / 100];
  paths.set(shape, r);
  return r;
}

/** 견줄 때마다 새로 만들지 않고 돌려 쓰는 자리 */
let cost = new Float32Array(1 << 14);
let from = new Uint8Array(1 << 14);
/** 한 군데만 다른 것을 볼 때 이어 보는 점의 수 */
const SPOT = 3;
const ALL = 0.55;
const WORST = 0.2;
/**
 * 두 글씨가 얼마나 다른지. 같은 순서로 쓴 것끼리 견준다. 0이면 똑같고, limit보다 다르면 Infinity
 * 짧은 획 하나만 다른 '가구'와 '기구'도 가르도록, 가장 다른 한 군데가 얼마나 다른지를 함께 본다.
 */
export function unlike(a: number[][], b: number[][], limit = Infinity): number {
  const [p, q] = [pathOf(a), pathOf(b)];
  const [n, m] = [p.x.length, q.x.length];
  if (!n || !m || Math.max(n, m) / Math.min(n, m) > 1.45) return Infinity;
  if (Math.max(p.w, q.w) / Math.max(20, Math.min(p.w, q.w)) > 1.6) return Infinity;
  // 먼저 대강 견주어 볼 것도 없는 것을 거른다
  if (p.about.some((x, i) => Math.abs(x - q.about[i]) > 0.13)) return Infinity;
  // 글씨의 폭은 쓸 때마다 달라지므로 맞춰 놓고 본다
  const mid = Math.max(20, (p.w + q.w) / 2);
  const [kp, kq] = [mid / Math.max(20, p.w), mid / Math.max(20, q.w)];
  const long = Math.max(n, m);
  const band = Math.ceil(long * 0.16) + Math.abs(n - m);
  const wide = band * 2 + 3;
  if (cost.length < n * wide) [cost, from] = [new Float32Array(n * wide * 2), new Uint8Array(n * wide * 2)];
  const most = limit / ALL;
  const first = new Int32Array(n);
  const [px, py, pu, pv] = [Float64Array.from(p.x, (x) => x * kp), p.y, p.u, p.v];
  const [qx, qy, qu, qv] = [Float64Array.from(q.x, (x) => x * kq), q.y, q.u, q.v];
  let was = new Float64Array(m + 1).fill(Infinity);
  let now = new Float64Array(m + 1);
  was[0] = 0;
  for (let i = 1; i <= n; i++) {
    now.fill(Infinity);
    const c = Math.round((i * m) / n);
    const lo = (first[i - 1] = Math.max(1, c - band));
    const hi = Math.min(m, c + band);
    const [ax, ay, au, av] = [px[i - 1], py[i - 1], pu[i - 1], pv[i - 1]];
    let least = Infinity;
    // 글씨 하나에 수십만 번 도는 자리라 Math.hypot처럼 느린 것을 쓰지 않는다
    for (let j = lo; j <= hi; j++) {
      const dx = ax - qx[j - 1];
      const dy = ay - qy[j - 1];
      const turn = (1 - (au * qu[j - 1] + av * qv[j - 1])) / 2;
      const e = Math.min(1, Math.sqrt(dx * dx + dy * dy) / 100 + turn * 0.35);
      const x = was[j - 1];
      const y = was[j];
      const z = now[j - 1];
      const g = x <= y && x <= z ? 0 : y <= z ? 1 : 2;
      now[j] = e + (g === 0 ? x : g === 1 ? y : z);
      cost[(i - 1) * wide + j - lo] = e;
      from[(i - 1) * wide + j - lo] = g;
      if (now[j] < least) least = now[j];
    }
    // 앞에서부터 이미 많이 어긋났으면 끝까지 보지 않는다
    if (least > most * (i + long * 0.15)) return Infinity;
    [was, now] = [now, was];
  }
  const all = was[m] / long;
  if (all > most) return Infinity;
  let [i, j, worst] = [n, m, 0];
  const last: number[] = [];
  while (i > 0 && j > 0) {
    const at = (i - 1) * wide + j - first[i - 1];
    last.push(cost[at]);
    if (last.length >= SPOT) worst = Math.max(worst, (last[last.length - 1] + last[last.length - 2] + last[last.length - 3]) / SPOT);
    const g = from[at];
    if (g !== 2) i--;
    if (g !== 1) j--;
  }
  return all * ALL + worst * WORST;
}

/* ---------- 줄을 낱말로 나누기 ---------- */
/** 획들을 가로 자리로 묶고, 묶음 사이의 빈틈을 넓은 것부터 늘어놓는다 */
function gapsOf<S extends Pick<Stroke, 'p'>>(line: readonly S[]) {
  const items = line.map((s) => {
    let [a, b] = [Infinity, -Infinity];
    for (let i = 0; i < s.p.length; i += 3) [a, b] = [Math.min(a, s.p[i]), Math.max(b, s.p[i])];
    return { s, a, b };
  });
  const by = [...items].sort((x, y) => x.a - y.a);
  const gaps: { at: number; wide: number }[] = [];
  let end = by[0]?.b ?? 0;
  for (const q of by.slice(1)) {
    if (q.a > end) gaps.push({ at: (q.a + end) / 2, wide: q.a - end });
    end = Math.max(end, q.b);
  }
  return { items, gaps: gaps.sort((x, y) => y.wide - x.wide) };
}
/** 가장 넓은 빈틈 n-1곳에서 나눈다. 빈틈이 모자라면 null */
export function split<S extends Pick<Stroke, 'p'>>(line: readonly S[], n: number): S[][] | null {
  const { items, gaps } = gapsOf(line);
  if (n < 1 || gaps.length < n - 1) return null;
  const cuts = gaps.slice(0, n - 1).map((g) => g.at).sort((x, y) => x - y);
  const out: S[][] = Array.from({ length: n }, () => []);
  for (const q of items) out[cuts.filter((c) => c < (q.a + q.b) / 2).length].push(q.s);
  return out.every((x) => x.length) ? out : null;
}

/* ---------- 글 ---------- */
export const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const EDGE = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su;
/** 앞뒤의 문장 부호를 떼어 둔다 */
function bare(w: string): [string, string, string] {
  const m = EDGE.exec(w)!;
  return m[2] ? [m[1], m[2], m[3]] : ['', w, ''];
}
/** 한글을 자모로 푼다. '회의실'과 '회의심'은 한 자모만 다르다. */
const jamo = (s: string) => [...s.normalize('NFD').replace(/\s+/g, '').toLowerCase()];
function far(a: string, b: string): number {
  const [p, q] = [jamo(a), jamo(b)];
  let was = Array.from({ length: q.length + 1 }, (_, i) => i);
  for (let i = 1; i <= p.length; i++) {
    const now = [i];
    for (let j = 1; j <= q.length; j++) now.push(Math.min(was[j] + 1, now[j - 1] + 1, was[j - 1] + (p[i - 1] === q[j - 1] ? 0 : 1)));
    was = now;
  }
  return was[q.length] / Math.max(1, p.length, q.length);
}
const NEAR = 0.45;
const JOSA = /^(은|는|이|가|을|를|에|에서|에게|의|도|로|으로|와|과|만|부터|까지|보다|이나|나|이랑|랑|입니다|이다|인데|이고)$/;

/** 배운 것에서 '잘못 읽은 글 → 맞는 글'을 뽑는다. 뒤에 붙은 조사는 뗀다. */
interface Habit { to: string; n: number }
function habitsOf(samples: readonly Sample[]) {
  const right = new Set(samples.map((s) => s.text));
  const to = new Map<string, Map<string, number>>();
  for (const s of samples) {
    if (!s.read || s.read === s.text) continue;
    let [a, b] = [s.read, s.text];
    for (let i = Math.min(a.length, b.length) - 1; i > 0; i--)
      if (a.slice(-i) === b.slice(-i) && JOSA.test(a.slice(-i)) && a.length - i > 1) {
        [a, b] = [a.slice(0, -i), b.slice(0, -i)];
        break;
      }
    const m = to.get(a) ?? new Map<string, number>();
    m.set(b, (m.get(b) ?? 0) + 1);
    to.set(a, m);
  }
  const habits = new Map<string, Habit>();
  for (const [a, m] of to) {
    // 그대로 맞는 글이기도 했으면 버릇으로 보지 않는다. 한 글자는 다른 뜻으로 쓸 때가 많다.
    if (right.has(a) || a.length < 2 || m.size > 1) continue;
    const [[b, n]] = m;
    habits.set(a, { to: b, n });
  }
  return { right, habits };
}

/* ---------- 읽은 글 고치기 ---------- */
/*
 * test/hangul.mjs의 손글씨로 재어 정했다. 같은 글은 0.03~0.11, 자모 하나만 다른 글은 0.05~0.12, 다른 글은 0.16 이상이다.
 */
/** 이만큼 닮으면 인식기의 말보다 모양을 믿는다 */
export const SURE = 0.052;
/** 인식기가 전에도 똑같이 틀렸거나 다른 후보로 내놓았으면 이만큼만 닮아도 된다 */
export const LIKELY = 0.11;
/** 두 번째로 닮은 글보다 이만큼은 더 닮아야 한다 */
const LEAD = 0.85;

export interface Teacher {
  /** @param reads 인식기가 읽은 후보들. 첫 번째가 인식기의 답이다. */
  fix(line: Line, reads: readonly string[]): string;
}
/** @param typed 사용자가 자판으로 친 적이 있는 낱말인지. 그런 낱말로 읽혔으면 맞게 읽었을 가능성이 크다. */
export function teacher(samples: readonly Sample[], typed: (w: string) => boolean = () => false): Teacher {
  if (!samples.length) return { fix: (_, reads) => reads[0] ?? '' };
  const { right, habits } = habitsOf(samples);
  const sizes = samples.map((s) => words(s.read || s.text).length);

  /** 가장 닮은 글과, 다른 글 가운데 가장 닮은 것의 거리 */
  const closest = (shape: number[][], size: number) => {
    let one: { s: Sample; d: number } | null = null;
    let other = Infinity;
    for (const [i, s] of samples.entries()) {
      if (sizes[i] !== size) continue;
      const d = unlike(shape, s.shape, LIKELY / LEAD);
      if (!one || d < one.d) {
        if (one && one.s.text !== s.text) other = one.d;
        one = { s, d };
      } else if (s.text !== one.s.text) other = Math.min(other, d);
    }
    return one && Number.isFinite(one.d) ? { ...one, other } : null;
  };

  /** 이어진 획들을 reads로 읽었을 때 맞는 글. 고칠 것이 없으면 null */
  const one = (strokes: Line | null, read: string, others: readonly string[]): string | null => {
    const near = strokes && closest(shapeOf(strokes), words(read).length);
    if (near) {
      const { s, d, other } = near;
      if (d < LIKELY && s.text === read) return null;
      const known = s.read === read || others.includes(s.text);
      // 숫자는 한 획만 달라도 다른 수이므로 전에 똑같이 틀린 것만 고친다
      const trusty = /\d/.test(s.text + read) ? s.read === read && d < SURE : d < SURE || (known && !typed(read) && d < LIKELY);
      if (trusty && d < other * LEAD && (known || far(read, s.text) <= NEAR)) return s.text;
    }
    if (right.has(read) || typed(read) || /\d/.test(read)) return null;
    const alt = others.find((w) => right.has(w) && far(read, w) <= NEAR);
    if (alt) return alt;
    for (let cut = read.length; cut > 1; cut--) {
      const rest = read.slice(cut);
      if (rest && !JOSA.test(rest)) continue;
      const h = habits.get(read.slice(0, cut));
      if (h && (h.n > 1 || others.includes(h.to + rest))) return h.to + rest;
    }
    return null;
  };

  return {
    fix(line, reads) {
      const list = words(reads[0] ?? '');
      if (!list.length) return '';
      const parts = split(line, list.length);
      const more = reads.slice(1).map(words);
      const whole = parts ? null : one(line, list.join(' '), more.map((w) => w.join(' ')));
      if (whole !== null) return whole;
      const out: string[] = [];
      for (let i = 0; i < list.length; ) {
        let took = 0;
        // 낱말 하나를 둘로 나눠 읽었을 수 있으므로 이어진 둘과 셋도 본다
        for (const n of parts ? [1, 2, 3] : [1]) {
          if (i + n > list.length) break;
          if (n > 1 && !sizes.includes(n)) continue;
          const [pre, , ] = bare(list[i]);
          const [, , post] = bare(list[i + n - 1]);
          const read = list.slice(i, i + n).join(' ').slice(pre.length).replace(new RegExp(`.{${post.length}}$`, 's'), '');
          const others = n === 1 ? more.filter((w) => w.length === list.length).map((w) => bare(w[i])[1]) : more.filter((w) => w.length === list.length - n + 1).map((w) => bare(w[i])[1]);
          const got = one(parts ? parts.slice(i, i + n).flat() : null, read, others);
          if (got === null) continue;
          out.push(pre + got + post);
          took = n;
          break;
        }
        if (!took) out.push(list[i]);
        i += took || 1;
      }
      return out.join(' ');
    }
  };
}

/* ---------- 배우기 ---------- */
/** 고쳐 준 한 줄에서 배울 글씨들. 낱말 수가 달라도 넓은 빈틈부터 맞춰 나눈다. */
export function lessons(line: Line, read: string, text: string, now = Date.now()): Sample[] {
  const [a, b] = [words(read), words(text)];
  if (!line.length || !b.length) return [];
  const make = (strokes: Line, r: string, t: string, i: number): Sample => {
    const shape = shapeOf(strokes);
    return { id: hash(JSON.stringify(shape)), text: t, read: r, shape, at: now + i };
  };
  const whole = () => [make(line, a.join(' '), b.join(' '), 0)];
  const n = Math.min(a.length || b.length, b.length);
  if (n === 1 && b.length === 1) return [make(line, bare(a.join(' '))[1], bare(b[0])[1], 0)];
  const parts = split(line, n);
  if (!parts) return whole();
  // 낱말이 많은 쪽을 같은 빈틈에서 나눠 짝을 맞춘다
  const pair = (list: string[]): string[] | null => {
    if (list.length === n) return list;
    const fine = split(line, list.length);
    if (!fine) return null;
    const out: string[][] = Array.from({ length: n }, () => []);
    for (const [i, f] of fine.entries()) {
      const at = parts.findIndex((p) => p.includes(f[0]));
      out[at].push(list[i]);
    }
    return out.map((x) => x.join(' '));
  };
  const [reads, texts] = [a.length ? pair(a) : b.map(() => ''), pair(b)];
  if (!reads || !texts) return whole();
  // 띄어 쓴 자리와 빈틈이 어긋나면 글자 수에 견준 폭이 들쭉날쭉해진다
  const wide = (p: Line) => {
    let [x0, x1] = [Infinity, -Infinity];
    for (const s of p) for (let i = 0; i < s.p.length; i += 3) [x0, x1] = [Math.min(x0, s.p[i]), Math.max(x1, s.p[i])];
    return x1 - x0;
  };
  const each = parts.map((p, i) => wide(p) / Math.max(1, texts[i].replace(/\s/g, '').length));
  const mid = [...each].sort((x, y) => x - y)[each.length >> 1];
  if (texts.some((t, i) => t.replace(/\s/g, '').length > 1 && (each[i] > mid * 2.4 || each[i] < mid / 2.4))) return whole();
  return parts.map((p, i) => make(p, bare(reads[i])[1], bare(texts[i])[1], i)).filter((s) => s.text);
}
