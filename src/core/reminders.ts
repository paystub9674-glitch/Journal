import { dayKey, WEEKDAYS } from './dates';
import type { Note, Reminder, Repeat, Rule } from './model';

const DAY = 86_400_000;
const STEP: Record<Exclude<Repeat, 'none'>, number> = { daily: DAY, weekly: 7 * DAY, monthly: 31 * DAY, yearly: 366 * DAY };
type Series = Pick<Reminder, 'start' | 'repeat' | 'rule'>;

/** 1이 월요일, 7이 일요일 */
export const weekdayOf = (d: Date) => d.getDay() || 7;
const daysIn = (d: Date) => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();

/**
 * start에서 k번째 단위(날, 주, 달, 해)에 드는 날들. 매월 31일은 짧은 달에서 말일로 맞춘다. 다섯째 요일이 없는 달은 비어 있다.
 * 휴대폰의 Repeats.java와 규칙이 같고 test/fixtures/repeats.json으로 함께 검사한다.
 */
function unit(start: number, repeat: Repeat, rule: Rule, k: number): Date[] {
  const d = new Date(start);
  const step = k * (rule.every ?? 1);
  const on = (n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  if (repeat === 'daily') return [on(step)];
  if (repeat === 'weekly') {
    const day = weekdayOf(d);
    return (rule.days?.length ? [...rule.days].sort((a, b) => a - b) : [day]).map((x) => on(7 * step + x - day));
  }
  const date = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + (repeat === 'yearly' ? 12 : 1) * step);
  const last = daysIn(d);
  if (rule.last) d.setDate(last);
  else if (rule.nth) {
    const { n, day } = rule.nth;
    const first = ((day - weekdayOf(d) + 7) % 7) + 1;
    const at = n > 0 ? first + 7 * (n - 1) : first + 7 * Math.floor((last - first) / 7);
    if (at > last) return [];
    d.setDate(at);
  } else d.setDate(Math.min(date, last));
  return [d];
}

