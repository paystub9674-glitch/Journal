import type { SymItem } from '../sheet/symbols';
import { kvGet, kvUpdate } from './db';

/*
 * 스케치의 블록 서랍. 도면에서 가져온 블록과 직접 그려 담은 블록을 모든 기기가 함께 쓴다.
 * 드롭박스에는 /Journal/symbols.json 하나로 두고, 블록마다 나중에 고친 것을 남긴다.
 * 종이에 놓은 블록에는 모양이 함께 적혀 있어서, 서랍에서 빼거나 고쳐도 이미 그린 것은 바뀌지 않는다.
 */

/** 뺀 블록은 다른 기기에서도 빠지도록 이름표와 뺀 시각만 남긴다. 최근에 쓴 것(USED)도 이 모양이고, in이 있으면 목록에 보인다 */
export interface Dropped { id: string; at: number; gone: true; in?: true }
export type SymSave = SymItem | Dropped;
export interface SymRec {
  list: SymSave[];
  rev: string | null;
  dirty: boolean;
}

export const gone = (s: SymSave): s is Dropped => 'gone' in s;
/** 블록마다 나중 것. 시각이 같으면 어느 기기에서 해도 같은 것을 고른다. */
export function mergeSymbols(a: readonly SymSave[], b: readonly SymSave[]): SymSave[] {
  const out = new Map<string, SymSave>();
  for (const s of [...a, ...b]) {
    const o = out.get(s.id);
    if (!o || s.at > o.at || (s.at === o.at && JSON.stringify(s) > JSON.stringify(o))) out.set(s.id, s);
  }
  return [...out.values()].sort((x, y) => (x.id < y.id ? -1 : 1));
}
const stamp = (l: readonly SymSave[]) => l.map((s) => `${s.id}:${s.at}:${gone(s) ? '' : s.l.length}`).sort().join('\n');
export const sameSymbols = (a: readonly SymSave[], b: readonly SymSave[]) => stamp(a) === stamp(b);

/*
 * 최근에 쓴 블록. 블록마다 마지막에 쓴 때를 같은 파일에 적어 모든 기기가 함께 본다.
 * 뺀 블록과 같은 모양이라 9.3까지의 앱은 모르는 채로 지니고 있다가 그대로 돌려준다.
 */
const USED = 'used:';
/** 목록에 둘 수 */
const NEAR = 12;
/** 최근에 쓴 차례로 블록의 이름표 */
export const recentOf = (list: readonly SymSave[]): string[] =>
  list.filter((s): s is Dropped => gone(s) && !!s.in && s.id.startsWith(USED)).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).slice(0, NEAR).map((s) => s.id.slice(USED.length));

const none = (): SymRec => ({ list: [], rev: null, dirty: false });
const hears = new Set<() => void>();
/** 서랍이 바뀌면 알린다. 돌려받은 함수를 부르면 그만 듣는다. */
export const onSymbols = (f: () => void) => (hears.add(f), () => void hears.delete(f));
export const loadSymbols = async (): Promise<SymRec> => (await kvGet<SymRec>('symbols')) ?? none();
export async function updateSymbols(fn: (r: SymRec) => SymRec): Promise<SymRec> {
  const r = await kvUpdate<SymRec>('symbols', none(), fn);
  for (const f of hears) f();
  return r;
}
/** 담거나 고친다. 시각은 여기서 적는다. */
export const putSymbols = (items: readonly SymItem[], at = Date.now()) =>
  updateSymbols((r) => {
    // 시계가 늦은 기기에서 고쳐도 고친 것이 이긴다
    const had = new Map(r.list.map((s) => [s.id, s.at]));
    return { ...r, list: mergeSymbols(r.list, items.map((s) => ({ ...s, at: Math.max(at, (had.get(s.id) ?? 0) + 1) }))), dirty: true };
  });
const mark = (ids: readonly string[], at: number, more?: { in: true }) =>
  updateSymbols((r) => {
    const had = new Map(r.list.map((s) => [s.id, s.at]));
    return { ...r, list: mergeSymbols(r.list, ids.map((id): Dropped => ({ id, at: Math.max(at, (had.get(id) ?? 0) + 1), gone: true, ...more }))), dirty: true };
  });
export const dropSymbols = (ids: readonly string[], at = Date.now()) => mark(ids, at);
/** 블록을 도면에 놓았다. 같은 것을 이어서 놓는 동안에는 다시 적지 않는다 */
export async function markUsed(id: string, at = Date.now()) {
  if (recentOf((await loadSymbols()).list)[0] !== id) await mark([USED + id], at, { in: true });
}
/** 최근에 쓴 것에서만 뺀다 */
export const unmarkUsed = (id: string, at = Date.now()) => mark([USED + id], at);
/** 9.3까지 이 기기에만 따로 적어 둔 최근에 쓴 것을 옮긴다. 언제 썼는지는 모르므로 어느 기기에서든 그 뒤에 쓴 것보다 뒤에 놓는다. */
export const adoptUsed = (ids: readonly string[]) =>
  updateSymbols((r) => {
    const had = new Set(r.list.map((s) => s.id));
    const more = ids.flatMap((id, i): Dropped[] => (had.has(USED + id) ? [] : [{ id: USED + id, at: ids.length - i, gone: true, in: true }]));
    return more.length ? { ...r, list: mergeSymbols(r.list, more), dirty: true } : r;
  });
