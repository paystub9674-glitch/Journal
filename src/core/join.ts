import type { JSONContent } from '@tiptap/core';
import { nameOf } from './calendar';
import { dayKey } from './dates';
import { docText, uid, type Note, type Todo } from './model';
import { nextDue, repeatLabel } from './reminders';

const pad = (n: number) => String(n).padStart(2, '0');
const blank = (c?: JSONContent) => c?.type === 'paragraph' && !c.content?.length;
const union = (list: (string[] | undefined)[]) => [...new Set(list.flatMap((x) => x ?? []))];

/** 하나로 합칠 수 없는 노트가 있으면 그 까닭 */
export function whyNotJoin(list: Note[]): string | null {
  if (list.length < 2) return '노트를 두 개 이상 골라 주세요';
  if (list.some((n) => n.locked)) return '잠겨진 노트는 병합할 수 없습니다. 먼저 노트 잠금을 풀어 주세요';
  if (list.some((n) => n.diary || n.ledger)) return '일기와 가계부는 병합할 수 없습니다';
  if (list.some((n) => n.alert)) return '프로그램 알림을 모으는 노트는 병합할 수 없습니다';
  return null;
}

/**
 * 노트 여러 개를 차례대로 이어 붙인 새 노트의 값. 제목은 소제목이 되고 첨부, 태그, 키워드, 할 일은 모두 옮긴다.
 * 알림은 하나만 가질 수 있으므로 가장 이른 것을 남기고 나머지는 그날의 할 일로 바꾼다.
 */
export function joinNotes(list: Note[]): { note: Partial<Note>; moved: number } {
  const blocks: JSONContent[] = [];
  list.forEach((n, i) => {
    const body = [...(n.content?.content ?? [])];
    while (blank(body.at(-1))) body.pop();
    while (blank(body[0])) body.shift();
    if (n.title.trim()) blocks.push({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: n.title.trim() }] });
    else if (i) blocks.push({ type: 'horizontalRule' });
    blocks.push(...body, { type: 'paragraph' });
  });
  const content: JSONContent = { type: 'doc', content: blocks };

  const bells = list.filter((n) => nextDue(n) !== null).sort((a, b) => nextDue(a)! - nextDue(b)!);
  const late: Todo[] = bells.slice(1).map((n) => {
    const d = new Date(nextDue(n)!);
    return { id: uid(), date: dayKey(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}`, text: `${nameOf(n)}${n.reminder && n.reminder.repeat !== 'none' ? ` (${repeatLabel(n.reminder)})` : ''}`, done: false };
  });
  const fired = Math.max(0, ...list.map((n) => n.firedAt ?? 0));
  const same = <T,>(f: (n: Note) => T): T | undefined => (list.every((n) => f(n) === f(list[0])) ? f(list[0]) : undefined);
  const web: NonNullable<Note['web']> = {};
  // 같은 주소를 여러 노트에 적었으면 통째로 저장해 둔 쪽을 남긴다
  for (const n of list) for (const [url, w] of Object.entries(n.web ?? {})) if (!web[url] || (!web[url].file && w.file)) web[url] = w;
  const names = list.map(nameOf);
  const auto = union(list.map((n) => n.autoKeywords));
  return {
    moved: late.length,
    note: {
      title: `${names[0]} 외 ${list.length - 1}개`,
      content,
      text: docText(content),
      color: same((n) => n.color) ?? 'default',
      pinned: list.some((n) => n.pinned),
      ...(list.some((n) => n.fav) ? { fav: true } : {}),
      ...(list.every((n) => n.archived) ? { archived: true, archivedAt: Date.now() } : {}),
      folderId: list.find((n) => n.folderId)?.folderId ?? null,
      filedAt: Date.now(),
      tags: union(list.map((n) => n.tags)),
      keywords: union(list.map((n) => n.keywords)),
      ...(auto.length ? { autoKeywords: auto, hiddenKeywords: union(list.map((n) => n.hiddenKeywords)) } : {}),
      attachments: [...new Map(list.flatMap((n) => n.attachments).map((a) => [a.id, a])).values()],
      derived: Object.assign({}, ...list.map((n) => n.derived ?? {})),
      web,
      reminder: bells[0]?.reminder ?? null,
      snoozeAt: bells[0]?.snoozeAt ?? null,
      firedAt: fired || null,
      todos: [...list.flatMap((n) => n.todos ?? []), ...late],
      dates: Object.assign({}, ...list.map((n) => n.dates ?? {})),
      related: union(list.map((n) => n.related)).filter((id) => !list.some((n) => n.id === id))
    }
  };
}
