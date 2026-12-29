/* 메모를 골랐을 때의 줄 */
import { X, Pin, Star, Combine, Palette, Folder, Tag, ArchiveRestore, Archive, Trash2, EllipsisVertical, CheckCheck, ChevronLeft, ChevronRight, Eye, EyeOff, Sigma, Undo2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { lettersOf, say } from '../../core/letters';
import { docText, type Note } from '../../core/model';
import { useNotes, isAway, useStore, setTrashed, deleteForever, setPinned, setFav, setColor, moveToFolder, takeOut, putAway, setUnseen } from '../../core/store';
import { ColorMenu, FolderMenu, TagMenu } from '../menus';
import { LetterList } from '../Letters';
import { PopButton } from '../Popover';

interface Props { ids: string[]; all: () => void; /** 목록의 것을 모두 골랐는지 */ full: boolean; trash: boolean; merge: () => void; clear: () => void }
/** 고른 메모 모두의 글자 수. 메뉴를 열 때마다 본문을 훑지 않게 담아 둔 글로 센다 */
const saidOf = (sel: Note[]) => `${say(lettersOf(sel.map((n) => n.text).join('\n')).all)}자`;
const allText = (sel: Note[]) => sel.map((n) => docText(n.content, true)).filter(Boolean).join('\n\n');
const askGone = (n: number) => window.confirm(`메모 ${n}개를 완전히 지울까요? 앱에서는 되돌릴 수 없습니다.`);

/** 고른 메모 가운데 하나를 우클릭했을 때. 고른 것 모두에 하는 일이다. */
export function PickedItems({ ids, all, full, trash, merge, clear, close }: Props & { close: () => void }) {
  const sel = useNotes().filter((n) => ids.includes(n.id));
  const lite = useStore((s) => s.safe.lite);
  const [page, setPage] = useState<'색상' | '폴더' | '태그' | '글자 수' | null>(null);
  const act = (f: () => Promise<unknown>) => () => { close(); void f(); clear(); };
  const item = (icon: ReactNode, label: string, run: () => void, more = false, danger = false, value = '') => (
    <button type="button" className={`menu-item${danger ? ' danger' : ''}`} onClick={run}>{icon}<span className="grow">{label}</span>{value && <span className="dim menu-value">{value}</span>}{more && <ChevronRight size={16} className="dim" />}</button>
  );
  if (page)
    return (
      <>
        <button type="button" className="menu-back" onClick={() => setPage(null)}><ChevronLeft size={17} /> {page}</button>
        {page === '색상' && <ColorMenu value={null} onPick={(c) => act(() => setColor(ids, c))()} />}
        {page === '폴더' && <FolderMenu value="" onPick={(f) => act(() => moveToFolder(ids, f))()} />}
        {page === '태그' && <TagMenu notes={sel} />}
        {page === '글자 수' && <LetterList text={allText(sel)} />}
      </>
    );
  const [pin, fav, away, unseen] = [sel.every((n) => n.pinned), sel.every((n) => n.fav), sel.every(isAway), sel.every((n) => n.unseen)];
  return (
    <div className="menu note-menu">
      <p className="menu-title">고른 메모 {ids.length}개</p>
      {trash ? (
        <>
          {item(<Undo2 size={18} />, '되살리기', act(() => setTrashed(ids, false)))}
          {item(<Trash2 size={18} />, '완전히 지우기', () => { if (askGone(ids.length)) act(() => deleteForever(ids))(); }, false, true)}
        </>
      ) : (
        <>
          {item(<Pin size={18} />, pin ? '고정 해제' : '고정', act(() => setPinned(ids, !pin)))}
          {item(<Star size={18} />, fav ? 'Favourite 해제' : 'Favourite', act(() => setFav(ids, !fav)))}
          {item(<Combine size={18} />, '하나로 병합', () => { close(); merge(); })}
          {item(<Palette size={18} />, '색상', () => setPage('색상'), true)}
          {item(<Folder size={18} />, '폴더', () => setPage('폴더'), true)}
          {item(<Tag size={18} />, '태그', () => setPage('태그'), true)}
          {item(away ? <ArchiveRestore size={18} /> : <Archive size={18} />, away ? 'Archive에서 꺼내기' : '보관', act(() => (away ? takeOut(ids) : putAway(ids))))}
          {!lite && item(unseen ? <Eye size={18} /> : <EyeOff size={18} />, unseen ? 'Claude에게 보이기' : 'Claude에게 보이지 않기', act(() => setUnseen(ids, !unseen)))}
        </>
      )}
      {item(full ? <X size={18} /> : <CheckCheck size={18} />, full ? '전체 선택 해제' : '전체 선택', () => { close(); if (full) clear(); else all(); })}
      {item(<Sigma size={18} />, '글자 수', () => setPage('글자 수'), true, false, saidOf(sel))}
      {!trash && item(<Trash2 size={18} />, 'Deleted로', act(() => setTrashed(ids, true)), false, true)}
    </div>
  );
}

export function SelectionBar({ ids, all, full, trash, merge, clear }: Props) {
  const notes = useNotes();
  const sel = notes.filter((n) => ids.includes(n.id));
  const act = (f: () => Promise<unknown>) => () => { void f(); clear(); };
  const allArchived = sel.every(isAway);
  const allPinned = sel.every((n) => n.pinned);
  const allFav = sel.every((n) => n.fav);
  const allUnseen = sel.every((n) => n.unseen);
  const lite = useStore((s) => s.safe.lite);
  const [counting, setCounting] = useState(false);
  return (
    <div className="head select">
      <button type="button" className="icon" onClick={clear} aria-label="선택 끝내기"><X size={20} /></button>
      <b>{ids.length}개 선택</b>
      <span className="grow" />
      {trash ? (
        <>
          <button type="button" className="btn ghost" onClick={act(() => setTrashed(ids, false))}>되살리기</button>
          <button type="button" className="btn ghost" onClick={() => { if (askGone(ids.length)) act(() => deleteForever(ids))(); }}>완전히 지우기</button>
        </>
      ) : (
        <>
          <button type="button" className="icon" onClick={act(() => setPinned(ids, !allPinned))} aria-label={allPinned ? '고정 해제' : '고정'} title={`${allPinned ? '고정 해제' : '고정'} (Alt+Q)`}><Pin size={19} /></button>
          <button type="button" className={`icon${allFav ? ' fav' : ''}`} onClick={act(() => setFav(ids, !allFav))} aria-label={allFav ? 'Favourite 해제' : 'Favourite'} title={`${allFav ? 'Favourite 해제' : 'Favourite'} (Alt+F)`}><Star size={19} /></button>
          {ids.length > 1 && <button type="button" className="icon" onClick={merge} aria-label="하나로 병합" title="고른 메모를 하나로 병합"><Combine size={19} /></button>}
          <PopButton label="색상" icon={<Palette size={19} />}>{(close) => <ColorMenu value={null} onPick={(c) => { close(); act(() => setColor(ids, c))(); }} />}</PopButton>
          <PopButton label="폴더" title="폴더 (Ctrl+M)" icon={<Folder size={19} />}>{(close) => <FolderMenu value={sel.every((n) => n.folderId === sel[0]?.folderId) ? (sel[0]?.folderId ?? null) : ''} onPick={(f) => { close(); act(() => moveToFolder(ids, f))(); }} />}</PopButton>
          <PopButton label="태그" title="태그 (Alt+G)" icon={<Tag size={19} />}>{() => <TagMenu notes={sel} />}</PopButton>
          <button type="button" className="icon" onClick={act(() => (allArchived ? takeOut(ids) : putAway(ids)))} aria-label={allArchived ? 'Archive에서 꺼내기' : '보관'} title={`${allArchived ? 'Archive에서 꺼내기' : '보관'} (Alt+A)`}>{allArchived ? <ArchiveRestore size={19} /> : <Archive size={19} />}</button>
          <button type="button" className="icon" onClick={act(() => setTrashed(ids, true))} aria-label="Deleted로" title="Deleted로 (Alt+D)"><Trash2 size={19} /></button>
        </>
      )}
      <PopButton label="더보기" icon={<EllipsisVertical size={19} />} shut={() => setCounting(false)}>
        {(close) => counting ? (
          <>
            <button type="button" className="menu-back" onClick={() => setCounting(false)}><ChevronLeft size={17} /> 글자 수</button>
            <LetterList text={allText(sel)} />
          </>
        ) : (
          <div className="menu">
            <button type="button" className="menu-item" onClick={() => { close(); if (full) clear(); else all(); }}>{full ? <><X size={17} /> 전체 선택 해제</> : <><CheckCheck size={17} /> 전체 선택</>}</button>
            {!trash && !lite && <button type="button" className="menu-item" onClick={() => { close(); act(() => setUnseen(ids, !allUnseen))(); }}>{allUnseen ? <><Eye size={17} /> Claude에게 보이기</> : <><EyeOff size={17} /> Claude에게 보이지 않기</>}</button>}
            <button type="button" className="menu-item" onClick={() => setCounting(true)}><Sigma size={17} /><span className="grow">글자 수</span><span className="dim menu-value">{saidOf(sel)}</span><ChevronRight size={16} className="dim" /></button>
          </div>
        )}
      </PopButton>
    </div>
  );
}
