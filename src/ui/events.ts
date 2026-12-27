import { addDays } from '../core/dates';
import type { EventEdit, EventFields, FeedEvent } from '../core/ics';
import { josa } from '../core/josa';
import { canEdit } from '../core/phonecal';
import { changeEvent, getState, moveTies, toast } from '../core/store';
import { live } from '../web/feeds';

const DAY = 86_400_000;
export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const NONE = '(제목 없음)';

/** 며칠 옮긴 일정. 시각과 길이는 그대로다. */
export function moved(e: FeedEvent, days: number): EventFields {
  const shift = (ms: number) => {
    if (!e.time) return ms + days * DAY;
    const d = new Date(ms);
    d.setDate(d.getDate() + days);
    return d.getTime();
  };
  const start = shift(e.start);
  return { title: e.title === NONE ? '' : e.title, where: e.where ?? '', allDay: !e.time, start, end: start + (e.end - e.start), zone: e.time ? zone() : 'UTC', rrule: e.rrule ?? null };
}

/** 일정을 며칠 옮긴다. 이어 둔 메모에 적힌 때도 함께 고친다. */
export async function moveEvent(e: FeedEvent, days: number, scope: EventEdit['scope'] = 'all'): Promise<boolean> {
  const set = moved(e, days);
  if (!(await changeEvent({ feed: e.feed.id, op: 'set', scope, uid: e.uid, begin: e.begin, set }))) return false;
  await moveTies(e, set, scope);
  const now = { ...e, date: addDays(e.date, days), start: set.start };
  if (e.begin === undefined) toast(`‘${e.title}’${josa(e.title, '을')} 옮겼습니다`, { label: '되돌리기', run: () => void changeEvent({ feed: e.feed.id, op: 'set', uid: e.uid, set: moved(e, 0) }).then((back) => { if (back) void moveTies(now, moved(e, 0), 'all'); }) });
  return true;
}

/** 새 일정을 넣을 캘린더. 지난번에 고른 것, 없으면 첫 번째 */
export function feedToWrite(): string | null {
  const { meta, settings } = getState();
  const list = live(meta.feeds).filter(canEdit);
  return (list.find((f) => f.id === settings.calNew?.feed) ?? list[0])?.id ?? null;
}

/** 다른 날에 하나 더 만든다. 되풀이되는 일정이면 이번 것 하나만 베낀다. 고칠 수 없는 캘린더의 일정은 새 일정을 넣는 캘린더에 만든다. */
export async function copyEvent(e: FeedEvent, days: number): Promise<boolean> {
  const feed = canEdit(e.feed) ? e.feed.id : feedToWrite();
  if (!feed) return toast('일정을 넣을 수 있는 캘린더가 없습니다. 휴대폰에서 캘린더를 연결하면 쓸 수 있습니다'), false;
  return changeEvent({ feed, op: 'add', set: { ...moved(e, days), rrule: null, note: e.note ?? '', ...(e.alarms ? { alarms: e.alarms } : {}) } });
}
