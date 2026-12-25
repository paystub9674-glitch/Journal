import type { JSONContent } from '@tiptap/core';
import { addDays, dayKey, dayOf, datesIn, WEEKDAYS, weekStart } from './dates';
import type { Note } from './model';

/*
 * 본문에 적은 날짜와 시각을 읽어 알림 시각을 정한다.
 * '12월 30일' 같은 날짜는 dates.ts가 읽고, 여기에서는 '내일 3시', '다음 주 화요일'처럼 쓴 날에 따라 달라지는 말도 읽는다. 그런 말은 메모를 마지막으로 고친 때를 기준으로 센다.
 */
export interface When {
  at: number;
  /** 본문에 적힌 그대로 */
  text: string;
}

/** 시각을 적지 않았을 때 */
const MORNING = 8 * 60;
const DAY_MIN = 1440;

interface Token { at: number; end: number; }
interface DayToken extends Token { day: string }
/** min은 그날 0시부터 센 분. 밤 12시처럼 다음 날로 넘어가면 1440을 넘는다. */
interface TimeToken extends Token { min: number }
/** 지금부터 센 시각 */
interface SpanToken extends Token { ms: number }

const DAYS: Record<string, number> = { 오늘: 0, 금일: 0, 내일모레: 2, 내일: 1, 명일: 1, 모레: 2, 글피: 3 };
const NUMS: Record<string, number> = { 하루: 1, 이틀: 2, 사흘: 3, 나흘: 4, 열흘: 10, 보름: 15 };
const END = String.raw`(?=$|[\s,.!?~)\]:·-]|에|까지|부터|은|는|이|의|날|아침|오전|오후|저녁|밤|낮|새벽|\d)`;
const RELATIVE = new RegExp(String.raw`(?<![가-힣])(내일모레|오늘|금일|내일|명일|모레|글피)${END}`, 'g');
const WEEKDAY = new RegExp(String.raw`(?<![가-힣])(?:(다다음|다음|이번|지난)\s?주(?:의|\s)*|(담|차|금)주\s*)?([월화수목금토일])요일`, 'g');
const WEEKEND = /(?<![가-힣])(?:(다음|이번)\s?주?\s?)?주말/g;
const MONTH_DAY = /(?<![가-힣])(이번|다음|이|내)\s?달\s?(\d{1,2})일/g;
/** '25일까지', '25일(금)', '25일 3시'. '3일 동안'이나 '3일 뒤'는 아니다. */
const ONLY_DAY = /(?<![\d월.\-/]\s?)(?<!\d)(\d{1,2})일(?=\s*(?:\(\s*[월화수목금토일]|까지|에(?=[\s,.]|$)|(?:오전|오후|아침|저녁|밤|낮|새벽)?\s*\d{1,2}(?::\d{2}|시(?!간))))/g;
const LATER = /(\d{1,3}|하루|이틀|사흘|나흘|열흘|보름|일|이|삼|한|두|세|네)\s?(분|시간|일|주일|주|달|개월)?\s?(?:뒤|후)(?=$|[\s,.!?~)]|에|까지|로|의)/g;
const HAN: Record<string, number> = { 일: 1, 한: 1, 이: 2, 두: 2, 삼: 3, 세: 3, 네: 4 };
const TIME = /(오전|오후|아침|점심|저녁|밤|낮|새벽)?\s?(?<![\d:.])(\d{1,2})(?::(\d{2})(?![\d:])|\s?시(?!간|속|험|작|리즈|대)(?:\s?(\d{1,2})\s?분|\s?(반))?)/g;
const NOON = /(?<![가-힣])(정오|자정)/g;
/** 성경의 장과 절, 축척, 비율은 시각이 아니다 */
const VERSE = /(?:창세|탈출|레위|민수|신명|여호|판관|룻기?|사무|열왕|역대|에즈|느헤|토빗|유딧|에스|마카|욥기?|시편|잠언|코헬|아가|지혜|집회|이사|예레|애가|바룩|에제|다니|호세|요엘|아모|오바|요나|미카|나훔|하바|스바|하까|즈카|말라|마태|마르|루카|요한|사도|로마|코린|갈라|에페|필리|콜로|테살|티모|티토|필레|히브|야고|베드|유다|묵시|복음|서간|독서)\S*\s*(?:\d+장?\s*)?$/;
const RATIO = /축척|스케일|scale|\bS\s*=|비율|배율/i;

const hours = (word: string | undefined, h: number, colon: boolean): number | null => {
  if (h > 24) return null;
  if (word === '밤') return h === 12 ? 24 : h <= 4 ? h + 24 : h < 12 ? h + 12 : h;
  if (word === '새벽' || word === '오전' || word === '아침') return h === 12 ? 0 : h;
  if (word === '점심' || word === '낮') return h >= 10 ? h : h + 12;
  if (word) return h < 12 ? h + 12 : h;
  // '3시'라고만 쓰면 낮 세 시다. 03:00처럼 쓴 것은 그대로 둔다.
  return !colon && h >= 1 && h <= 6 ? h + 12 : h;
};

