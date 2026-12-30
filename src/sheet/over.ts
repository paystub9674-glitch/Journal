import { dimEnds, redim } from './dims';
import { boxOf, inkCount, paintInk, place, wholeOf, type InkDoc, type Stroke } from './ink';
import { MM, printLook, type Look } from './look';
import { roomStroke } from './rooms';
import { niceOf, PT_MM } from './scale';
import type { PageSource } from './source';
import { frameOf, isSym, resit } from './symbols';
import { dist } from './walls';

/*
 * PDF 한 쪽 위에 실제 크기로 그리는 판. 스케치의 제도와 같은 종이이고, 왼쪽 위가 쪽의 왼쪽 위다.
 * 종이 1은 10 mm이므로 쪽의 축척을 알아야 만들 수 있다. 쪽마다 따로 두고, 그린 것은 PDF가 아니라 필기 파일에 적는다.
 */
export interface On { src: PageSource; page: number; /** 필기까지 든 문서 */ ink: InkDoc }

/** @param mm 쪽의 1pt가 실제로 몇 mm인지 */
export const newPlan = (w: number, h: number, mm: number): InkDoc => ({ v: 1, pages: {}, size: [(w * mm) / MM, (h * mm) / MM], n: 1, bg: 'blank', mode: 'plan', per: mm / PT_MM });
/** 그 판을 그릴 때의 축척. w는 쪽의 폭(pt) */
export const mmOf = (plan: InkDoc, w: number) => (plan.size![0] * MM) / w;
/** 쪽의 좌표로 옮길 때 곱할 값 */
export const toPt = (plan: InkDoc, w: number) => w / plan.size![0];
/** 그 쪽에 제도로 그린 것이 있으면 그 판 */
export const planOn = (d: InkDoc, page: number): InkDoc | null => { const p = d.plans?.[page]; return p && inkCount(p) ? p : null; };
/** 필기든 제도든 처음 쓴 쪽 */
export const firstOn = (d: InkDoc, has: (page: number) => boolean): number | undefined =>
  [...Object.keys(d.pages).filter((k) => d.pages[+k].length), ...Object.keys(d.plans ?? {}).filter((k) => planOn(d, +k))].map(Number).filter(has).sort((a, b) => a - b)[0];
/** 인쇄하면 글자가 2.5 mm가 되는 모습 */
export const planLook = (plan: InkDoc): Look => printLook(plan.per!, 'light');

/** 그려 둔 판을 쪽 위에 그린다. g는 쪽의 좌표로 맞춰져 있어야 한다. @param unit 화면의 1px이 몇 pt인지 */
export function paintPlan(g: CanvasRenderingContext2D, plan: InkDoc, w: number, unit: number) {
  const f = toPt(plan, w);
  g.save();
  g.scale(f, f);
  paintInk(g, wholeOf(plan), undefined, { look: { px: unit / f, tone: 'light' } });
  g.restore();
}

/** 계산한 축척을 그대로 쓰되, 흔한 축척과 0.1% 안에서 같으면 재는 오차로 보고 그 축척으로 한다 */
export function tidyScale(mm: number): number {
  const n = niceOf(mm);
  return n && Math.abs(mm / (n * PT_MM) - 1) < 0.001 ? n * PT_MM : mm;
}
export const perText = (mm: number): string => {
  const n = mm / PT_MM;
  const near = Math.round(n);
  return `1/${(Math.abs(n - near) < 0.05 ? near : +n.toFixed(1)).toLocaleString('ko-KR')}`;
};

/**
 * 축척을 고치면 그린 것이 PDF의 같은 자리에 남도록 좌표를 옮긴다.
 * 블록은 실제 크기를 지키고, 그림에서 재어 적은 치수는 다시 셈한다. 손으로 적은 치수는 그대로 둔다.
 */
