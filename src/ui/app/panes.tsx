/* 나란히 띄운 메모의 칸과 끌고 다니는 그림자 */
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { editors } from '../../editor/current';
import { allKeywords, type Note } from '../../core/model';
import { useDrag } from '../dnd';
import { NoteRow } from '../NoteView';
import { compareNotes } from '../Sidebar';

/** 메모를 끌어다 놓을 수 있는 편집 칸 */
export function DropPane({ index, on, touch, children }: { index: number; on: boolean; touch: () => void; children: React.ReactNode }) {
  const over = useDrag((d) => d?.over === `pane:${index}`);
  return (
    <section className={`edit-pane${on ? ' on' : ''}${over ? ' over' : ''}`} data-drop={`pane:${index}`} aria-label={`${index + 1}번째 메모`} onPointerDownCapture={touch} onFocusCapture={touch}>
      {children}
    </section>
  );
}

/** 나란히 볼 메모 고르기 */
export function PickNote({ notes, skip, pick, close }: { notes: Note[]; skip?: string; pick: (id: string) => void; close: () => void }) {
  const [q, setQ] = useState('');
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = notes
    .filter((n) => !n.trashed && n.id !== skip && words.every((w) => `${n.title}\n${n.text}\n${allKeywords(n).join('\n')}`.toLowerCase().includes(w)))
    .sort(compareNotes('edited'))
    .slice(0, 60);
  return (
    <div className="pick">
      <div className="editor-top">
        <button type="button" className="icon" onClick={close} aria-label="닫기" title="닫기"><ArrowLeft size={20} /></button>
        <input className="grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="함께 볼 메모 찾기" aria-label="함께 볼 메모 찾기" />
      </div>
      <p className="dim pane-note">함께 볼 메모를 고르세요</p>
      <div className="notes list">
        <div className="rows">
          {list.map((n) => (
            <article key={n.id} className="row" data-color={n.color} tabIndex={0} aria-label={n.title || n.text.slice(0, 40) || '메모'} onClick={() => pick(n.id)} onKeyDown={(e) => e.key === 'Enter' && pick(n.id)}>
              <NoteRow note={n} showFolder dense />
            </article>
          ))}
        </div>
        {!list.length && <p className="empty">찾는 메모가 없습니다</p>}
      </div>
    </div>
  );
}

export function DragGhost() {
  const d = useDrag((x) => x);
  if (!d) return null;
  if (d.kind === 'outside') return <div className={`drop-box${d.over ? '' : ' no'}`} style={d.box}><p>{d.label}</p></div>;
  const over = d.over ?? '';
  const hint =
    over === 'shelf' ? '클립보드에 올려 두기'
    : over.startsWith('event:') ? '이 일정과 잇기'
    : d.kind === 'shelf' || d.kind === 'drive' ? (over.startsWith('into:') || over.startsWith('body:') ? '이 메모에' : over.startsWith('day:') ? `${Number(over.slice(9, 11))}월 ${Number(over.slice(12))}일` : over === 'calendar' ? '잠시 멈추면 달력이 열립니다' : over === 'drive' ? '놓으면 폴더를 고릅니다. 잠시 멈추면 Drive가 열립니다' : over.startsWith('drive:') ? `‘${over.slice(over.lastIndexOf('/') + 1).replace('drive:', '') || 'Drive'}’ 폴더에` : '')
    : d.kind === 'file' ? (over === 'drive' ? 'Drive로 옮기기' : over && '이 메모로 옮기기')
    : d.kind !== 'note' ? ''
    : over.startsWith('body:') ? '메모 주소 넣기'
    : over.startsWith('pane:') ? '함께 보기'
    : over.startsWith('day:') ? `${Number(over.slice(9, 11))}월 ${Number(over.slice(12))}일 08시 리마인더`
    : over === 'calendar' ? '잠시 멈추면 달력이 열립니다'
    : over === 'drive' ? '놓으면 폴더를 고릅니다'
    : '';
  const line = over.startsWith('body:') && editors.get(over.slice(5))?.aim(d.x, d.y);
  return (
    <>
      {line && <div className="drop-line" style={line} />}
      {d.box && <div className="drop-frame" style={d.box} />}
      {(!d.native || hint) && <div className={`ghost-chip${over ? ' ok' : ''}`} style={{ transform: `translate(${d.x > innerWidth - 240 ? `calc(${d.x - 12}px - 100%)` : `${d.x + 12}px`}, ${d.y > innerHeight - 80 ? `calc(${d.y - 12}px - 100%)` : `${d.y + 12}px`})` }}>{!d.native && d.label}{hint && <small>{hint}</small>}</div>}
    </>
  );
}
