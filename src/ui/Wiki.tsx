import type { JSONContent } from '@tiptap/core';
import { ArrowLeft, Check, Copy, NotebookPen, Pencil, Printer, RotateCcw, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { kvGet, kvSet, type WikiFile } from '../core/db';
import { docText, newNote } from '../core/model';
import { asset } from '../core/net';
import { kst } from '../core/records';
import { canFire, cycleOf, cycleText, fireRoutine, lastRun, loadRoutine, nextRun, routinePage, type Routine } from '../core/routine';
import { addNotes, addTag, editWiki, openWiki, syncNow, toast, useStore } from '../core/store';
import {
  categories, docsOf, entries, isPersonal, isReport, parseDoc, resolveLink, stampOf, tabOf, TABS, type Doc, type Entry, type Hit, type WikiTab
} from '../core/wikiDocs';
import { DateField } from './DateField';
import roundB from '../fonts/NanumSquareRoundB.woff2?url';
import roundR from '../fonts/NanumSquareRoundR.woff2?url';
import { saveBlob, toBase64 } from './files';
import { checkItems, Markdown, type MdHandlers } from './Markdown';
import { Backdrop } from './Modal';
import { tell } from '../core/errors';

export interface WikiNav {
  tab: WikiTab;
  /** 열어 둔 문서의 경로 */
  doc?: string;
}
interface Props {
  nav: WikiNav;
  go: (n: WikiNav) => void;
  openNote: (id: string) => void;
  openSettings: () => void;
  phone: boolean;
}

export function WikiPane({ nav, go, openNote, openSettings, phone }: Props) {
  const wiki = useStore((s) => s.wiki);
  const notes = useStore((s) => s.shown);
  const auth = useStore((s) => s.auth);
  const [record, setRecord] = useState<string | null>(null);
  const all = useMemo(() => entries(wiki.files, notes), [wiki.files, notes]);
  const tab = TABS.find((t) => t.id === nav.tab)!;

  if (!wiki.files.length && wiki.found !== true)
    return (
      <div className="list-pane">
        <div className="head"><h1>{tab.name}</h1></div>
        <div className="wiki-setup">
          {!auth ? (
            <><p>업무위키는 드롭박스에 연결하면 쓸 수 있습니다.</p><button type="button" className="btn" onClick={openSettings}>드롭박스 연결</button></>
          ) : wiki.found === false ? (
            <>
              <p>드롭박스에서 <b>업무위키</b> 폴더를 찾지 못했습니다.</p>
              <p className="dim">앱 키를 만들 때 <b>Full Dropbox</b>가 아니라 App folder를 골랐다면 그 폴더 밖을 볼 수 없습니다. Full Dropbox로 앱 키를 새로 만들어 다시 연결해 주세요.</p>
              <button type="button" className="btn" onClick={openSettings}>연결 설정 열기</button>
            </>
          ) : <p>업무위키를 받아오는 중…</p>}
        </div>
      </div>
    );

  const openRecord = (id: string) => setRecord(id);
  const popup = record && <RecordPopup id={record} all={all} close={() => setRecord(null)} openNote={openNote} />;
  if (nav.tab === 'records')
    return (
      <>
        <Records all={all} openRecord={openRecord} openNote={openNote} openSettings={openSettings} />
        {popup}
      </>
    );

  const docs = docsOf(wiki.files, nav.tab);
  const file = (nav.doc ? wiki.files.find((f) => f.path === nav.doc) : undefined) ?? (nav.tab === 'handover' ? docs[0]?.file : undefined);
  const list = (
    <div className="list-pane">
      <div className="head"><h1>{tab.name}</h1><span className="count">{docs.length}</span></div>
      {docs.length ? <DocList docs={docs} tab={nav.tab} active={file?.path} open={(p) => go({ tab: nav.tab, doc: p })} /> : <p className="empty">{EMPTY[nav.tab]}</p>}
    </div>
  );
  const view = file && (
    <DocView key={file.path} file={file} files={wiki.files} back={phone && !(nav.tab === 'handover' && docs.length === 1) ? () => go({ tab: nav.tab }) : undefined}
      openDoc={(p) => go({ tab: tabOf(p), doc: p })} openRecord={openRecord} />
  );
  return (
    <>
      {phone ? (view ?? list) : nav.tab === 'handover' && docs.length === 1 ? view : <>{list}<div className="edit-pane">{view ?? <p className="edit-empty">왼쪽에서 문서를 고르세요</p>}</div></>}
      {popup}
    </>
  );
}
const EMPTY: Record<WikiTab, string> = {
  records: '',
  wiki: '아직 만들어진 위키가 없습니다. 기록이 정리되면 장소, 업체, 업무 주제별 문서와 개인 문서가 생깁니다',
  manual: '아직 만들어진 매뉴얼이 없습니다. 순서가 있는 일을 메모해 두면 절차서로 정리됩니다',
  check: '아직 만들어진 체크리스트가 없습니다. 실수나 재작업을 메모해 두면 점검 항목으로 정리됩니다',
  handover: '첫 정리가 끝나면 인수인계서가 만들어집니다',
  history: '아직 정리한 이력이 없습니다'
};

const stampLabel = (s: string) => s.replace(/^\d{4}-(\d\d)-(\d\d)_(\d\d)(\d\d)$/, (_, m, d, h, n) => `${+m}월 ${+d}일 ${h}:${n}`);

function DocList({ docs, tab, active, open }: { docs: Doc[]; tab: WikiTab; active?: string; open: (path: string) => void }) {
  const own = tab === 'wiki' ? docs.filter((d) => isPersonal(d.file.path)) : [];
  const work = own.length ? docs.filter((d) => !own.includes(d)) : docs;
  const rows = (list: Doc[]) => (
      <div className="rows">
        {list.map((d) => (
          <button type="button" key={d.file.path} className={`row doc-row${active === d.file.path ? ' active' : ''}`} onClick={() => open(d.file.path)}>
            <span className="row-main">
              <b>{tab !== 'history' ? d.title : isReport(d.file.path) ? '정리 보고' : `${d.title} (이전 판)`}</b>
              {d.summary && <span className="snippet">{d.summary}</span>}
            </span>
            <time>{tab === 'history' ? stampLabel(stampOf(d.file.path)) : d.updated}</time>
          </button>
        ))}
      </div>
  );
  return (
    <div className="notes list">
      {own.length ? (
        <>
          {work.length > 0 && <section><h2>업무 {work.length}</h2>{rows(work)}</section>}
          <section><h2>개인 {own.length}</h2>{rows(own)}</section>
        </>
      ) : rows(work)}
    </div>
  );
}

function DocView({ file, files, back, openDoc, openRecord }: { file: WikiFile; files: WikiFile[]; back?: () => void; openDoc: (path: string) => void; openRecord: (id: string) => void }) {
  const [text, setText] = useState(file.text);
  const [err, setErr] = useState('');
  /** 고치기 시작할 때의 판. 그 사이 문서가 바뀌면 저장할 때 알 수 있다. */
  const [edit, setEdit] = useState<{ base: WikiFile; draft: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (file.text !== null) return setText(file.text);
    openWiki(file).then(setText, (e: Error) => setErr(tell(e, '업무위키 문서 열기', '인터넷에 연결되면 열 수 있습니다')));
  }, [file]);

  const old = file.path.startsWith('99_');
  if (text === null) return <div className="doc"><p className="edit-empty">{err || '문서를 여는 중…'}</p></div>;
  const doc = parseDoc(file, text);
  const check = !old && file.path.startsWith('04_');
  const on: MdHandlers = {
    openRecord,
    openDoc: (href) => {
      const f = resolveLink(files, file.path, href);
      if (f) openDoc(f.path);
      else toast('아직 없는 문서입니다');
    }
  };
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    try {
      await editWiki(edit.base, edit.draft);
      setEdit(null);
      toast('문서를 저장했습니다. 이전 판은 정리 이력에 있습니다');
    } catch (e) {
      toast(tell(e, '업무위키 문서 저장', '인터넷에 연결되어 있어야 저장할 수 있습니다'));
    } finally {
      setBusy(false);
    }
  };
  const html = async () => {
    // 글꼴이 없는 컴퓨터에서 열어도 같은 글꼴로 보이게 파일 안에 넣는다
    const face = async (url: string, weight: number) => `@font-face{font-family:'NanumSquareRound';font-weight:${weight};src:url(data:font/woff2;base64,${await toBase64(new Blob([await asset(url, '글꼴을 받지 못했습니다')]))}) format('woff2')}`;
    const fonts = await Promise.all([face(roundR, 400), face(roundB, 700)]).then((f) => f.join(''), () => '');
    const c = body.current!.cloneNode(true) as HTMLElement;
    c.querySelectorAll('details').forEach((d) => d.setAttribute('open', ''));
    c.querySelectorAll('button').forEach((b) => b.replaceWith(...b.childNodes));
    c.querySelectorAll<HTMLInputElement>('input').forEach((b) => b.replaceWith('☐ '));
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return `<!doctype html><html lang="ko"><meta charset="utf-8"><title>${esc(doc.title)}</title><style>${fonts}${PRINT_CSS}</style><h1>${esc(doc.title)}</h1><p class="s">${esc([doc.summary, doc.updated && `최종 정리 ${doc.updated}`].filter(Boolean).join(' · '))}</p>${c.innerHTML}</html>`;
  };

  return (
    <div className="doc">
      <div className="doc-top">
        {back && <button type="button" className="icon" onClick={back} aria-label="목록으로"><ArrowLeft size={20} /></button>}
        <div className="grow">
          <h1>{doc.title}{old && !isReport(file.path) && ' (이전 판)'}</h1>
          {(doc.summary || doc.updated) && <p className="dim">{doc.summary}{doc.updated && <> · 최종 정리 {doc.updated}</>}</p>}
        </div>
        {!edit && (
          <>
            {!old && <button type="button" className="icon" onClick={() => setEdit({ base: file, draft: text })} aria-label="문서 고치기" title="문서 고치기"><Pencil size={18} /></button>}
            <button type="button" className="icon" onClick={() => void navigator.clipboard.writeText(text).then(() => toast('문서를 복사했습니다'))} aria-label="문서 복사" title="문서 복사"><Copy size={18} /></button>
            <button type="button" className="icon" onClick={() => void html().then((h) => saveBlob(new Blob([h], { type: 'text/html' }), `${doc.title}.html`))} aria-label="인쇄용 파일 받기" title="인쇄용 파일 받기"><Printer size={18} /></button>
          </>
        )}
      </div>
      {edit ? (
        <div className="doc-edit">
          <textarea value={edit.draft} onChange={(e) => setEdit({ ...edit, draft: e.target.value })} aria-label="문서 내용" spellCheck={false} />
          <div className="field-row end">
            <button type="button" className="btn ghost" onClick={() => setEdit(null)}>취소</button>
            <button type="button" className="btn" disabled={busy || edit.draft === edit.base.text} onClick={() => void save()}>{busy ? '저장하는 중…' : '저장'}</button>
          </div>
        </div>
      ) : (
        <div className="doc-scroll">
          {check ? <CheckRun doc={doc} on={on} bodyRef={body} /> : <div ref={body}><Markdown text={doc.body || '_아직 내용이 없습니다_'} on={on} /></div>}
        </div>
      )}
    </div>
  );
}
const PRINT_CSS =
  "body{font:15px/1.7 'NanumSquareRound','Malgun Gothic','Noto Sans KR',sans-serif;max-width:760px;margin:32px auto;padding:0 20px;color:#111;word-break:keep-all}h1{font-size:24px;margin:0}h2{font-size:18px;border-bottom:1px solid #bbb;padding-bottom:4px;margin-top:28px}.s,.evidence{color:#666;font-size:.88em}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:5px 8px;text-align:left;vertical-align:top}ul:has(>.check){list-style:none;padding-left:0}.check span p{display:inline}summary{font-weight:700;margin-top:12px}@page{margin:18mm}";