export function rescale(plan: InkDoc, w: number, h: number, mm: number): InkDoc {
  const f = mm / mmOf(plan, w);
  if (Math.abs(f - 1) < 1e-9) return plan;
  const move = (s: Stroke): Stroke => {
    if (isSym(s)) { const at = frameOf(s); return s.y.mm ? resit(s, { ...at, c: [at.c[0] * f, at.c[1] * f] }) : { ...place(s, f, 0, 0) }; }
    if (s.r) { const b = boxOf(s); return roomStroke([((b[0] + b[2]) / 2) * f, ((b[1] + b[3]) / 2) * f], { ...s.r, ...(s.r.m && { m: { ...s.r.m, v: s.r.m.v * f * f } }) }, { id: s.id, c: s.c, w: s.w, at: s.at, x: s.x }); }
    const to = place(s, f, 0, 0);
    if (to.d) { const { a, b } = dimEnds(to); return to.d.by ? redim(to, { v: Math.round(dist(a, b) * MM) }) : to; }
    // 반듯한 선은 배율과 상관없이 늘 같은 굵기로 보인다
    return s.g && s.t === 'pen' ? { ...to, w: s.w } : to;
  };
  const pages = Object.fromEntries(Object.entries(plan.pages).map(([k, l]) => [k, l.map(move)]));
  return Object.assign(plan, { pages, size: newPlan(w, h, mm).size, per: mm / PT_MM, ...(plan.under && { under: { ...plan.under, k: mm / MM } }) });
}

/** 저장할 모습. 켜 둔 동안만 쓰는 밑 도면과, 아무것도 그리지 않은 판은 뺀다. */
export function bare(d: InkDoc): InkDoc {
  if (!d.plans) return d;
  const { plans, ...rest } = d;
  const keep = Object.entries(plans).flatMap(([k, { under: _, ...p }]) => (inkCount(p) ? [[k, p] as const] : []));
  return keep.length ? { ...rest, plans: Object.fromEntries(keep) } : rest;
}

/** 글자까지 같은지. 획은 숫자가 많아 글로 바꾸어 견주지 않는다. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a, b] as Record<string, unknown>[];
  const k = Object.keys(x).filter((n) => x[n] !== undefined);
  return k.length === Object.keys(y).filter((n) => y[n] !== undefined).length && k.every((n) => same(x[n], y[n]));
}
/** 나중에 견줄 지금의 모습. 획과 목록은 고칠 때 새로 만들므로 겉만 베낀다. */
export const snap = (d: InkDoc): InkDoc => ({
  ...d, pages: { ...d.pages }, ...(d.scale && { scale: { ...d.scale } }),
  ...(d.plans && { plans: Object.fromEntries(Object.entries(d.plans).map(([k, p]) => [k, { ...p, pages: { ...p.pages } }])) })
});

type Pages = Record<number, Stroke[]>;
/** 한 쪽에서 갈라진 뒤에 내가 더하고 고치고 지운 것을 다른 쪽의 것에 옮긴다 */
function blend(was: readonly Stroke[] = [], mine: readonly Stroke[] = [], theirs: readonly Stroke[] = []): Stroke[] {
  const [old, own, other] = [was, mine, theirs].map((l) => new Map(l.map((s) => [s.id, s])));
  const out = theirs.flatMap((t) => {
    const [w, m] = [old.get(t.id), own.get(t.id)];
    // 그려 둔 그림을 다시 쓰도록, 같은 획이면 내 것을 그대로 둔다
    if (m) return [same(m, t) || (w && !same(w, m)) ? m : t];
    // 내가 지웠다. 그 사이 다른 쪽이 고친 것이면 남긴다
    return w && same(w, t) ? [] : [t];
  });
  for (const m of mine) {
    if (other.has(m.id)) continue;
    const w = old.get(m.id);
    if (!w || !same(w, m)) out.push(m);
  }
  return out;
}
const blendAll = (was: Pages = {}, mine: Pages = {}, theirs: Pages = {}): Pages => Object.fromEntries(
  [...new Set([mine, theirs].flatMap(Object.keys))].flatMap((k) => { const l = blend(was[+k], mine[+k], theirs[+k]); return l.length ? [[k, l]] : []; }));

/** 축척이 다른 판의 획을 그 크기의 판으로 옮긴 것 */
const fitted = (p: InkDoc | undefined, to: InkDoc): Pages | undefined => {
  if (!p) return undefined;
  const [[w, h], [W]] = [p.size!, to.size!];
  return Math.abs(W / w - 1) < 1e-9 ? p.pages : rescale({ ...p }, w, h, (W / w) * MM).pages;
};
const LOOKS = ['frame', 'size', 'bg', 'mode', 'under', 'per'] as const;
/**
 * 같은 필기를 두 곳에서 고친 것을 합친다. 한쪽에서 지운 획은 되살아나지 않는다.
 * @param was 둘이 갈라지기 전의 모습
 */
