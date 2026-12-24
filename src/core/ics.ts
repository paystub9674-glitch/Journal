import type { Feed } from './model';

/** 달력 파일은 이보다 크면 받지 않는다 */
export const ICS_MAX = 25_000_000;
const DAY = 86_400_000;
/** 이보다 오래전에 끝난 단발 일정은 남기지 않는다 */
const KEEP_DAYS = 400;

/** 붙여 넣은 주소를 살핀다. 잘못 고르기 쉬운 주소는 무엇이 다른지 알려 준다. */
export function feedUrl(raw: string): { url: string } | { error: string } {
  let u: URL;
  try {
    u = new URL(raw.trim().replace(/^webcals?:/i, 'https:'));
  } catch {
    return { error: '주소가 아닙니다. https://로 시작하는 주소를 통째로 붙여 넣어 주세요' };
  }
  if (u.protocol !== 'https:') return { error: 'https://로 시작하는 주소만 쓸 수 있습니다' };
  if (/(^|\.)google\.com$/i.test(u.hostname) && !u.pathname.startsWith('/calendar/ical/')) return { error: '캘린더 화면의 주소입니다. 설정의 ‘캘린더 통합’에서 iCal 형식의 비공개 주소를 복사해 주세요' };
  if (/(^|\.)google\.com$/i.test(u.hostname) && u.pathname.includes('/public/')) return { error: '공개 주소입니다. 캘린더를 공개하지 않았다면 바로 아래의 ‘iCal 형식의 비공개 주소’를 복사해 주세요' };
  return { url: u.href };
}

const KEEP = new Set(['UID', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'RDATE', 'EXDATE', 'RECURRENCE-ID', 'SUMMARY', 'LOCATION', 'DESCRIPTION', 'STATUS']);
const nameOf = (line: string) => /^[A-Za-z0-9-]+/.exec(line)?.[0].toUpperCase() ?? '';
const valueOf = (line: string) => line.slice(line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/) + 1);
const unescape = (s: string) => s.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));

/** 날짜만 어림잡는다. 오래된 일정을 버릴 때만 쓴다. */
const roughly = (v: string) => Date.UTC(Number(v.slice(0, 4)), Number(v.slice(4, 6)) - 1, Number(v.slice(6, 8)));

/**
 * 달력 파일에서 화면에 보여 줄 것만 남긴다. 참석자와 주최자의 이메일, 화상회의 정보, 알람은 저장하지 않는다.
 * @returns null이면 달력 파일이 아니다
 */
export function slimIcs(text: string, now: number): { name: string; text: string } | null {
  if (!/^\s*BEGIN:VCALENDAR/i.test(text)) return null;
  // 긴 줄은 다음 줄 첫 칸을 띄워 이어 적는다
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0'];
  let name = '';
  let event: string[] | null = null;
  let zone = false;
  /** 일정 안에 들어 있는 알람 */
  let nested = 0;
  for (const l of lines) {
    const k = nameOf(l);
    if (/^BEGIN:VTIMEZONE$/i.test(l)) zone = true;
    if (zone) {
      if (k !== 'X' && !/^X-/i.test(l)) out.push(l);
      if (/^END:VTIMEZONE$/i.test(l)) zone = false;
    } else if (/^BEGIN:VEVENT$/i.test(l)) event = [];
    else if (event && k === 'BEGIN') nested++;
    else if (event && nested) nested -= k === 'END' ? 1 : 0;
    else if (event && /^END:VEVENT$/i.test(l)) {
      const get = (n: string) => event!.find((x) => nameOf(x) === n);
      const end = get('DTEND') ?? get('DTSTART');
      const again = get('RRULE') || get('RDATE') || get('RECURRENCE-ID');
      if (get('DTSTART') && (again || roughly(valueOf(end!)) > now - KEEP_DAYS * DAY)) out.push('BEGIN:VEVENT', ...event, 'END:VEVENT');
      event = null;
    } else if (event) {
      if (!KEEP.has(k)) continue;
      // 자르다가 이스케이프 글자가 반만 남지 않게 한다
      event.push(k === 'DESCRIPTION' && l.length > 900 ? `${l.slice(0, 900).replace(/\\+$/, '')}…` : l);
    } else if (/^X-WR-CALNAME/i.test(l)) name = unescape(valueOf(l)).trim();
  }
  out.push('END:VCALENDAR');
  return { name, text: out.join('\r\n') };
}