/** 체크 표시는 이 기기에만 두고, 점검이 끝나면 결과를 메모로 남긴다 */
function CheckRun({ doc, on, bodyRef }: { doc: Doc; on: MdHandlers; bodyRef: React.RefObject<HTMLDivElement | null> }) {
  const key = `ticks:${doc.file.key}`;
  const [ticks, setTicks] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [memo, setMemo] = useState('');
  useEffect(() => void kvGet<string[]>(key).then((t) => setTicks(t ?? [])), [key]);
  const items = useMemo(() => checkItems(doc.body), [doc.body]);
  const done = items.filter((x) => ticks.includes(x)).length;
  const put = (t: string[]) => { setTicks(t); void kvSet(key, t); };
  const bare = (s: string) => s.split('\n')[0].replace(/\s*\(근거[^)]*\)/g, '').replace(/\*\*/g, '');

  const save = async () => {
    const p = (s: string): JSONContent => ({ type: 'paragraph', ...(s ? { content: [{ type: 'text', text: s }] } : {}) });
    const content: JSONContent = {
      type: 'doc',
      content: [
        p(`점검 ${done}/${items.length}`),
        { type: 'taskList', content: items.map((x) => ({ type: 'taskItem', attrs: { checked: ticks.includes(x) }, content: [p(bare(x))] })) },
        ...memo.trim().split('\n').filter(Boolean).map(p)
      ]
    };
    await addNotes([newNote({ title: `점검: ${doc.title}${name.trim() ? ` · ${name.trim()}` : ''}`, content, text: docText(content) })]);
    put([]);
    setSaving(false);
    setName('');
    setMemo('');
    toast('점검 결과를 메모로 저장했습니다');
  };
  return (
    <>
      {items.length > 0 && (
        <div className="check-bar">
          <progress value={done} max={items.length} aria-label="점검 진행" />
          <span className="count">{done}/{items.length}</span>
          <button type="button" className="icon small" disabled={!done} onClick={() => put([])} aria-label="처음부터 다시" title="처음부터 다시"><RotateCcw size={16} /></button>
          <button type="button" className="btn" disabled={!done} onClick={() => setSaving(!saving)}><NotebookPen size={16} /> 결과 저장</button>
        </div>
      )}
      {saving && (
        <form className="check-save" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="건명 (예: 3층 회의실)" aria-label="건명" />
          <input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="남길 말" aria-label="남길 말" />
          <button type="submit" className="btn">메모로 저장</button>
        </form>
      )}
      <div ref={bodyRef}>
        <Markdown text={doc.body} on={{ ...on, checks: { on: (t) => ticks.includes(t), toggle: (t) => put(ticks.includes(t) ? ticks.filter((x) => x !== t) : [...ticks, t]) } }} />
      </div>
    </>
  );
}

