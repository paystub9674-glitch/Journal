import { Undo2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { pool } from '../core/dropbox';
import type { Line, Log, What } from '../core/log';
import { MISSING_DAYS, type Fate, type Missing } from '../core/missing';
import { folderPath, keepDays, keepText, type Note } from '../core/model';
import { allLogs, bringBack, lookMissing, peekLost, searchLost, setTrashed, settleHeld, takeOut, toast, useStore } from '../core/store';
import { findTwins, keepAll, loadOk, onlyHere, pickKeep, type Twins } from '../core/twins';
import { nameOf } from '../core/calendar';
import { tell } from '../core/errors';
import { Body, Wide } from './Wide';

const n = (x: number) => x.toLocaleString('ko-KR');
const day = (t: number) => new Date(t).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
const when = (t: number) => new Date(t).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short', hour12: false });
const hm = (t: number) => new Date(t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
const why = (e: unknown) => tell(e, '메모 찾기와 기록', '인터넷 연결을 확인해 주세요');

const Bar = ({ done, all, what }: { done: number; all: number; what: string }) => (
  <div className="progress" role="status">
    <progress max={all || 1} value={all ? done : undefined} />
    <span className="dim">{all ? `${what} ${n(done)} / ${n(all)}` : `${what}…`}</span>
  </div>
);

/* ---------- 중복 메모 ---------- */
export function TwinPart({ open }: { open: (id: string) => void }) {
  const [on, setOn] = useState(false);
  return (
    <section>
      <h3>중복 메모 찾기</h3>
      <p>글과 첨부가 같으면 <b>중복</b>, 본문만 같거나 주소가 같거나 글이 90% 넘게 비슷하면 <b>의심</b>으로 묶어 넓은 창에 나란히 보여 드립니다. 고르기 전에는 아무것도 지우지 않습니다. 잠겨진 메모는 읽을 수 없어 뺍니다.</p>
      <div className="field-row"><button type="button" className="btn" onClick={() => setOn(true)}>중복 메모 찾기</button></div>
      {on && <TwinWindow open={open} close={() => setOn(false)} />}
    </section>
  );
}
/** 한 번에 보여 줄 묶음 */
const PAGE = 30;
/** 중복이거나 중복으로 보이는 메모를 묶어 나란히 보여 주고, 무엇을 남길지 고르게 한다 */
function TwinWindow({ open, close }: { open: (id: string) => void; close: () => void }) {
  const notes = useStore((s) => s.shown);
  const days = useStore((s) => keepDays(s.meta));
  const [found, setFound] = useState<Twins[] | null>(null);
  const [at, setAt] = useState<[number, number] | null>(null);
  const [most, setMost] = useState(PAGE);
  const job = useRef<AbortController | null>(null);
  const run = async () => {
    const c = (job.current = new AbortController());
    setFound(null);
    setMost(PAGE);
    setAt([0, 0]);
    const l = await findTwins(notes, await loadOk(), (a, b) => setAt([a, b]), c.signal);
    if (c.signal.aborted) return;
    setFound(l);
    setAt(null);
  };
  useEffect(() => {
    void run();
    return () => job.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const live = new Map(notes.map((x) => [x.id, x]));
  const list = found?.map((g) => ({ ...g, notes: g.notes.flatMap((x) => { const y = live.get(x.id); return y && !y.trashed ? [y] : []; }) })).filter((g) => g.notes.length > 1);
  const same = list?.filter((g) => g.same) ?? [];
  const clean = async () => {
    const drop = same.flatMap((g) => { const keep = pickKeep(g.notes); return g.notes.filter((x) => x.id !== keep).map((x) => x.id); });
    if (!window.confirm(`똑같은 메모 ${same.length}묶음에서 하나씩만 남기고 ${drop.length}개를 Deleted로 옮길까요? ${days ? `${keepText(days)} 안에는` : '언제든'} 되살릴 수 있습니다.`)) return;
    await setTrashed(drop, true, '중복 메모를 정리했습니다');
  };
  return (
    <Wide title="중복 메모" close={close} tools={<button type="button" className="btn ghost" disabled={!!at} onClick={() => void run()}>다시 찾기</button>}>
      {at && <Bar done={at[0]} all={at[1]} what="견주는 중" />}
      {list && (list.length ? (
        <>
          <div className="broad-bar"><span className="grow" role="status">중복 {n(same.length)}묶음, 의심 {n(list.length - same.length)}묶음을 찾았습니다</span>{same.length > 1 && <button type="button" className="btn ghost" onClick={() => void clean()}>중복은 하나씩만 남기기</button>}</div>
          {list.slice(0, most).map((g) => <TwinRow key={g.notes.map((x) => x.id).join()} g={g} open={open} skip={() => { void keepAll(g.notes.map((x) => x.id)); setFound(found!.filter((x) => !g.notes.every((y) => x.notes.some((z) => z.id === y.id)))); }} />)}
          {list.length > most && <button type="button" className="btn ghost broad-more" onClick={() => setMost(most + PAGE)}>더 보기 ({n(list.length - most)}묶음)</button>}
        </>
      ) : <p className="broad-none" role="status">중복된 메모가 없습니다.</p>)}
    </Wide>
  );
}

function TwinRow({ g, open, skip }: { g: Twins; open: (id: string) => void; skip: () => void }) {
  const folders = useStore((s) => s.meta.folders);
  /** 똑같은 것은 하나만 남기고 나머지를 골라 두고, 의심은 모두 남긴 채로 시작한다 */
  const [drop, setDrop] = useState(() => { const keep = pickKeep(g.notes); return new Set(g.same ? g.notes.filter((x) => x.id !== keep).map((x) => x.id) : []); });
  const flip = (id: string) => setDrop((s) => { const t = new Set(s); if (!t.delete(id)) t.add(id); return t; });
  const gone = g.notes.filter((x) => drop.has(x.id));
  const marks = useMemo(() => g.notes.map((x) => onlyHere(x, g.notes.filter((y) => y !== x))), [g.notes]);
  const run = async () => {
    if (gone.length === g.notes.length && !window.confirm('남기는 메모가 하나도 없습니다. 모두 Deleted로 옮길까요?')) return;
    await setTrashed(gone.map((x) => x.id), true, '중복 메모를 정리했습니다');
  };
  return (
    <div className="twins" role="group" aria-label={`${g.same ? '중복' : '의심'} ${nameOf(g.notes[0])}`}>
      <div className="twins-head"><b className={g.same ? 'tag same' : 'tag'}>{g.same ? '중복' : '의심'}</b><span className="grow dim">{g.why.join(', ')}{marks.some((m) => m.size) && '. 색칠한 줄은 그 메모에만 있습니다'}</span></div>
      <div className="twins-cols">
        {g.notes.map((x, i) => {
          const off = drop.has(x.id);
          return (
            <div key={x.id} className={`twin${off ? ' off' : ''}`}>
              <button type="button" className="twin-name" onClick={() => open(x.id)} title="이 메모 열기"><b>{nameOf(x)}</b></button>
              <dl className="twin-facts">
                <dt>있는 곳</dt><dd>{folderPath(folders, x.folderId) || (x.archived ? 'Archive' : 'Inbox')}</dd>
                <dt>만든 때</dt><dd>{when(x.createdAt)}</dd>
                <dt>고친 때</dt><dd>{when(x.editedAt)}</dd>
                {(x.attachments.length > 0 || x.reminder) && <><dt>딸린 것</dt><dd>{[x.attachments.length ? `첨부 ${x.attachments.length}개` : '', x.reminder ? '리마인더' : ''].filter(Boolean).join(', ')}</dd></>}
              </dl>
              <div className="seg" role="group" aria-label={`${nameOf(x)} 남기거나 지우기`}>
                <button type="button" className={off ? '' : 'on'} aria-pressed={!off} onClick={() => off && flip(x.id)}>남김</button>
                <button type="button" className={off ? 'on' : ''} aria-pressed={off} onClick={() => !off && flip(x.id)}>삭제</button>
              </div>
              <Body note={x} marks={marks[i]} />
            </div>
          );
        })}
      </div>
      <div className="field-row end">
        <button type="button" className="btn ghost" onClick={skip}>모두 남기기</button>
        <button type="button" className="btn" disabled={!gone.length} onClick={() => void run()}>{gone.length ? `${gone.length}개 삭제` : '삭제할 것을 고르세요'}</button>
      </div>
    </div>
  );
}

/* ---------- 사라진 메모와 메모 기록 ---------- */
type Side = 'lost' | 'log';
export function LostPart({ open }: { open: (id: string) => void }) {
  const [on, setOn] = useState<Side | null>(null);
  return (
    <section>
      <h3>사라진 메모와 메모 기록</h3>
      <p>메모가 보이지 않으면 먼저 여기를 여세요. 지난 {MISSING_DAYS}일 동안 지웠거나, 보관했거나, 폴더로 옮겼거나, 까닭 없이 없어진 메모를 한 줄로 모아 언제 어느 기기에서 그랬는지와 글을 함께 보여 주고, 그 자리에서 되살립니다.</p>
      <div className="field-row">
        <button type="button" className="btn" onClick={() => setOn('lost')}>사라진 메모 보기</button>
        <button type="button" className="btn ghost" onClick={() => setOn('log')}>메모 기록 보기</button>
      </div>
      {on && <LostWindow first={on} open={open} close={() => setOn(null)} />}
    </section>
  );
}
export function LostWindow({ first, open, close }: { first: Side; open: (id: string) => void; close: () => void }) {
  const [at, setAt] = useState(first);
  return (
    <Wide title="사라진 메모와 메모 기록" close={close}>
      <div className="broad-bar">
        <div className="seg" role="group" aria-label="볼 것">
          <button type="button" className={at === 'lost' ? 'on' : ''} aria-pressed={at === 'lost'} onClick={() => setAt('lost')}>사라진 메모</button>
          <button type="button" className={at === 'log' ? 'on' : ''} aria-pressed={at === 'log'} onClick={() => setAt('log')}>메모 기록</button>
        </div>
      </div>
      {at === 'lost' ? <LostList open={open} /> : <LogList open={open} />}
    </Wide>
  );
}

const FATES: [Fate | 'all', string][] = [['all', '모두'], ['gone', '없어짐'], ['trash', 'Deleted'], ['away', '보관과 이동']];
function LostList({ open }: { open: (id: string) => void }) {
  const linked = useStore((s) => !!s.auth);
  const notes = useStore((s) => s.shown);
  const [list, setList] = useState<Missing[] | null>(null);
  /** 드롭박스가 남겨 둔 지운 파일에서 더 찾은 것 */
  const [more, setMore] = useState<Missing[]>([]);
  /** 없어진 메모의 글. null은 드롭박스에도 남아 있지 않은 것 */
  const [texts, setTexts] = useState<ReadonlyMap<string, Note | null>>(new Map());
  const [kind, setKind] = useState<Fate | 'all'>('all');
  const [q, setQ] = useState('');
  const [most, setMost] = useState(40);
  const [at, setAt] = useState<[number, number] | 'done' | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const job = useRef<AbortController | null>(null);
  const asked = useRef(new Set<string>());
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; job.current?.abort(); }; }, []);
  // 되살리거나 옮긴 것은 곧 목록에서 빠진다
  const wait = useRef(0);
  useEffect(() => {
    const t = setTimeout(() => void lookMissing().then((l) => live.current && setList(l), (e: unknown) => live.current && setMsg(why(e))), wait.current);
    wait.current = 300;
    return () => clearTimeout(t);
  }, [notes]);

  const need = q.trim().toLowerCase();
  const all = useMemo(() => {
    const has = new Set([...notes.map((x) => x.id), ...(list ?? []).map((x) => x.id)]);
    return [...(list ?? []), ...more.filter((x) => !has.has(x.id))].sort((a, b) => Number(!!b.asked) - Number(!!a.asked) || b.at - a.at);
  }, [list, more, notes]);
  const noteOf = (m: Missing) => m.note ?? texts.get(m.id) ?? undefined;
  const seen = all.filter((m) => (kind === 'all' || m.fate === kind) && (!need || `${m.title}\n${noteOf(m)?.text ?? ''}\n${m.by}`.toLowerCase().includes(need)));
  const page = seen.slice(0, most);

  // 이 기기에 글이 남아 있지 않은 것은 보이는 만큼만 드롭박스에서 읽는다
  const lack = page.filter((m) => !m.note && !asked.current.has(m.id)).map((m) => m.id).join();
  useEffect(() => {
    if (!linked || !lack) return;
    const ids = lack.split(',').filter((id) => !asked.current.has(id));
    for (const id of ids) asked.current.add(id);
    void pool(ids, 4, async (id) => {
      if (!live.current) return;
      const got = await peekLost(id).catch(() => undefined);
      if (got === undefined) asked.current.delete(id);
      else if (live.current) setTexts((m) => new Map(m).set(id, got));
    });
  }, [lack, linked]);

  const search = async () => {
    const c = (job.current = new AbortController());
    setMsg('');
    setAt([0, 0]);
    try {
      const names = new Map((await allLogs()).map((x) => [x.device, x.name]));
      await searchLost((f, done, total) => {
        setAt([done, total]);
        if (f) setMore((l) => [...l.filter((x) => x.id !== f.id), { id: f.id, title: nameOf(f.note), fate: 'gone', at: f.at, by: f.by ? (names.get(f.by) ?? '다른 기기') : '', why: '', meant: true, note: f.note }]);
      }, c.signal);
      if (!c.signal.aborted) setAt('done');
    } catch (e) {
      if (c.signal.aborted) return;
      setMsg(why(e));
      setAt(null);
    }
  };
  const act = async (m: Missing, fn: () => Promise<unknown>) => {
    setBusy((s) => new Set(s).add(m.id));
    try {
      await fn();
    } catch (e) {
      setMsg(`되살리지 못했습니다: ${why(e)}`);
    } finally {
      if (live.current) setBusy((s) => { const t = new Set(s); t.delete(m.id); return t; });
    }
  };
  const revive = async (m: Missing) => {
    const got = noteOf(m) ?? (await peekLost(m.id));
    if (!got) return toast('드롭박스에도 이 메모의 글이 남아 있지 않습니다');
    const miss = await bringBack(got);
    toast(miss ? `메모를 되살렸습니다. 첨부 ${miss}개는 드롭박스에도 남아 있지 않습니다` : '메모를 되살렸습니다', { label: '열기', run: () => open(m.id) });
  };
  const count = (k: Fate | 'all') => (k === 'all' ? all.length : all.filter((m) => m.fate === k).length);
  return (
    <>
      <div className="broad-bar">
        <div className="seg" role="group" aria-label="사라진 까닭">{FATES.map(([k, l]) => <button type="button" key={k} className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => { setKind(k); setMost(40); }}>{l} {n(count(k))}</button>)}</div>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목, 글, 기기" aria-label="사라진 메모에서 검색" />
      </div>
      {!linked && <p className="warn">드롭박스에 연결하지 않아 이 기기에 남은 것만 보입니다.</p>}
      {msg && <p className="error">{msg}</p>}
      {!list ? <p className="broad-none dim" role="status">모으는 중…</p> : !page.length && <p className="broad-none" role="status">{need || kind !== 'all' ? '해당하는 메모가 없습니다.' : `지난 ${MISSING_DAYS}일 동안 사라진 메모가 없습니다.`}</p>}
      <ul className="lost">{page.map((m) => (
        <LostRow key={m.id} m={m} note={noteOf(m)} none={!linked || texts.get(m.id) === null} busy={busy.has(m.id)} open={open}
          back={() => void act(m, () => (m.asked ? settleHeld('keep') : m.fate === 'trash' ? setTrashed([m.id], false) : m.fate === 'away' ? takeOut([m.id]) : revive(m)))} />
      ))}</ul>
      {seen.length > most && <button type="button" className="btn ghost broad-more" onClick={() => setMost(most + 100)}>더 보기 ({n(seen.length - most)})</button>}
      {linked && list && (
        <div className="lost-more">
          <p className="dim">찾는 메모가 없으면 드롭박스가 남겨 둔 지운 파일을 모두 살펴봅니다. 드롭박스는 지운 파일을 30일(유료 요금제는 180일이나 그 이상) 동안 남겨 둡니다.</p>
          {Array.isArray(at) ? <Bar done={at[0]} all={at[1]} what="살펴보는 중" /> : <button type="button" className="btn ghost" onClick={() => void search()}>{at ? '다시 살펴보기' : '드롭박스에서 더 찾기'}</button>}
          {at === 'done' && <p role="status">{more.length ? `지운 파일에서 메모 ${n(more.length)}개를 찾아 위에 넣었습니다` : '지운 파일에 남은 메모가 없습니다'}</p>}
        </div>
      )}
    </>
  );
}
function LostRow({ m, note, none, busy, open, back }: { m: Missing; note?: Note; /** 글을 구할 곳이 없다 */ none: boolean; busy: boolean; open: (id: string) => void; back: () => void }) {
  const folders = useStore((s) => s.meta.folders);
  const where = m.fate === 'away' && note ? folderPath(folders, note.folderId) : '';
  const how = m.asked ? '드롭박스에서 없어짐' : m.fate === 'trash' ? 'Deleted로 옮김' : m.fate === 'away' ? (where ? `폴더 ‘${where}’로 옮김` : 'Archive로 옮김') : m.meant ? '완전히 지움' : '까닭 없이 없어짐';
  const title = note ? nameOf(note) : m.title;
  return (
    <li className={m.fate}>
      <div className="lost-facts">
        <b>{how}</b>
        {!m.asked && m.at > 0 && <time dateTime={new Date(m.at).toISOString()}>{when(m.at)}</time>}
        {m.by && <span>{m.by}</span>}
        {m.why && <span className="dim">{m.why}</span>}
      </div>
      <div className="lost-note">
        <h3>{title}</h3>
        {note ? <Body note={note} /> : <p className="broad-text dim">{none ? '글이 남아 있지 않습니다' : '글을 읽는 중…'}</p>}
      </div>
      <div className="lost-act">
        {(m.fate !== 'gone' || note) && <button type="button" className="btn" disabled={busy} aria-label={`${title} ${m.fate === 'away' ? 'Inbox로 꺼내기' : '되살리기'}`} onClick={back}><Undo2 size={16} /> {m.asked ? '남기기' : m.fate === 'away' ? 'Inbox로 꺼내기' : '되살리기'}</button>}
        {(m.fate !== 'gone' || m.asked) && <button type="button" className="btn ghost" onClick={() => open(m.id)}>열기</button>}
      </div>
    </li>
  );
}