/** 달력에 보여 줄 일정 하나. 여러 날에 걸치면 date부터 last까지다. */
export interface FeedEvent {
  key: string;
  feed: Feed;
  title: string;
  date: string;
  last: string;
  /** 하루 종일이면 없다 */
  time?: string;
  until?: string;
  where?: string;
  note?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const dayKeyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** 되풀이되는 일정 하나를 끝없이 펼치지 않는다 */
const STEPS = 20_000;

type Ical = typeof import('ical.js').default;
type Comp = InstanceType<Ical['Component']>;
let lib: Promise<Ical> | null = null;
const parsed = new Map<string, { text: string; root: Comp }>();

/** 읽을 수 없는 일정이 섞여 있으면 그 일정만 빼고 읽는다 */
function parseSafely(ICAL: Ical, text: string) {
  try {
    return ICAL.parse(text);
  } catch {
    return ICAL.parse(text.replace(/BEGIN:VEVENT\r?\n[\s\S]*?END:VEVENT\r?\n?/g, (ev) => {
      try {
        ICAL.parse(ev);
        return ev;
      } catch {
        return '';
      }
    }));
  }
}

/** from일부터 to일까지의 일정. 되풀이되는 일정과 그 가운데 옮기거나 지운 날도 반영한다. */
export async function feedEvents(feed: Feed, text: string, from: string, to: string): Promise<FeedEvent[]> {
  const ICAL = await (lib ??= import('ical.js').then((m) => m.default));
  let p = parsed.get(feed.id);
  if (p?.text !== text) {
    p = { text, root: new ICAL.Component(parseSafely(ICAL, text) as unknown[]) };
    for (const z of p.root.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(z);
    parsed.set(feed.id, p);
  }
  const events = p.root.getAllSubcomponents('vevent').map((c) => new ICAL.Event(c, { exceptions: [] }));
  const masters = events.filter((e) => !e.isRecurrenceException());
  const known = new Map(masters.map((e) => [e.uid, e]));
  // 되풀이되는 일정 가운데 하루만 고친 것. 원래 일정이 없으면 그 하루만 보여 준다.
  for (const e of events) if (e.isRecurrenceException()) {
    const m = known.get(e.uid);
    if (m) m.relateException(e);
    else masters.push(e);
  }
  const out: FeedEvent[] = [];
  const off = (e: (typeof events)[number]) => String(e.component.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED';
  const add = (e: (typeof events)[number], start: InstanceType<Ical['Time']>, end: InstanceType<Ical['Time']>) => {
    if (off(e)) return;
    const [s, t] = [start.toJSDate(), end.toJSDate()];
    // 끝나는 시각이 0시면 그 전날까지로 본다
    const lastMs = Math.max(s.getTime(), t.getTime() - 1);
    const [date, last] = [dayKeyOf(s), dayKeyOf(new Date(lastMs))];
    if (last < from || date > to) return;
    const clean = (v: string | null) => (v ? v.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim() || undefined : undefined);
    out.push({
      key: `${feed.id}:${e.uid}:${s.getTime()}`, feed, title: clean(e.summary) ?? '(제목 없음)', date, last,
      ...(start.isDate ? {} : { time: clock(s), until: clock(t) }), where: clean(e.location), note: clean(e.description)
    });
  };
  for (const e of masters) {
    try {
      if (!e.isRecurring()) {
        add(e, e.startDate, e.endDate);
        continue;
      }
      const it = e.iterator();
      // 하루를 더 보는 것은 시간대가 달라 날짜가 어긋나는 일정 때문이다
      for (let k = 0, next = it.next(); next && k < STEPS; next = it.next(), k++) {
        const d = e.getOccurrenceDetails(next);
        add(d.item, d.startDate, d.endDate);
        if (dayKeyOf(next.toJSDate()) > to) break;
      }
      // 하루만 다른 날로 옮긴 일정은 원래 날짜가 이 기간 밖일 수 있다
      for (const x of Object.values(e.exceptions)) add(x, x.startDate, x.endDate);
    } catch {
      // 규칙이 잘못 적힌 일정 하나 때문에 달력 전체가 비지 않게 한다
    }
  }
  const seen = new Set<string>();
  return out.filter((x) => !seen.has(x.key) && seen.add(x.key));
}
