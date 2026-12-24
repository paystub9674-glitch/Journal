import { NotebookPen } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { diaryOf } from '../core/diary';
import { dayKey } from '../core/dates';
import { useStore } from '../core/store';
import { MonthGrid } from './DateField';
import { NoteCard } from './NoteView';

/** 일기. 왼쪽에 그달에 쓴 것을, 오른쪽에 쓴 날을 표시한 달력을 둔다. */
export function DiaryView({ openNote, write, heading }: { openNote: (id: string) => void; write: (date: string) => void; heading: ReactNode }) {
  const notes = useStore((s) => s.notes);
  const today = dayKey(new Date());
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const all = useMemo(() => notes.filter((n) => n.diary && !n.trashed).sort((a, b) => b.diary!.localeCompare(a.diary!)), [notes]);
  const marks = useMemo(() => new Set(all.map((n) => n.diary!)), [all]);
  const list = all.filter((n) => n.diary!.startsWith(month));
  return (
    <main className="main diary">
      <div className="diary-main">
        <div className="head">
          <h1>{heading}</h1>
          <span className="count">{list.length || ''}</span>
          <span className="grow" />
          <button type="button" className="btn" data-t="/오늘 일기" onClick={() => write(today)}><NotebookPen size={18} /> 오늘 일기 {diaryOf(notes, today) ? '이어 쓰기' : '쓰기'}</button>
        </div>
        <div className="diary-list">
          {list.map((n) => (
            <article key={n.id} className="card" data-color={n.color} data-id={n.id} tabIndex={0} aria-label={n.title} onClick={() => openNote(n.id)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && openNote(n.id)}>
              <NoteCard note={n} showFolder={false} />
            </article>
          ))}
          {!list.length && <p className="empty">{Number(month.slice(0, 4))}년 {Number(month.slice(5))}월에 쓴 일기가 없습니다. 달력에서 날짜를 누르면 그날의 일기를 씁니다</p>}
        </div>
      </div>
      <section className="diary-side" aria-label="일기 달력">
        <MonthGrid value={day} max={today} marks={marks} onMonth={setMonth} onPick={(d) => { setDay(d); setMonth(d.slice(0, 7)); write(d); }} />
      </section>
    </main>
  );
}
