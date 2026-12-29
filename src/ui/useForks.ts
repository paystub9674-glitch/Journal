/* 아직 고르지 않은 겹친 글 */
import { forksOf, type Fork } from '../core/forks';
import type { Note } from '../core/model';
import { useNotes, useStore } from '../core/store';

/** 여러 화면이 함께 쓰므로 메모가 그대로면 다시 찾지 않는다 */
let last: { of: readonly Note[]; forks: Fork[] } = { of: [], forks: [] };
const found = (notes: readonly Note[]) => (last.of === notes ? last : (last = { of: notes, forks: forksOf(notes) })).forks;
const NONE: Fork[] = [];
/** 1차 로그인한 화면에서는 다루지 않는다 */
export function useForks(): Fork[] {
  const notes = useNotes();
  return useStore((s) => !!s.safe.room) ? NONE : found(notes);
}
/** 이 메모나 이 메모의 원래 글과 겹친 것 */
export function useForkOf(id: string): Fork | undefined {
  return useForks().find((f) => f.note.id === id || f.copy.id === id);
}