function timesIn(line: string, days: Token[]): TimeToken[] {
  const out: TimeToken[] = [];
  for (const x of line.matchAll(TIME)) {
    const [all, word, hh, mm, m2, half] = x;
    const at = x.index + (all.length - all.trimStart().length);
    const end = x.index + all.length;
    if (days.some((d) => at < d.end && end > d.at)) continue;
    // '10:00~11:30'의 끝나는 시각
    if (/\d(?:시|분|반)?\s*[~\-–]\s*$/.test(line.slice(0, at))) continue;
    const colon = mm !== undefined;
    if (colon && !word) {
      const before = line.slice(0, at);
      if (RATIO.test(line) || VERSE.test(before)) continue;
      const start = /^[\s\-•·*☐□(\[]*$/.test(before);
      const dated = days.some((d) => d.end <= at && at - d.end <= 6);
      const said = /^\s*(?:에|까지|부터|~|–|-\s*\d{1,2}:\d{2}|쯤|경|이전|전|출발|도착|시작)/.test(line.slice(end));
      if (!start && !dated && !said && hh.length < 2) continue;
      // 두 글자 시각이라도 1:50 같은 비율로 보일 만한 것은 뺀다
      if (!start && !dated && !said && !/\s$|^$/.test(before)) continue;
    }
    const h = hours(word, +hh, colon);
    const min = half ? 30 : +(mm ?? m2 ?? 0);
    if (h === null || min > 59) continue;
    out.push({ at, end, min: h * 60 + min });
  }
  for (const x of line.matchAll(NOON)) out.push({ at: x.index, end: x.index + x[0].length, min: x[1] === '정오' ? 720 : DAY_MIN });
  return out.sort((a, b) => a.at - b.at);
}

function daysIn(line: string, base: Date): DayToken[] {
  const today = dayKey(base);
  const out: DayToken[] = [];
  const add = (x: RegExpMatchArray, day: string | null) => {
    const [at, end] = [x.index!, x.index! + x[0].length];
    if (day && !out.some((t) => at < t.end && end > t.at)) out.push({ at, end, day });
  };
  // 달력에 올리는 것과 같은 규칙으로 읽은 날짜. 자리를 알려 주지 않으므로 숫자가 나오는 곳을 다시 찾는다.
  for (const { date } of datesIn(line, base)) {
    const [y, m, d] = date.split('-').map(Number);
    const x = new RegExp(String.raw`(?:${y}\s?[-./년]\s?)?(?<!\d)0?${m}\s?[-./월]\s?0?${d}(?!\d)\s?일?`).exec(line);
    if (x) add(x, date);
  }
  for (const x of line.matchAll(MONTH_DAY)) {
    const first = new Date(base.getFullYear(), base.getMonth() + (/다음|내/.test(x[1]) ? 1 : 0), 1);
    const day = new Date(first.getFullYear(), first.getMonth(), +x[2]);
    if (day.getMonth() === first.getMonth()) add(x, dayKey(day));
  }
  for (const x of line.matchAll(WEEKDAY)) {
    const i = WEEKDAYS.indexOf(x[3]);
    if (x[1] === '지난') continue;
    const jump = x[1] === '다다음' ? 2 : x[1] === '다음' || x[2] === '담' || x[2] === '차' ? 1 : x[1] === '이번' || x[2] === '금' ? 0 : null;
    // 어느 주인지 적지 않은 '화요일'은 앞으로 올 가장 가까운 화요일이다
    add(x, jump === null ? addDays(today, (i - ((base.getDay() + 6) % 7) + 7) % 7) : addDays(weekStart(today), jump * 7 + i));
  }
  for (const x of line.matchAll(WEEKEND)) add(x, addDays(weekStart(today), (x[1] === '다음' ? 7 : 0) + 5));
  for (const x of line.matchAll(RELATIVE)) add(x, addDays(today, DAYS[x[1]]));
  for (const x of line.matchAll(ONLY_DAY)) {
    for (const k of [0, 1, 2]) {
      const day = new Date(base.getFullYear(), base.getMonth() + k, +x[1]);
      if (day.getDate() !== +x[1] || dayKey(day) < today) continue;
      add(x, dayKey(day));
      break;
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

function spansIn(line: string, base: Date): { days: DayToken[]; spans: SpanToken[] } {
  const days: DayToken[] = [];
  const spans: SpanToken[] = [];
  for (const x of line.matchAll(LATER)) {
    const n = NUMS[x[1]] ?? HAN[x[1]] ?? Number(x[1]);
    const unit = NUMS[x[1]] ? '일' : x[2];
    if (!unit || !n || (unit === '일' && HAN[x[1]])) continue;
    const t = { at: x.index, end: x.index + x[0].length };
    if (unit === '분') spans.push({ ...t, ms: n * 60_000 });
    else if (unit === '시간') spans.push({ ...t, ms: n * 3600_000 });
    else if (unit === '달' || unit === '개월') days.push({ ...t, day: dayKey(new Date(base.getFullYear(), base.getMonth() + n, base.getDate())) });
    else days.push({ ...t, day: addDays(dayKey(base), n * (unit === '일' ? 1 : 7)) });
  }
  return { days, spans };
}

const stamp = (day: string, min: number) => dayOf(day).getTime() + min * 60_000;

interface Hit extends When { /** 시각 없이 날짜만 적힌 것 */ bare?: string }

/** 글에서 앞으로 올 때를 찾아 가까운 것부터 돌려준다 */
export function whensIn(lines: string[], base: number, now: number): When[] {
  const b = new Date(base);
  const hits: Hit[] = [];
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!line) continue;
    const late = spansIn(line, b);
    const days = [...daysIn(line, b), ...late.days].sort((x, y) => x.at - y.at).filter((d, i, l) => !l.slice(0, i).some((p) => d.at < p.end));
    const times = timesIn(line, [...days, ...late.spans]);
    for (const s of late.spans) hits.push({ at: base + s.ms, text: line.slice(s.at, s.end) });
    const used = new Set<TimeToken>();
    days.forEach((d, i) => {
      const next = days[i + 1]?.at ?? Infinity;
      const t = times.find((x) => !used.has(x) && x.at >= d.end && x.at < next) ?? (i === 0 ? times.find((x) => !used.has(x) && x.end <= d.at) : undefined);
      if (t) used.add(t);
      hits.push(t
        ? { at: stamp(d.day, t.min), text: line.slice(Math.min(d.at, t.at), Math.max(d.end, t.end)).slice(0, 40) }
        : { at: stamp(d.day, MORNING), text: line.slice(d.at, d.end), bare: d.day });
    });
    if (days.length) continue;
    for (const t of times) {
      // 제목이나 윗줄에 날짜만 적고 아래에 시각을 적었으면 그날의 시각이다
      const owner = hits.findLast((h) => h.bare);
      const word = line.slice(t.at, t.end);
      if (owner) {
        owner.at = stamp(owner.bare!, t.min);
        owner.text = `${owner.text} ${word}`;
        delete owner.bare;
      } else {
        const today = stamp(dayKey(b), t.min);
        hits.push({ at: today > base ? today : stamp(addDays(dayKey(b), 1), t.min), text: word });
      }
    }
  }
  const today = dayKey(new Date(now));
  const out = new Map<number, When>();
  for (const h of hits) {
    let at = h.at;
    // 오늘이라고만 적었는데 08시가 지났으면 저녁에, 저녁도 지났으면 한 시간 뒤에 울린다
    if (h.bare === today && at <= now) at = Math.max(stamp(today, 18 * 60), now >= stamp(today, 18 * 60) ? Math.ceil((now + 3600_000) / 600_000) * 600_000 : 0);
    if (at > now && !out.has(at)) out.set(at, { at, text: h.text.trim() });
  }
  return [...out.values()].sort((x, y) => x.at - y.at);
}

const inline = (n: JSONContent): string => (n.type === 'text' ? (n.text ?? '') : n.type === 'hardBreak' ? '\n' : (n.content ?? []).map(inline).join(''));

const memo = new WeakMap<Note, { minute: number; list: When[] }>();
/** 메모의 제목과 본문에서 찾은 때. 체크한 항목과 코드는 보지 않는다. */
export function whensOf(n: Note, now = Date.now()): When[] {
  // 프로그램이 보낸 알림과 가계부 내역에 적힌 시각은 지난 일이다
  if (n.alert || n.ledger || n.trashed) return [];
  const minute = Math.floor(now / 60_000);
  const had = memo.get(n);
  if (had?.minute === minute) return had.list;
  const lines = n.diary ? [] : [n.title];
  const walk = (x: JSONContent) => {
    if (x.type === 'codeBlock' || (x.type === 'taskItem' && x.attrs?.checked)) return;
    if (x.type === 'paragraph' || x.type === 'heading') lines.push(...inline(x).split('\n'));
    else x.content?.forEach(walk);
  };
  if (!n.locked && n.content) walk(n.content);
  const list = whensIn(lines.slice(0, 400), n.editedAt, now);
  memo.set(n, { minute, list });
  return list;
}
