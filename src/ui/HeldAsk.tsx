/* 드롭박스에서 메모가 지웠다는 기록 없이 없어졌을 때, 이 기기에서도 지울지 묻는다 */
import { TriangleAlert, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Held } from '../core/sync';
import { settleHeld, toast, useNotes } from '../core/store';
import { Backdrop, useKeep } from './Modal';
import { headline } from './NoteView';

export function HeldAsk({ held: { ids }, close }: { held: Held; close: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useKeep(box);
  const [busy, setBusy] = useState(false);
  const has = new Set(ids);
  const notes = useNotes().filter((n) => has.has(n.id)).sort((a, b) => b.editedAt - a.editedAt);
  const go = (answer: 'keep' | 'drop') => {
    setBusy(true);
    const many = ids.length;
    void settleHeld(answer).then(
      () => toast(answer === 'keep' ? `메모 ${many}개를 남겼습니다. 드롭박스에도 다시 올립니다` : `메모 ${many}개를 지웠습니다. 30일 동안 Setting의 ‘찾기와 복구’에서 되살릴 수 있습니다`),
      (e: Error) => { setBusy(false); toast(e.message); }
    );
  };
  return (
    <Backdrop close={close} late>
      <div className="ask-save held-ask" role="dialog" aria-label="없어진 메모" ref={box} tabIndex={-1} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); close(); } }}>
        <div className="editor-top"><TriangleAlert size={19} aria-hidden /><h2 className="grow">드롭박스에서 메모 {ids.length}개가 없어졌습니다</h2><button type="button" className="icon" onClick={close} aria-label="나중에"><X size={20} /></button></div>
        <p>파일이 사라졌는데 앱에서 지웠다는 기록이 없습니다. 드롭박스에서 파일을 직접 지웠거나 다른 프로그램이 치웠을 수 있습니다. 잘 모르겠으면 남기는 쪽이 안전합니다.</p>
        <ul className="held-list" tabIndex={0} aria-label="없어지려 하는 메모">{notes.map((n) => <li key={n.id}>{n.locked ? n.title || '잠겨진 메모' : headline(n).title}</li>)}</ul>
        <p className="dim">정할 때까지 이 기기에 그대로 두고, 다른 메모는 계속 동기화합니다.</p>
        <button type="button" className="btn" disabled={busy} onClick={() => go('keep')}>{ids.length > 1 ? '모두 남기고' : '남기고'} 다시 올리기</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => go('drop')}>이 기기에서도 지우기</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={close}>나중에 정하기</button>
      </div>
    </Backdrop>
  );
}
