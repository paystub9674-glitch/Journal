/* 겹친 글: 두 기기에서 함께 고쳐 따로 남은 글을 나란히 놓고 고른다 */
import { Check, FileText, Files, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { nameOf } from '../core/calendar';
import { tell } from '../core/errors';
import { chosenOf, compare, firstTake, marked, piecesOf, plainTitle, type Fork, type Piece, type Row, type Side, type Take } from '../core/forks';
import { mark } from '../core/gone';
import { folderPath, type Note } from '../core/model';
import { formatWhen } from '../core/reminders';
import { bring, settleFork, sideOf, toast, useStore, type Settle } from '../core/store';
import { onlyHere } from '../core/twins';
import { BadList } from './BadList';
import { useDevice } from './device';
import { useAttachmentUrl } from './files';
import { Backdrop, useKeep } from './Modal';
import { useForks } from './useForks';
import { VaultForm } from './VaultForm';
import { Body, Wide } from './Wide';

/* ---------- 설정 ---------- */
export function ForkPart({ open }: { open: (id: string) => void }) {
  const forks = useForks();
  const folders = useStore((s) => s.meta.folders);
  const [at, setAt] = useState<[string, string] | null>(null);
  const [wide, setWide] = useState(false);
  return (
    <section>
      <h3>겹친 글{forks.length > 0 && ` ${forks.length}개`}</h3>
      <p>같은 메모를 두 기기에서 함께 고치면 나중에 고친 글이 메모에 남고, 밀려난 글은 <b>겹친 수정본</b>이라는 메모로 따로 남습니다. 두 글을 견주어 남길 것을 고를 수 있습니다.</p>
      {!forks.length && <p role="status"><b>겹친 글이 없습니다.</b></p>}
      {forks.map((f) => (
        <div className="fork-row" key={f.copy.id}>
          <button type="button" className="grow twin-name" onClick={() => open(f.note.id)} title="이 메모 열기"><b>{nameOf(f.note)}</b>
            <small className="dim">{[folderPath(folders, f.note.folderId) || (f.note.archived ? 'Archive' : 'Inbox'), `메모 ${formatWhen(f.note.editedAt)}`, `겹친 수정본 ${formatWhen(f.copy.editedAt)}`].join(' · ')}</small></button>
          <button type="button" className="btn" aria-label={`${nameOf(f.note)} 견주기`} onClick={() => setAt([f.note.id, f.copy.id])}>견주기</button>
        </div>
      ))}
      {forks.length > 0 && <div className="field-row"><button type="button" className="btn ghost" onClick={() => setWide(true)}>넓은 창에서 모두 보기</button></div>}
      {at && <Compare at={at} close={() => setAt(null)} />}
      {wide && <TroubleWindow open={open} close={() => setWide(false)} />}
    </section>
  );
}

/* ---------- 넓은 창 ---------- */
/** 겹친 글을 모두 나란히 펼치고, 건너뛴 파일도 함께 보여 준다 */
export function TroubleWindow({ open, close }: { open: (id: string) => void; close: () => void }) {
  const forks = useForks();
  const bad = useStore((s) => s.bad.length);
  const [at, setAt] = useState<[string, string] | null>(null);
  return (
    <>
      <Wide title="겹친 글과 문제 있는 파일" close={close}>
        {!forks.length && !bad && <p className="broad-none" role="status">겹친 글도, 문제 있는 파일도 없습니다.</p>}
        {bad > 0 && <BadList />}
        {forks.length > 0 && <div className="broad-bar"><span className="grow" role="status">겹친 글 {forks.length}개. 색칠한 줄은 그쪽에만 있습니다.</span></div>}
        {forks.map((f) => <ForkCard key={f.copy.id} fork={f} open={open} compare={() => setAt([f.note.id, f.copy.id])} />)}
      </Wide>
      {at && createPortal(<Compare at={at} close={() => setAt(null)} />, document.body)}
    </>
  );
}
function ForkCard({ fork, open, compare: pick }: { fork: Fork; open: (id: string) => void; compare: () => void }) {
  const folders = useStore((s) => s.meta.folders);
  const [busy, setBusy] = useState(false);
  const sides = [fork.note, fork.copy];
  const marks = useMemo(() => [onlyHere(fork.note, [fork.copy]), onlyHere(fork.copy, [fork.note])], [fork.note, fork.copy]);
  const locked = fork.note.locked || fork.copy.locked;
  const run = (how: Settle) => {
    setBusy(true);
    void settleFork(fork, how).catch((e: unknown) => toast(tell(e, '겹친 글 견주기', '인터넷 연결을 확인해 주세요'))).finally(() => setBusy(false));
  };
  return (
    <div className="twins" role="group" aria-label={`겹친 글 ${nameOf(fork.note)}`}>
      <div className="twins-cols">
        {sides.map((x, i) => (
          <div className="twin" key={x.id}>
            <button type="button" className="twin-name" onClick={() => open(x.id)} title="이 메모 열기"><b>{nameOf(x)}</b></button>
            <dl className="twin-facts">
              <dt>{i ? '겹친 수정본' : '메모'}</dt><dd>{folderPath(folders, x.folderId) || (x.archived ? 'Archive' : 'Inbox')}</dd>
              <dt>고친 때</dt><dd>{formatWhen(x.editedAt)}</dd>
            </dl>
            <button type="button" className="btn ghost" disabled={busy || locked || (i === 1 && !!fork.note.readOnly)} onClick={() => run(i ? 'copy' : 'note')}>{i ? '이 글로 바꾸기' : '이 글만 남기기'}</button>
            <Body note={x} marks={marks[i]} />
          </div>
        ))}
      </div>
      <div className="field-row end">
        <button type="button" className="btn ghost" disabled={busy} onClick={() => run('both')}>둘 다 남기기</button>
        <button type="button" className="btn" disabled={busy} onClick={pick}>줄마다 골라 합치기</button>
      </div>
    </div>
  );
}

/* ---------- 견주는 창 ---------- */
/** @param at 메모와 겹친 수정본의 id */
export function Compare({ at, close, settled }: { at: [string, string]; close: () => void; /** 골라서 정리했다 */ settled?: (how: Settle) => void }) {
  const forks = useForks();
  const now = forks.find((f) => f.note.id === at[0] && f.copy.id === at[1]);
  const kept = useRef(now);
  if (now) kept.current = now;
  const fork = kept.current;
  const busy = useRef(false);
  useEffect(() => {
    void Promise.all(at.map(bring)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (now || busy.current) return;
    toast('다른 곳에서 이미 정리한 글입니다');
    close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now]);
  const box = useRef<HTMLDivElement>(null);
  useKeep(box);
  const locked = useStore((s) => !s.unlocked) && !!fork && (fork.note.locked || fork.copy.locked);
  if (!fork) return null;
  const settle = async (how: Settle) => {
    busy.current = true;
    try {
      await settleFork(fork, how);
      settled?.(how);
      close();
    } catch (e) {
      busy.current = false;
      toast(tell(e, '겹친 글 견주기', '인터넷 연결을 확인해 주세요'));
    }
  };
  return (
    <Backdrop close={close}>
      <div className="fork" role="dialog" aria-label="겹친 글 견주기" ref={box} tabIndex={-1}>
        <div className="editor-top">
          <button type="button" className="icon" data-close onClick={close} aria-label="닫기" title="닫기"><X size={20} /></button>
          <h2 className="grow">겹친 글 견주기</h2>
        </div>
        {locked ? <div className="fork-lock"><p>잠겨진 메모입니다. 비밀번호를 넣으면 두 글을 견줄 수 있습니다.</p><VaultForm /></div>
          : <Read key={`${mark(fork.note)} ${mark(fork.copy)}`} fork={fork} settle={settle} />}
      </div>
    </Backdrop>
  );
}

function Read({ fork, settle }: { fork: Fork; settle: (how: Settle) => Promise<void> }) {
  const [sides, setSides] = useState<[Side, Side] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    Promise.all([sideOf(fork.note, false), sideOf(fork.copy, true)]).then((s) => live && setSides(s), (e: unknown) => live && setError(tell(e, '겹친 글 견주기', '글을 읽지 못했습니다')));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return sides ? <Board fork={fork} a={sides[0]} b={sides[1]} settle={settle} /> : <p className="empty">{error || '여는 중…'}</p>;
}

/** 이보다 길게 이어지는 같은 줄은 앞뒤만 보인다 */
const LONG = 8;
const EDGE = 3;
function Board({ fork, a, b, settle }: { fork: Fork; a: Side; b: Side; settle: (how: Settle) => Promise<void> }) {
  const { phone } = useDevice();
  const rows = useMemo(() => compare(piecesOf(a), piecesOf(b)), [a, b]);
  const [takes, setTakes] = useState(() => rows.map(firstTake));
  const named = a.title.trim() !== b.title.trim();
  const [title, setTitle] = useState<'a' | 'b'>(a.title.trim() ? 'a' : 'b');
  const [wide, setWide] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const differ = rows.filter((r) => !r.same).length + (named ? 1 : 0);
  const flip = (i: number, side: 'a' | 'b') => setTakes((t) => t.map((x, k) => (k === i ? { ...x, [side]: !x[side] } : x)));
  const run = (how: Settle) => { setBusy(true); void settle(how).finally(() => setBusy(false)); };
  const fixed = !!fork.note.readOnly;
  const why = fixed ? '읽기 모드를 끄면 메모의 글을 바꿀 수 있습니다' : undefined;
  const [left, right] = phone ? ['위쪽', '아래쪽'] : ['왼쪽', '오른쪽'];

  /** 같은 줄이 이어지는 곳을 한 덩이로 묶는다 */
  const runs = useMemo(() => {
    const out: { from: number; to: number; same: boolean }[] = [];
    rows.forEach((r, i) => {
      const x = out.at(-1);
      if (x && x.same === r.same) x.to = i + 1;
      else out.push({ from: i, to: i + 1, same: r.same });
    });
    return out;
  }, [rows]);
  const line = (i: number) => <Line key={i} r={rows[i]} take={takes[i]} flip={(side) => flip(i, side)} fork={fork} off={busy} />;
  const span = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => line(from + k));
  return (
    <>
      <div className="fork-scroll">
        <div className="fork-head">
          <p><b>{phone ? '위' : '메모'}</b>{phone && ' 메모에 있는 글'}<small className="dim">{formatWhen(fork.note.editedAt)}에 고침</small></p>
          <p><b>{phone ? '아래' : '겹친 수정본'}</b>{phone && ' 겹친 수정본'}<small className="dim">{formatWhen(fork.copy.editedAt)}에 고침</small></p>
        </div>
        <p className="fork-say" role="status">{differ ? <>다른 곳이 <b>{differ}곳</b> 있습니다. 남길 줄을 눌러 고르거나, 한쪽을 통째로 남길 수 있습니다.</> : <>두 글이 <b>똑같습니다</b>. 겹친 수정본을 지워도 잃는 글이 없습니다.</>}</p>
        {named && (
          <div className="fork-line diff title">
            <Cell on={title === 'a'} side="a" flip={() => setTitle('a')} off={busy} name="제목">{a.title || <span className="dim">제목 없음</span>}</Cell>
            <Cell on={title === 'b'} side="b" flip={() => setTitle('b')} off={busy} name="제목">{b.title || <span className="dim">제목 없음</span>}</Cell>
          </div>
        )}
        {runs.map(({ from, to, same }) => {
          if (!same || to - from <= LONG || wide.has(from)) return span(from, to);
          return [
            ...span(from, from + EDGE),
            <button type="button" className="fork-more" key={`more${from}`} onClick={() => setWide((w) => new Set(w).add(from))}>같은 줄 {(to - from - EDGE * 2).toLocaleString('ko-KR')}개 펼치기</button>,
            ...span(to - EDGE, to)
          ];
        })}
      </div>
      <div className="fork-foot">
        {differ ? (
          <>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => run('note')}>{left}만 남기기</button>
            <button type="button" className="btn ghost" disabled={busy || fixed} title={why} onClick={() => run('copy')}>{right}만 남기기</button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => run('both')}>둘 다 남기기</button>
            <button type="button" className="btn" disabled={busy || fixed} title={why} onClick={() => run({ title: title === 'a' ? a.title : b.title, list: chosenOf(rows, takes) })}>{busy ? '적는 중…' : '고른 줄로 합치기'}</button>
          </>
        ) : (
          <>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => run('both')}>둘 다 남기기</button>
            <button type="button" className="btn" disabled={busy} onClick={() => run('note')}>겹친 수정본 지우기</button>
          </>
        )}
      </div>
    </>
  );
}

