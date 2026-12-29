/* Ctrl+X, C, V로 옮기거나 복사하는 메모. 붙여 넣기 전까지 메모는 제자리에 있다. */
import { useSyncExternalStore } from 'react';
import { josa } from '../core/josa';
import { nameOf } from '../core/calendar';
import { duplicate, getState, isAway, moveToFolder, setTrashed, toast } from '../core/store';

export interface Clip { ids: string[]; cut: boolean }
let clip: Clip | null = null;
const subs = new Set<() => void>();
const put = (c: Clip | null) => { clip = c; subs.forEach((f) => f()); };
export const useClip = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => clip);
/** 붙여 넣을 메모가 있는지 */
export const holding = () => !!clip;
/** 잘라 둔 메모가 있는지 */
export const cutting = () => !!clip?.cut;
export const dropClip = () => put(null);

export function hold(ids: string[], cut: boolean) {
  if (!ids.length) return;
  put({ ids, cut });
  const n = getState().notes.find((x) => x.id === ids[0]);
  const what = ids.length > 1 ? `메모 ${ids.length}개를` : n ? `‘${nameOf(n)}’${josa(nameOf(n), '을')}` : '메모를';
  toast(`${what} ${cut ? '잘라 두었습니다. 옮길' : '복사했습니다. 넣을'} 폴더에서 Ctrl+V를 누르세요`);
}

/** @param to 폴더. null이면 Inbox */
export async function pasteNotes(to: string | null) {
  const c = clip;
  if (!c) return toast('먼저 메모를 고르고 Ctrl+C나 Ctrl+X를 눌러 주세요');
  const live = c.ids.flatMap((id) => getState().notes.find((n) => n.id === id && !n.trashed) ?? []);
  if (!live.length) { put(null); return toast('복사해 둔 메모가 그새 지워졌습니다'); }
  if (c.cut) {
    put(null);
    const ids = live.filter((n) => (to ? n.folderId !== to || !isAway(n) : isAway(n) || n.folderId)).map((n) => n.id);
    return ids.length ? moveToFolder(ids, to) : toast('이미 이 폴더에 있습니다');
  }
  const made: string[] = [];
  let bad = '';
  for (const n of live)
    // 다른 폴더에 넣을 때는 이름을 그대로 둔다
    await duplicate(n.id, { folderId: to, ...(n.folderId === to ? {} : { title: n.title }) }).then((id) => void made.push(id), (e: Error) => { bad ||= e.message; });
  if (!made.length) return toast(bad || '붙여 넣지 못했습니다');
  toast(`메모 ${made.length}개를 붙여 넣었습니다${bad ? `. ${live.length - made.length}개는 넣지 못했습니다(${bad})` : ''}`, { label: '되돌리기', run: () => void setTrashed(made, true, undefined, true) });
}
