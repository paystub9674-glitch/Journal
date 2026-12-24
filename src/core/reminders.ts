import type { Note, Reminder, Repeat } from './model';

/** start에서 repeat 단위로 k번 지난 시각. 매월 31일은 짧은 달에서 말일로 맞춘다. */
export function occurrence(start: number, repeat: Repeat, k: number): number {
  const d = new Date(start);
  if (repeat === 'daily') d.setDate(d.getDate() + k);
  else if (repeat === 'weekly') d.setDate(d.getDate() + 7 * k);
  else if (repeat === 'monthly' || repeat === 'yearly') {
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + (repeat === 'yearly' ? 12 : 1) * k);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
  }
  return d.getTime();
}

const DAY = 86_400_000;
const MIN_STEP: Record<Exclude<Repeat, 'none'>, number> = {
  daily: DAY,
  weekly: 7 * DAY,
  monthly: 31 * DAY,
  yearly: 366 * DAY
};

/** after보다 뒤에 오는 첫 시각. 반복이 없으면 null */
export function nextAfter(r: Pick<Reminder, 'start' | 'repeat'>, after: number): number | null {
  if (r.repeat === 'none') return r.start > after ? r.start : null;
  let k = Math.max(0, Math.floor((after - r.start) / MIN_STEP[r.repeat]) - 1);
  while (occurrence(r.start, r.repeat, k) <= after) k++;
  return occurrence(r.start, r.repeat, k);
}

/** after 이전(포함)의 마지막 시각 */
function lastUpTo(r: Reminder, now: number): number {
  if (r.repeat === 'none') return r.at;
  let last = r.at;
  for (;;) {
    const n = nextAfter(r, last);
    if (n === null || n > now) return last;
    last = n;
  }
}

/** 다음에 울릴 시각(다시 알림 포함) */
export function nextDue(n: Note): number | null {
  if (n.trashed) return null;
  const c = [n.reminder?.at, n.snoozeAt].filter((x): x is number => typeof x === 'number');
  return c.length ? Math.min(...c) : null;
}

/**
 * 이 앱의 핵심 규칙: 알림 시각이 지난 메모는 Archive나 폴더에서 나와 Inbox에 보인다.
 * 원래 있던 곳은 surfaced에 적어 두어, 다시 보관하면 그리로 돌아가게 한다.
 *
 * 시각만으로 결과가 정해지므로 어느 기기에서 언제 계산해도 같은 값이 나온다.
 * 앱이 꺼져 있던 동안 지난 알림도 다음에 열 때 똑같이 처리된다.
 * updatedAt은 건드리지 않는다. 사용자가 다른 기기에서 한 조작이 병합에서 이겨야 하기 때문이다.
 */
export function settle(n: Note, now: number): Note | null {
  const due = nextDue(n);
  if (due === null || due > now) return null;
  const out: Note = { ...n };
  let fired = 0;
  if (n.snoozeAt !== null && n.snoozeAt <= now) {
    fired = n.snoozeAt;
    out.snoozeAt = null;
  }
  if (n.reminder && n.reminder.at <= now) {
    const last = lastUpTo(n.reminder, now);
    fired = Math.max(fired, last);
    const next = n.reminder.repeat === 'none' ? null : nextAfter(n.reminder, last);
    out.reminder = next === null ? null : { ...n.reminder, at: next };
  }
  out.firedAt = Math.max(fired, n.firedAt ?? 0);
  if (n.archived && (n.archivedAt ?? 0) <= fired) {
    out.archived = false;
    out.archivedAt = null;
    out.surfaced = 'archive';
  } else if (!n.archived && n.folderId && !n.surfaced && (n.filedAt ?? 0) <= fired) out.surfaced = 'folder';
  return out;
}

const pad = (x: number) => String(x).padStart(2, '0');

export function formatWhen(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const n = new Date(now);
  const day0 = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day0(d) - day0(n)) / DAY);
  const h = d.getHours();
  const time = `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${pad(d.getMinutes())}`;
  const date =
    diff === 0 ? '오늘'
    : diff === 1 ? '내일'
    : diff === -1 ? '어제'
    : `${d.getFullYear() === n.getFullYear() ? '' : `${d.getFullYear()}년 `}${d.getMonth() + 1}월 ${d.getDate()}일`;
  return `${date} ${time}`;
}

export const REPEAT_LABEL: Record<Repeat, string> = {
  none: '반복 안 함',
  daily: '매일',
  weekly: '매주',
  monthly: '매월',
  yearly: '매년'
};
