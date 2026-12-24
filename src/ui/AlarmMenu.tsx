import { BellRing, CalendarPlus, ChevronLeft, ChevronRight, Delete, Minus, Plus, Repeat as RepeatIcon } from 'lucide-react';
import { useState } from 'react';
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

/* ---------- 디지털 시계 ---------- */
const SEGMENTS = { a: 'M3 2H9', b: 'M10 3V9', c: 'M10 11V17', d: 'M3 18H9', e: 'M2 11V17', f: 'M2 3V9', g: 'M3 10H9' };
const LIT: Record<string, string> = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgecd', 7: 'abc', 8: 'abcdefg', 9: 'abfgcd' };
const Digit = ({ v, next }: { v: string; next: boolean }) => (
  <svg viewBox="0 0 12 20" aria-hidden="true" className={next ? 'next' : undefined}>
    {Object.entries(SEGMENTS).map(([k, d]) => <path key={k} d={d} className={LIT[v]?.includes(k) ? 'lit' : undefined} />)}
  </svg>
);

/** 누른 숫자를 차례로 넣는다. 첫 자리에 3 이상을 누르면 앞에 0을 붙이고, 있을 수 없는 시각이 되는 숫자는 받지 않는다. */
export function typeDigit(typed: string, d: string): string | null {
  if (!typed) return d > '2' ? `0${d}` : d;
  if (typed.length === 1 && typed === '2' && d > '3') return null;
  if (typed.length === 2 && d > '5') return null;
  return typed + d;
}
/** 다 누르지 않고 확인하면 나머지는 0이다. 14만 누르면 14:00, 9만 누르면 09:00 */
export const fullTime = (typed: string) => {
  const s = (typed.length === 1 ? `0${typed}` : typed).padEnd(4, '0');
  return `${s.slice(0, 2)}:${s.slice(2)}`;
};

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
  /** 누르고 있는 숫자. null이면 다 누른 것이다. */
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
  const clock = typed ? fullTime(typed) : time;
  const next = build(date, clock, moved);

  const save = async (r: Reminder | null) => {
    if (!r) return;
    close();
    await setReminder(note.id, r);
    await ensureNotifications();
  };
  const press = (d: string) => {
    const t = typeDigit(typed ?? '', d);
    if (t === null) return;
    if (t.length < 4) return setTyped(t);
    setTime(fullTime(t));
    setTyped(null);
  };
  const erase = () => setTyped((typed ?? time.replace(':', '')).slice(0, -1));
  const keys = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).matches('input, select')) return;
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') erase();
    else return;
    e.preventDefault();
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

  const shown = (typed ?? time.replace(':', '')).padEnd(4);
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
        <MonthGrid value={date} onPick={(k) => { setDate(k); setMoved(true); }} />
        <button type="button" className="menu-item" onClick={() => setPage('repeat')}>
          <RepeatIcon size={17} /><span className="grow">반복</span><span className="dim">{kind === 'none' ? '안 함' : next ? repeatLabel(next) : REPEAT_LABEL[kind]}</span><ChevronRight size={16} />
        </button>
      </div>
      <div className="alarm-time">
        <button type="button" className="clock" data-focus data-value={clock} aria-label={`시각 ${Number(clock.slice(0, 2))}시 ${Number(clock.slice(3))}분`} title="숫자를 눌러 시각을 넣습니다"
          onClick={(e) => (e.detail ? setTyped('') : void save(next))}>
          <Digit v={shown[0]} next={typed === ''} /><Digit v={shown[1]} next={typed?.length === 1} />
          <svg viewBox="0 0 4 20" aria-hidden="true"><path className="lit" d="M2 7V7.1M2 13V13.1" /></svg>
          <Digit v={shown[2]} next={typed?.length === 2} /><Digit v={shown[3]} next={typed?.length === 3} />
        </button>
        <div className="keypad" role="group" aria-label="시각 넣기">
          {'123456789'.split('').map((d) => <button type="button" key={d} disabled={typeDigit(typed ?? '', d) === null} onClick={() => press(d)}>{d}</button>)}
          <button type="button" onClick={erase} aria-label="지움" title="지움" data-t="지움"><Delete size={19} /></button>
          <button type="button" onClick={() => press('0')}>0</button>
          <button type="button" className="ok" disabled={!next} onClick={() => void save(next)}>확인</button>
        </div>
        {next ? kind !== 'none' && next.at !== new Date(`${date}T${clock}`).getTime() && <p className="dim alarm-next">처음 울리는 때 {formatWhen(next.at)}</p>
          : <p className="warn">{kind === 'none' ? '지난 시각입니다. 앞으로 올 시각을 골라 주세요.' : '이 규칙으로는 앞으로 울릴 때가 없습니다.'}</p>}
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
