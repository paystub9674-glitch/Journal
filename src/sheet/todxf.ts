import { dimEnds, dimParts, dimText, type DimKind } from './dims';
import { Dxf, nameOf, wideOf, type DimLook, type Look, type P, type Space } from './dxf';
import { fieldOf, type Field } from './field';
import { around, fitDims, spotOn, type Fit, type Seg } from './fit';
import { retie, tieOf } from './gaps';
import { boxOf, inkBounds, trails, wholeOf, type InkDoc, type Stroke } from './ink';
import { isPlan, MM } from './look';
import { isOpen, type OpenKind } from './opens';
import { loopsOf, netArea } from './area';
import { roomText } from './rooms';
import { outline } from './shapes';
import { corners, frameOf, isSym, onSheet, rdp, SIZE, symStroke, touch, type Frame, type Sym, type SymAt } from './symbols';
import { plateIn, underBox, type Under } from './under';
import { dist, isWall, onWall, TOUCH, unit, type V, type Wall } from './walls';

/*
 * 스케치를 AutoCAD LT에서 여는 DXF로 만든다. 왼쪽에는 적은 치수대로 맞춘 도면을, 오른쪽에는 현장에서 그린 모양을 그대로 둔다.
 * 단위는 mm이고, 맞춘 도면의 왼쪽 아래가 원점이다.
 */

/* ---------- 도면의 모습 ---------- */
/** 앱의 제도 화면과 같은 색: 벽과 문은 초록, 가구는 회색. 치수는 적은 값이 빨강, 미루어 안 값이 노랑, 정해진 크기가 파랑이다. */
const LAYERS = {
  벽: { aci: 3, weight: 35 }, 벽_어림: { aci: 3, weight: 25, line: '어림' }, 문창: { aci: 3, weight: 13 }, 가구: { aci: 253, weight: 9 },
  치수: { aci: 1, weight: 9 }, 치수_추론: { aci: 2, weight: 9 }, 치수_정확: { aci: 150, weight: 9 }, 글자: { aci: 7, weight: 13 }, 밑도면: { aci: 8, weight: 9 }, 밑도면_글자: { aci: 8, weight: 9 }, 원본: { aci: 9, weight: 13 }
} as const;
type LayerName = keyof typeof LAYERS;
const on = (layer: LayerName): Look => ({ layer });
const FONT = '맑은고딕';
/** 출력한 종이에서의 글자 높이(mm): 치수와 방 이름 */
const [TEXT, ROOM] = [2.5, 3];
/** 출력 축척의 분모. A3 한 장에 들어가는 가장 큰 것을 쓴다. */
const SCALES = [50, 60, 100, 200, 300, 400, 500, 1000];
const A3 = [420, 297];
/** A3의 여백에 치수선이 놓일 자리를 더한 것(mm) */
const AROUND = 24;
/** 치수 스타일의 이름과, 앱에서와 같은 모양이 되는 값. 길이는 글자 높이에 대한 비율이다. */
const TICK = { arrow: '_ArchTick', size: 0.6, past: 0.32 } as const;
const DIMS: Record<DimKind, [string, Partial<Pick<DimLook, 'arrow' | 'size' | 'past' | 'above' | 'ext'>>]> = {
  tick: ['치수_빗금', TICK], arrow: ['치수_채운화살표', { arrow: '', size: 0.62 }], dot: ['치수_점', { arrow: '_Dot', size: 0.36 }], open: ['치수_열린화살표', { arrow: '_Open', size: 0.55 }],
  mid: ['치수_가운데', { ...TICK, above: false }], near: ['치수_바짝', { ...TICK, ext: false }]
};
const OPENS: Record<OpenKind, string> = { swing: '문_여닫이', double: '문_양개', slide: '문_미닫이', window: '창' };
/** 치수가 하나도 없을 때 종이 1을 몇 mm로 볼지. 여닫이문을 900 mm로 어림한 값이다. */
const PLAIN = 20;

