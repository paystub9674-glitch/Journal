import type { Feed } from './model';

/** 달력 파일은 이보다 크면 받지 않는다 */
export const ICS_MAX = 25_000_000;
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

/**
 * 달력 파일에서 화면에 보여 줄 것만 남긴다. 참석자와 주최자의 이메일, 화상회의 정보, 알람은 저장하지 않는다.
 * @returns null이면 달력 파일이 아니다
 */
export function slimIcs(text: string): { name: string; text: string } | null {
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
      if (event.some((x) => nameOf(x) === 'DTSTART')) out.push('BEGIN:VEVENT', ...event, 'END:VEVENT');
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

/** 1차 로그인한 화면에 보낼 달력 파일. 일정을 보고 고치는 데 쓰는 줄만 남긴다. 캘린더의 이름, 주최자와 참석자는 보내지 않는다. */
export function plainIcs(text: string): string {
  const out: string[] = [];
  /** 지금 들어 있는 묶음. 일정과 시간대 밖의 묶음은 통째로 뺀다 */
  const at: string[] = [];
  const held = () => at.every((x, i) => (i === 0 ? x === 'VCALENDAR' : i === 1 ? x === 'VEVENT' || x === 'VTIMEZONE' : at[1] === 'VTIMEZONE'));
  for (const l of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    const k = nameOf(l);
    if (k === 'BEGIN') {
      at.push(valueOf(l).trim().toUpperCase());
      if (held()) out.push(l);
    } else if (k === 'END') {
      if (held()) out.push(l);
      at.pop();
    } else if (held() && (at[1] === 'VTIMEZONE' ? !/^X-/.test(k) : at[1] === 'VEVENT' ? KEEP.has(k) || k.startsWith('X-JOURNAL-') : k === 'VERSION')) out.push(l);
  }
  return out.join('\r\n');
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
  uid: string;
  /** 시작과 끝. 하루 종일이면 그날 0시(UTC)이고, 끝은 마지막 날의 다음 날이다. */
  start: number;
  end: number;
  /** 되풀이되는 일정이면 이번 것이 원래 있던 때. 옮긴 것도 이 값은 그대로다. */
  begin?: number;
  rrule?: string;
  /** 달력과 다른 색을 준 일정 */
  color?: string;
  /** 고친 것을 휴대폰이 아직 반영하지 않았다 */
  wait?: boolean;
  /** 메모가 길어 끝이 잘렸다 */
  cut?: boolean;
  /** 휴대폰의 캘린더 앱이 알리는 때. 시작하기 몇 분 전인지 */
  alarms?: number[];
}

const pad = (n: number) => String(n).padStart(2, '0');
const dayKeyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** 되풀이되는 일정 하나를 끝없이 펼치지 않는다 */
const STEPS = 20_000;

type Ical = typeof import('ical.js').default;
type Comp = InstanceType<Ical['Component']>;
type IcalTime = InstanceType<Ical['Time']>;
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

const loadLib = () => (lib ??= import('ical.js').then((m) => m.default));

/** 시간대마다 시각이 바뀌는 때를 달력 파일의 표기로 적는다. 휴대폰이 보낸 일정에는 시간대의 이름만 있다. */
export function zoneIcs(id: string): string {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: id, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const offset = (ms: number) => {
    const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
    return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms) / 60_000);
  };
  const hhmm = (m: number) => `${m < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(m) / 60))}${pad(Math.abs(m) % 60)}`;
  const local = (ms: number, off: number) => new Date(ms + off * 60_000).toISOString().replace(/[-:]/g, '').slice(0, 15);
  const begin = Date.UTC(1970, 0, 1);
  const out = ['BEGIN:VTIMEZONE', `TZID:${id}`];
  const add = (ms: number, from: number, to: number) => out.push('BEGIN:STANDARD', `DTSTART:${local(ms, from)}`, `TZOFFSETFROM:${hhmm(from)}`, `TZOFFSETTO:${hhmm(to)}`, 'END:STANDARD');
  let was = offset(begin);
  add(begin, was, was);
  const step = 28 * 86_400_000;
  for (let t = begin; t < Date.UTC(2045, 0, 1); t += step) {
    const now = offset(t + step);
    if (now === was) continue;
    let [a, b] = [t, t + step];
    while (b - a > 60_000) {
      const mid = Math.floor((a + b) / 120_000) * 60_000;
      if (offset(mid) === was) a = mid;
      else b = mid;
    }
    add(b, was, now);
    was = now;
  }
  out.push('END:VTIMEZONE');
  return out.join('\r\n');
}

