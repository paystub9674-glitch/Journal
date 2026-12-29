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
