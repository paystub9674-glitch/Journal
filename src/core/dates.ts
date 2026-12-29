const p2 = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const hhmm = (t: number) => { const d = new Date(t); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
export const dayOf = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const addDays = (key: string, n: number) => {
  const d = dayOf(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
};
/* 한 주는 언제나 월요일부터 센다 */
export const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
/** 달력의 맨 위에 적는 요일 */
export const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
export const weekStart = (key: string) => addDays(key, -((dayOf(key).getDay() + 6) % 7));

const WEEK = String.raw`\s*\(\s*[월화수목금토일](?:요일)?\s*\)`;
/** 날짜로 쓴 숫자 바로 뒤에 오는 말 */
const AFTER = String.raw`(?:${WEEK}|\s*(?:까지|부터|이전|전까지|마감|오전|오후|아침|저녁|밤|~)|에(?=[\s,.]|$)|\s+\d{1,2}(?::\d{2}|시))`;
const FULL = /(?<!\d)(20\d\d)\s?[-./년]\s?(\d{1,2})\s?[-./월]\s?(\d{1,2})(?!\d)\s?일?/g;
const KOREAN = /(?<!\d)(\d{1,2})\s?월\s?(\d{1,2})\s?일/g;
const SLASH = new RegExp(String.raw`(?<![\d/.:=×xX*-])(\d{1,2})/(\d{1,2})(?![\d/.%])(?=${AFTER})`, 'g');
/** 줄 맨 앞의 '12/30 견적 제출'. 분수로 쓰는 말이 뒤에 오면 날짜가 아니다. */
const LEAD = /^[\s\-•·*☐□]*(\d{1,2})\/(\d{1,2})(?![\d/.%])(?=\s+(?!인치|컵|층|쪽|개|배|페이지|축척|스케일|크기|정도|이상|이하|mm|cm|inch|scale|size)\S)/gi;
const DOT = new RegExp(String.raw`(?<![\d.])(\d{1,2})\.\s?(\d{1,2})\.?(?!\d)(?=${WEEK}|\s*(?:까지|마감))`, 'g');
const TIME = new RegExp(String.raw`^(?:${WEEK})?\s*(?:에|,|부터)?\s*(오전|오후|아침|저녁|밤|낮)?\s*(\d{1,2})(?::(\d{2})|시(?:\s?(\d{1,2})분|\s?(반))?)`);
const SCALE = /축척|스케일|scale|\bS\s*=|비율/i;

function timeAt(rest: string): string | undefined {
  const m = TIME.exec(rest);
  if (!m) return;
  let h = Number(m[2]);
  const min = m[5] ? 30 : Number(m[3] ?? m[4] ?? 0);
  if (h > 24 || min > 59) return;
  if (/오후|저녁|밤|낮/.test(m[1] ?? '') && h < 12) h += h === 11 && m[1] === '낮' ? 0 : 12;
  else if (/오전|아침/.test(m[1] ?? '') && h === 12) h = 0;
  // '3시'라고만 쓰면 낮 세 시다. 03:00처럼 쓴 것은 그대로 둔다.
  else if (!m[1] && m[3] === undefined && h >= 1 && h <= 6) h += 12;
  return `${p2(h % 24)}:${p2(min)}`;
}

/** 연도를 쓰지 않은 날짜는 메모를 만든 날에서 두 달 전부터 그 뒤로 가장 가까운 것으로 본다 */
function pickYear(m: number, d: number, base: Date): number {
  const from = new Date(base.getFullYear(), base.getMonth() - 2, base.getDate()).getTime();
  for (const y of [base.getFullYear() - 1, base.getFullYear()]) if (new Date(y, m - 1, d).getTime() >= from) return y;
  return base.getFullYear() + 1;
}

/** 한 줄에 적힌 날짜들 */
export function datesIn(line: string, base: Date): { date: string; time?: string }[] {
  const out = new Map<string, { date: string; time?: string }>();
  const taken: [number, number][] = [];
  const add = (at: number, len: number, y: number | null, m: number, d: number) => {
    if (taken.some(([a, b]) => at < b && at + len > a)) return;
    const year = y ?? pickYear(m, d, base);
    const day = new Date(year, m - 1, d);
    if (m < 1 || m > 12 || day.getMonth() !== m - 1 || day.getDate() !== d) return;
    taken.push([at, at + len]);
    const date = dayKey(day);
    if (!out.has(date)) out.set(date, { date, time: timeAt(line.slice(at + len)) });
  };
  for (const x of line.matchAll(FULL)) add(x.index, x[0].length, +x[1], +x[2], +x[3]);
  for (const x of line.matchAll(KOREAN)) add(x.index, x[0].length, null, +x[1], +x[2]);
  if (!SCALE.test(line)) for (const re of [SLASH, LEAD]) for (const x of line.matchAll(re)) add(x.index, x[0].length, null, +x[1], +x[2]);
  for (const x of line.matchAll(DOT)) add(x.index, x[0].length, null, +x[1], +x[2]);
  return [...out.values()];
}

/** 시각은 그대로 두고 날짜만 바꾼 때 */
export function sameTime(ms: number, date: string): number {
  const [d, t] = [dayOf(date), new Date(ms)];
  d.setHours(t.getHours(), t.getMinutes(), 0, 0);
  return d.getTime();
}
/** 두 날 사이의 날수 */
export const daysBetween = (a: string, b: string) => Math.round((dayOf(b).getTime() - dayOf(a).getTime()) / 86_400_000);
