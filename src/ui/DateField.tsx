import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addDays, DAY_LETTERS, dayKey, dayOf, weekStart } from '../core/dates';

/**
 * 날짜 고르기. 브라우저와 휴대폰이 띄우는 달력은 기기의 언어에 따라 일요일부터 시작하므로 직접 그린다.
 * 한 주는 언제나 월요일부터다.
 */
export function DateField({ value, onChange, label, max }: { value: string; onChange: (key: string) => void; label: string; max?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="date-field">
      <button type="button" className="date-btn" aria-label={label} aria-expanded={open} data-value={value} onClick={() => setOpen(!open)}>
        <CalendarDays size={16} />
        <span>{dayOf(value).toLocaleDateString('ko-KR', { year: value.slice(0, 4) === String(new Date().getFullYear()) ? undefined : 'numeric', month: 'long', day: 'numeric', weekday: 'short' })}</span>
      </button>
      {open && <MonthGrid value={value} max={max} onPick={(k) => { setOpen(false); onChange(k); }} />}
    </div>
  );
}

export function MonthGrid({ value, onPick, max, marks, onMonth }: {
  value: string;
  onPick: (key: string) => void;
  max?: string;
  /** 점을 찍어 보여 줄 날 */
  marks?: Set<string>;
  /** 달을 넘길 때마다 부른다 */
  onMonth?: (month: string) => void;
}) {
  const [month, setMonth] = useState(value.slice(0, 7));
  const today = dayKey(new Date());
  const days = useMemo(() => {
    const from = weekStart(`${month}-01`);
    return Array.from({ length: 42 }, (_, i) => addDays(from, i));
  }, [month]);
  const move = (n: number) => {
    const [y, m] = month.split('-').map(Number);
    const next = dayKey(new Date(y, m - 1 + n, 1)).slice(0, 7);
    setMonth(next);
    onMonth?.(next);
  };
  return (
    <div className="mini-cal" role="group" aria-label="달력">
      <div className="mini-head">
        <button type="button" className="icon small" onClick={() => move(-1)} aria-label="이전 달" data-t="&lt;"><ChevronLeft size={18} /></button>
        <b className="grow">{Number(month.slice(0, 4))}년 {Number(month.slice(5))}월</b>
        <button type="button" className="icon small" onClick={() => move(1)} aria-label="다음 달" data-t="&gt;"><ChevronRight size={18} /></button>
      </div>
      <div className="mini-grid">
        {DAY_LETTERS.map((w, i) => <span key={i} aria-hidden="true">{w}</span>)}
        {days.map((d) => (
          <button type="button" key={d} disabled={!!max && d > max} onClick={() => onPick(d)} aria-pressed={d === value} aria-current={d === today ? 'date' : undefined}
            aria-label={dayOf(d).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' })} className={`${d.slice(0, 7) === month ? '' : 'other'}${marks?.has(d) ? ' mark' : ''}`}>
            {Number(d.slice(8))}
          </button>
        ))}
      </div>
    </div>
  );
}
