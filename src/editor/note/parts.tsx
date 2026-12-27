/* 메모 화면의 작은 부분들: 저장된 상태, 폴더 자리, 태그, 가계부 줄, 이어 둔 메모, 위쪽 단추 */
import { NotebookPen, Folder, Archive, Inbox, ChevronDown, Lock, BookOpenText, Unlink, Pin, Star, Bell } from 'lucide-react';
import { useMemo } from 'react';
import { nameOf } from '../../core/calendar';
import { filler, LEDGER_KIND, signed } from '../../core/diary';
import { allKeywords, inDiary, folderPath, type Note, type Ledger } from '../../core/model';
import { notesIn } from '../../core/urls';
import { nextDue } from '../../core/reminders';
import { useStore, isAway, moveToFolder, unlinkNotes, awayFolder, setPinned, setFav, setReadOnly, takeOut, putAway } from '../../core/store';
import { LedgerForm } from '../../ui/Ledger';
import { FolderMenu, offered, ReminderMenu } from '../../ui/menus';
import { ArchiveIcon } from '../../ui/icons';
import { PopButton } from '../../ui/Popover';
import { pathIn, stamp, clock } from '../../ui/Terminal';

/** 터미널 화면에서 메모 맨 아래에 두는 한 줄 */
export function Status({ note }: { note: Note }) {
  const meta = useStore((s) => s.meta);
  const due = nextDue(note);
  const words = [...meta.tags.filter((t) => !t.deleted && note.tags.includes(t.id)).map((t) => t.name), ...allKeywords(note)];
  return (
    <p className="term-status">
      <b>{note.trashed ? 'Deleted' : note.readOnly ? '읽기' : '편집'}</b>
      <span className="grow">
        {[`${note.diary ? 'Diary/일기' : note.ledger ? 'Diary/가계부' : pathIn(meta.folders, note.folderId).slice(1)}/${nameOf(note)}`, note.locked && '잠김', note.archived && !inDiary(note) && 'Archive', due !== null && `@${stamp(due)}`, ...new Set(words.map((w) => `#${w}`))].filter(Boolean).join('  ')}
      </span>
      <span>저장됨 {clock(note.editedAt)}</span>
    </p>
  );
}

/** 뒤로 가기 단추 옆의 폴더 고르기. 끌어다 놓기 어려운 화면에서도 한 번에 옮긴다. */
export function Place({ note, term }: { note: Note; term?: boolean }) {
  const folders = useStore((s) => s.meta.folders);
  const path = folderPath(folders, note.folderId);
  if (inDiary(note)) {
    const where = note.diary ? '일기' : '가계부';
    if (term) return <span className="ps">~/{note.trashed ? 'Deleted' : `Diary/${where}`}</span>;
    return <span className="place"><NotebookPen size={15} /><span className="up">Diary /</span><span>{where}</span></span>;
  }
  if (term && note.trashed) return <span className="ps">~/Deleted</span>;
  // 자리가 모자라면 위 폴더들의 이름(up)부터 줄이고 메모가 든 폴더의 이름은 끝까지 남긴다
  const steps = path ? path.split('/') : [note.archived ? 'Archive' : 'Inbox'];
  const name = steps.pop()!;
  return (
    <PopButton label="폴더 고르기" title={`폴더 고르기 (Ctrl+M)${path ? `: ${path}` : ''}`} className="place" icon={term ? `~${pathIn(folders, note.folderId)}` : <>{path ? <Folder size={15} /> : note.archived ? <Archive size={15} /> : <Inbox size={15} />}{steps.length > 0 && <span className="up">{steps.join(' / ')} /</span>}<span>{name}</span><ChevronDown size={15} /></>}>
      {(close) => (
        <>
          {!term && <p className="folder-now"><span className="dim">지금 있는 곳</span> <b>{path ? path.replaceAll('/', ' / ') : name}</b></p>}
          <FolderMenu value={path ? note.folderId : null} onPick={(f) => { close(); if (f !== note.folderId || !isAway(note)) void moveToFolder([note.id], f); }} />
        </>
      )}
    </PopButton>
  );
}

/** 제목 위에 작게 적는 메모의 상태 */
export function Marks({ note }: { note: Note }) {
  const path = folderPath(useStore((s) => s.meta.folders), note.folderId);
  const list = [
    note.locked && <span key="lock" className="lock-note"><Lock size={14} /> 잠겨진 메모</span>,
    note.archived && !inDiary(note) && !path && <span key="away">Archive에 있음</span>,
    note.heard && <span key="heard">{note.heard.app} 알림</span>,
    note.readOnly && <span key="read" className="lock-note"><BookOpenText size={14} /> 읽기 모드</span>
  ].filter(Boolean);
  return list.length ? <div className="place-row dim">{list}</div> : null;
}