/* ---------- 살펴보기 ---------- */
export interface Checked {
  field: Field;
  /** 치수대로 맞춘 것. 벽이나 치수가 없으면 null */
  fit: Fit | null;
  /** 맞춘 도면을 넣을 수 있다 */
  ok: boolean;
  /** 치수가 모자라 그린 비율로 어림한 벽의 수 */
  loose: number;
  /** 맞춘 평면의 가로와 세로(mm). 벽만 잰다. */
  size: V;
  /** 출력 축척의 분모 */
  scale: number;
}
/** 치수가 서로 맞는지 살핀다. 파일을 만들기 전에 화면에 알려 준다. */
export function checkCad(ink: InkDoc): Checked {
  const field = fieldOf(ink.pages, ink.size?.[1] ?? 0);
  const under = isPlan(ink) ? underBox(ink.under) : null;
  // 밑 도면 위에 그린 것은 이미 실제 크기라 치수가 없어도 그대로 옮긴다
  const fit = fitDims(field, isPlan(ink) ? MM : undefined) ?? (under && asDrawn(field));
  const ends = fit?.segs.flatMap((s) => [s.p, s.q]) ?? [];
  const size = [0, 1].map((f) => (ends.length ? Math.max(...ends.map((v) => v[f])) - Math.min(...ends.map((v) => v[f])) : 0)) as V;
  return { field, fit, ok: !!fit && !fit.clash.length, loose: new Set(fit?.segs.filter((s) => !s.known).map((s) => `${s.w.id}.${s.w.i}`)).size, size, scale: scaleFor(under ? [(under[2] - under[0]) * MM, (under[3] - under[1]) * MM] : size) };
}
/** 그린 크기 그대로 */
const asDrawn = ({ walls }: Field): Fit => {
  const carry = (p: V): V => [p[0] * MM, p[1] * MM];
  return { clash: [], scale: MM, segs: walls.map((w) => ({ w, a: w.a, b: w.b, p: carry(w.a), q: carry(w.b), known: true })), dims: new Map(), opens: new Map(), carry };
};
/** A3 한 장에 눕히거나 세워 들어가는 가장 큰 축척 */
const scaleFor = ([w, h]: V) => SCALES.find((k) => [[w, h], [h, w]].some(([x, y]) => x / k + AROUND * 2 <= A3[0] && y / k + AROUND * 2 <= A3[1])) ?? SCALES[SCALES.length - 1];

