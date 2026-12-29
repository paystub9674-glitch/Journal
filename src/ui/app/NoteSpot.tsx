/* 목록의 메모를 우클릭하거나 단축키를 눌렀을 때 그 자리에 여는 창 */
import { Trash2, Undo2 } from 'lucide-react';
import { deleteForever, setTrashed, useNotes } from '../../core/store';
import { NoteItems } from '../../editor/NoteMenu';
import { ReminderMenu, TagMenu } from '../menus';

/** 메모 하나의 더보기. 그새 바뀐 것도 따라간다 */
export function NoteSpot({ id, openNote, close }: { id: string; openNote: (id: string) => void; close: () => void }) {
  const note = useNotes().find((n) => n.id === id);
  if (!note) return null;
  if (!note.trashed) return <NoteItems note={note} openNote={openNote} close={close} />;
  return (
    <div className="menu">
      <button type="button" className="menu-item" onClick={() => { close(); void setTrashed([id], false); }}><Undo2 size={17} /> 되살리기</button>
      <button type="button" className="menu-item danger" onClick={() => { close(); if (window.confirm('이 메모를 완전히 지울까요?')) void deleteForever([id]); }}><Trash2 size={17} /> 완전히 지우기</button>
    </div>
  );
}
export function ReminderSpot({ id, close }: { id: string; close: () => void }) {
  const note = useNotes().find((n) => n.id === id);
  return note ? <ReminderMenu note={note} close={close} /> : null;
}
export const TagSpot = ({ ids }: { ids: string[] }) => <TagMenu notes={useNotes().filter((n) => ids.includes(n.id))} />;