function readZones(ICAL: Ical, root: Comp, text: string) {
  for (const z of root.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(z);
  for (const id of new Set([...text.matchAll(/;TZID="?([^":;]+)"?/g)].map((x) => x[1]))) {
    if (ICAL.TimezoneService.has(id)) continue;
    try {
      ICAL.TimezoneService.register(new ICAL.Component(ICAL.parse(zoneIcs(id)) as unknown[]));
    } catch {
      // 모르는 시간대는 이 기기의 시각으로 본다
    }
  }
}

/** 하루 종일이면 그날 0시(UTC), 아니면 그 시각 */
const msOf = (t: IcalTime) => (t.isDate ? Date.UTC(t.year, t.month - 1, t.day) : t.toJSDate().getTime());

/** 구글 캘린더의 메모에는 웹페이지 표기가 섞여 있다. '<이름@회사.com>'처럼 꺾쇠로 묶은 주소는 태그가 아니므로 남긴다. */
export function cleanNote(v: string | null): string | undefined {
  if (!v) return undefined;
  return v
    .replace(/<a\s[^<>]*?href\s*=\s*["']?([^"'\s<>]+)["']?[^<>]*>([\s\S]*?)<\/a>/gi, (_, to: string, t: string) => {
      const [url, name] = [to.replace(/^mailto:/i, ''), t.replace(/<[^<>]*>/g, '').trim()];
      return !name || name === url ? url : name.includes(url) || url.includes(name) ? url : `${name} ${url}`;
    })
    .replace(/<br\s*\/?>|<\/(?:p|div|li|tr|h\d)\s*>/gi, '\n')
    .replace(/<li(?:\s[^<>]*)?>/gi, '- ')
    .replace(/<\/?[a-z][a-z0-9]*(?:\s[^<>]*)?\/?>/gi, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim() || undefined;
}

/** from일부터 to일까지의 일정. 되풀이되는 일정과 그 가운데 옮기거나 지운 날도 반영한다. */
export async function feedEvents(feed: Feed, text: string, from: string, to: string): Promise<FeedEvent[]> {
  const ICAL = await loadLib();
  let p = parsed.get(feed.id);
  if (p?.text !== text) {
    p = { text, root: new ICAL.Component(parseSafely(ICAL, text) as unknown[]) };
    readZones(ICAL, p.root, text);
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
  const x = (e: (typeof events)[number], name: string) => e.component.getFirstPropertyValue(name) as string | null;
  /** @param from 되풀이되는 일정이면 원래 일정과 이번 것이 원래 있던 때 */
  const add = (e: (typeof events)[number], start: IcalTime, end: IcalTime, series?: { of: (typeof events)[number]; begin: IcalTime }) => {
    if (off(e)) return;
    const [s, t] = [start.toJSDate(), end.toJSDate()];
    // 끝나는 시각이 0시면 그 전날까지로 본다
    const lastMs = Math.max(s.getTime(), t.getTime() - 1);
    const [date, last] = [dayKeyOf(s), dayKeyOf(new Date(lastMs))];
    if (last < from || date > to) return;
    out.push({
      key: `${feed.id}:${e.uid}:${s.getTime()}`, feed, title: cleanNote(e.summary) ?? '(제목 없음)', date, last,
      ...(start.isDate ? {} : { time: clock(s), until: clock(t) }), where: cleanNote(e.location), note: cleanNote(e.description),
      uid: e.uid, start: msOf(start), end: msOf(end),
      ...(series ? { begin: msOf(series.begin), rrule: series.of.component.getFirstPropertyValue('rrule')?.toString() } : {}),
      ...(x(e, 'x-journal-color') ? { color: x(e, 'x-journal-color')! } : {}),
      ...(x(e, 'x-journal-wait') ? { wait: true } : {}),
      ...(x(e, 'x-journal-cut') ? { cut: true } : {}),
      ...(x(e, 'x-journal-alarm') ? { alarms: String(x(e, 'x-journal-alarm')).split(/[^\d-]+/).filter(Boolean).map(Number) } : {})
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
        add(d.item, d.startDate, d.endDate, { of: e, begin: next });
        if (dayKeyOf(next.toJSDate()) > to) break;
      }
      // 하루만 다른 날로 옮긴 일정은 원래 날짜가 이 기간 밖일 수 있다
      for (const x of Object.values(e.exceptions)) add(x, x.startDate, x.endDate, { of: e, begin: x.recurrenceId });
    } catch {
      // 규칙이 잘못 적힌 일정 하나 때문에 달력 전체가 비지 않게 한다
    }
  }
  const seen = new Set<string>();
  return out.filter((x) => !seen.has(x.key) && seen.add(x.key));
}

/* ---------- 휴대폰 캘린더의 일정 고치기 ---------- */
export interface EventFields {
  title: string;
  where: string;
  /** 없으면 메모는 그대로 둔다 */
  note?: string;
  allDay: boolean;
  /** FeedEvent의 start, end와 같은 뜻 */
  start: number;
  end: number;
  zone: string;
  rrule: string | null;
  /** 시작하기 몇 분 전에 알릴지. 없으면 걸려 있던 알림을 그대로 둔다. */
  alarms?: number[];
}
/** 일정 하나를 고치라는 지시. 휴대폰이 드롭박스에서 받아 캘린더에 옮긴다(android의 Calendars.java). */
export interface EventEdit {
  id: string;
  at: number;
  feed: string;
  op: 'add' | 'set' | 'del';
  /** one 이번만, rest 이후 모두, all 전체. 되풀이되지 않는 일정은 언제나 all */
  scope: 'one' | 'rest' | 'all';
  uid: string;
  begin?: number;
  set?: EventFields;
}

const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const DAY = 86_400_000;
const part = (rule: string, k: string) => new RegExp(`(?:^|;)${k}=([^;]+)`, 'i').exec(rule)?.[1];
const without = (rule: string, ...ks: string[]) => rule.split(';').filter((x) => x && !ks.includes(x.split('=')[0].toUpperCase())).join(';');

/** 이 때부터는 되풀이하지 않는 규칙. android의 Calendars.cut과 같은 규칙이다. */
export function cutRule(rule: string, begin: number, allDay: boolean): string {
  const until = new Date(begin - (allDay ? DAY : 1000)).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  return `${without(rule, 'COUNT', 'UNTIL')};UNTIL=${allDay ? until.slice(0, 8) : until}`;
}

/** 되풀이되는 일정을 통째로 며칠 옮기면 요일과 날짜를 적은 규칙도 따라가게 한다 */
export function shiftRule(rule: string, days: number, start: Date): string {
  if (!days) return rule;
  const by = part(rule, 'BYDAY');
  const freq = part(rule, 'FREQ')?.toUpperCase();
  let next = rule;
  if (by && freq === 'WEEKLY') next = next.replace(/BYDAY=[^;]+/i, `BYDAY=${by.toUpperCase().split(',').map((d) => DAYS[(((DAYS.indexOf(d) + days) % 7) + 7) % 7] ?? d).join(',')}`);
  else if (by) {
    const day = DAYS[(start.getDay() + 6) % 7];
    next = next.replace(/BYDAY=[^;]+/i, `BYDAY=${/^-1/.test(by) ? -1 : Math.ceil(start.getDate() / 7)}${day}`);
  }
  if (part(rule, 'BYMONTHDAY') && !part(rule, 'BYMONTHDAY')!.startsWith('-')) next = next.replace(/BYMONTHDAY=[^;]+/i, `BYMONTHDAY=${start.getDate()}`);
  if (part(rule, 'BYMONTH')) next = next.replace(/BYMONTH=[^;]+/i, `BYMONTH=${start.getMonth() + 1}`);
  return next;
}

/** 하루 종일 일정의 날짜(UTC 0시)를 이 기기의 날짜로 */
const localDay = (ms: number, allDay: boolean) => {
  const d = new Date(ms);
  return allDay ? new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : d;
};
const dayNo = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);

/**
 * 고친 것을 이 기기가 가진 사본에 바로 옮긴다. 휴대폰이 반영하면 그 사본으로 바뀐다.
 * 되풀이 일정을 통째로 고칠 때는 고른 날이 아니라 첫 일정의 때로 바꿔 적은 지시(edit)도 함께 돌려준다.
 */
export async function editIcs(text: string, edit: EventEdit): Promise<{ text: string; edit: EventEdit } | null> {
  const ICAL = await loadLib();
  const root = new ICAL.Component(parseSafely(ICAL, text || 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR') as unknown[]);
  readZones(ICAL, root, text);
  const time = (ms: number, allDay: boolean): IcalTime => {
    const d = new Date(ms);
    return allDay ? ICAL.Time.fromData({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), isDate: true }) : ICAL.Time.fromJSDate(d, true);
  };
  const zoned = (c: Comp, name: string, ms: number, allDay: boolean, zone: string) => {
    c.removeAllProperties(name);
    const p = new ICAL.Property(name, c);
    if (allDay) p.resetType('date');
    let t = time(ms, allDay);
    if (!allDay && zone) {
      if (!ICAL.TimezoneService.has(zone)) ICAL.TimezoneService.register(new ICAL.Component(ICAL.parse(zoneIcs(zone)) as unknown[]));
      const z = ICAL.TimezoneService.get(zone);
      if (z) {
        t = t.convertToZone(z);
        p.setParameter('tzid', zone);
      }
    }
    p.setValue(t);
    c.addProperty(p);
  };
  const put = (c: Comp, name: string, v: string | undefined | null) => (v ? void c.updatePropertyWithValue(name, v) : void c.removeAllProperties(name));
  const fill = (c: Comp, f: EventFields, rule: string | null) => {
    put(c, 'summary', f.title);
    put(c, 'location', f.where);
    if (f.note !== undefined) {
      put(c, 'description', f.note);
      c.removeAllProperties('x-journal-cut');
    }
    // 쉼표로 이으면 라이브러리가 다르게 읽을 수 있어 빈칸으로 잇는다
    if (f.alarms) put(c, 'x-journal-alarm', f.alarms.join(' '));
    c.removeAllProperties('duration');
    zoned(c, 'dtstart', f.start, f.allDay, f.zone);
    zoned(c, 'dtend', f.end, f.allDay, f.zone);
    c.removeAllProperties('rrule');
    if (rule) c.addPropertyWithValue('rrule', ICAL.Recur.fromString(rule));
    c.updatePropertyWithValue('x-journal-wait', '1');
  };
  const all = root.getAllSubcomponents('vevent').filter((c) => c.getFirstPropertyValue('uid') === edit.uid);
  const master = all.find((c) => !c.hasProperty('recurrence-id'));
  const idOf = (c: Comp) => msOf(c.getFirstPropertyValue('recurrence-id') as IcalTime);
  const f = edit.set;
  const done = (e = edit) => ({ text: (root.toString() as string).replace(/\r?\n[ \t]/g, ''), edit: e });

  if (edit.op === 'add') {
    if (!f) return null;
    const c = new ICAL.Component('vevent');
    c.addPropertyWithValue('uid', edit.uid);
    fill(c, f, f.rrule);
    root.addSubcomponent(c);
    return done();
  }
  if (!all.length) return null;
  const begin = edit.begin ?? 0;
  if (edit.scope === 'all' || !master) {
    const target = master ?? all.find((c) => idOf(c) === begin) ?? all[0];
    if (edit.op === 'del') {
      for (const c of master ? all : [target]) root.removeSubcomponent(c);
      return done();
    }
    if (!f) return null;
    let next = f;
    const rule = target.getFirstPropertyValue('rrule')?.toString() ?? null;
    if (rule && edit.begin !== undefined) {
      // 고른 날을 옮긴 만큼 첫 일정도 옮긴다
      const first = msOf(target.getFirstPropertyValue('dtstart') as IcalTime);
      const wasDay = (target.getFirstPropertyValue('dtstart') as IcalTime).isDate;
      const [a, b, s0] = [localDay(begin, wasDay), localDay(f.start, f.allDay), localDay(first, wasDay)];
      const days = dayNo(b) - dayNo(a);
      const s1 = new Date(s0.getFullYear(), s0.getMonth(), s0.getDate() + days, b.getHours(), b.getMinutes());
      const start = f.allDay ? Date.UTC(s1.getFullYear(), s1.getMonth(), s1.getDate()) : s1.getTime();
      next = { ...f, start, end: start + (f.end - f.start), rrule: f.rrule && f.rrule === rule ? shiftRule(rule, days, s1) : f.rrule };
      // 옮기기 전의 날에 맞춰 둔 예외는 더는 맞지 않는다
      if (start !== first || next.rrule !== rule) for (const c of all) if (c !== target) root.removeSubcomponent(c);
      if (start !== first) target.removeAllProperties('exdate');
    }
    fill(target, next, next.rrule);
    return done({ ...edit, set: next });
  }
  if (edit.scope === 'one') {
    const allDay = (master.getFirstPropertyValue('dtstart') as IcalTime).isDate;
    const old = all.find((c) => c !== master && idOf(c) === begin);
    const c = old ?? new ICAL.Component('vevent');
    if (!old) {
      c.addPropertyWithValue('uid', edit.uid);
      const p = new ICAL.Property('recurrence-id', c);
      if (allDay) p.resetType('date');
      p.setValue(time(begin, allDay));
      c.addProperty(p);
      for (const k of ['summary', 'location', 'description', 'x-journal-color', 'x-journal-cut', 'x-journal-alarm']) put(c, k, master.getFirstPropertyValue(k) as string | null);
      root.addSubcomponent(c);
    }
    if (edit.op === 'del') {
      if (!c.hasProperty('dtstart')) zoned(c, 'dtstart', begin, allDay, '');
      c.updatePropertyWithValue('status', 'CANCELLED');
    } else if (f) fill(c, f, null);
    return done();
  }
  const rule = master.getFirstPropertyValue('rrule')?.toString();
  const first = master.getFirstPropertyValue('dtstart') as IcalTime;
  if (!rule || msOf(first) >= begin) return editIcs(text, { ...edit, scope: 'all' });
  for (const c of all) if (c !== master && idOf(c) >= begin) root.removeSubcomponent(c);
  master.removeAllProperties('rrule');
  master.addPropertyWithValue('rrule', ICAL.Recur.fromString(cutRule(rule, begin, first.isDate)));
  if (edit.op === 'del') return done();
  if (!f) return null;
  const c = new ICAL.Component('vevent');
  c.addPropertyWithValue('uid', edit.id);
  const days = dayNo(localDay(f.start, f.allDay)) - dayNo(localDay(begin, first.isDate));
  // 횟수를 정해 둔 규칙은 이미 지난 만큼 줄여야 하지만, 몇 번 남았는지 세기 어려우므로 끝나는 날로 바꾼다
  const next = { ...f, rrule: f.rrule && f.rrule === rule ? shiftRule(rule, days, localDay(f.start, f.allDay)) : f.rrule };
  if (next.rrule && next.rrule === rule && part(rule, 'COUNT')) next.rrule = `${without(rule, 'COUNT')};UNTIL=${await lastOf(ICAL, master, rule)}`;
  for (const k of ['description', 'x-journal-color', 'x-journal-alarm']) put(c, k, master.getFirstPropertyValue(k) as string | null);
  fill(c, next, next.rrule);
  root.addSubcomponent(c);
  return done({ ...edit, set: next });
}

/** 횟수로 정한 규칙이 마지막으로 되풀이하는 때 */
async function lastOf(ICAL: Ical, master: Comp, rule: string): Promise<string> {
  const start = master.getFirstPropertyValue('dtstart') as IcalTime;
  const it = ICAL.Recur.fromString(rule).iterator(start);
  let last = start;
  for (let k = 0, t = it.next(); t && k < STEPS; t = it.next(), k++) last = t;
  const s = new Date(msOf(last)).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  return start.isDate ? s.slice(0, 8) : s;
}
