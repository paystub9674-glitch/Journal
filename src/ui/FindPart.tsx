import { ChevronDown, ChevronRight, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Found } from '../core/lost';
import type { Line, Log, What } from '../core/log';
import { folderPath, keepDays, keepText, type Note } from '../core/model';
import { allLogs, bringBack, searchLost, setTrashed, toast, useStore } from '../core/store';
import { findTwins, keepAll, loadOk, onlyHere, pickKeep, type Twins } from '../core/twins';
import { nameOf } from '../core/calendar';
import { tell } from '../core/errors';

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
/** 중복이거나 중복으로 보이는 메모를 묶어 보여 주고, 무엇을 남길지 고르게 한다 */
export function TwinPart({ open }: { open: (id: string) => void }) {
  const notes = useStore((s) => s.shown);
  const days = useStore((s) => keepDays(s.meta));
  const [found, setFound] = useState<Twins[] | null>(null);
  const [at, setAt] = useState<[number, number] | null>(null);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  const run = async () => {
    const c = (job.current = new AbortController());
    setFound(null);
    setAt([0, 0]);
    const l = await findTwins(notes, await loadOk(), (a, b) => setAt([a, b]), c.signal);
    if (c.signal.aborted) return;
    setFound(l);
    setAt(null);
  };
  const live = new Map(notes.map((x) => [x.id, x]));
  const list = found?.map((g) => ({ ...g, notes: g.notes.flatMap((x) => { const y = live.get(x.id); return y && !y.trashed ? [y] : []; }) })).filter((g) => g.notes.length > 1);
  const same = list?.filter((g) => g.same) ?? [];
  const clean = async () => {
    const drop = same.flatMap((g) => { const keep = pickKeep(g.notes); return g.notes.filter((x) => x.id !== keep).map((x) => x.id); });
    if (!window.confirm(`똑같은 메모 ${same.length}묶음에서 하나씩만 남기고 ${drop.length}개를 Deleted로 옮길까요? ${days ? `${keepText(days)} 안에는` : '언제든'} 되살릴 수 있습니다.`)) return;
    await setTrashed(drop, true, '중복 메모를 정리했습니다');
  };
  return (
    <section>
      <h3>중복 메모 찾기</h3>
      <p>글과 첨부가 같으면 <b>중복</b>, 본문만 같거나 주소가 같거나 글이 90% 넘게 비슷하면 <b>의심</b>으로 묶어 보여 드립니다. 고르기 전에는 아무것도 지우지 않습니다. 잠겨진 메모는 읽을 수 없어 빼고 찾습니다.</p>
      {at ? <Bar done={at[0]} all={at[1]} what="견주는 중" /> : <div className="field-row"><button type="button" className="btn" onClick={() => void run()}>{found ? '다시 찾기' : '중복 메모 찾기'}</button></div>}
      {list && (list.length ? (
        <>
          <div className="check-row"><span className="grow" role="status">중복 {n(same.length)}묶음, 의심 {n(list.length - same.length)}묶음을 찾았습니다</span>{same.length > 1 && <button type="button" className="btn ghost" onClick={() => void clean()}>중복은 하나씩만 남기기</button>}</div>
          {list.slice(0, 100).map((g) => <TwinRow key={g.notes.map((x) => x.id).join()} g={g} open={open} skip={() => { void keepAll(g.notes.map((x) => x.id)); setFound(found!.filter((x) => !g.notes.every((y) => x.notes.some((z) => z.id === y.id)))); }} />)}
          {list.length > 100 && <p className="dim">나머지 {n(list.length - 100)}묶음은 위의 것을 정리한 뒤 다시 찾으면 나옵니다.</p>}
        </>
      ) : <p role="status"><b>중복된 메모가 없습니다.</b></p>)}
    </section>
  );
}