function Line({ r, take, flip, fork, off }: { r: Row; take: Take; flip: (side: 'a' | 'b') => void; fork: Fork; off: boolean }) {
  const words = useMemo(() => (!r.same && r.a && r.b && r.a.text !== r.b.text ? marked(r.a.text, r.b.text) : null), [r]);
  if (r.same)
    return <div className="fork-line same"><div className="fork-cell"><Text p={r.a!} of={fork.note} /></div><div className="fork-cell" aria-hidden><Text p={r.b!} of={fork.copy} /></div></div>;
  /** 글자는 같고 굵기나 줄의 모양만 다르다 */
  const look = !!r.a && !!r.b && !r.a.att && r.a.text === r.b.text && r.a.mark === r.b.mark;
  return (
    <div className="fork-line diff">
      {r.a ? <Cell on={take.a} side="a" flip={() => flip('a')} off={off}><Text p={r.a} of={fork.note} words={words?.a} look={look} /></Cell> : <div className="fork-cell none" aria-label="메모에 없는 줄" />}
      {r.b ? <Cell on={take.b} side="b" flip={() => flip('b')} off={off}><Text p={r.b} of={fork.copy} words={words?.b} look={look} /></Cell> : <div className="fork-cell none" aria-label="겹친 수정본에 없는 줄" />}
    </div>
  );
}