function RecordPopup({ id, all, close, openNote }: { id: string; all: Entry[]; close: () => void; openNote: (id: string) => void }) {
  const r = all.find((x) => x.id === id);
  return (
    <Backdrop close={close}>
      <div className="settings record-pop" role="dialog" aria-label="원본 기록">
        <div className="editor-top">
          <h2 className="grow">{r?.title || '원본 기록'}</h2>
        </div>
        <div className="settings-scroll">
          {r ? (
            <>
              <p className="dim">{r.id}{r.when && ` · ${r.when}`}{r.category && ` · ${r.category}`}</p>
              <Markdown text={r.body} />
            </>
          ) : <p>{id} 기록을 찾지 못했습니다. 드롭박스의 01_기록 폴더에서 지워졌거나 아직 받지 못했습니다.</p>}
        </div>
        <div className="editor-foot">
          <span className="grow" />
          {r?.note && <button type="button" className="btn ghost" onClick={() => { close(); openNote(r.note!.id); }}>메모 열기</button>}
          <button type="button" className="btn" onClick={close}>닫기</button>
        </div>
      </div>
    </Backdrop>
  );
}

const ASK = ['무슨 일', '원인', '조치', '다음엔'];

function QuickRecord() {
  const files = useStore((s) => s.wiki.files);
  const cats = useMemo(() => categories(files), [files]);
  const today = kst(Date.now()).date;
  const [date, setDate] = useState(today);
  const [cat, setCat] = useState('');
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const ask = (w: string) => {
    const el = box.current!;
    const lead = !text || text.endsWith('\n') ? '' : '\n';
    // 단추를 누르고 바로 이어서 칠 수 있게 글과 커서를 한 번에 옮긴다
    flushSync(() => setText(`${text}${lead}${w}: `));
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  };
  const save = async () => {
    const t = text.trim();
    if (!t) return;
    const now = Date.now();
    const content: JSONContent = { type: 'doc', content: t.split('\n').map((l) => ({ type: 'paragraph', ...(l ? { content: [{ type: 'text', text: l }] } : {}) })) };
    // 일이 있었던 날을 메모를 만든 날로 삼는다. 기록 이름과 근거에 이 날짜가 쓰인다.
    const createdAt = date && date !== today ? Date.parse(`${date}T${kst(now).time}:00+09:00`) : now;
    await addNotes([newNote({ content, text: t, tags: cat ? [await addTag(cat)] : [], createdAt, editedAt: now, updatedAt: now })]);
    setText('');
    toast('메모로 저장했습니다. 다음 정리 때 문서에 반영됩니다');
  };
  return (
    <form className="quick" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="quick-row">
        <DateField value={date} max={today} onChange={setDate} label="일이 있었던 날" />
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="분류">
          <option value="">분류 없음</option>
          {cats.map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>
      <textarea ref={box} value={text} onChange={(e) => setText(e.target.value)} placeholder="오늘 겪은 일을 생각나는 대로 적어 두세요" aria-label="새 기록"
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); } }} />
      <div className="quick-row">
        {ASK.map((w) => <button type="button" className="chip" key={w} onClick={() => ask(w)}>{w}</button>)}
        <span className="grow" />
        <button type="submit" className="btn" disabled={!text.trim()} title="Ctrl+Enter">기록</button>
      </div>
    </form>
  );
}