function TwinRow({ g, open, skip }: { g: Twins; open: (id: string) => void; skip: () => void }) {
  const folders = useStore((s) => s.meta.folders);
  /** 똑같은 것은 하나만 남기고 나머지를 골라 두고, 의심은 모두 남긴 채로 시작한다 */
  const [drop, setDrop] = useState(() => { const keep = pickKeep(g.notes); return new Set(g.same ? g.notes.filter((x) => x.id !== keep).map((x) => x.id) : []); });
  const [wide, setWide] = useState(false);
  const flip = (id: string) => setDrop((s) => { const t = new Set(s); if (!t.delete(id)) t.add(id); return t; });
  const gone = g.notes.filter((x) => drop.has(x.id));
  const run = async () => {
    if (gone.length === g.notes.length && !window.confirm('남기는 메모가 하나도 없습니다. 모두 Deleted로 옮길까요?')) return;
    await setTrashed(gone.map((x) => x.id), true, '중복 메모를 정리했습니다');
  };
  return (
    <div className="twins" role="group" aria-label={`${g.same ? '중복' : '의심'} ${nameOf(g.notes[0])}`}>
      <div className="twins-head"><b className={g.same ? 'tag same' : 'tag'}>{g.same ? '중복' : '의심'}</b><span className="grow dim">{g.why.join(', ')}</span>
        <button type="button" className="doc-link" aria-expanded={wide} onClick={() => setWide(!wide)}>{wide ? '접기' : '글 견주기'}{wide ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button></div>
      {g.notes.map((x) => {
        const off = drop.has(x.id);
        return (
          <div key={x.id} className={`twin${off ? ' off' : ''}`}>
            <div className="twin-line">
              <button type="button" className="grow twin-name" onClick={() => open(x.id)} title="이 메모 열기"><b>{nameOf(x)}</b>
                <small className="dim">{[folderPath(folders, x.folderId) || (x.archived ? 'Archive' : 'Inbox'), `만든 때 ${when(x.createdAt)}`, `고친 때 ${when(x.editedAt)}`, x.attachments.length ? `첨부 ${x.attachments.length}` : '', x.reminder ? '리마인더' : '', x.pinned ? '고정' : ''].filter(Boolean).join(' · ')}</small></button>
              <div className="seg" role="group" aria-label={`${nameOf(x)} 남기거나 지우기`}>
                <button type="button" className={off ? '' : 'on'} aria-pressed={!off} onClick={() => off && flip(x.id)}>남김</button>
                <button type="button" className={off ? 'on' : ''} aria-pressed={off} onClick={() => !off && flip(x.id)}>삭제</button>
              </div>
            </div>
            {wide && <Text note={x} others={g.notes.filter((y) => y !== x)} />}
          </div>
        );
      })}
      <div className="field-row end">
        <button type="button" className="btn ghost" onClick={skip}>모두 남기기</button>
        <button type="button" className="btn" disabled={!gone.length} onClick={() => void run()}>{gone.length ? `${gone.length}개 삭제` : '삭제할 것을 고르세요'}</button>
      </div>
    </div>
  );
}
/** 다른 메모에 없는 줄을 짙게 보여 준다 */
function Text({ note, others }: { note: Note; others: Note[] }) {
  const mine = useMemo(() => onlyHere(note, others), [note, others]);
  const lines = note.text.split('\n').slice(0, 400);
  return <div className="twin-text">{lines.map((l, i) => (mine.has(l) ? <mark key={i}>{l}</mark> : <span key={i}>{l || ' '}</span>))}{mine.size > 0 && <small className="dim">색칠한 줄은 이 메모에만 있습니다</small>}</div>;
}

/* ---------- 사라진 메모 ---------- */
export function LostPart({ open }: { open: (id: string) => void }) {
  const linked = useStore((s) => !!s.auth);
  const [list, setList] = useState<Found[] | null>(null);
  const [at, setAt] = useState<[number, number] | null>(null);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState('');
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [back, setBack] = useState<Set<string>>(new Set());
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  const run = async () => {
    const c = (job.current = new AbortController());
    setMsg('');
    setList([]);
    setBack(new Set());
    setAt([0, 0]);
    try {
      void allLogs().then((l) => setNames(new Map(l.map((x) => [x.device, x.name]))), () => {});
      await searchLost((f, done, all) => {
        setAt([done, all]);
        if (f) setList((l) => [...l!, f].sort((a, b) => b.at - a.at));
      }, c.signal);
    } catch (e) {
      setMsg(why(e));
    } finally {
      if (!c.signal.aborted) setAt(null);
    }
  };
  const revive = async (f: Found) => {
    setBack((s) => new Set(s).add(f.id));
    try {
      const lack = await bringBack(f.note);
      toast(lack ? `메모를 되살렸습니다. 첨부 ${lack}개는 드롭박스에도 남아 있지 않습니다` : '메모를 되살렸습니다', { label: '열기', run: () => open(f.id) });
    } catch (e) {
      setBack((s) => { const t = new Set(s); t.delete(f.id); return t; });
      setMsg(`되살리지 못했습니다: ${why(e)}`);
    }
  };
  const need = q.trim().toLowerCase();
  const seen = list?.filter((f) => !need || `${f.note.title}\n${f.note.text}`.toLowerCase().includes(need)) ?? [];
  return (
    <section>
      <h3>사라진 메모 찾기</h3>
      <p>완전히 지웠거나 다른 기기 때문에 없어진 메모를 드롭박스가 남겨 둔 지운 파일에서 찾습니다. 드롭박스는 지운 파일을 30일(유료 요금제는 180일이나 그 이상) 동안 남겨 둡니다. Deleted에 있는 메모는 왼쪽 메뉴의 Deleted에서 되살리면 됩니다.</p>
      {!linked && <p className="warn">드롭박스에 연결하지 않아 이 기기에 남은 것만 찾습니다.</p>}
      {at ? <Bar done={at[0]} all={at[1]} what="살펴보는 중" /> : <div className="field-row"><button type="button" className="btn" onClick={() => void run()}>{list ? '다시 찾기' : '사라진 메모 찾기'}</button></div>}
      {msg && <p className="error">{msg}</p>}
      {list && (list.length > 0 || !at) && (
        <>
          {list.length > 5 && <div className="field-row"><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="찾은 메모에서 검색" aria-label="찾은 메모에서 검색" /></div>}
          <p role="status">{list.length ? <><b>{n(seen.length)}개</b>를 찾았습니다</> : <b>되찾을 수 있는 메모가 없습니다.</b>}</p>
          <ul className="lost">
            {seen.slice(0, 200).map((f) => (
              <li key={f.id}>
                <details>
                  <summary><b>{nameOf(f.note)}</b><small className="dim">{[f.at ? `${when(f.at)}에 없어짐` : '', f.by ? (names.get(f.by) ?? '다른 기기') : '', f.note.attachments.length ? `첨부 ${f.note.attachments.length}` : '', f.note.locked ? '잠겨진 메모' : ''].filter(Boolean).join(' · ')}</small></summary>
                  <div className="twin-text">{f.note.locked ? '잠겨진 메모라 되살린 뒤 비밀번호로 열 수 있습니다' : f.note.text.slice(0, 5000) || '글 없이 첨부만 있습니다'}</div>
                </details>
                <button type="button" className="btn ghost" disabled={back.has(f.id)} aria-label={`${nameOf(f.note)} 되살리기`} onClick={() => void revive(f)}><Undo2 size={16} /> {back.has(f.id) ? '되살림' : '되살리기'}</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/* ---------- 메모 기록 ---------- */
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
export function LogPart({ open }: { open: (id: string) => void }) {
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
    <section>
      <h3>메모 기록</h3>
      <p>어느 기기에서 언제 메모를 쓰고, 고치고, 지웠는지 90일 동안 남깁니다. 제목만 적고 글은 적지 않습니다. 8.0부터 적기 시작했습니다.</p>
      <div className="log-bar">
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
      {seen.length > most && <button type="button" className="btn ghost" onClick={() => setMost(most + 300)}>더 보기 ({n(seen.length - most)})</button>}
    </section>
  );
}
