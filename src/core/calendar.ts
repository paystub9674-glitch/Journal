import { addDays, dateHits, dayKey, dayOf, type DateHit } from './dates';
import type { FeedEvent } from './ics';
import type { Note, Todo } from './model';
import { nextAfter } from './reminders';
import type { Suggestion } from './suggest';

export interface CalItem {
  key: string;
  kind: 'reminder' | 'todo' | 'text' | 'suggest' | 'event' | 'diary';
  date: string;
  time?: string;
  title: string;
  /** 제목 말고 덧붙일 것: 어느 메모에서 왔는지 */
  from?: string;
  /** 구독한 달력의 일정이면 없다 */
  note?: Note;
  event?: FeedEvent;
  /** null: 끝냈다고 표시할 수 없는 것 */
  done: boolean | null;
  todo?: Todo;
  hit?: DateHit;
  suggestion?: Suggestion;
  /** 여러 날에 이어지는 일정에서 며칠째인지 */
  nth?: number;
  /** 알림이면 울리는 시각과 종류. fired: 울렸고 아직 확인하지 않음, snooze: 다시 알림, next: 앞으로 울릴 것 */
  bell?: { at: number; kind: 'fired' | 'snooze' | 'next' };
}

const pad = (n: number) => String(n).padStart(2, '0');
const at = (ms: number) => {
  const d = new Date(ms);
  return { date: dayKey(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
};
export const nameOf = (n: Note) => n.title || (n.locked ? '잠겨진 노트' : n.text.split('\n').find((l) => l.trim())?.trim().slice(0, 80)) || '메모';

export const daysBetween = (a: string, b: string) => Math.round((dayOf(b).getTime() - dayOf(a).getTime()) / 86_400_000);

/** 하루 종일인 구독 일정을 맨 위에, 시각이 없는 할 일은 맨 아래에 둔다 */
const rank = (x: CalItem) => x.time ?? (x.event ? '' : '99');

/** from일 0시부터 to일 끝까지 달력에 올릴 것 */
export function calendarItems(notes: Note[], todos: Suggestion[], from: string, to: string, events: FeedEvent[] = []): CalItem[] {
  const out: CalItem[] = [];
  const [start, end] = [dayOf(from).getTime(), dayOf(to).getTime() + 86_399_999];
  const inside = (d: string) => d >= from && d <= to;
  const byId = new Map(notes.map((n) => [n.id, n]));
  for (const n of notes) {
    if (n.trashed) continue;
    const name = nameOf(n);
    if (n.diary && inside(n.diary)) out.push({ key: `${n.id}:diary`, kind: 'diary', date: n.diary, title: n.locked ? '잠겨진 일기' : n.text.split('\n').find((l) => l.trim())?.trim().slice(0, 80) || '일기', note: n, done: null });
    const bell = (ms: number, kind: 'fired' | 'snooze' | 'next') => ms >= start && ms <= end && out.push({ key: `${n.id}:${kind === 'next' ? `r${ms}` : kind}`, kind: 'reminder', ...at(ms), title: name, note: n, done: null, bell: { at: ms, kind } });
    if (n.firedAt) bell(n.firedAt, 'fired');
    if (n.snoozeAt) bell(n.snoozeAt, 'snooze');
    if (n.reminder) {
      let k = 0;
      for (let t: number | null = n.reminder.at; t !== null && t <= end && k < 400; k++) {
        bell(t, 'next');
        t = nextAfter(n.reminder, t);
      }
    }
    for (const t of n.todos ?? [])
      if (inside(t.date)) out.push({ key: t.id, kind: 'todo', date: t.date, time: t.time, title: t.text || name, from: t.text ? name : undefined, note: n, done: t.done, todo: t });
    for (const h of dateHits(n)) {
      const mark = n.dates?.[h.key];
      // 같은 날 할 일로 올린 메모면 본문의 날짜를 또 보여 주지 않는다
      if (!inside(h.date) || mark === 'hidden' || n.todos?.some((t) => t.date === h.date)) continue;
      out.push({ key: `${n.id}:${h.key}`, kind: 'text', date: h.date, time: h.time, title: h.line, from: n.title && n.title.trim() !== h.line ? n.title : undefined, note: n, done: h.task ? h.task.checked : mark === 'done', hit: h });
    }
  }
  for (const s of todos) {
    const n = byId.get(s.notes[0]);
    if (n && s.date && inside(s.date) && !dateHits(n).some((h) => h.date === s.date))
      out.push({ key: s.id, kind: 'suggest', date: s.date, time: s.time, title: s.text || nameOf(n), from: nameOf(n), note: n, done: null, suggestion: s });
  }
  for (const e of events)
    for (let d = e.date < from ? from : e.date; d <= e.last && d <= to; d = addDays(d, 1))
      out.push({ key: `${e.key}:${d}`, kind: 'event', date: d, time: d === e.date ? e.time : undefined, title: e.title, from: e.feed.name || undefined, event: e, done: null, nth: e.date === e.last ? undefined : daysBetween(e.date, d) });
  return out.sort((a, b) => a.date.localeCompare(b.date) || rank(a).localeCompare(rank(b)) || a.title.localeCompare(b.title, 'ko'));
}
