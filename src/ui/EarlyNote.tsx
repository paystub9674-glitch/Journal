import { ArrowLeft, Lock } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Note } from '../core/model';
import { bring, useStore } from '../core/store';

/** 찾기용 글자만 받아 둔 메모를 열었을 때. 글을 먼저 보여 주고, 서식까지 받으면 편집기로 바뀐다. */
export function EarlyNote({ note, inline, onClose }: { note: Note; inline: boolean; onClose: () => void }) {
  const [error, setError] = useState(false);
  const at = useStore((s) => s.sync);
  useEffect(() => {
    let live = true;
    bring(note.id).then(() => live && setError(false), () => live && setError(true));
    return () => { live = false; };
  }, [note.id, at]);
  return (
    <div className={`editor${inline ? ' inline' : ''}`} data-color={note.color} role={inline ? undefined : 'dialog'} aria-label="메모 미리 보기">
      <div className="editor-top">
        <button type="button" className="icon" onClick={onClose} data-t="x" aria-label="닫기" title="닫기 (Esc)"><ArrowLeft size={20} /></button>
        <span className="grow dim" role="status">{error ? '인터넷에 연결되면 마저 받습니다' : '서식과 사진을 받는 중입니다'}</span>
      </div>
      <div className="editor-scroll early">
        {note.title && <h2>{note.title}</h2>}
        {note.locked ? <p className="dim"><Lock size={14} /> 잠겨진 메모</p> : <p>{note.text}</p>}
      </div>
    </div>
  );
}
