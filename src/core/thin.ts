import type { Derived, Later, Note, WebPage } from './model';

/*
 * 덜 받은 메모. 새 기기는 글과 서식부터 받고, 첨부에서 읽은 글자와 미리보기 그림은 나중에 받는다.
 * 빠진 것이 있는 항목에는 later를 적어 둔다. 그대로 드롭박스에 올리면 빠진 것이 사라지므로, 올리거나 베끼기 전에 반드시 채운다.
 */
const parts = (n: Note): (Derived | WebPage)[] => [...Object.values(n.derived ?? {}), ...Object.values(n.web ?? {})];
/** 아직 받지 않은 것이 있다 */
export const isThin = (n: Note) => parts(n).some((x) => x.later);
/** 첨부에서 읽은 글자까지 빠져 있다 */
export const isUnread = (n: Note) => parts(n).some((x) => x.later === 'text');

const each = <T>(o: Record<string, T> | undefined, fn: (x: T, k: string) => T) => o && Object.fromEntries(Object.entries(o).map(([k, x]) => [k, fn(x, k)]));
const both = (n: Note, derived: (d: Derived, id: string) => Derived, web: (w: WebPage, url: string) => WebPage): Note => ({
  ...n,
  ...(n.derived ? { derived: each(n.derived, derived) } : {}),
  ...(n.web ? { web: each(n.web, web) } : {})
});

/** 글과 서식만 남긴다. 덜 받은 메모를 넣어도 된다. */
export const slim = (n: Note): Note =>
  both(
    n,
    ({ thumb, small, text, inkText, inkLines, later, ...d }) => ({
      ...d,
      // 빈 글자는 '만들어 봤지만 없음'이라 그대로 둔다
      ...(thumb === '' ? { thumb } : {}),
      ...(small === '' ? { small } : {}),
      ...(text === '' ? { text } : {}),
      ...(inkText === '' ? { inkText } : {}),
      ...(text || inkText || later === 'text' ? { later: 'text' as const } : thumb || small || inkLines || later ? { later: 'thumb' as const } : {})
    }),
    ({ thumb, text, later, ...w }) => ({ ...w, ...(text || later === 'text' ? { later: 'text' as const } : thumb || later ? { later: 'thumb' as const } : {}) })
  );

type ReadOf<T> = Record<string, Pick<T, Extract<keyof T, 'text' | 'inkText' | 'later'>>>;
/** 메모 하나의 첨부와 웹페이지에서 읽은 글자 */
export interface Words {
  id: string;
  rev: string;
  derived?: ReadOf<Derived>;
  web?: ReadOf<WebPage>;
}
/** slim이 뺀 글자. 뺀 글자가 없으면 null */
export function wordsOf(n: Note, rev: string): Words | null {
  const w: Words = { id: n.id, rev };
  for (const [id, { thumb, small, text, inkText, inkLines, later }] of Object.entries(n.derived ?? {}))
    if (text || inkText) (w.derived ??= {})[id] = { ...(text ? { text } : {}), ...(inkText ? { inkText } : {}), ...(thumb || small || inkLines || later ? { later: 'thumb' } : {}) };
  for (const [url, { thumb, text, later }] of Object.entries(n.web ?? {})) if (text) (w.web ??= {})[url] = { text, ...(thumb || later ? { later: 'thumb' } : {}) };
  return w.derived || w.web ? w : null;
}

/** 빠진 것만 채운다. 그 사이 이 기기에서 바꾼 것은 그대로 둔다. */
function patch<T extends { later?: Later }>(mine: T, theirs: Partial<T> | undefined): T {
  if (!mine.later) return mine;
  const { later: _, ...m } = mine;
  return { ...theirs, ...m } as T;
}
/** 읽은 글자를 넣는다 */
export const addWords = (n: Note, w: Words): Note => {
  const add = <T extends { later?: Later }>(x: T, more: Partial<T> | undefined): T => (x.later === 'text' && more ? { ...patch(x, more), ...(more.later ? { later: more.later } : {}) } : x);
  return both(n, (d, id) => add(d, w.derived?.[id]), (p, url) => add(p, w.web?.[url]));
};
/** 드롭박스에 있는 온전한 메모로 채운다. 거기에도 없으면(null) 빠진 채로 두고 표시만 지운다. 그러면 미리보기를 다시 만든다. */
export const fill = (n: Note, full: Note | null): Note => (isThin(n) ? both(n, (d, id) => patch(d, full?.derived?.[id]), (w, url) => patch(w, full?.web?.[url])) : n);