const Cell = ({ on, side, flip, off, name, children }: { on: boolean; side: 'a' | 'b'; flip: () => void; off: boolean; name?: string; children: React.ReactNode }) => (
  <button type="button" className={`fork-cell pick ${side}${on ? ' on' : ''}`} aria-pressed={on} disabled={off} onClick={flip} title={on ? '누르면 뺍니다' : '누르면 남깁니다'}>
    <i className="tick" aria-hidden>{on && <Check size={13} strokeWidth={3} />}</i>
    <span className="sr">{side === 'a' ? '메모' : '겹친 수정본'}{name ? `의 ${name}` : ''}: </span>
    <span className="fork-text">{children}</span>
  </button>
);

const LOOK: Record<string, string> = { heading: '제목 줄', codeBlock: '코드', blockquote: '인용', table: '표' };
function Text({ p, of, words, look }: { p: Piece; of: Note; words?: [string, boolean][]; look?: boolean }) {
  const type = p.node.type ?? '';
  if (p.att || type === 'photo' || type === 'sheet' || type === 'fileChip') return <Shot p={p} of={of} />;
  if (type === 'horizontalRule') return <hr />;
  if (!p.text) return <span className="dim">{p.mark ? `${p.mark} ` : ''}빈 줄</span>;
  return (
    <>
      {p.mark && <span className="fork-mark">{p.mark}</span>}
      {words ? words.map(([w, on], i) => (on && w.trim() ? <mark key={i}>{w}</mark> : w)) : type === 'heading' ? <b>{p.text}</b> : p.text}
      {look && <small className="dim"> 글자는 같고 꾸밈이 다릅니다{LOOK[type] ? ` (${LOOK[type]})` : ''}</small>}
    </>
  );
}
/** 사진과 파일. 필기를 고친 것이면 그 필기의 그림이 보인다 */
function Shot({ p, of }: { p: Piece; of: Note }) {
  const photo = p.node.type === 'photo';
  const { url } = useAttachmentUrl(photo ? p.att : undefined);
  const thumb = p.att && of.derived?.[p.att.id]?.thumb;
  const src = photo ? (p.att?.ink && thumb) || url : thumb;
  return (
    <span className="fork-shot">
      {src ? <img src={src} alt="" /> : photo ? <Files size={18} /> : <FileText size={18} />}
      <small>{photo ? '사진' : p.att?.name || (p.node.attrs?.name as string) || '스케치'}{p.att?.ink && !src ? ' (필기가 있음)' : ''}</small>
    </span>
  );
}

/* ---------- 메모 위의 알림 ---------- */
export const ForkBar = ({ fork, id, open }: { fork: Fork; id: string; open: () => void }) => (
  <p className="notice fork-bar"><span className="grow">{fork.copy.id === id ? <>이 글은 ‘{plainTitle(fork.copy.title) || nameOf(fork.note)}’과 겹친 글입니다</> : '겹친 글이 있습니다'}</span><button type="button" className="btn ghost" onClick={open}>견주기</button></p>
);