/* ---------- 만들기 ---------- */
export function toDxf(ink: InkDoc, title: string, checked = checkCad(ink)): string {
  const { field, fit, ok } = checked;
  const file = new Dxf();
  file.lineType('어림', '__ __ __ __', [120, -60]);
  for (const [name, look] of Object.entries(LAYERS)) file.layer(name, look);
  file.style('Standard', 'txt');
  file.style(FONT, 'malgun.ttf', '', '맑은 고딕');
  const blocks = new Blocks(file);

  const { under } = ink;
  const own = { ...ink, under: undefined };
  const b = inkBounds(own);
  const k = fit?.scale ?? (isPlan(ink) ? MM : guess(field));
  const scale = ok ? checked.scale : b ? scaleFor([(b[2] - b[0]) * k, (b[3] - b[1]) * k]) : SCALES[0];
  let right = 0;
  let top = 0;
  const m = file.model;
  if (fit && ok) {
    const u = underBox(under);
    const go = under && shiftOf(fit);
    top = Math.max(...fit.segs.flatMap((s) => [s.p[1], s.q[1]]), ...(u && go ? [go([0, u[3]])[1]] : []));
    if (under && go) beneath(m, under, (p) => { const [x, y] = go(p); return [x, top - y]; });
    dimStyles(file, field, scale);
    fitted(m, blocks, field, wholeOf(ink).filter(isShape), fit, scale, ([x, y]) => [x, top - y]);
    right = m.box()![2];
  }
  if (b) {
    const x0 = right ? right + Math.max(20 * scale, right * 0.08) : 0;
    const wrong = new Set(fit?.clash.flatMap((c) => [...c.one, ...c.two].map((d) => d.id)));
    drawn(m, blocks, ink, field, k, ([x, y]) => [x0 + (x - b[0]) * k, top - (y - b[1]) * k], wrong);
    if (under && !(fit && ok)) beneath(m, under, ([x, y]) => [x0 + (x - b[0]) * k, top - (y - b[1]) * k]);
    const day = new Date(Math.min(...wholeOf(ink).map((s) => s.at).filter((n) => n > 0)));
    const name = [title, ...(Number.isNaN(+day) ? [] : [day.toLocaleDateString('ko-KR')]), '현장에서 그린 모양'].join('  ·  ');
    m.text(name, [x0, top - (b[3] - b[1]) * k - 6 * scale], ROOM * scale, { ...on('원본'), style: FONT, corner: true });
  }
  const [x0, y0, x1, y1] = m.box() ?? [0, 0, 1000, 1000];
  const pad = Math.max(x1 - x0, y1 - y0) * 0.04;
  return file.toString([x0 - pad, y0 - pad, x1 + pad, y1 + pad], { layer: '벽', style: FONT, ...(fit && ok && field.dims.length && { dim: DIMS[field.dims[0].s.d!.k][0] }) });
}
/** 맞추면서 도면이 통째로 옮겨진 만큼 밑 도면도 옮긴다. 저마다 조금씩 옮겨진 것의 가운데 값을 쓴다. */
function shiftOf(fit: Fit): (p: V) => V {
  const mid = (f: 0 | 1) => { const l = fit.segs.flatMap((s) => [s.p[f] - s.a[f] * MM, s.q[f] - s.b[f] * MM]).sort((a, b) => a - b); return l[l.length >> 1] ?? 0; };
  const [dx, dy] = [mid(0), mid(1)];
  return ([x, y]) => [x * MM + dx, y * MM + dy];
}
/** 밑에 깐 도면의 선과 글자. 끄거나 지우기 쉽게 레이어를 따로 쓴다. */
function beneath(m: Space, u: Under, to: (p: V) => P) {
  if (u.off) return;
  const { xy, from, fill, words } = plateIn(u);
  const at = (x: number, y: number): P => to([u.at[0] + x * u.k, u.at[1] + y * u.k]);
  for (let i = 0; i < fill.length; i++) {
    const v: P[] = [];
    for (let j = from[i]; j < from[i + 1]; j++) v.push(at(xy[j * 2], xy[j * 2 + 1]));
    const shut = v.length > 3 && Math.hypot(v[0][0] - v[v.length - 1][0], v[0][1] - v[v.length - 1][1]) < 1;
    if (v.length === 2) m.line(v[0], v[1], on('밑도면'));
    else m.poly(shut ? v.slice(0, -1) : v, shut, on('밑도면'));
  }
  // 글줄의 왼쪽 아래를 글의 가운데로 옮긴다
  for (const w of words) if (!w.shx) m.text(w.s, at(w.x + (Math.cos(w.a) * w.w) / 2 + Math.sin(w.a) * w.h * 0.36, w.y + (Math.sin(w.a) * w.w) / 2 - Math.cos(w.a) * w.h * 0.36), w.h * u.k * MM * 0.74, { ...on('밑도면_글자'), style: FONT, turn: (-w.a * 180) / Math.PI });
}
/** 치수가 없는 스케치의 축척. 문이 있으면 문으로 어림한다. */
function guess(field: Field): number {
  const l = field.opens.filter((o) => o.s.o!.k === 'swing').map((o) => 900 / dist(o.a, o.b)).sort((a, b) => a - b);
  return l[l.length >> 1] ?? PLAIN;
}
function dimStyles(file: Dxf, field: Field, scale: number) {
  for (const k of new Set(field.dims.map((d) => d.s.d!.k))) {
    const [name, look] = DIMS[k];
    const { size = 0.6, past = 0, ...rest } = look;
    file.dimStyle(name, { scale, text: TEXT, style: FONT, arrow: '_ArchTick', gap: TEXT * 0.28, above: true, ext: true, off: TEXT * 0.36, over: TEXT * 0.32, ...rest, size: size * TEXT, past: past * TEXT });
  }
}

