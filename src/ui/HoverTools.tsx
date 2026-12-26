import { Bell, Check, MoreVertical, Palette, Pin, Trash2, Undo2 } from 'lucide-react';
import { useSyncExternalStore, type ReactNode } from 'react';
import { inDiary, type Note } from '../core/model';
import { deleteForever, isAway, putAway, setColor, setPinned, setTrashed, takeOut } from '../core/store';
import { NoteItems } from '../editor/NoteMenu';
import { holding } from './dnd';
import { ArchiveIcon } from './icons';
import { ColorMenu, offered, ReminderMenu } from './menus';
import { PopButton } from './Popover';

/*
 * 목록의 메모에 마우스를 올리면 나타나는 단추. 카드마다 그려 두면 무거워 올려놓은 메모에만 그린다.
 * 손가락이나 펜에는 '올려놓기'가 없으므로 마우스에서만 나온다.
 */
let hot = '';
const subs = new Set<() => void>();
/** 마우스가 있는 기기인지. 태블릿에 마우스를 이으면 바뀐다. */
const mouse = window.matchMedia('(any-hover: hover)');
const set = (id: string) => {
  if (id === hot) return;
  hot = id;
  subs.forEach((f) => f());
};
window.addEventListener('pointerover', (e) => {
  // 단추가 연 창을 쓰는 동안에는 그 메모에 그대로 둔다
  if (hot && document.querySelector('.hover-tools [aria-expanded="true"]')) return;
  const el = e.pointerType === 'mouse' && mouse.matches && !holding() ? (e.target as Element).closest?.<HTMLElement>('.notes article[data-id]') : null;
  set(el?.dataset.id ?? '');
});
document.documentElement.addEventListener('pointerleave', () => { if (!document.querySelector('.hover-tools [aria-expanded="true"]')) set(''); });
/** 마우스가 이 메모 위에 있는지 */
const useHot = (id: string) => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => hot === id);

/** 카드와 목록형의 왼쪽 위에 걸치는 동그라미. 골라 둔 메모에는 늘 보인다. */
export function PickBadge({ note, on, pick }: { note: Note; on: boolean; pick: (e: React.MouseEvent) => void }) {
  const seen = useHot(note.id);
  if (!seen && !on) return null;
  const label = on ? '선택 풀기' : '선택';
  return (
    <button type="button" className={`pick-badge${on ? ' on' : ''}`} role="checkbox" aria-checked={on} aria-label={label} title={label} tabIndex={-1} data-t={on ? '[x]' : '[ ]'}
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); pick(e); }}><Check size={15} strokeWidth={3} /></button>
  );
}

/** 오른쪽 위에는 고정, 아래에는 색상, 리마인더, 보관, 메뉴. 카드에서는 가운데, 계층형의 줄에서는 오른쪽에 모은다. */
export function HoverTools({ note, picking, openNote }: { note: Note; /** 여러 개를 고르는 중이면 한 메모에만 하는 일은 숨긴다 */ picking: boolean; openNote: (id: string) => void }) {
  if (!useHot(note.id) || picking) return null;
  const ids = [note.id];
  const z = 17;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const box = (kids: ReactNode, pin?: ReactNode) => (
    <div className="hover-tools" onClick={stop} onPointerDown={stop} onKeyDown={stop} onDoubleClick={stop}>
      {pin && <div className="hover-top">{pin}</div>}
      <div className="hover-bottom">{kids}</div>
    </div>
  );
  if (note.trashed)
    return box(
      <>
        <button type="button" className="icon" onClick={() => void setTrashed(ids, false)} data-t="/되살리기" aria-label="되살리기" title="되살리기"><Undo2 size={z} /></button>
        <button type="button" className="icon" onClick={() => { if (window.confirm('이 메모를 완전히 지울까요?')) void deleteForever(ids); }} data-t="/지우기" aria-label="완전히 지우기" title="완전히 지우기"><Trash2 size={z} /></button>
      </>
    );
  const gone = isAway(note);
  const pin = note.pinned ? '상단 고정 해제' : '상단 고정';
  const away = gone ? 'Archive에서 꺼내기' : '보관';
  const found = offered(note)[0];
  const bell = note.reminder || note.snoozeAt ? ' lit bell' : found ? ' filled' : '';
  return box(
    <>
      <PopButton label="색상" t="/색" title="색상" icon={<Palette size={z} />}>{(close) => <ColorMenu value={note.color} onPick={(c) => { close(); void setColor(ids, c); }} />}</PopButton>
      <PopButton label="리마인더" t="/알림" className={`icon${bell}`} title={found ? `리마인더: 본문의 ‘${found.text}’로 바로 걸기` : '리마인더'} icon={<Bell size={z} />}>{(close) => <ReminderMenu note={note} close={close} />}</PopButton>
      {(!inDiary(note) || note.pinned || !!note.firedAt) && <button type="button" className={`icon${gone ? ' lit away' : ''}`} onClick={() => void (gone ? takeOut(ids) : putAway(ids))} data-t={gone ? '/꺼내기' : '/보관'} aria-label={away} title={away}><ArchiveIcon size={z} on={gone} /></button>}
      <PopButton label="메모 메뉴" t="/메뉴" title="메뉴" icon={<MoreVertical size={z} />}>{(close) => <NoteItems note={note} openNote={openNote} close={close} />}</PopButton>
    </>,
    <button type="button" className={`icon${note.pinned ? ' lit pin' : ''}`} onClick={() => void setPinned(ids, !note.pinned)} aria-pressed={note.pinned} data-t="/고정" aria-label={pin} title={pin}><Pin size={18} /></button>
  );
}