const SAY: Record<What, string> = {
  new: '새로 씀', edit: '고침', trash: 'Deleted로 옮김', back: '되살림', erase: '완전히 지움', gone: '이 기기에서도 없앰', kept: '지우지 않고 남김', copy: '겹친 수정본을 남김', move: '폴더를 옮김', lock: '잠금을 바꿈', claude: 'Claude가 고침', bad: '읽지 못함'
};
const KINDS: [string, string, What[]][] = [
  ['all', '모두', []],
  ['gone', '지움과 되살림', ['trash', 'back', 'erase', 'gone', 'kept']],
  ['edit', '씀과 고침', ['new', 'edit', 'copy', 'move', 'lock', 'claude']],
  ['bad', '문제', ['copy', 'kept', 'bad']]
];
interface Row extends Line { by: string }
/** 언제 어느 기기에서 왜 바꾸거나 지웠는지 */
function LogList({ open }: { open: (id: string) => void }) {
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [kind, setKind] = useState('all');
  const [q, setQ] = useState('');
  const [most, setMost] = useState(100);
  const notes = useStore((s) => s.shown);
  const have = useMemo(() => new Set(notes.map((x) => x.id)), [notes]);
  // 창을 열어 둔 채 지우거나 되살린 것도 곧 나타난다
  const first = useRef(true);
  useEffect(() => {
    let on = true;
    const t = setTimeout(() => void allLogs().then((l) => on && setLogs(l)), first.current ? 0 : 700);
    first.current = false;
    return () => { on = false; clearTimeout(t); };
  }, [notes]);
  const rows = useMemo(() => {
    if (!logs) return [];
    const names = new Map(logs.map((l) => [l.device, l.name]));
    const erased = new Set(logs.flatMap((l) => l.list.filter((x) => x.what === 'erase').map((x) => `${l.device} ${x.id}`)));
    const out: Row[] = [];
    for (const l of logs)
      for (const x of l.list) {
        const by = x.why?.startsWith('by:') ? x.why.slice(3) : null;
        // 지운 기기의 기록이 있으면, 그 때문에 다른 기기에서 없어졌다는 줄은 되풀이하지 않는다
        if (by && erased.has(`${by} ${x.id}`)) continue;
        out.push({ ...x, by: l.name, why: by ? `${names.get(by) ?? '다른 기기'}에서 지웠습니다` : x.why });
      }
    return out.sort((a, b) => b.at - a.at);
  }, [logs]);
  const only = KINDS.find((k) => k[0] === kind)![2];
  const need = q.trim().toLowerCase();
  const seen = rows.filter((x) => (!only.length || only.includes(x.what)) && (!need || `${x.title}\n${x.by}`.toLowerCase().includes(need)));
  let last = '';
  return (
    <>
      <p className="dim">어느 기기에서 언제 메모를 쓰고, 고치고, 지웠는지 90일 동안 남깁니다. 제목만 적고 글은 적지 않습니다.</p>
      <div className="broad-bar">
        <div className="seg" role="group" aria-label="기록의 종류">{KINDS.map(([k, l]) => <button type="button" key={k} className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => { setKind(k); setMost(100); }}>{l}</button>)}</div>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목이나 기기" aria-label="기록에서 검색" />
      </div>
      {!logs ? <p className="dim" role="status">기록을 읽는 중…</p> : !seen.length ? <p role="status"><b>기록이 없습니다.</b></p> : (
        <ol className="log">
          {seen.slice(0, most).map((x, i) => {
            const d = day(x.at);
            const head = d !== last && <li key={d} className="log-day">{(last = d)}</li>;
            return [head, (
              <li key={`${x.at}${x.id}${x.what}${i}`} className={only === KINDS[3][2] || ['erase', 'gone', 'bad'].includes(x.what) ? 'strong' : ''}>
                <time dateTime={new Date(x.at).toISOString()}>{hm(x.at)}</time>
                <span className="grow">{have.has(x.id) ? <button type="button" className="doc-link" onClick={() => open(x.id)}>{x.title}</button> : <b>{x.title}</b>} <span>{SAY[x.what] ?? x.what}</span>{x.why && <small className="dim">{x.why}</small>}</span>
                <span className="dim">{x.by}</span>
              </li>
            )];
          })}
        </ol>
      )}
      {seen.length > most && <button type="button" className="btn ghost broad-more" onClick={() => setMost(most + 300)}>더 보기 ({n(seen.length - most)})</button>}
    </>
  );
}