/** 적은 치수대로 맞춘 도면. to는 mm 자리를 도면의 자리로 옮긴다. */
function fitted(m: Space, blocks: Blocks, field: Field, shapes: readonly Stroke[], fit: Fit, scale: number, to: (p: V) => P) {
  for (const { a, b, known } of wallLines(fit, field)) m.line(to(a), to(b), on(known ? '벽' : '벽_어림'));
  for (const s of shapes) shape(m, s, fit, to);

  for (const o of field.opens) {
    const [a, b] = Object.values(fit.opens.get(o.s.id) ?? { a: fit.carry(o.a), b: fit.carry(o.b) }).map(to);
    const { k, s } = o.s.o!;
    const wide = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]));
    if (wide > 0) m.insert(blocks.open(k, wide), a, { ...on('문창'), sx: 1, sy: k === 'window' ? 1 : s, turn: degrees(a, b) });
  }
  const seats = settle(field.syms, fit);
  for (const [s, f] of seats) blocks.put(m, symStroke(s.y, f), to, '가구');
  const frames = new Map([...seats].map(([s, f]) => [s.id, f]));

  const h = TEXT * scale;
  for (const { s } of field.dims) {
    const e = fit.dims.get(s.id) ?? loose(s, field, fit, frames);
    if (!e) continue;
    const { v, k, o, m: moved, by } = s.d!;
    const [a, b] = [to(e.a), to(e.b)];
    const along: P | undefined = e.along && [e.along[0], -e.along[1]];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1) continue;
    const long = Math.round(along ? (b[0] - a[0]) * along[0] + (b[1] - a[1]) * along[1] : Math.hypot(b[0] - a[0], b[1] - a[1]));
    // 치수선은 글자 크기에 맞춘 줄에 놓고, 손으로 멀리 옮긴 것은 옮긴 만큼 떼어 놓는다
    const off = moved ? Math.sign(o) * Math.max(Math.abs(o) * fit.scale, (Math.min(Math.abs(o), s.n![0].h) / s.n![0].h) * h) : (o / s.n![0].h) * h;
    m.dim(a, b, off, DIMS[k][0], { ...on(by === 'guess' ? '치수_추론' : by === 'exact' ? '치수_정확' : '치수'), along, ...(long !== v && { text: dimText(v) }) });
  }
  for (const { s } of field.rooms) {
    // 면적은 맞춘 도면에서 다시 잰다. 맞춘 도면은 1이 1 mm다.
    const size = s.r!.m && { ...s.r!.m, v: netArea(loopsOf(s.r!.m).map((l) => ({ ...l, p: l.p.map((p) => spotOn(fit, p)) }))) };
    const text = roomText({ ...s.r!, m: size });
    if (!text) continue;
    const at = middle(s);
    const [lo, hi] = around(fit.segs, at, 0);
    // 좁은 방에서는 벽에 닿지 않게 줄인다
    const wide = Math.max(...text.split('\n').map((l) => wideOf(l, 1)));
    const high = ROOM * scale;
    const fits = lo && hi ? (Math.abs(hi.to[0] - lo.to[0]) * 0.9) / wide : high;
    m.text(text, to(fit.carry(at)), Math.round(Math.max(high * 0.5, Math.min(high, fits))), { ...on('글자'), style: FONT });
  }
}
/** 블록을 잰 치수의 두 끝. 앉힌 블록과 맞춘 벽에서 다시 잰다. */
function loose(s: Stroke, field: Field, fit: Fit, frames: ReadonlyMap<string, Frame>): { a: V; b: V; along?: V } | null {
  const t = tieOf(s, field);
  const line = (w: Wall) => { const l = fit.segs.filter((q) => q.w.id === w.id && q.w.i === w.i); return l.length ? { a: l[0].p, b: l[l.length - 1].q } : null; };
  const e = t && retie(t, { sym: (id) => frames.get(id) ?? null, wall: line, free: (p) => spotOn(fit, p) });
  if (e || s.d!.by) return e;
  const o = dimEnds(s);
  return { a: spotOn(fit, o.a), b: spotOn(fit, o.b) };
}
const middle = (s: Stroke): V => { const b = boxOf(s); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };
const degrees = (a: P, b: P) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;

/**
 * 벽마다 선 하나. 문이 놓인 자리에서만 끊고, 창이 놓인 자리는 이어 둔다.
 * 옆방과 겹쳐 그린 벽은 한 번만 넣는다. 겹친 채로 두면 간격띄우기를 할 때 선이 두 개씩 나온다.
 */