const dayLabel = (ms: number) => new Date(ms).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'Asia/Seoul' });

function Records({ all, openRecord, openNote, openSettings }: { all: Entry[]; openRecord: (id: string) => void; openNote: (id: string) => void; openSettings: () => void }) {
  const files = useStore((s) => s.wiki.files);
  const sync = useStore((s) => s.sync.status);
  const tidy = useStore((s) => s.meta.tidy);
  const [limit, setLimit] = useState(60);
  const pending = all.filter((r) => r.pending);
  const past = all.filter((r) => !r.pending);
  const reports = files.filter((f) => isReport(f.path)).map((f) => stampOf(f.path)).sort();
  const last = lastRun(cycleOf(tidy), Date.now());
  // 정한 시각이 세 시간 넘게 지났는데 그 전에 들어온 기록이 남아 있고 보고도 없으면 실행되지 않은 것이다
  const missed =
    Date.now() - last > 3 * 3600_000 &&
    (reports.at(-1) ?? '') < kst(last).stamp &&
    pending.some((r) => (stampOf(r.path) || '9') < kst(last).stamp);
  const row = (r: Entry) => (
    <button type="button" className="row doc-row" key={r.id} onClick={() => (r.pending && r.note ? openNote(r.note.id) : openRecord(r.id))}>
      <span className="row-main">
        <b>{r.title || r.body.split('\n')[0].replace(/^#+ /, '').slice(0, 80) || '제목 없음'}</b>
        <span className="snippet">{(r.title ? r.body : r.body.split('\n').slice(1).join(' ')).slice(0, 160)}</span>
        {r.category && <span className="chips">{r.category.split(', ').map((c) => <span className="chip" key={c}>{c}</span>)}</span>}
      </span>
      <time>{r.id.slice(0, 10)}</time>
    </button>
  );
  return (
    <div className="list-pane">
      <div className="head"><h1>모든 기록</h1></div>
      <div className="notes list">
        <QuickRecord />
        <TidyBar count={pending.length} openSettings={openSettings} />
        {missed && (
          <p className="notice">
            {dayLabel(last)} 자동 정리가 실행되지 않은 것 같습니다. <a href="https://claude.ai/code/routines" target="_blank" rel="noopener noreferrer">예약 작업</a>에서 실행 결과와 Dropbox 커넥터 연결을 확인해 주세요.{tidy?.phone && ' 정리를 맡은 휴대폰이 꺼져 있었다면 켜진 뒤에 시작합니다.'}
          </p>
        )}
        {pending.length > 0 && <section><h2>정리를 기다리는 기록 {pending.length}</h2><div className="rows">{pending.slice(0, 200).map(row)}</div></section>}
        {past.length > 0 && (
          <section>
            <h2>정리된 기록 {past.length}</h2>
            <div className="rows">{past.slice(0, limit).map(row)}</div>
            {past.length > limit && <button type="button" className="btn ghost" onClick={() => setLimit(limit + 200)}>더 보기</button>}
          </section>
        )}
        {!all.length && <p className="empty">{sync === 'busy' ? '메모를 기록으로 보내는 중…' : '메모, 일기, 가계부를 쓰면 몇 분 뒤 여기에 모입니다. 잠겨진 메모는 보내지 않습니다'}</p>}
      </div>
    </div>
  );
}

type Step = 'idle' | 'sending' | 'starting' | 'open' | 'started';

/** 기록을 모두 보낸 뒤 Claude 예약 작업을 부른다 */
export function TidyBar({ count, openSettings, suggest = false }: { count: number; openSettings?: () => void; suggest?: boolean }) {
  const tidy = useStore((s) => s.meta.tidy);
  const next = nextRun(cycleOf(tidy), Date.now());
  const [routine, setRoutine] = useState<Routine | null>(null);
  const [step, setStep] = useState<Step>('idle');
  const [err, setErr] = useState('');
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => void loadRoutine().then(setRoutine), []);
  // 정리가 끝나면 대기 기록이 사라진다
  const seen = useRef(0);
  useEffect(() => {
    if (step === 'started' && seen.current && !count) {
      setStep('idle');
      toast('정리가 끝났습니다');
    }
    seen.current = count;
  }, [count, step]);

  const run = async () => {
    setErr('');
    setStep('sending');
    try {
      await syncNow(true);
      const r = await loadRoutine();
      setRoutine(r);
      if (!canFire(r)) return setStep('open');
      setStep('starting');
      setLink(await fireRoutine(r, suggest));
      setStep('started');
    } catch (e) {
      setErr(tell(e, '업무위키 정리 시작', '인터넷 연결을 확인해 주세요'));
      setStep('idle');
    }
  };
  return (
    <div className="tidy">
      <div className="tidy-row">
        <span className="grow">
          <b>{count ? `기록 ${count}건이 정리를 기다립니다` : '정리를 기다리는 기록이 없습니다'}</b>
          <span className="dim"> 다음 자동 정리 {dayLabel(next)} {new Date(next).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })} ({cycleText(cycleOf(tidy))})</span>
        </span>
        <button type="button" className="btn" disabled={step === 'sending' || step === 'starting'} onClick={() => void run()}>
          <Sparkles size={16} /> {step === 'sending' ? '기록 보내는 중…' : step === 'starting' ? '시작하는 중…' : suggest ? '지금 제안 찾기' : '지금 정리'}
        </button>
      </div>
      {step === 'open' && routine && (
        <p>
          <Check size={15} className="inline-ok" /> 기록을 모두 보냈습니다. <a href={routinePage(routine)} target="_blank" rel="noopener noreferrer">예약 작업 화면</a>을 열고 <b>업무위키 정리</b>에서 <b>Run now</b>를 누르세요.{suggest && !count && <> 새 기록이 없을 때는 Claude 대화창에 ‘업무위키에서 제안 찾아줘’라고 적으면 됩니다.</>}
          {openSettings && canFireLater(routine) && <> <button type="button" className="doc-link" onClick={openSettings}>Setting에서 토큰을 넣으면</button> 이 버튼으로 바로 시작합니다.</>}
        </p>
      )}
      {step === 'started' && <p><Check size={15} className="inline-ok" /> 정리를 시작했습니다. 보통 몇 분 걸리며, 끝나면 {suggest ? '제안이' : '문서가'} 여기에 나타납니다. {link && <a href={link} target="_blank" rel="noopener noreferrer">진행 상황 보기</a>}</p>}
      {err && <p className="error">{err}</p>}
    </div>
  );
}
const canFireLater = (r: Routine) => !canFire(r) && canFire({ url: 'trig_x', token: 'x' });

