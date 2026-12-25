import { addDays, dayKey, dayOf } from './dates';
import type { FeedEvent } from './ics';
import type { Note } from './model';
import { nextAfter } from './reminders';

export interface CalItem {
  key: string;
  kind: 'reminder' | 'event' | 'diary';
  date: string;
  time?: string;
  title: string;
  /** 어느 캘린더의 것인지 */
  from?: string;
  /** 구독한 달력의 일정이면 없다 */
  note?: Note;
  event?: FeedEvent;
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
export const nameOf = (n: Note) => n.title || (n.locked ? '잠겨진 메모' : n.text.split('\n').find((l) => l.trim())?.trim().slice(0, 80)) || '메모';

export const daysBetween = (a: string, b: string) => Math.round((dayOf(b).getTime() - dayOf(a).getTime()) / 86_400_000);

/** 하루 종일인 일정을 맨 위에, 일기는 맨 아래에 둔다 */
const rank = (x: CalItem) => x.time ?? (x.event ? '' : '99');

/** from일 0시부터 to일 끝까지 달력에 올릴 것. 메모는 리마인더를 건 것만 나온다. 본문에 날짜가 적혀 있는 것만으로는 올리지 않는다. */
export function calendarItems(notes: Note[], from: string, to: string, events: FeedEvent[] = []): CalItem[] {
  const out: CalItem[] = [];
  const [start, end] = [dayOf(from).getTime(), dayOf(to).getTime() + 86_399_999];
  const inside = (d: string) => d >= from && d <= to;
  for (const n of notes) {
    if (n.trashed) continue;
    const name = nameOf(n);
    if (n.diary && inside(n.diary)) out.push({ key: `${n.id}:diary`, kind: 'diary', date: n.diary, title: n.locked ? '잠겨진 일기' : n.text.split('\n').find((l) => l.trim())?.trim().slice(0, 80) || '일기', note: n });
    const bell = (ms: number, kind: 'fired' | 'snooze' | 'next') => ms >= start && ms <= end && out.push({ key: `${n.id}:${kind === 'next' ? `r${ms}` : kind}`, kind: 'reminder', ...at(ms), title: name, note: n, bell: { at: ms, kind } });
    if (n.firedAt) bell(n.firedAt, 'fired');
    if (n.snoozeAt) bell(n.snoozeAt, 'snooze');
    if (n.reminder) {
      let k = 0;
      for (let t: number | null = n.reminder.at; t !== null && t <= end && k < 400; k++) {
        bell(t, 'next');
        t = nextAfter(n.reminder, t);
      }
    }
  }
  for (const e of events)
    for (let d = e.date < from ? from : e.date; d <= e.last && d <= to; d = addDays(d, 1))
      out.push({ key: `${e.key}:${d}`, kind: 'event', date: d, time: d === e.date ? e.time : undefined, title: e.title, from: e.feed.name || undefined, event: e, nth: e.date === e.last ? undefined : daysBetween(e.date, d) });
  return out.sort((a, b) => a.date.localeCompare(b.date) || rank(a).localeCompare(rank(b)) || a.title.localeCompare(b.title, 'ko'));
}