export function wallLines(fit: Fit, field: Pick<Field, 'opens'>): { a: V; b: V; known: boolean }[] {
  const doors = field.opens.filter((o) => o.s.o!.k !== 'window');
  const gone = (s: Seg) => { const c: V = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2]; return doors.some((d) => onWall(c, d).d < TOUCH * 1.5 && onWall(s.a, d).d < TOUCH * 1.5 && onWall(s.b, d).d < TOUCH * 1.5); };
  const long: { a: V; b: V; known: boolean }[] = [];
  let last: Seg | null = null;
  for (const s of fit.segs) {
    if (gone(s)) { last = null; continue; }
    const l = long[long.length - 1];
    if (last && last.w === s.w && last.known === s.known && dist(last.q, s.p) < 0.01 && onWall(s.p, { a: l.a, b: s.q }).d < 0.5) l.b = s.q;
    else long.push({ a: s.p, b: s.q, known: s.known });
    last = s;
  }
  const out: typeof long = [];
  for (const l of long.sort((x, y) => +y.known - +x.known || dist(y.a, y.b) - dist(x.a, x.b))) {
    const [u, n] = [unit(l.a, l.b), dist(l.a, l.b)];
    const t = (p: V) => (p[0] - l.a[0]) * u[0] + (p[1] - l.a[1]) * u[1];
    let rest: [number, number][] = [[0, n]];
    for (const o of out) {
      if ([o.a, o.b].some((p) => Math.abs((p[0] - l.a[0]) * u[1] - (p[1] - l.a[1]) * u[0]) > 0.6)) continue;
      const [lo, hi] = [t(o.a), t(o.b)].sort((x, y) => x - y);
      rest = rest.flatMap(([s, e]): [number, number][] => (hi <= s || lo >= e ? [[s, e]] : [[s, lo], [hi, e]]));
    }
    for (const [s, e] of rest) if (e - s > 0.6) out.push({ a: [l.a[0] + u[0] * s, l.a[1] + u[1] * s], b: [l.a[0] + u[0] * e, l.a[1] + u[1] * e], known: l.known });
  }
  return out;
}

/** 펜으로 그려 반듯해진 동그라미와 휜 선. 화살표와 치수선은 설명이므로 원본에만 둔다. */
const isShape = (s: Stroke) => s.t === 'pen' && !s.n && !s.x && !s.o && !s.y && !s.d && (s.g?.k === 'ellipse' || s.g?.k === 'arc' || s.g?.k === 'curve');
/** 둥근 기둥이나 휜 벽처럼 벽이 아닌 반듯한 모양. 치수를 적을 수 없으므로 모두 어림한 것이다. */
function shape(m: Space, s: Stroke, fit: Fit, to: (p: V) => P) {
  const g = s.g!;
  if (g.k === 'ellipse' && Math.abs(g.p[2] / g.p[3] - 1) < 0.12) {
    const c: V = [g.p[0], g.p[1]];
    const [x, y] = spread(fit, c);
    m.circle(to(fit.carry(c)), Math.round(((g.p[2] + g.p[3]) / 2) * Math.sqrt(x * y)), on('벽_어림'));
  } else m.poly(outline(g).map((p) => to(fit.carry(p))), false, on('벽_어림'));
}
/** 그 둘레에서 종이 1이 가로와 세로로 몇 mm인지 */
const spread = (fit: Fit, p: V): V => ([0, 1] as const).map((f) => {
  const [lo, hi] = around(fit.segs, p, f);
  const k = lo && hi && lo.d + hi.d > 1 ? (hi.to[f] - lo.to[f]) / (lo.d + hi.d) : 0;
  return k > 0 ? k : fit.scale;
}) as V;

/* ---------- 블록의 자리와 크기 ---------- */
/** 벽에서 이만큼(쪽 좌표) 가까우면 붙여 놓은 것으로 본다 */
const LEAN = 2.5;
type One = SymAt['s'];
/**
 * 블록을 실제 크기로 바꾸어 맞춘 도면에 앉힌다. 벽에 붙은 것은 벽에 붙이고, 맞붙여 줄지어 놓은 것은 그대로 줄지어 둔다.
 * 실제 크기를 모르거나 손으로 늘린 것은 종이에서 보이던 비율대로 둔다.
 */
