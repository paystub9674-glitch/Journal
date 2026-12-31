/* 넓은 창: 견주거나 훑어볼 것이 많은 일을 화면 가득 펼쳐, 위아래로만 넘기면 되게 한다 */
import { X } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Note } from '../core/model';
import { Backdrop, useKeep } from './Modal';

export function Wide({ title, close, tools, children, name = '' }: { title: string; close: () => void; /** 제목 오른쪽의 단추 */ tools?: ReactNode; children: ReactNode; name?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useKeep(box);
  return createPortal(
    <Backdrop close={close}>
      <div className={`broad ${name}`} role="dialog" aria-label={title} ref={box} tabIndex={-1}>
        <div className="editor-top">
          <button type="button" className="icon" data-close onClick={close} aria-label="닫기" title="닫기"><X size={20} /></button>
          <h2 className="grow">{title}</h2>
          {tools}
        </div>
        <div className="broad-scroll">{children}</div>
      </div>
    </Backdrop>,
    document.body
  );
}

/** 이보다 긴 글은 앞부분만 보이고 눌러 편다 */
const CUT = 24;
/** 메모의 글. 안에서 따로 넘기지 않고 창과 함께 넘어간다. @param marks 색칠할 줄 */
export function Body({ note, marks }: { note: Pick<Note, 'text' | 'locked' | 'attachments'>; marks?: ReadonlySet<string> }) {
  const [all, setAll] = useState(false);
  if (note.locked) return <p className="broad-text dim">잠겨진 메모라 글을 보여 드릴 수 없습니다</p>;
  const lines = note.text.replace(/\s+$/, '').split('\n');
  if (!note.text.trim()) return <p className="broad-text dim">{note.attachments.length ? `글 없이 첨부만 ${note.attachments.length}개 있습니다` : '글이 없습니다'}</p>;
  // 접힌 곳에 다른 줄이 있으면 거기까지 편다
  const far = marks?.size ? lines.findIndex((l) => marks.has(l)) + 6 : 0;
  const end = all || lines.length <= CUT + 4 ? lines.length : Math.min(lines.length, Math.max(CUT, far));
  return (
    <div className="broad-text">
      {lines.slice(0, end).map((l, i) => (marks?.has(l) ? <mark key={i}>{l}</mark> : <span key={i}>{l || ' '}</span>))}
      {end < lines.length && <button type="button" className="doc-link" onClick={() => setAll(true)}>나머지 {(lines.length - end).toLocaleString('ko-KR')}줄 펼치기</button>}
    </div>
  );
}