export function meld(was: InkDoc, mine: InkDoc, theirs: InkDoc): InkDoc {
  /** 내가 바꾼 것인지. 처음부터 없던 것을 열면서 채워 넣은 것이면 다른 쪽의 것을 따른다 */
  const ours = (w: unknown, m: unknown, t: unknown) => !same(w, m) && (w !== undefined || t === undefined);
  const out: InkDoc = { ...theirs, pages: blendAll(was.pages, mine.pages, theirs.pages) };
  for (const k of LOOKS) {
    const to = ours(was[k], mine[k], theirs[k]) ? mine[k] : theirs[k];
    if (to === undefined) delete out[k];
    else Object.assign(out, { [k]: same(to, mine[k]) ? mine[k] : to });
  }
  if (mine.n || theirs.n) out.n = Math.max(mine.n ?? 1, theirs.n ?? 1);
  const scales = [...new Set([mine, theirs].flatMap((d) => Object.keys(d.scale ?? {})))].map((k) => [k, ours(was.scale?.[+k], mine.scale?.[+k], theirs.scale?.[+k]) ? mine.scale?.[+k] : theirs.scale?.[+k]] as const).filter(([, v]) => v !== undefined);
  if (scales.length) out.scale = Object.fromEntries(scales) as Record<number, number>;
  const plans = [...new Set([mine, theirs].flatMap((d) => Object.keys(d.plans ?? {})))].map((k) => {
    const [w, m, t] = [was, mine, theirs].map((d) => d.plans?.[+k]);
    // 축척을 내가 새로 맞췄으면 내 판의 크기에, 아니면 다른 쪽 판의 크기에 맞춘다
    const to = m && (!t || out.scale?.[+k] === mine.scale?.[+k]) ? m : t!;
    const { under: _, ...rest } = to;
    return [k, { ...rest, pages: blendAll(fitted(w, to), fitted(m, to), fitted(t, to)), ...(m?.under && m === to && { under: m.under }) }] as const;
  });
  if (plans.length) out.plans = Object.fromEntries(plans); else delete out.plans;
  return out;
}
/** 저장하면 같은 필기인지 */
export const alike = (a: InkDoc, b: InkDoc) => { const [x, y] = [a, b].map((d) => { const { n: _, ...rest } = bare(d); return rest; }); return same(x, y); };
/** d를 그 자리에서 to의 모습으로 바꾼다. 판이 붙들고 있는 것이라 새로 만들지 않는다. */
export function become(d: InkDoc, to: InkDoc): InkDoc {
  const had = d.plans;
  for (const k of Object.keys(d) as (keyof InkDoc)[]) if (!(k in to)) delete d[k];
  Object.assign(d, to);
  if (had && to.plans) d.plans = Object.fromEntries(Object.entries(to.plans).map(([k, p]) => [k, had[+k] ? become(had[+k], p) : p]));
  return d;
}

const both = (a: readonly Stroke[] = [], b: readonly Stroke[] = []) => { const have = new Set(a.map((s) => s.id)); return [...a, ...b.filter((s) => !have.has(s.id))]; };
/** 다른 기기에서 필기가 바뀐 사이 저장되지 않은 획(draft)이 남아 있으면 버리지 않고 합친다 */
export function joinInk(cur: InkDoc, draft: InkDoc): InkDoc {
  const pages = { ...cur.pages };
  for (const [k, l] of Object.entries(draft.pages)) pages[+k] = both(pages[+k], l);
  const plans = { ...cur.plans };
  for (const [k, p] of Object.entries(draft.plans ?? {})) {
    const own = plans[+k];
    // 그 사이 축척이 달라졌으면 지금의 축척으로 맞춰 합친다
    const [w, h] = p.size!;
    plans[+k] = own ? { ...own, pages: { 0: both(own.pages[0], rescale({ ...p }, w, h, (own.size![0] / w) * MM).pages[0]) } } : p;
  }
  return { ...draft, ...cur, pages, ...(Object.keys(plans).length && { plans }) };
}
