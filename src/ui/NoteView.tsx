import type { JSONContent } from '@tiptap/core';
import { ArchiveRestore, BellRing, BookOpenText, Clock, Cloud, FileText, Folder as FolderIcon, Globe, Lock, Paperclip, Pin, Star, TriangleAlert, Undo2 } from 'lucide-react';
import { memo, useEffect, useRef, useState, type ReactNode, type RefObject, type SyntheticEvent } from 'react';
import { folderPath, keepDays, trashLeft, type Attachment, type Later, type Note } from '../core/model';
import { formatWhen } from '../core/reminders';
import { awayFolder, bring, lists, readAttachment, setContent, toast, useStore, useWhere } from '../core/store';
import { urlsOf } from '../core/urls';
import { sheetKind } from '../sheet/kind';
import { useInTurn } from './files';
import { reminderLabel, SnoozeMenu } from './menus';
import { PopButton } from './Popover';

/** 카드형은 카드 높이가 정해져 있어, 그림이 얼마나 줄어들 수 있는지 알려면 그림의 생김새를 먼저 알아야 한다(styles.css의 .masonry .thumbs) */
const shape = (e: SyntheticEvent<HTMLImageElement>) => {
  const { naturalWidth: w, naturalHeight: h, parentElement: box } = e.currentTarget;
  if (w && box?.classList.contains('n1')) box.style.setProperty('--r', (h / w).toFixed(3));
};
function Thumb({ note, attId }: { note: Note; attId: string }) {
  const a = note.attachments.find((x) => x.id === attId);
  const d = note.derived?.[attId];
  const drawn = !!a && (sheetKind(a) !== 'image' || !!a.ink);
  if (drawn && d?.thumb) return <img src={d.thumb} alt="" draggable={false} className="sheet-thumb" onLoad={shape} />;
  // 원본을 저절로 받는 기기에서는 작은 그림을 받으려고 메모를 하나씩 받지 않는다
  return d?.later && (drawn || (d.small === undefined && !(a && lists(a)))) ? <Waiting id={note.id} /> : <Photo a={a} small={d?.small} />;
}
/** 아직 받지 않은 미리보기의 자리. 화면에 보이면 받는다. */
function Waiting({ id, children }: { id: string; children?: ReactNode }) {
  const box = useInTurn(() => bring(id), id);
  return <span className={children ? 'web-blank' : 'thumb-wait'} ref={box}>{children}</span>;
}
/** 원본이 있으면 원본을, 없으면 작은 그림을 보인다. 작은 그림도 없으면 저절로 받는 기기에서만 원본을 받는다 */
function Photo({ a, small }: { a: Attachment | undefined; small: string | undefined }) {
  const [url, setUrl] = useState<string>();
  const now = useRef<string>(undefined);
  const id = a?.id;
  const here = useWhere(a ? [a.id] : []);
  const get = !!a && (here === 'here' || here === 'held' || (!small && lists(a)));
  const box = useInTurn(get && a && !url ? async () => {
    const b = await readAttachment(a);
    if (now.current === id) setUrl((had) => had ?? URL.createObjectURL(b));
  } : null, id && `${id}${!!small}`);
  useEffect(() => {
    now.current = id;
    return () => { now.current = undefined; setUrl(undefined); };
  }, [id]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  if (!url && small) return <img src={small} alt="" draggable={false} onLoad={shape} ref={box as RefObject<HTMLImageElement | null>} />;
  return url ? <img src={url} alt="" draggable={false} onLoad={shape} /> : <span className="thumb-wait" ref={box}>{!get && <Cloud size={18} aria-label="이 기기에 없는 사진" />}</span>;
}

const collect = (doc: JSONContent | null, type: string): JSONContent[] =>
  !doc ? [] : [...(doc.type === type ? [doc] : []), ...(doc.content ?? []).flatMap((c) => collect(c, type))];

/** 미리보기 그림이 있는데 아직 받지 않았다 */
const awaits = (x: { thumb?: string; later?: Later } | undefined) => x?.later === 'thumb' && x.thumb === undefined;

/** 카드 위에 그림으로 보여 줄 첨부. 도면과 종이는 미리보기가 만들어진 뒤에 나온다. */
const pictures = (note: Note): string[] =>
  [...collect(note.content, 'photo'), ...collect(note.content, 'sheet').filter((s) => { const d = note.derived?.[s.attrs?.attId]; return d?.thumb || awaits(d); })].map((p) => p.attrs?.attId as string).filter(Boolean);

export const toggleAt = (doc: JSONContent, path: number[]): JSONContent => {
  if (!path.length) return { ...doc, attrs: { ...doc.attrs, checked: !doc.attrs?.checked } };
  const [i, ...rest] = path;
  return { ...doc, content: doc.content!.map((c, k) => (k === i ? toggleAt(c, rest) : c)) };
};

/** 체크리스트의 칸을 켜거나 끈다 */
export const check = (n: Note, path: number[]) =>
  n.readOnly ? toast('읽기 모드인 메모라 고칠 수 없습니다') : void setContent(n.id, toggleAt(n.content!, path));

const inline = (n: JSONContent, k: number): ReactNode => {
  if (n.type === 'hardBreak') return <br key={k} />;
  let out: ReactNode = n.text;
  for (const m of n.marks ?? []) {
    if (m.type === 'bold') out = <b>{out}</b>;
    else if (m.type === 'italic') out = <i>{out}</i>;
    else if (m.type === 'strike') out = <s>{out}</s>;
    else if (m.type === 'underline') out = <u>{out}</u>;
    else if (m.type === 'highlight') out = <mark>{out}</mark>;
    else if (m.type === 'code') out = <code>{out}</code>;
    else if (m.type === 'link') out = <span className="linky">{out}</span>;
  }
  return <span key={k}>{out}</span>;
};

/** 카드에 보이는 본문. 편집기를 메모마다 띄우지 않고 가볍게 그린다. */
function Body({ note }: { note: Note }) {
  let budget = 34;
  const block = (n: JSONContent, path: number[]): ReactNode => {
    if (budget <= 0) return null;
    const key = path.join('.');
    const kids = () => (n.content ?? []).map((c, i) => block(c, [...path, i]));
    switch (n.type) {
      case 'paragraph':
      case 'codeBlock':
        budget--;
        return <p key={key}>{n.content?.map(inline) ?? <br />}</p>;
      case 'heading':
        budget--;
        return <p key={key} className="h">{n.content?.map(inline)}</p>;
      case 'taskItem':
        return (
          <div key={key} className={`task${n.attrs?.checked ? ' done' : ''}`}>
            <input type="checkbox" checked={!!n.attrs?.checked} aria-label={n.attrs?.checked ? '완료 해제' : '완료'}
              onClick={(e) => e.stopPropagation()} onChange={() => check(note, path)} />
            <div>{kids()}</div>
          </div>
        );
      case 'bulletList':
        return <ul key={key}>{kids()}</ul>;
      case 'orderedList':
        return <ol key={key} start={n.attrs?.start as number | undefined}>{kids()}</ol>;
      case 'listItem':
        return <li key={key}>{kids()}</li>;
      case 'blockquote':
        return <blockquote key={key}>{kids()}</blockquote>;
      case 'table':
        return <table key={key}><tbody>{kids()}</tbody></table>;
      case 'tableRow':
        return <tr key={key}>{kids()}</tr>;
      case 'tableHeader':
        return <th key={key}>{kids()}</th>;
      case 'tableCell':
        return <td key={key}>{kids()}</td>;
      case 'fileChip':
        budget--;
        return <p key={key} className="mini-file"><Paperclip size={14} /> {n.attrs?.name}</p>;
      case 'sheet':
        budget--;
        return n.attrs?.name ? <p key={key} className="mini-file"><FileText size={14} /> {n.attrs.name}</p> : null;
      case 'horizontalRule':
        return <hr key={key} />;
      case 'taskList':
        return <div key={key}>{kids()}</div>;
      default:
        return null;
    }
  };
  return <div className="card-body">{note.content?.content?.map((c, i) => block(c, [i]))}</div>;
}

/** AI가 만든 메모면 제목 아래에 작게 적는다. 1차 로그인한 화면에서는 적지 않는다 */
export function CameBy({ note }: { note: Note }) {
  const lite = useStore((s) => s.safe.lite || !!s.safe.room);
  return note.came?.from === 'ai' && !lite ? <p className="came">{note.came.by || 'AI'}에서 만듦</p> : null;
}

export function Chips({ note, showFolder = true }: { note: Note; showFolder?: boolean }) {
  const meta = useStore((s) => s.meta);
  const folder = showFolder && meta.folders.find((f) => f.id === note.folderId && !f.deleted);
  const tags = meta.tags.filter((t) => !t.deleted && note.tags.includes(t.id));
  const when = reminderLabel(note);
  const back = awayFolder(note);
  if (!folder && !tags.length && !when && !note.firedAt && !note.trashed && !note.surfaced && !note.alert) return null;
  return (
    <div className="chips">
      {note.firedAt && (
        <PopButton label="알림 처리" className="chip fired" icon={<><BellRing size={13} /> {formatWhen(note.firedAt)}</>}>
          {(close) => <SnoozeMenu note={note} close={close} />}
        </PopButton>
      )}
      {note.alert && <span className="chip fired"><TriangleAlert size={13} /> {formatWhen(note.alert.at)}{note.alert.count > 1 && ` · ${note.alert.count}번째`}</span>}
      {when && <span className="chip"><Clock size={13} /> {when}</span>}
      {note.surfaced === 'archive' && !note.trashed && <span className="chip" title="보관을 누르면 Archive로 돌아갑니다"><ArchiveRestore size={13} /> Archive에서 나옴</span>}
      {folder && (
        <span className="chip" title={back ? '보관을 누르면 이 폴더로 돌아갑니다' : folderPath(meta.folders, folder.id).replaceAll('/', ' / ')}>
          {back ? <Undo2 size={13} /> : <FolderIcon size={13} />} {folder.name}
        </span>
      )}
      {note.trashed && !!keepDays(meta) && <span className="chip">{trashLeft(note, keepDays(meta))}일 뒤 지워짐</span>}
      {tags.map((t) => <span className="chip" key={t.id}>#{t.name}</span>)}
    </div>
  );
}

/** 본문 아래에 보여 줄 웹페이지. 카드에서는 두 개까지만 */
function WebMini({ note }: { note: Note }) {
  const list = urlsOf(note).filter((u) => !note.web?.[u]?.hide).filter((u) => note.web?.[u]?.title || note.web?.[u]?.thumb || awaits(note.web?.[u])).slice(0, 2);
  return list.map((u) => {
    const w = note.web![u];
    return (
      <div className="web-mini" key={u}>
        {w.thumb ? <img src={w.thumb} alt="" draggable={false} /> : awaits(w) ? <Waiting id={note.id}><Globe size={16} /></Waiting> : <span className="web-blank"><Globe size={16} /></span>}
        <span><b>{w.title}</b><span className="dim">{w.site}{w.file && ' · 저장됨'}</span></span>
      </div>
    );
  });
}

export const NoteCard = memo(function NoteCard({ note, showFolder }: { note: Note; showFolder: boolean }) {
  const photos = pictures(note);
  return (
    <div className="card-in">
      {photos.length > 0 && (
        <div className={`thumbs n${Math.min(photos.length, 3)}`}>
          {photos.slice(0, 3).map((id) => <Thumb key={id} note={note} attId={id} />)}
        </div>
      )}
      {(note.pinned || note.readOnly || note.fav) && (
        <span className="pin-mark">
          {note.fav && <Star size={16} className="fav" aria-label="Favourite" />}
          {note.readOnly && <BookOpenText size={16} aria-label="읽기 모드" />}
          {note.pinned && <Pin size={16} aria-label="고정됨" />}
        </span>
      )}
      {note.title && <h3>{note.title}</h3>}
      <CameBy note={note} />
      {note.ledger?.item && <p>{note.ledger.item}</p>}
      {note.locked ? <p className="locked-line"><Lock size={15} /> 잠겨진 메모</p> : <Body note={note} />}
      {!note.locked && <WebMini note={note} />}
      <Chips note={note} showFolder={showFolder} />
    </div>
  );
});

/** 한 줄로 보여 줄 제목과 그 뒤에 이어질 본문 */
export function headline(note: Note) {
  const photo = pictures(note)[0];
  const lines = note.text.split('\n').filter((l) => l.trim());
  const web = note.web?.[urlsOf(note)[0]];
  // 주소만 적은 메모는 주소 대신 사이트 제목을 보여 준다
  if (!note.title && web?.title && /^https?:\S+$/i.test(lines[0] ?? '')) lines.unshift(web.title);
  const title = note.title || lines.shift() || (photo ? (collect(note.content, 'photo').length ? '사진' : '스케치') : '빈 메모');
  return { title, lines, photo, web };
}

export const NoteRow = memo(function NoteRow({ note, showFolder, dense }: { note: Note; showFolder: boolean; dense: boolean }) {
  const { title, lines, photo, web } = headline(note);
  /** 제목을 쓰지 않은 메모는 첫 줄을 제목처럼 꾸미지 않고 글만 보통 굵기로 두 줄까지 보인다 */
  const bare = !note.title.trim();
  return (
    <>
      <div className="row-main">
        <h3 className={bare ? 'bare' : undefined}>
          {note.fav && <Star size={14} className="fav" aria-label="Favourite" />}
          {note.pinned && <Pin size={14} aria-label="고정됨" />}
          {note.readOnly && <BookOpenText size={14} aria-label="읽기 모드" />}
          {note.locked && <Lock size={14} aria-label="잠김" />}
          <span>{bare && !note.locked ? [title, ...lines].join(' ') : title}</span>
        </h3>
        <CameBy note={note} />
        {!bare && !note.locked && lines.length > 0 && <p className="snippet">{lines.join(' ')}</p>}
        <Chips note={note} showFolder={showFolder && !dense} />
      </div>
      {photo ? <div className="row-thumb"><Thumb note={note} attId={photo} /></div> : (web?.thumb || awaits(web)) && <div className="row-thumb">{web!.thumb ? <img src={web!.thumb} alt="" draggable={false} /> : <Waiting id={note.id} />}</div>}
      <time>{formatWhen(note.editedAt).replace(/^(오늘) /, '')}</time>
    </>
  );
});
