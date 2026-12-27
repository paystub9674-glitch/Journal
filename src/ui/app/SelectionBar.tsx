/* 메모를 골랐을 때의 줄 */
import { X, Pin, Star, Combine, Palette, Folder, Tag, ArchiveRestore, Archive, Trash2, EllipsisVertical, CheckCheck, Eye, EyeOff, Sigma } from 'lucide-react';
import { letterText, lettersOf } from '../../core/letters';
import { useNotes, isAway, useStore, setTrashed, deleteForever, setPinned, setFav, setColor, moveToFolder, takeOut, putAway, setUnseen } from '../../core/store';
import { ColorMenu, FolderMenu, TagMenu } from '../menus';
import { PopButton } from '../Popover';

export function SelectionBar({ ids, all, full, trash, merge, clear }: { ids: string[]; all: () => void; /** 목록의 것을 모두 골랐는지 */ full: boolean; trash: boolean; merge: () => void; clear: () => void }) {
  const notes = useNotes();
  const sel = notes.filter((n) => ids.includes(n.id));
  const act = (f: () => Promise<unknown>) => () => { void f(); clear(); };
  const allArchived = sel.every(isAway);
  const allPinned = sel.every((n) => n.pinned);
  const allFav = sel.every((n) => n.fav);
  const allUnseen = sel.every((n) => n.unseen);
  const lite = useStore((s) => s.safe.lite);
  return (
    <div className="head select">
      <button type="button" className="icon" onClick={clear} data-t="x" aria-label="선택 끝내기"><X size={20} /></button>
      <b>{ids.length}개 선택</b>
      <span className="grow" />
      {trash ? (
        <>
          <button type="button" className="btn ghost" onClick={act(() => setTrashed(ids, false))}>되살리기</button>
          <button type="button" className="btn ghost" onClick={() => { if (window.confirm(`메모 ${ids.length}개를 완전히 지울까요? 앱에서는 되돌릴 수 없습니다.`)) act(() => deleteForever(ids))(); }}>완전히 지우기</button>
        </>
      ) : (
        <>
          <button type="button" className="icon" onClick={act(() => setPinned(ids, !allPinned))} aria-label={allPinned ? '고정 해제' : '고정'} title={`${allPinned ? '고정 해제' : '고정'} (Ctrl+P)`}><Pin size={19} /></button>
          <button type="button" className={`icon${allFav ? ' fav' : ''}`} onClick={act(() => setFav(ids, !allFav))} data-t="/즐겨찾기" aria-label={allFav ? 'Favourite 해제' : 'Favourite'} title={allFav ? 'Favourite 해제' : 'Favourite'}><Star size={19} /></button>
          {ids.length > 1 && <button type="button" className="icon" onClick={merge} data-t="/병합" aria-label="하나로 병합" title="고른 메모를 하나로 병합"><Combine size={19} /></button>}
          <PopButton label="색상" icon={<Palette size={19} />}>{(close) => <ColorMenu value={null} onPick={(c) => { close(); act(() => setColor(ids, c))(); }} />}</PopButton>
          <PopButton label="폴더" title="폴더 (Ctrl+M)" icon={<Folder size={19} />}>{(close) => <FolderMenu value={sel.every((n) => n.folderId === sel[0]?.folderId) ? (sel[0]?.folderId ?? null) : ''} onPick={(f) => { close(); act(() => moveToFolder(ids, f))(); }} />}</PopButton>
          <PopButton label="태그" icon={<Tag size={19} />}>{() => <TagMenu notes={sel} />}</PopButton>
          <button type="button" className="icon" onClick={act(() => (allArchived ? takeOut(ids) : putAway(ids)))} aria-label={allArchived ? 'Archive에서 꺼내기' : '보관'} title={`${allArchived ? 'Archive에서 꺼내기' : '보관'} (Ctrl+E)`}>{allArchived ? <ArchiveRestore size={19} /> : <Archive size={19} />}</button>
          <button type="button" className="icon" onClick={act(() => setTrashed(ids, true))} data-t="/삭제" aria-label="Deleted로" title="Deleted로 (Ctrl+D)"><Trash2 size={19} /></button>
        </>
      )}
      <PopButton label="더보기" t=".." icon={<EllipsisVertical size={19} />}>
        {(close) => (
          <div className="menu">
            <button type="button" className="menu-item" onClick={() => { close(); if (full) clear(); else all(); }}>{full ? <><X size={17} /> 전체 선택 해제</> : <><CheckCheck size={17} /> 전체 선택</>}</button>
            {!trash && !lite && <button type="button" className="menu-item" onClick={() => { close(); act(() => setUnseen(ids, !allUnseen))(); }}>{allUnseen ? <><Eye size={17} /> Claude에게 보이기</> : <><EyeOff size={17} /> Claude에게 보이지 않기</>}</button>}
            <p className="menu-item said"><Sigma size={17} /><span className="grow">글자 수</span><span className="dim">{letterText(lettersOf(sel.map((n) => n.text).join('\n')))}</span></p>
          </div>
        )}
      </PopButton>
    </div>
  );
}