export function settle(syms: readonly SymAt[], fit: Fit): Map<One, Frame> {
  const out = new Map<One, Frame>();
  const all = syms.map(({ s }) => {
    const f = frameOf(s);
    const { mm, w, h, free } = s.y;
    const plain = Math.abs(f.w / f.h / (w / h) - 1) < 0.03;
    const [x, y] = scaleOn(fit, f);
    // 기둥이나 계단처럼 마음대로 늘리는 것은, 처음 놓인 크기에서 거의 그대로일 때만 실제 크기로 본다
    const real = !!mm && plain && (!free || Math.abs((f.w * x) / ((mm * w) / SIZE) - 1) + Math.abs((f.h * y) / ((mm * h) / SIZE) - 1) < 0.16);
    return { s, f, real, k: real ? mm! / Math.max(f.w, f.h) : 0 };
  });
  const seen = new Set<One>();
  for (const one of all) {
    if (seen.has(one.s)) continue;
    seen.add(one.s);
    const row = [one];
    if (one.real) for (let i = 0; i < row.length; i++)
      for (const o of all) if (!seen.has(o.s) && o.real && Math.abs(o.k / one.k - 1) < 0.03 && Math.abs(Math.sin(2 * (o.f.a - one.f.a))) < 0.03 && touch(row[i].f, o.f)) {
        seen.add(o.s);
        row.push(o);
      }
    seat(row, fit).forEach((f, i) => out.set(row[i].s, f));
  }
  return out;
}
/** 블록의 가로와 세로 방향으로 종이 1이 몇 mm인지 */
function scaleOn(fit: Fit, f: Frame): V {
  const [x, y] = spread(fit, f.c);
  const c = Math.cos(f.a) ** 2;
  return [x * c + y * (1 - c), y * c + x * (1 - c)];
}
function seat(row: { s: One; f: Frame; real: boolean; k: number }[], fit: Fit): Frame[] {
  const { a } = row[0].f;
  const axis = (t: number): [V, V] => [[Math.cos(t), Math.sin(t)], [-Math.sin(t), Math.cos(t)]];
  const dot = (p: V, q: V) => p[0] * q[0] + p[1] * q[1];
  const X = axis(a);
  const pts = row.flatMap((r) => corners(r.f));
  const [lo, hi] = [Math.min, Math.max].map((g) => X.map((u) => g(...pts.map((p) => dot(p, u)))));
  const half = [0, 1].map((i) => (hi[i] - lo[i]) / 2);
  const back = (x: number, y: number, [u, v]: [V, V]): V => [u[0] * x + v[0] * y, u[1] * x + v[1] * y];
  const m = back((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, X);

  /** 변마다 붙어 있는 벽에서, 맞은 자리가 맞춘 뒤에 어디인지 */
  let turn: number | null = null;
  const touchOn = (i: number, way: 1 | -1): V | null => {
    const n: V = [X[i][0] * way, X[i][1] * way];
    const t = X[1 - i];
    let best: { d: number; s: Seg } | null = null;
    for (const s of fit.segs) {
      const u = unit(s.a, s.b);
      if (Math.abs(dot(u, n)) > 0.05) continue;
      const d = Math.abs(dot([s.a[0] - m[0], s.a[1] - m[1]], n) - half[i]);
      const [p, q] = [dot(s.a, t) - dot(m, t), dot(s.b, t) - dot(m, t)].sort((x, y) => x - y);
      if (d > LEAN + s.w.w / 2 || Math.min(q, half[1 - i]) - Math.max(p, -half[1 - i]) < Math.min(4, half[1 - i])) continue;
      if (d < (best?.d ?? Infinity)) best = { d, s };
    }
    if (!best) return null;
    const { s } = best;
    turn ??= Math.atan2(s.q[1] - s.p[1], s.q[0] - s.p[0]) - Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]);
    const { t: r } = onWall(m, s);
    return [s.p[0] + (s.q[0] - s.p[0]) * r, s.p[1] + (s.q[1] - s.p[1]) * r];
  };
  const on = [0, 1].map((i) => [touchOn(i, -1), touchOn(i, 1)]);
  const Y = axis(a + (turn ?? 0));
  const only = row[0];
  const drawn = scaleOn(fit, only.f);
  const even = only.s.y.free ? drawn : [Math.sqrt(drawn[0] * drawn[1]), Math.sqrt(drawn[0] * drawn[1])];
  const size = [0, 1].map((i) => {
    if (only.real) return half[i] * 2 * only.k;
    const [p, q] = on[i];
    // 두 벽 사이에 꽉 차게 그린 것은 맞춘 뒤에도 꽉 찬다
    return p && q ? Math.abs(dot(q, Y[i]) - dot(p, Y[i])) : Math.max(10, half[i] * 2 * even[i]);
  });
  const c0 = fit.carry(m);
  const c = [0, 1].map((i) => {
    const [p, q] = on[i];
    const [h, now] = [size[i] / 2, dot(c0, Y[i])];
    if (p && q) return (dot(p, Y[i]) + dot(q, Y[i])) / 2;
    if (p) return dot(p, Y[i]) + h;
    if (q) return dot(q, Y[i]) - h;
    // 벽을 넘지 않게 놓았던 것은 커져도 벽을 넘지 않는다
    const f = Math.abs(Y[i][0]) > 0.99 ? 0 : Math.abs(Y[i][1]) > 0.99 ? 1 : null;
    if (f === null) return now;
    const way = Y[i][f] > 0 ? 1 : -1;
    const near = around(fit.segs, m, f);
    if (way < 0) near.reverse();
    const [from, to] = near.map((w) => (w && w.d >= half[i] - 2 ? w.to[f] * way : null));
    const [least, most] = [from === null ? -Infinity : from + h, to === null ? Infinity : to - h];
    return least > most ? (least + most) / 2 : Math.min(most, Math.max(least, now));
  });
  const at = back(c[0], c[1], Y);
  return row.map(({ f }) => {
    const d: V = [f.c[0] - m[0], f.c[1] - m[1]];
    const p = back(dot(d, X[0]) * only.k, dot(d, X[1]) * only.k, Y);
    const [w, h] = only.real ? [f.w * only.k, f.h * only.k] : size;
    return { ...f, c: [at[0] + p[0], at[1] + p[1]], a: f.a + (turn ?? 0), w, h };
  });
}

