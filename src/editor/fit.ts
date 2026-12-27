import { getSchema, type JSONContent } from '@tiptap/core';
import { docText } from '../core/model';
import { docOf } from '../core/shape';
import { extensions } from './extensions';

/*
 * 편집기는 모르는 서식이 하나라도 있으면 본문 전체를 빈 글로 연다. 거기에 한 글자라도 치면 원래 글을 덮는다.
 * 더 새로운 Journal이 쓴 메모가 그렇다. 글자만 보여 주고 고치지 못하게 한다.
 */
export const EMPTY: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };
let known: { nodes: ReadonlySet<string>; marks: ReadonlySet<string> } | null = null;

export function isOdd(c: JSONContent | null | undefined): boolean {
  if (!c) return false;
  if (!known) {
    const s = getSchema(extensions());
    known = { nodes: new Set(Object.keys(s.nodes)), marks: new Set(Object.keys(s.marks)) };
  }
  const { nodes, marks } = known;
  const odd = (n: JSONContent): boolean => !nodes.has(n.type ?? '') || !!n.marks?.some((m) => !marks.has(m.type)) || !!n.content?.some(odd);
  return odd(c);
}
/** 편집기에 넣을 본문 */
export const shown = (c: JSONContent | null | undefined): JSONContent => (isOdd(c) ? docOf(docText(c!)) : c) ?? EMPTY;