/** 찾기 결과에 함께 보이는 업무위키 문서와 기록 */
export function WikiHits({ hits, records, words, go, openRecord }: { hits: Hit[]; records: Entry[]; words: string[]; go: (n: WikiNav) => void; openRecord: (id: string) => void }) {
  const mark = (s: string) => {
    const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'ig');
    return s.split(re).map((x, i) => (i % 2 ? <mark key={i}>{x}</mark> : x));
  };
  return (
    <section>
      <h2>Wiki {hits.length + records.length}</h2>
      <div className="rows">
        {hits.map((h) => (
          <button type="button" className="row doc-row" key={h.doc.file.path} onClick={() => go({ tab: h.tab, doc: h.doc.file.path })}>
            <span className="row-main"><b>{mark(h.doc.title)}</b><span className="snippet">{mark(h.snippet)}</span></span>
            <time>{isPersonal(h.doc.file.path) ? '위키 · 개인' : TABS.find((t) => t.id === h.tab)!.name}</time>
          </button>
        ))}
        {records.slice(0, 30).map((r) => (
          <button type="button" className="row doc-row" key={r.id} onClick={() => openRecord(r.id)}>
            <span className="row-main"><b>{mark(r.title || r.body.split('\n')[0].slice(0, 80))}</b><span className="snippet">{mark(r.body.replace(/\s+/g, ' ').slice(0, 160))}</span></span>
            <time>기록</time>
          </button>
        ))}
      </div>
    </section>
  );
}
export { RecordPopup };
