import type { SymItem } from '../sheet/symbols';
import { kvGet, kvUpdate } from './db';

/*
 * 스케치의 기호 서랍. 도면에서 가져온 블록과 직접 그려 담은 기호를 모든 기기가 함께 쓴다.
 * 드롭박스에는 /Journal/symbols.json 하나로 두고, 기호마다 나중에 고친 것을 남긴다.
 * 종이에 놓은 기호에는 모양이 함께 적혀 있어서, 서랍에서 빼거나 고쳐도 이미 그린 것은 바뀌지 않는다.
 */

/** 뺀 기호는 다른 기기에서도 빠지도록 이름표와 뺀 시각만 남긴다 */
export interface Dropped { id: string; at: number; gone: true }
export type SymSave = SymItem | Dropped;
export interface SymRec {
  list: SymSave[];
  rev: string | null;
  dirty: boolean;
}

export const gone = (s: SymSave): s is Dropped => 'gone' in s;
/** 기호마다 나중 것. 시각이 같으면 어느 기기에서 해도 같은 것을 고른다. */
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
export const dropSymbols = (ids: readonly string[], at = Date.now()) =>
  updateSymbols((r) => {
    const had = new Map(r.list.map((s) => [s.id, s.at]));
    return { ...r, list: mergeSymbols(r.list, ids.map((id): Dropped => ({ id, at: Math.max(at, (had.get(id) ?? 0) + 1), gone: true }))), dirty: true };
  });
