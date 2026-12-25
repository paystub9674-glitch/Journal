import { dayKey, dayOf } from './dates';
import type { Note, Reminder } from './model';

/** 시각을 정하지 않은 날의 리마인더는 08시에 울린다 */
const MORNING = 8;

/** 그날 08시, 또는 적힌 시각. 오늘인데 08시가 지났으면 다음 정각이다. 이미 지난 때면 null */
export function morningOf(date: string, time?: string, now = Date.now()): number | null {
  const [h, m] = time ? time.split(':').map(Number) : [MORNING, 0];
  const at = dayOf(date).setHours(h, m, 0, 0);
  if (at > now) return at;
  return !time && date === dayKey(new Date(now)) ? new Date(now).setMinutes(60, 0, 0) : null;
}
const p2 = (n: number) => String(n).padStart(2, '0');
/** 2026년 12월 25일 13시 00분 */
export function longWhen(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}년 ${p2(d.getMonth() + 1)}월 ${p2(d.getDate())}일 ${p2(d.getHours())}시 ${p2(d.getMinutes())}분`;
}
export const onceAt = (at: number): Reminder => ({ start: at, at, repeat: 'none' });

/**
 * 7.2까지 있던 할 일 날짜를 리마인더로 바꾼다. 앞으로 올 것 가운데 가장 이른 것 하나만 걸고, 이미 걸어 둔 리마인더가 있으면 그것을 둔다.
 * 지난 것과 끝낸 것은 없앤다. 바꿀 것이 없으면 null
 */
export function fromTodos(n: Note, now = Date.now()): Note | null {
  if (!n.todos?.length) return null;
  const { todos, ...rest } = n;
  const at = Math.min(...todos.filter((t) => !t.done).map((t) => morningOf(t.date, t.time, now) ?? Infinity));
  return at === Infinity || n.reminder || n.snoozeAt || n.firedAt ? rest : { ...rest, reminder: onceAt(at) };
}
