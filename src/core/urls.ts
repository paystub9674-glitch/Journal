import type { JSONContent } from '@tiptap/core';
import { noteAt } from './address';
import type { Note } from './model';

const URL_RE = /https?:\/\/[^\s<>"'`{}|\\^]+/gi;

/** 문장 부호까지 주소로 읽지 않는다. 괄호는 짝이 맞을 때만 주소에 넣는다. */
function trim(u: string): string {
  for (;;) {
    const last = u.at(-1)!;
    if (/[.,;:!?…。，、·~*]/.test(last)) u = u.slice(0, -1);
    else if (last === ')' && u.split(')').length > u.split('(').length) u = u.slice(0, -1);
    else if (last === ']' && u.split(']').length > u.split('[').length) u = u.slice(0, -1);
    else return u;
  }
}

/** 가져올 수 있는 주소인지. 이름이 다 적히지 않은 주소는 뺀다. */
export function cleanUrl(s: string): string | null {
  try {
    const u = new URL(trim(s));
    if (!/^https?:$/.test(u.protocol) || !/\.[a-z가-힣0-9-]{2,}$/i.test(decodeURIComponent(u.hostname)) || u.username) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** 글에 적힌 주소와 그 자리 */
export const urlsAt = (text: string): { from: number; to: number; raw: string }[] =>
  [...text.matchAll(URL_RE)].map((m) => ({ from: m.index, to: m.index + trim(m[0]).length, raw: trim(m[0]) }));

/** 본문과 링크에 있는 주소를 나온 차례대로. 글이 바뀌지 않으면 다시 훑지 않는다. 프로그램이 보낸 알림의 주소는 가져올 것이 아니다. */
const memo = new WeakMap<JSONContent, { urls: string[]; notes: string[] }>();
export const urlsOf = (n: Note): string[] => (n.locked || n.alert ? [] : urlsIn(n.content));
export const urlsIn = (content: JSONContent | null): string[] => linksOf(content).urls;
/** 본문에 주소로 적힌 다른 메모 */
export const notesIn = (n: Note): string[] => linksOf(n.content).notes.filter((id) => id !== n.id);
function linksOf(content: JSONContent | null | undefined): { urls: string[]; notes: string[] } {
  if (!content) return { urls: [], notes: [] };
  const had = memo.get(content);
  if (had) return had;
  const out = new Set<string>();
  const notes = new Set<string>();
  const add = (s: string) => {
    const id = noteAt(trim(s));
    if (id) return void notes.add(id);
    const u = cleanUrl(s);
    if (u) out.add(u);
  };
  const walk = (x: JSONContent) => {
    for (const m of x.marks ?? []) if (m.type === 'link' && typeof m.attrs?.href === 'string') add(m.attrs.href);
    if (x.type === 'text' && !x.marks?.some((m) => m.type === 'link')) for (const m of (x.text ?? '').matchAll(URL_RE)) add(m[0]);
    x.content?.forEach(walk);
  };
  walk(content);
  const list = { urls: [...out].slice(0, 30), notes: [...notes].slice(0, 30) };
  memo.set(content, list);
  return list;
}

/** 본문이 주소뿐인 메모. 제목은 있어도 된다. */
export function isUrlOnly(n: Note): boolean {
  if (n.locked || n.attachments.length || !urlsOf(n).length) return false;
  return n.text.split(/\s+/).filter(Boolean).every((w) => !!cleanUrl(/^https?:/i.test(w) ? w : `https://${w}`));
}
