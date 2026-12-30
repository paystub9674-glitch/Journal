/* 파일마다 이 기기에 있는지, 받는 중인지. 화면은 useWhere로 보고 files.ts와 keep.ts가 적는다 */
import { useSyncExternalStore } from 'react';
import { fileKeys, onFiles } from '../db';

export const have = new Set<string>();
/** 받는 중인 파일과 받은 만큼(%) */
export const getting = new Map<string, number>();
/** 드롭박스에 아직 없던 파일과 그때. 붙인 기기가 Wi-Fi를 기다리고 있을 수 있다 */
export const absent = new Map<string, number>();
/** 이 기기가 Wi-Fi에 연결되면 올리려고 기다리는 파일 */
export let held: ReadonlySet<string> = new Set();
/** 사용자가 지금 올리라고 한 파일 */
export const forced = new Set<string>();

const subs = new Set<() => void>();
const follow = (f: () => void) => (subs.add(f), () => void subs.delete(f));
let soon = false;
/** 여러 파일이 한꺼번에 바뀌어도 화면은 한 번만 다시 그린다 */
export function told() {
  if (soon) return;
  soon = true;
  queueMicrotask(() => { soon = false; subs.forEach((f) => f()); });
}
export function setHeld(ids: Iterable<string>) {
  const next = new Set(ids);
  if (next.size === held.size && [...next].every((id) => held.has(id))) return;
  held = next;
  told();
}

export async function loadHave() {
  const all = await fileKeys();
  have.clear();
  for (const id of all) have.add(id);
  told();
}
onFiles((id, here) => {
  if (here === have.has(id)) return;
  if (here) { have.add(id); absent.delete(id); } else have.delete(id);
  told();
});

/** here: 모두 있음, held: 있지만 아직 올리지 않음, absent: 드롭박스에 아직 없음, none: 받지 않음, 숫자: 받은 만큼(%) */
export type Whereabouts = 'here' | 'held' | 'absent' | 'none' | number;
export function whereIs(ids: readonly string[]): Whereabouts {
  const busy = ids.filter((id) => getting.has(id));
  if (busy.length) return Math.min(...busy.map((id) => getting.get(id)!));
  const lack = ids.filter((id) => !have.has(id));
  if (lack.length) return lack.some((id) => absent.has(id)) ? 'absent' : 'none';
  return ids.some((id) => held.has(id) && !forced.has(id)) ? 'held' : 'here';
}
export const useWhere = (ids: readonly string[]) => useSyncExternalStore(follow, () => whereIs(ids));
/** 받거나 비울 때마다 바뀌는 수. 설정의 저장 공간이 다시 셀 때를 안다 */
export const useCount = () => useSyncExternalStore(follow, () => have.size);