/** 가계부 내역이면 제목 위에 금액과 분류를 보여 주고 바로 고치게 한다 */
export function LedgerBar({ note, ledger }: { note: Note; ledger: Ledger }) {
  const notes = useStore((s) => s.shown);
  const f = useMemo(() => filler(notes)(ledger), [notes, ledger]);
  const what = [`${ledger.date}${ledger.time ? ` ${ledger.time}` : ''}`, LEDGER_KIND[ledger.kind], f.shop, f.item && `${f.item}${f.auto ? '(자동)' : ''}`, f.category, ledger.method].filter(Boolean).join(' · ');
  return (
    <div className="ledger-bar">
      <b>{signed(ledger)}</b>
      <span className="grow dim">{what}</span>
      <PopButton label="가계부 내역 고치기" t="/고치기" className="btn ghost" icon="고치기">{(close) => <LedgerForm note={note} close={close} inNote />}</PopButton>
    </div>
  );
}

export function Related({ note, openNote }: { note: Note; openNote: (id: string) => void }) {
  const notes = useStore((s) => s.shown);
  const tied = note.related ?? [];
  const list = [...new Set([...tied, ...(note.locked ? [] : notesIn(note))])].map((id) => notes.find((n) => n.id === id && !n.trashed)).filter((n) => !!n);
  /** 본문에 이 메모의 주소를 적어 둔 메모. 잠겨진 메모의 본문은 들여다보지 않는다. */
  const from = useMemo(() => notes.filter((n) => n.id !== note.id && !n.trashed && !n.locked && notesIn(n).includes(note.id)), [notes, note.id]);
  return (
    <>
      {rows('이어진 메모', list)}
      {rows('이 메모를 가리키는 메모', from.filter((n) => !tied.includes(n.id)))}
    </>
  );
  function rows(title: string, some: Note[]) {
    return some.length > 0 && (
    <div className="related" role="group" aria-label={title}>
      <p className="dim">{title}</p>
      {some.map((n) => (
        <div className="related-row" key={n.id}>
          <button type="button" onClick={() => openNote(n.id)}>{nameOf(n)}</button>
          {tied.includes(n.id) && <button type="button" className="icon small" onClick={() => void unlinkNotes(note.id, n.id)} aria-label={`${nameOf(n)} 이음 끊기`} title="이음 끊기"><Unlink size={15} /></button>}
        </div>
      ))}
    </div>
    );
  }
}

/** 오른쪽 위: 상단 고정, 리마인더, 읽기 모드, 보관 */
export function TopActions({ note, leave, flush }: { note: Note; leave: (f: () => Promise<unknown>) => Promise<void>; flush: () => Promise<void> }) {
  const ids = [note.id];
  const z = 20;
  const pin = note.pinned ? '상단 고정 해제' : '상단 고정';
  const gone = isAway(note);
  const found = offered(note)[0];
  // 알림이 걸려 있으면 노랑, 걸지는 않았지만 본문에서 날짜나 시간을 찾았으면 검정
  const bell = note.reminder || note.snoozeAt ? ' on lit bell' : found ? ' filled' : '';
  const away = gone ? 'Archive에서 꺼내기' : '보관';
  const fav = note.fav ? 'Favourite 해제' : 'Favourite';
  const back = awayFolder(note);
  const read = note.readOnly ? '읽기 모드 끄기' : '읽기 모드';
  return (
    <>
      <button type="button" className={`icon${note.pinned ? ' on lit pin' : ''}`} onClick={() => void setPinned(ids, !note.pinned)} aria-pressed={note.pinned} data-t="/고정" aria-label={pin} title={`${pin} (Ctrl+P)`}>
        <Pin size={z} />
      </button>
      <button type="button" className={`icon${note.fav ? ' fav' : ''}`} onClick={() => void setFav(ids, !note.fav)} aria-pressed={!!note.fav} data-t="/즐겨찾기" aria-label={fav} title={`${fav} (Alt+S)`}><Star size={z} /></button>
      <PopButton label="리마인더" t="/알림" className={`icon${bell}`} title={found ? `리마인더: 본문의 ‘${found.text}’로 바로 걸기` : undefined} icon={<Bell size={z} />}>{(close) => <ReminderMenu note={note} close={close} />}</PopButton>
      <button type="button" className={`icon${note.readOnly ? ' on lit read' : ''}`} onClick={() => void flush().then(() => setReadOnly(note.id, !note.readOnly))} aria-pressed={!!note.readOnly} data-t="/읽기" aria-label={read} title={`${note.readOnly ? '읽기 모드 끄고 다시 고치기' : '고칠 수 없게 읽기 모드로'} (Alt+R)`}>
        <BookOpenText size={z} />
      </button>
      {(!inDiary(note) || note.pinned || !!note.firedAt) && <button type="button" className={`icon${gone ? ' lit away' : ''}`} aria-pressed={gone} onClick={() => void leave(() => (gone ? takeOut(ids) : putAway(ids)))} data-t={away === '보관' ? '/보관' : '/꺼내기'} aria-label={away} title={`${back ? `보관 (‘${back.name}’ 폴더로 되돌리기)` : away} (Ctrl+E)`}>
        <ArchiveIcon size={z} on={gone} />
      </button>}
    </>
  );
}
