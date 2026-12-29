import type { Editor } from '@tiptap/react';
import { useEditorState } from '@tiptap/react';
import { BookOpenText, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CopyPlus, Eye, EyeOff, FileDown, Folder, History, Image, ImageOff, Images, KeyRound, Link2, Lock, LockOpen, MoreVertical, Palette, Pilcrow, Replace, Search, Sigma, Star, Tag, TextSelect, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { addressOf } from '../core/address';
import { isNative } from '../core/native';
import { lettersOf, say } from '../core/letters';
import { allKeywords, COLORS, docText, folderPath, inDiary, type Note } from '../core/model';
import { duplicate, isAway, moveToFolder, setColor, setFav, setLocked, setNoWeb, setReadOnly, setTrashed, setUnseen, toast, useStore } from '../core/store';
import { EventPicker } from '../ui/EventLinks';
import { ColorMenu, FolderMenu, Keywords, TagMenu } from '../ui/menus';
import { isPhone } from '../ui/device';
import { LetterList } from '../ui/Letters';
import { PopButton } from '../ui/Popover';
import { VaultForm } from '../ui/VaultForm';
import { endFind, findState, replaceAll, replaceOne, setFind } from './find';
import type { Choosing } from './note/Choose';
import { webSoon } from '../web/capture';
import { cardsOf } from '../web/WebCards';

type Page = 'color' | 'folder' | 'tag' | 'lock' | 'words' | 'event' | 'letters';
const TITLE: Record<Page, string> = { color: '메모 색상', folder: '폴더', tag: '태그', lock: '메모 잠금', words: '키워드', event: '일정 잇기', letters: '글자 수' };

interface Props {
  note: Note;
  openNote: (id: string) => void;
  /** 열어 둔 메모의 메뉴에서만 준다. 목록의 메모에서 연 메뉴에는 열어야 할 수 있는 일이 없다. */
  open?: {
    /** 저장을 마치고 하고 나서 메모를 닫는다 */
    leave: (f: () => Promise<unknown>) => Promise<void>;
    flush: () => Promise<void>;
    find: () => void;
    /** 읽기 모드처럼 고칠 수 없으면 없다 */
    replace?: () => void;
    print: () => void;
    /** 긴 글을 손가락으로 고른다 */
    choose: (how: Choosing) => void;
    /** 지금 화면에 있는 글. 골라 둔 글이 있으면 그것도 */
    text: () => { all: string; picked: string };
    /** 이전 버전을 연다 */
    past: () => void;
    /** 이 메모의 썸네일을 모두 지울지 묻는다 */
    dropCards: (urls: string[]) => void;
  };
}

export const NoteMenu = (p: Props) => (
  <PopButton label="메뉴" icon={<MoreVertical size={20} />}>{(close) => <NoteItems {...p} close={close} />}</PopButton>
);

/** 메모 하나에 하는 일의 목록 */
export function NoteItems({ note, open, openNote, close }: Props & { close: () => void }) {
  const unlocked = useStore((s) => s.unlocked);
  const meta = useStore((s) => s.meta);
  const lite = useStore((s) => s.safe.lite);
  /** 1차 로그인한 화면에서는 잠그거나 일정에 잇지 않는다 */
  const room = useStore((s) => !!s.safe.room);
  const [page, setPage] = useState<Page | null>(null);
  // 메뉴를 연 때의 글로 한 번만 센다
  const [letters] = useState(() => {
    const t = open ? open.text() : note.locked ? null : { all: docText(note.content, true), picked: '' };
    return t && { picked: !!t.picked, text: t.picked || t.all, said: `${say(lettersOf(t.picked || t.all).all)}자` };
  });
  const lock = async () => {
    close();
    await open?.flush();
    await setLocked(note.id, !note.locked).catch((e: Error) => toast(e.message));
  };
  const copy = async () => {
    close();
    await open?.flush();
    await duplicate(note.id).then((id) => toast('사본을 만들었습니다', { label: '열기', run: () => openNote(id) }), (e: Error) => toast(e.message));
  };

  if (page)
    return (
      <>
        <button type="button" className="menu-back" onClick={() => setPage(null)}><ChevronLeft size={17} /> {page === 'letters' && letters?.picked ? '고른 글자 수' : TITLE[page]}</button>
        {page === 'letters' && letters && <LetterList text={letters.text} />}
        {page === 'color' && <ColorMenu value={note.color} onPick={(c) => { close(); void setColor([note.id], c); }} />}
        {page === 'folder' && <FolderMenu value={folderPath(meta.folders, note.folderId) ? note.folderId : null} onPick={(f) => { close(); if (f !== note.folderId || !isAway(note)) void moveToFolder([note.id], f); }} />}
        {page === 'tag' && <TagMenu notes={[note]} />}
        {page === 'words' && <Keywords note={note} />}
        {page === 'event' && <EventPicker note={note} />}
        {page === 'lock' && <div className="menu pad"><VaultForm onDone={() => void lock()} /></div>}
      </>
    );
  const phone = isPhone();
  const touch = isNative || matchMedia('(any-pointer: coarse)').matches;
  const item = (icon: ReactNode, label: string, run: () => void, value?: string, more = false, danger = false) => (
    <button type="button" className={`menu-item${danger ? ' danger' : ''}`} onClick={run}>
      {icon}<span className="grow">{label}</span>{value && <span className="dim menu-value">{value}</span>}{more && <ChevronRight size={16} className="dim" />}
    </button>
  );
  const cards = note.locked || note.trashed ? [] : cardsOf(note, note.web).map(([u]) => u);
  const tags = meta.tags.filter((t) => !t.deleted && note.tags.includes(t.id));
  const path = folderPath(meta.folders, note.folderId);
  return (
    <div className="menu note-menu">
      {open && item(<Palette size={18} />, '메모 색상', () => setPage('color'), note.color === 'default' ? '' : COLORS.find((c) => c.id === note.color)?.name, true)}
      {!inDiary(note) && item(<Folder size={18} />, '폴더', () => setPage('folder'), path.split('/').at(-1) || 'Inbox', true)}
      {item(<Tag size={18} />, '태그', () => setPage('tag'), tags.map((t) => t.name).join(', '), true)}
      {!note.ledger && !room && item(note.locked ? <LockOpen size={18} /> : <Lock size={18} />, note.locked ? '메모 잠금 풀기' : '메모 잠금', () => (unlocked ? void lock() : setPage('lock')))}
      {!lite && !note.locked && item(note.unseen ? <Eye size={18} /> : <EyeOff size={18} />, note.unseen ? 'Claude에게 보이기' : 'Claude에게 보이지 않기', () => { close(); void setUnseen([note.id], !note.unseen); })}
      {item(<CopyPlus size={18} />, '메모 사본 만들기', () => void copy())}
      {open && item(<FileDown size={18} />, 'PDF로 내보내기', () => { close(); open.print(); }, phone ? '' : 'Ctrl+P')}
      {open && item(<Search size={18} />, '메모에서 찾기', () => { close(); open.find(); }, phone ? '' : 'Ctrl+F')}
      {open?.replace && item(<Replace size={18} />, '찾아 바꾸기', () => { close(); open.replace!(); }, phone ? '' : 'Ctrl+H')}
      {open && touch && !!letters && item(<TextSelect size={18} />, '여기부터 선택', () => { close(); open.choose('from'); })}
      {open && touch && !!letters && item(<Pilcrow size={18} />, '문단 선택', () => { close(); open.choose('para'); })}
      {!open && item(<Star size={18} />, note.fav ? 'Favourite 해제' : 'Favourite', () => { close(); void setFav([note.id], !note.fav); })}
      {!open && item(<BookOpenText size={18} />, note.readOnly ? '읽기 모드 끄기' : '읽기 모드', () => { close(); void setReadOnly(note.id, !note.readOnly); })}
      {item(<Link2 size={18} />, '메모 주소 복사', () => { close(); void navigator.clipboard.writeText(addressOf(note.id)).then(() => toast('이 메모의 주소를 복사했습니다'), () => toast('주소를 복사하지 못했습니다')); })}
      {!note.locked && !note.alert && item(note.noWeb ? <Image size={18} /> : <ImageOff size={18} />, note.noWeb ? 'URL 썸네일 다시 추가하기' : 'URL 썸네일 추가하지 않기', () => { close(); void setNoWeb([note.id], !note.noWeb).then(() => webSoon(0)); })}
      {open && cards.length > 0 && item(<Images size={18} />, 'URL 썸네일 모두 지우기', () => { close(); open.dropCards(cards); }, `${cards.length}개`)}
      {!room && (note.events?.length || meta.feeds.some((f) => !f.deleted)) && item(<CalendarDays size={18} />, '일정 잇기', () => setPage('event'), note.events?.length ? `${note.events.length}개` : '', true)}
      {letters && item(<Sigma size={18} />, letters.picked ? '고른 글자 수' : '글자 수', () => setPage('letters'), letters.said, true)}
      {item(<KeyRound size={18} />, '키워드', () => setPage('words'), allKeywords(note).join(', '), true)}
      {open && item(<History size={18} />, '이전 버전', () => { close(); open.past(); })}
      {item(<Trash2 size={18} />, '메모 삭제', () => { close(); const drop = () => setTrashed([note.id], true); void (open ? open.leave(drop) : drop()); }, phone || !open ? '' : 'Alt+D', false, true)}
    </div>
  );
}

/** 열어 둔 메모 안에서 찾기 */
export function FindBar({ editor, again, swap, close }: { editor: Editor; /** 찾기를 다시 누를 때마다 늘어난다 */ again: number; /** 바꾸기까지 할지 */ swap: boolean; close: () => void }) {
  const [q, setQ] = useState('');
  const [to, setTo] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const f = useEditorState({ editor, selector: ({ editor: e }) => { const s = findState(e); return { n: s.hits.length, at: s.at }; } });
  useEffect(() => {
    box.current?.focus();
    box.current?.select();
  }, [again]);
  useEffect(() => () => { if (!editor.isDestroyed) endFind(editor); }, [editor]);
  const go = (d: number) => setFind(editor, { at: f.at + d });
  return (
    <div className={`find-bar${swap ? ' swap' : ''}`} role="search" onKeyDown={(e) => {
      if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
      e.preventDefault();
      e.nativeEvent.stopImmediatePropagation();
      close();
    }}>
      <Search size={17} className="dim" />
      <input ref={box} value={q} placeholder="메모에서 찾기" aria-label="메모에서 찾기" enterKeyHint="search"
        onChange={(e) => { setQ(e.target.value); setFind(editor, { q: e.target.value }); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); go(e.shiftKey ? -1 : 1); } }} />
      <span className="dim find-count" role="status">{q.trim() ? (f.n ? `${f.at + 1} / ${f.n}` : '없음') : ''}</span>
      <button type="button" className="icon small" disabled={!f.n} onClick={() => go(-1)} aria-label="이전" title="이전"><ChevronUp size={18} /></button>
      <button type="button" className="icon small" disabled={!f.n} onClick={() => go(1)} aria-label="다음" title="다음"><ChevronDown size={18} /></button>
      <button type="button" className="icon small" onClick={close} aria-label="찾기 닫기" title="찾기 닫기"><X size={18} /></button>
      {swap && (
        <form className="swap-row" onSubmit={(e) => { e.preventDefault(); replaceOne(editor, to); }}>
          <Replace size={17} className="dim" />
          <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="바꿀 말" aria-label="바꿀 말" enterKeyHint="done" />
          <button type="submit" className="btn ghost" disabled={!f.n}>바꾸기</button>
          <button type="button" className="btn ghost" disabled={!f.n} onClick={() => { const n = replaceAll(editor, to); toast(`${n}곳을 바꿨습니다. Ctrl+Z로 되돌립니다`); }}>모두 바꾸기</button>
        </form>
      )}
    </div>
  );
}