/** after보다 뒤에 오는 첫 시각. 더 없으면 null. 규칙이 깨져 있어도 끝없이 찾지 않는다. */
export function nextAfter(r: Series, after: number): number | null {
  if (r.repeat === 'none') return r.start > after ? r.start : null;
  if (!Number.isFinite(r.start) || !STEP[r.repeat]) return null;
  const rule = (r.rule?.every ?? 1) >= 1 ? (r.rule ?? {}) : { ...r.rule, every: 1 };
  const extra = Math.min(...(rule.extra ?? []).filter((t) => t > after), Infinity);
  const best = (t: number) => (Math.min(t, extra) === Infinity ? null : Math.min(t, extra));
  // 횟수를 정했으면 처음부터 세어야 한다
  let k = rule.count ? 0 : Math.max(0, Math.floor((after - r.start) / (STEP[r.repeat] * (rule.every ?? 1))) - 1);
  let seen = 0;
  for (let empty = 0; empty < 400; k++) {
    const list = unit(r.start, r.repeat, rule, k);
    empty = list.length ? 0 : empty + 1;
    for (const d of list) {
      // 날짜로 나타낼 수 없을 만큼 멀다
      if (Number.isNaN(d.getTime())) return best(Infinity);
      if (d.getTime() < r.start) continue;
      if ((rule.count && ++seen > rule.count) || (rule.until && dayKey(d) > rule.until)) return best(Infinity);
      if (rule.early && weekdayOf(d) > 5) d.setDate(d.getDate() - (weekdayOf(d) - 5));
      const t = d.getTime();
      if (t > after && !rule.skip?.includes(t)) return best(t);
    }
  }
  return best(Infinity);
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

/** 지나간 '이번만 옮기기'는 치운다 */
function prune(rule: Rule, past: number): Rule {
  const { skip, extra, ...rest } = rule;
  const left = (l?: number[]) => l?.filter((t) => t > past) ?? [];
  return { ...rest, ...(left(skip).length ? { skip: left(skip) } : {}), ...(left(extra).length ? { extra: left(extra) } : {}) };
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
    const { rule, ...plain } = n.reminder;
    const left = rule && prune(rule, last);
    out.reminder = next === null ? null : { ...plain, at: next, ...(left && Object.keys(left).length ? { rule: left } : {}) };
  }
  out.firedAt = Math.max(fired, n.firedAt ?? 0);
  if (n.archived && (n.archivedAt ?? 0) <= fired) {
    out.archived = false;
    out.archivedAt = null;
    out.surfaced = n.folderId ? 'folder' : 'archive';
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
export const NTH = ['첫째', '둘째', '셋째', '넷째', '다섯째'];
const UNIT = { daily: '일', weekly: '주', monthly: '개월', yearly: '년' };
const shortDay = (key: string) => `${key.slice(0, 4) === String(new Date().getFullYear()) ? '' : `${key.slice(0, 4)}년 `}${Number(key.slice(5, 7))}월 ${Number(key.slice(8))}일`;

/** '매월 셋째 화요일', '2주마다 월·수 · 3월 1일까지'처럼 읽기 쉽게 적는다. 반복하지 않으면 빈 글. plain이면 날짜를 YYYY-MM-DD로 적는다. */
export function repeatLabel(r: Series, plain = false): string {
  if (r.repeat === 'none') return '';
  const rule = r.rule ?? {};
  const d = new Date(r.start);
  const every = rule.every && rule.every > 1 ? `${rule.every}${UNIT[r.repeat]}마다` : REPEAT_LABEL[r.repeat];
  let on = '';
  if (r.repeat === 'weekly') {
    const days = rule.days?.length ? [...rule.days].sort((a, b) => a - b) : [weekdayOf(d)];
    on = days.join() === '1,2,3,4,5' ? '평일' : days.length === 7 ? '모든 요일' : days.length === 1 ? `${WEEKDAYS[days[0] - 1]}요일` : days.map((x) => WEEKDAYS[x - 1]).join('·');
  } else if (r.repeat === 'monthly') on = rule.last ? '마지막 날' : rule.nth ? `${rule.nth.n < 0 ? '마지막' : NTH[rule.nth.n - 1]} ${WEEKDAYS[rule.nth.day - 1]}요일` : `${d.getDate()}일`;
  else if (r.repeat === 'yearly') on = `${d.getMonth() + 1}월 ${d.getDate()}일`;
  return [`${every}${on && ` ${on}`}`, rule.early && '주말이면 금요일', rule.until && `${plain ? rule.until : shortDay(rule.until)}까지`, rule.count && `${rule.count}번`].filter(Boolean).join(' · ');
}

const HAN = new Map(NTH.map((x, i) => [x, i + 1]));
/** repeatLabel이 적은 글을 거꾸로 읽는다. '없음'이면 none, 알아듣지 못하면 undefined */
export function parseRepeat(text: string): { repeat: Repeat; rule?: Rule } | undefined {
  let s = text.trim();
  if (!s || /^(없음|반복 안 함|안 함)$/.test(s)) return { repeat: 'none' };
  const rule: Rule = {};
  const cut = (re: RegExp, f: (m: RegExpExecArray) => void) => {
    const m = re.exec(s);
    if (!m) return;
    f(m);
    s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`;
  };
  cut(/(\d{4}-\d\d-\d\d)\s*까지/, (m) => (rule.until = m[1]));
  cut(/주말이면\s*(?:그\s*앞\s*)?금요일/, () => (rule.early = true));
  cut(/(\d{1,3})\s*번(?!째)/, (m) => (rule.count = Math.max(1, Number(m[1]))));
  let repeat: Repeat | undefined;
  cut(/매일|매주|매월|매달|매년/, (m) => (repeat = ({ 매일: 'daily', 매주: 'weekly', 매월: 'monthly', 매달: 'monthly', 매년: 'yearly' } as const)[m[0] as '매일']));
  if (!repeat) cut(/(\d{1,2})\s*(일|주|개월|달|년)\s*마다/, (m) => {
    repeat = ({ 일: 'daily', 주: 'weekly', 개월: 'monthly', 달: 'monthly', 년: 'yearly' } as const)[m[2] as '일'];
    if (Number(m[1]) > 1) rule.every = Number(m[1]);
  });
  if (!repeat && /평일/.test(s)) repeat = 'weekly';
  if (!repeat) return;
  const days = (x: string) => [...new Set([...x.replace(/요일/g, ' ')].map((c) => WEEKDAYS.indexOf(c) + 1).filter(Boolean))].sort((a, b) => a - b);
  if (repeat === 'weekly') {
    const on = /평일/.test(s) ? [1, 2, 3, 4, 5] : /모든/.test(s) ? [1, 2, 3, 4, 5, 6, 7] : days(s);
    if (on.length) rule.days = on;
  } else if (repeat === 'monthly') {
    const m = /(첫째|둘째|셋째|넷째|다섯째|마지막)\s*(?:주\s*)?([월화수목금토일])요일/.exec(s);
    if (m) rule.nth = { n: HAN.get(m[1]) ?? -1, day: WEEKDAYS.indexOf(m[2]) + 1 };
    else if (/마지막\s*날|말일/.test(s)) rule.last = true;
  }
  return Object.keys(rule).length ? { repeat, rule } : { repeat };
}

/** 새로 정한 알림. 규칙에 맞는 첫 시각을 다음에 울릴 때로 삼는다. 앞으로 울릴 일이 없으면 null */
export function makeReminder(start: number, repeat: Repeat, rule: Rule | undefined, now: number): Reminder | null {
  const r: Series = repeat === 'none' || !rule || !Object.keys(rule).length ? { start, repeat } : { start, repeat, rule };
  const at = nextAfter(r, now);
  return at === null ? null : { ...r, start, at };
}

/** 반복 알림에서 from에 울릴 것 하나만 to로 옮긴다 */
export function moveOnce(r: Reminder, from: number, to: number, now: number): Reminder {
  const rule: Rule = { ...r.rule, extra: [...(r.rule?.extra ?? []).filter((t) => t !== from), to].sort((a, b) => a - b) };
  if (!r.rule?.extra?.includes(from)) rule.skip = [...(r.rule?.skip ?? []), from].sort((a, b) => a - b);
  return { ...r, rule, at: nextAfter({ ...r, rule }, now) ?? to };
}

/** from에 울릴 것부터 뒤의 것을 모두 to에 맞춰 옮긴다. 그 앞의 것은 정해 둔 날에 그대로 울린다. */
export function moveRest(r: Reminder, from: number, to: number, now: number): Reminder {
  const old: Rule = { ...r.rule };
  delete old.skip;
  delete old.extra;
  const before: number[] = [];
  for (let t = nextAfter(r, now); t !== null && t < from && before.length < 400; t = nextAfter(r, t)) before.push(t);
  const [a, b] = [new Date(from), new Date(to)];
  const rule: Rule = { ...old };
  if (r.repeat === 'weekly' && rule.days?.length) {
    const rest = rule.days.length > 1 ? rule.days.filter((x) => x !== weekdayOf(a)) : [];
    rule.days = [...new Set([...rest, weekdayOf(b)])].sort((x, y) => x - y);
  }
  if (r.repeat === 'monthly') {
    const end = b.getDate() + 7 > daysIn(b);
    if (rule.nth) rule.nth = { n: (rule.nth.n < 0 || b.getDate() > 28) && end ? -1 : Math.ceil(b.getDate() / 7), day: weekdayOf(b) };
    else if (rule.last && b.getDate() !== daysIn(b)) delete rule.last;
  }
  if (rule.until && rule.until < dayKey(b)) rule.until = dayKey(b);
  if (rule.count) {
    let gone = 0;
    for (let t = nextAfter({ ...r, rule: old }, r.start - 1); t !== null && t < from; t = nextAfter({ ...r, rule: old }, t)) gone++;
    rule.count = Math.max(1, rule.count - gone);
  }
  if (before.length) rule.extra = before;
  const next: Series = { start: to, repeat: r.repeat, ...(Object.keys(rule).length ? { rule } : {}) };
  return { ...next, start: to, at: nextAfter(next, now) ?? to };
}