/* ---------- 현장에서 그린 모양 ---------- */
/** 손글씨를 솎는 정도(쪽 좌표) */
const LOOSE = 0.3;
/** 그린 것을 모두 원본 레이어에 넣는다. k는 종이 1의 길이(mm)이고, 맞지 않는 치수(wrong)는 빨갛게 둔다. */
function drawn(m: Space, blocks: Blocks, ink: InkDoc, field: Field, k: number, to: (p: V) => P, wrong: ReadonlySet<string>) {
  const all = wholeOf(ink);
  const way = (l: number[][]) => l.map(([x, y]) => to([x, y]));
  const doors = field.opens;
  // 형광펜은 글씨 밑에 깔린다
  for (const s of [...all.filter((q) => q.t === 'mark'), ...all.filter((q) => q.t !== 'mark')]) {
    const look: Look = { ...on('원본'), ...(wrong.has(s.id) ? { aci: 1 } : tint(s.c)) };
    if (isSym(s)) blocks.put(m, s, to, '원본', k);
    else if (s.x) {
      const h = s.x.h * k * 0.74;
      if (s.r) m.text(s.x.s, to(middle(s)), h, { ...look, style: FONT });
      else m.text(s.x.s, to([s.p[0], s.p[1]]), h, { ...look, style: FONT, corner: true });
    } else if (isWall(s) && doors.some((d) => !isOpen(s) && outline(s.g!).some((p, i, l) => i && onWall(d.a, { a: l[i - 1], b: p }).d < TOUCH * 2))) {
      // 문이 놓인 벽은 종이에서도 그 자리가 비어 보인다
      outline(s.g!).slice(1).forEach((q, i) => {
        const a = outline(s.g!)[i];
        const [u, n] = [unit(a, q), dist(a, q)];
        const cuts = doors.filter((d) => [d.a, d.b].every((p) => onWall(p, { a, b: q }).d < TOUCH * 2)).map((d) => [d.a, d.b].map((p) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]).sort((x, y) => x - y)).sort((x, y) => x[0] - y[0]);
        let from = 0;
        for (const [x, y] of [...cuts, [n, n]]) {
          if (x - from > 0.5) m.line(to([a[0] + u[0] * from, a[1] + u[1] * from]), to([a[0] + u[0] * x, a[1] + u[1] * x]), look);
          from = Math.max(from, y);
        }
      });
    } else {
      const lines = trails(s);
      for (const l of lines) {
        const v = s.g ? l : pairs(rdp(l.flat(), LOOSE));
        if (v.length === 2) m.line(way(v)[0], way(v)[1], look);
        else m.poly(way(v), false, look, s.t === 'mark' ? s.w * k : 0);
      }
      if (s.d) for (const o of dimParts(s).solids) m.fill(way(o), look);
      for (const l of s.n ?? []) m.text(l.s, to([l.x, l.y]), l.h * k * 0.74, { ...look, style: FONT, turn: (-l.a * 180) / Math.PI });
    }
  }
}
const pairs = (l: number[]) => Array.from({ length: l.length / 2 }, (_, i) => [l[i * 2], l[i * 2 + 1]]);
/** 검정에 가까운 색은 어두운 AutoCAD 화면에서 보이지 않으므로 레이어의 색을 따른다 */
function tint(c: string): Look {
  const n = parseInt(c.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return Math.max(r, g, b) < 110 || Math.max(r, g, b) - Math.min(r, g, b) < 24 ? {} : { rgb: c };
}

/* ---------- 블록 ---------- */
/** 같은 문이나 가구는 블록 하나를 함께 쓴다 */
class Blocks {
  private readonly made = new Map<string, string>();
  constructor(private readonly file: Dxf) {}
  private once(key: string, name: string, draw: (g: Space) => void): string {
    let n = this.made.get(key);
    if (!n) {
      const b = this.file.block(nameOf(name));
      b.space.look = { layer: '0' };
      draw(b.space);
      this.made.set(key, (n = b.name));
    }
    return n;
  }
  /** 문과 창. 원점이 경첩이고 벽은 오른쪽으로, 문은 위로 열린다. */
  open(k: OpenKind, w: number): string {
    const name = `${OPENS[k]}_${w}`;
    return this.once(name, name, (g) => {
      const t = Math.min(k === 'window' ? 60 : 40, w * 0.12);
      if (k === 'window') return void g.poly([[0, -t], [w, -t], [w, t], [0, t]], true);
      if (k === 'swing') g.line([0, 0], [0, w]).arc([0, 0], w, 0, 90);
      if (k === 'double') g.line([0, 0], [0, w / 2]).arc([0, 0], w / 2, 0, 90).line([w, 0], [w, w / 2]).arc([w, 0], w / 2, 90, 180);
      if (k === 'slide') g.poly([[0, 0], [w * 0.54, 0], [w * 0.54, t], [0, t]], true).poly([[w * 0.46, -t], [w, -t], [w, 0], [w * 0.46, 0]], true);
      for (const x of [0, w]) g.line([x, -t], [x, t]);
    });
  }
  /** 놓인 블록. s의 자리는 to로 옮기고, 크기는 k배다. */
  put(m: Space, s: Stroke & { y: Sym }, to: (p: V) => P, layer: LayerName, k = 1) {
    const { y } = s;
    const f = frameOf(s);
    // 글이 든 블록을 뒤집으면 글까지 뒤집히므로, 그런 것은 뒤집은 블록을 따로 만든다
    const mirror = f.flip && !!y.t?.length;
    const unitOf = (y.mm ?? 1000) / SIZE;
    const base: V = y.b && y.o ? y.o : [0, y.h];
    const key = JSON.stringify([y.b ?? y.n, y.mm, y.w, y.h, y.o, y.l, y.f, y.t, mirror]);
    const name = this.once(key, `${y.b ?? y.n}${mirror ? '_뒤집음' : ''}`, (g) => {
      const at = (x: number, z: number): P => [(x - base[0]) * unitOf * (mirror ? -1 : 1), (base[1] - z) * unitOf];
      const way = (l: readonly number[]) => pairs([...l]).map(([x, z]) => at(x, z));
      for (const l of y.f ?? []) g.fill(way(l));
      for (const l of y.l) {
        const v = way(l);
        const shut = v.length > 3 && Math.hypot(v[0][0] - v[v.length - 1][0], v[0][1] - v[v.length - 1][1]) < 1e-6;
        g.poly(shut ? v.slice(0, -1) : v, shut);
      }
      for (const [t, x, z, h, a] of y.t ?? []) g.text(t, at(x, z), h * unitOf * 0.74, { style: FONT, turn: ((mirror ? a : -a) * 180) / Math.PI });
    });
    const round = (n: number) => (Math.abs(n - 1) < 0.002 ? 1 : n);
    const [sx, sy] = [round((f.w * k) / (y.w * unitOf)), round((f.h * k) / (y.h * unitOf))];
    m.insert(name, to(onSheet(s)(base[0], base[1])), { ...on(layer), sx: f.flip && !mirror ? -sx : sx, sy, turn: (-f.a * 180) / Math.PI });
  }
}
