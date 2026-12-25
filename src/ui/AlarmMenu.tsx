import { BellRing, CalendarPlus, ChevronLeft, ChevronRight, Minus, Plus, Repeat as RepeatIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { dayKey, dayOf, WEEKDAYS } from '../core/dates';
import type { Note, Reminder, Repeat, Rule } from '../core/model';
import { formatWhen, makeReminder, NTH, REPEAT_LABEL, repeatLabel, weekdayOf } from '../core/reminders';
import { clearReminder, setReminder } from '../core/store';
import type { When } from '../core/when';
import { DateField, MonthGrid } from './DateField';
import { ensureNotifications } from './notify';

const atHour = (days: number, h: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(h, 0, 0, 0);
  return d.getTime();
};
const nextMonday = () => atHour(((8 - new Date().getDay()) % 7) || 7, 9);
export const presets = () =>
  [
    { label: '1시간 뒤', at: Math.ceil((Date.now() + 3600_000) / 60_000) * 60_000 },
    { label: '오늘 저녁', at: atHour(0, 18) },
    { label: '내일 아침', at: atHour(1, 9) },
    { label: '다음 주 월요일', at: nextMonday() }
  ].filter((p) => p.at > Date.now());

const p2 = (n: number) => String(n).padStart(2, '0');
const timeStr = (d: Date) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;

/* ---------- 숫자로 적는 때 ---------- */
const realDay = (y: number, m: number, d: number) => {
  const x = new Date(y, m - 1, d);
  return x.getMonth() === m - 1 && x.getDate() === d ? dayKey(x) : null;
};
const realTime = (h: number, m: number) => (h < 24 && m < 60 ? `${p2(h)}:${p2(m)}` : null);

/**
 * 적은 글에서 숫자만 읽는다. 2612251300은 2026-12-25 13:00이다.
 * 덜 적었으면 나머지는 지금 고른 날과 시각을 쓴다: 1300은 시각만, 261225는 날짜만, 12251300은 올해 12월 25일.
 * whole은 연도부터 분까지 다 적었는지다. 있을 수 없는 날이나 시각이면 null
 */
export function readWhen(text: string, date: string, time: string, now = Date.now()): { date: string; time: string; whole: boolean } | null {
  const loose = /^\s*(\d{4})-(\d\d?)-(\d\d?)\s+(\d\d?):(\d\d?)\s*$/.exec(text);
  const d = loose ? loose[1] + loose.slice(2).map((x) => x.padStart(2, '0')).join('') : text.replace(/\D/g, '');
  const n = (i: number, k = 2) => Number(d.slice(i, i + k));
  const out = (day: string | null, t: string | null, whole = false) => (day && t ? { date: day, time: t, whole } : null);
  // 20으로 시작하면 네 자리 연도를 적는 중이다. 2020년은 이미 지났으므로 헷갈릴 일이 없다.
  const long = d.startsWith('20');
  if (d.length === 12) return long ? out(realDay(n(0, 4), n(4), n(6)), realTime(n(8), n(10)), true) : null;
  if (d.length === 10) return long ? null : out(realDay(2000 + n(0), n(2), n(4)), realTime(n(6), n(8)), true);
  if (d.length === 8) {
    if (long) return out(realDay(n(0, 4), n(4), n(6)), time);
    const y = new Date(now).getFullYear();
    const t = realTime(n(4), n(6));
    const day = realDay(y, n(0), n(2));
    return out(day && t && new Date(`${day}T${t}`).getTime() < now ? realDay(y + 1, n(0), n(2)) : day, t);
  }
  if (d.length === 6) return out(realDay(2000 + n(0), n(2), n(4)), time);
  if (d.length === 4) return out(date, realTime(n(0), n(2)));
  if (d.length === 3) return out(date, realTime(n(0, 1), n(1)));
  if (d.length === 1 || d.length === 2) return out(date, realTime(Number(d), 0));
  return null;
}

/* ---------- 알림 창 ---------- */
type Month = 'date' | 'nth' | 'last';
const bare = (r?: Rule) => JSON.stringify(Object.entries(r ?? {}).filter(([k]) => k !== 'skip' && k !== 'extra').sort());

export function AlarmMenu({ note, found = [], close, more }: { note: Note; /** 본문에서 찾은 때. 첫 번째 것으로 이미 걸어 두었다. */ found?: When[]; close: () => void; more: () => void }) {
  const was = note.reminder;
  const init = new Date(was?.at ?? atHour(1, 9));
  const [page, setPage] = useState<'main' | 'repeat'>('main');
  const [date, setDate] = useState(dayKey(init));
  const [moved, setMoved] = useState(!was);
  const [time, setTime] = useState(timeStr(init));
  /** 적고 있는 글. null이면 다 적은 것이다. */
  const [typed, setTyped] = useState<string | null>(null);
  const [kind, setKind] = useState<Repeat>(was?.repeat ?? 'none');
  const [every, setEvery] = useState(was?.rule?.every ?? 1);
  const [days, setDays] = useState(was?.rule?.days ?? null);
  const [month, setMonth] = useState<Month>(was?.rule?.last ? 'last' : was?.rule?.nth ? 'nth' : 'date');
  const [nth, setNth] = useState(was?.rule?.nth ?? null);
  const [early, setEarly] = useState(!!was?.rule?.early);
  const [until, setUntil] = useState(was?.rule?.until ?? null);
  const [count, setCount] = useState(was?.rule?.count ?? null);

  /** 날짜를 건드리지 않았으면 처음 정한 날을 그대로 둔다. 매월 31일 알림을 2월에 열어 시각만 바꿔도 31일이 28일로 바뀌지 않는다. */
  const baseOf = (d: string, m: boolean) => (was && !m && kind === was.repeat ? dayKey(new Date(was.start)) : d);
  const nthOf = (key: string) => {
    const d = dayOf(key);
    return { n: d.getDate() > 28 ? -1 : Math.ceil(d.getDate() / 7), day: weekdayOf(d) };
  };
  const build = (d: string, t: string, m: boolean): Reminder | null => {
    const base = baseOf(d, m);
    const rule: Rule = {};
    if (every > 1) rule.every = every;
    if (kind === 'weekly' && days?.length && days.join() !== String(weekdayOf(dayOf(base)))) rule.days = days;
    if (kind === 'monthly' && month === 'nth') rule.nth = nth ?? nthOf(base);
    if (kind === 'monthly' && month === 'last') rule.last = true;
    if ((kind === 'monthly' || kind === 'yearly') && early) rule.early = true;
    if (until) rule.until = until;
    if (count) rule.count = count;
    const start = new Date(`${base}T${t}`).getTime();
    // 바뀐 것이 없으면 '이번만 옮기기'로 옮겨 둔 것도 그대로 둔다
    if (was && start === was.start && kind === was.repeat && bare(rule) === bare(was.rule)) Object.assign(rule, was.rule);
    return makeReminder(start, kind, rule, Date.now());
  };
  const read = typed?.trim() ? readWhen(typed, date, time) : null;
  /** 지금 화면에 적힌 대로 걸면 될 알림 */
  const next = typed?.trim() ? read && build(read.date, read.time, moved || read.date !== date) : build(date, time, moved);
  /** 숫자를 다 적어 방금 걸어 둔 때 */
  const [done, setDone] = useState<number | null>(null);

  const save = async (r: Reminder | null) => {
    if (!r) return;
    close();
    await setReminder(note.id, r);
    await ensureNotifications();
  };
  const take = (w: { date: string; time: string }) => {
    const m = moved || w.date !== date;
    setDate(w.date);
    setMoved(m);
    setTime(w.time);
    setTyped(null);
    return build(w.date, w.time, m);
  };
  /** 연도부터 분까지 다 적으면 확인을 누르지 않아도 그때로 알림을 건다 */
  const write = (text: string) => {
    setDone(null);
    const w = readWhen(text, date, time);
    if (!w?.whole) return setTyped(text);
    const r = take(w);
    if (!r) return;
    setDone(r.at);
    void setReminder(note.id, r).then(ensureNotifications);
  };
  const field = useRef<HTMLInputElement>(null);
  /** 칸을 누르지 않고 자판의 숫자를 쳐도 칸에 적힌다 */
  const keys = (e: React.KeyboardEvent) => {
    if (!/^\d$/.test(e.key) || e.ctrlKey || e.altKey || e.metaKey || (e.target as HTMLElement).matches('input, select')) return;
    e.preventDefault();
    field.current?.focus();
    write(e.key);
  };

  if (page === 'repeat')
    return (
      <>
        <button type="button" className="menu-back" onClick={() => setPage('main')}><ChevronLeft size={17} /> 반복</button>
        <RepeatPage
          {...{ kind, setKind, every, setEvery, month, setMonth, early, setEarly, until, count }}
          base={baseOf(date, moved)}
          days={days ?? [weekdayOf(dayOf(baseOf(date, moved)))]} setDays={setDays}
          nth={nth ?? nthOf(baseOf(date, moved))} setNth={setNth}
          setEnd={(u, c) => { setUntil(u); setCount(c); }}
        />
        <div className="menu reminder-menu repeat-foot">
          <p className="repeat-sum">{next ? <><b>{repeatLabel(next) || '한 번만 울립니다'}</b><span className="dim">다음 알림 {formatWhen(next.at)}</span></> : <span className="warn">이 규칙으로는 앞으로 울릴 때가 없습니다</span>}</p>
          <button type="button" className="btn" onClick={() => setPage('main')}>확인</button>
        </div>
      </>
    );

  return (
    <div className="menu reminder-menu" onKeyDown={keys}>
      {found.length > 0 && (
        <div className="found-row">
          <p role="status"><BellRing size={16} /> 본문의 ‘{found[0].text}’를 읽어 <b>{formatWhen(found[0].at)}</b>에 알림을 걸었습니다</p>
          {found.length > 1 && <div className="finder-chips">{found.slice(1, 4).map((w) => {
            const d = new Date(w.at);
            return <button type="button" key={w.at} className="btn ghost pick-chip" title={`본문의 ‘${w.text}’`} onClick={() => void save(build(dayKey(d), timeStr(d), true))}>{formatWhen(w.at)}</button>;
          })}</div>}
        </div>
      )}
      <div className="preset-row">
        {presets().map((p) => {
          const d = new Date(p.at);
          return <button type="button" key={p.label} title={formatWhen(p.at)} onClick={() => void save(build(dayKey(d), timeStr(d), true))}>{p.label}</button>;
        })}
      </div>
      <div className="alarm-day">
        <MonthGrid value={date} onPick={(k) => { if (read) setTime(read.time); setTyped(null); setDone(null); setDate(k); setMoved(true); }} />
        <button type="button" className="menu-item" onClick={() => setPage('repeat')}>
          <RepeatIcon size={17} /><span className="grow">반복</span><span className="dim">{kind === 'none' ? '안 함' : next ? repeatLabel(next) : REPEAT_LABEL[kind]}</span><ChevronRight size={16} />
        </button>
      </div>
      <div className="alarm-time">
        <form className="when-row" onSubmit={(e) => { e.preventDefault(); void save(next); }}>
          <input ref={field} className="when" inputMode="numeric" enterKeyHint="done" autoComplete="off" aria-label="알림 날짜와 시각" title="숫자만 이어서 적어도 됩니다. 2612251300은 2026-12-25 13:00입니다"
            data-focus={matchMedia('(pointer: coarse)').matches ? undefined : ''}
            value={typed ?? `${date} ${time}`} placeholder="2612251300"
            onFocus={(e) => e.currentTarget.select()} onChange={(e) => write(e.target.value)} onBlur={() => { if (typed !== null && read) take(read); else setTyped(null); }} />
          <button type="submit" className="btn" disabled={!next}>확인</button>
        </form>
        {typed?.trim() && !read ? <p className="dim alarm-next">{[10, 12].includes(typed.replace(/\D/g, '').length) && !/^\D*20\d{2}\D*\d\d?\D*\d\d?\D*\d{0,2}$/.test(typed) ? '없는 날짜나 시각입니다' : '예: 2612251300 → 2026-12-25 13:00'}</p>
          : !next ? <p className="warn">{kind === 'none' ? '지난 시각입니다. 앞으로 올 시각을 골라 주세요.' : '이 규칙으로는 앞으로 울릴 때가 없습니다.'}</p>
          : read ? <p className="dim alarm-next">{read.date} {read.time}</p>
          : done !== null ? <p className="alarm-next" role="status"><BellRing size={15} /> {formatWhen(done)}에 알림을 걸었습니다</p>
          : kind !== 'none' && next.at !== new Date(`${date}T${time}`).getTime() ? <p className="dim alarm-next">처음 울리는 때 {formatWhen(next.at)}</p> : null}
      </div>
      <div className="alarm-foot">
        {(was || note.snoozeAt || note.firedAt) && <button type="button" className="menu-item" onClick={() => { void clearReminder(note.id); close(); }}>알림 지우기</button>}
        <button type="button" className="menu-item" onClick={more}><CalendarPlus size={17} /><span className="grow">할 일로 올리기</span>{!!note.todos?.length && <span className="dim">{note.todos.length}</span>}</button>
      </div>
    </div>
  );
}

const UNITS = { none: '', daily: '일', weekly: '주', monthly: '개월', yearly: '년' };
const Stepper = ({ value, min = 1, max, set, unit, label }: { value: number; min?: number; max: number; set: (n: number) => void; unit: string; label: string }) => (
  <span className="stepper" role="group" aria-label={label}>
    <button type="button" className="icon small" disabled={value <= min} onClick={() => set(value - 1)} aria-label={`${label} 줄이기`} data-t="-"><Minus size={16} /></button>
    <b>{value}{unit}</b>
    <button type="button" className="icon small" disabled={value >= max} onClick={() => set(value + 1)} aria-label={`${label} 늘리기`} data-t="+"><Plus size={16} /></button>
  </span>
);

function RepeatPage(p: {
  base: string;
  kind: Repeat; setKind: (k: Repeat) => void;
  every: number; setEvery: (n: number) => void;
  days: number[]; setDays: (d: number[]) => void;
  month: Month; setMonth: (m: Month) => void;
  nth: { n: number; day: number }; setNth: (n: { n: number; day: number }) => void;
  early: boolean; setEarly: (on: boolean) => void;
  until: string | null; count: number | null; setEnd: (until: string | null, count: number | null) => void;
}) {
  const [y, m, d] = p.base.split('-').map(Number);
  const far = () => dayKey(new Date(y, m - 1 + 3, d));
  const radio = (v: Month, label: React.ReactNode) => (
    <label className="check-row"><input type="radio" name="month" checked={p.month === v} onChange={() => p.setMonth(v)} />{label}</label>
  );
  return (
    <div className="menu reminder-menu repeat-page">
      <div className="seg" role="group" aria-label="반복">
        {(Object.keys(REPEAT_LABEL) as Repeat[]).map((k) => (
          <button type="button" key={k} className={p.kind === k ? 'on' : ''} aria-pressed={p.kind === k} onClick={() => { if (k !== p.kind) p.setEvery(1); p.setKind(k); }}>{k === 'none' ? '안 함' : REPEAT_LABEL[k]}</button>
        ))}
      </div>
      {p.kind !== 'none' && <div className="repeat-line"><span className="grow">간격</span><Stepper label="간격" value={p.every} max={p.kind === 'daily' ? 90 : p.kind === 'yearly' ? 10 : 24} set={p.setEvery} unit={`${UNITS[p.kind]}마다`} /></div>}
      {p.kind === 'weekly' && (
        <div className="weekdays" role="group" aria-label="요일">
          {WEEKDAYS.map((w, i) => {
            const on = p.days.includes(i + 1);
            return <button type="button" key={w} className={on ? 'on' : ''} aria-label={`${w}요일`} aria-pressed={on} disabled={on && p.days.length === 1}
              onClick={() => p.setDays((on ? p.days.filter((x) => x !== i + 1) : [...p.days, i + 1]).sort((a, b) => a - b))}>{w}</button>;
          })}
        </div>
      )}
      {p.kind === 'monthly' && (
        <div className="repeat-month" role="radiogroup" aria-label="매월 울릴 날">
          {radio('date', <span>{d}일{d > 28 && <span className="dim"> (없는 달은 말일)</span>}</span>)}
          {radio('nth', <>
            <select aria-label="몇째 주" value={p.nth.n} onChange={(e) => { p.setNth({ ...p.nth, n: Number(e.target.value) }); p.setMonth('nth'); }}>
              {NTH.map((x, i) => <option key={x} value={i + 1}>{x}</option>)}
              <option value={-1}>마지막</option>
            </select>
            <select aria-label="요일" value={p.nth.day} onChange={(e) => { p.setNth({ ...p.nth, day: Number(e.target.value) }); p.setMonth('nth'); }}>
              {WEEKDAYS.map((w, i) => <option key={w} value={i + 1}>{w}요일</option>)}
            </select>
          </>)}
          {radio('last', <span>마지막 날</span>)}
        </div>
      )}
      {(p.kind === 'monthly' || p.kind === 'yearly') && <label className="check-row"><input type="checkbox" checked={p.early} onChange={(e) => p.setEarly(e.target.checked)} />토·일요일이면 그 앞 금요일에 울리기</label>}
      {p.kind !== 'none' && (
        <>
          <div className="repeat-line">
            <span className="grow">끝</span>
            <div className="seg" role="group" aria-label="끝">
              {([['계속', () => p.setEnd(null, null), !p.until && !p.count], ['날짜', () => p.setEnd(far(), null), !!p.until], ['횟수', () => p.setEnd(null, 10), !!p.count]] as const).map(([l, set, on]) => (
                <button type="button" key={l} className={on ? 'on' : ''} aria-pressed={on} onClick={() => { if (!on) set(); }}>{l}</button>
              ))}
            </div>
          </div>
          {p.until && <div className="field-row"><DateField value={p.until} label="끝나는 날" onChange={(k) => p.setEnd(k, null)} /><span>까지</span></div>}
          {p.count && <div className="repeat-line"><span className="grow">울리는 횟수</span><Stepper label="횟수" value={p.count} max={200} set={(n) => p.setEnd(null, n)} unit="번" /></div>}
        </>
      )}
    </div>
  );
}
