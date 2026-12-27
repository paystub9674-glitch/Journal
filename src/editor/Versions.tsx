import type { JSONContent } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import { ArrowLeft, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Version, VersionBody } from '../core/db';
import { PAPER, type Derived, type Note } from '../core/model';
import { formatWhen } from '../core/reminders';
import { listVersions, readVersion, restoreVersion, toast, useStore } from '../core/store';
import { thumbFor } from '../sheet/derive';
import { isSheet } from '../sheet/kind';
import { openAttachment } from '../ui/files';
import { extensions } from './extensions';
import { EditorContext, type EditorCtx } from './nodeViews';
import { Backdrop } from '../ui/Modal';
import { tell } from '../core/errors';

const EMPTY: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };
const size = (b: { text: string }) => `${b.text.replace(/\s/g, '').length.toLocaleString('ko-KR')}자`;

/** 메모를 고치기 전의 내용들. 하나를 골라 보고 되돌린다. */
export function Versions({ note, phone, close }: { note: Note; phone: boolean; close: () => void }) {
  const synced = useStore((s) => s.sync.at);
  const [list, setList] = useState<Version[] | null>(null);
  const [at, setAt] = useState<string | null>(null);
  useEffect(() => {
    void listVersions(note.id).then((l) => {
      setList(l);
      if (!phone) setAt((x) => x ?? l[0]?.key ?? null);
    });
  }, [note.id, note.editedAt, synced, phone]);
  const v = list?.find((x) => x.key === at);
  const restore = (x: Version) =>
    void restoreVersion(x).then(() => { close(); toast(`${formatWhen(x.edited)} 내용으로 복구했습니다. 바로 전 내용도 이전 버전에 남아 있습니다`); }, (e: Error) => toast(e.message));
  const rows = (
    <div className="version-list">
      <p className="version-now"><b>지금 내용</b><span className="dim">{formatWhen(note.editedAt)}</span></p>
      {list?.map((x) => (
        <button type="button" key={x.key} className={x.key === at ? 'on' : ''} aria-pressed={x.key === at} onClick={() => setAt(x.key)}>
          <b>{formatWhen(x.edited)}</b>
          {x.body && !x.body.locked && <span className="dim">{size(x.body)}</span>}
        </button>
      ))}
      {list && !list.length && <p className="side-empty">아직 남은 버전이 없습니다. 메모를 고치면 고치기 전의 내용이 여기에 남습니다.</p>}
      <p className="side-empty">최근 30일은 고칠 때마다, 그보다 오래된 것은 하루에 하나씩 1년 동안 남깁니다.</p>
    </div>
  );
  return (
    <Backdrop close={close}>
      <div className="versions" role="dialog" aria-label="이전 버전">
        <div className="editor-top">
          <button type="button" className="icon" onClick={() => (phone && v ? setAt(null) : close())} aria-label={phone && v ? '목록으로' : '닫기'} title={phone && v ? '목록으로' : '닫기'}>{phone && v ? <ArrowLeft size={20} /> : <X size={20} />}</button>
          <h2 className="grow">{phone && v ? formatWhen(v.edited) : '이전 버전'}</h2>
          {v && <button type="button" className="btn" disabled={note.readOnly} title={note.readOnly ? '읽기 모드를 끄면 복구할 수 있습니다' : undefined} onClick={() => restore(v)}><RotateCcw size={17} /> 이 버전으로 복구</button>}
        </div>
        <div className="versions-body">
          {(!phone || !v) && rows}
          {v && <Preview key={v.key} v={v} note={note} />}
        </div>
      </div>
    </Backdrop>
  );
}

function Preview({ v, note }: { v: Version; note: Note }) {
  const [body, setBody] = useState<VersionBody | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    readVersion(v).then((b) => live && setBody(b), (e: Error) => live && setError(tell(e, '이전 버전 열기', '인터넷에 연결되면 볼 수 있습니다')));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div className="version-view">{error ? <p className="empty">{error}</p> : body ? <Shown body={body} note={note} /> : <p className="empty">여는 중…</p>}</div>;
}

function Shown({ body, note }: { body: VersionBody; note: Note }) {
  const editor = useEditor({ extensions: useMemo(extensions, []), content: body.content ?? EMPTY, editable: false, editorProps: { attributes: { 'aria-label': '이전 버전의 본문' } } });
  /** 그때의 필기로 만든 미리보기 */
  const [derived, setDerived] = useState<Record<string, Derived>>({});
  useEffect(() => {
    let live = true;
    void (async () => {
      for (const a of body.attachments.filter((x) => isSheet(x) || x.ink)) {
        const d = note.derived?.[a.id];
        const thumb = d?.thumb && (d.thumbOf ?? '') === (a.ink ?? '') ? d.thumb : await thumbFor(a).catch(() => '');
        if (!live) return;
        setDerived((x) => ({ ...x, [a.id]: { ...d, thumb, at: 0 } }));
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const ctx = useMemo<EditorCtx>(() => ({ noteId: '', attachments: body.attachments, derived, fixed: true, editDrawing: () => {}, open: (a) => { if (a.mime !== PAPER) void openAttachment(a); } }), [body, derived]);
  return (
    <EditorContext.Provider value={ctx}>
      <h1 className="version-title">{body.title || <span className="dim">제목 없음</span>}</h1>
      <EditorContent editor={editor} />
    </EditorContext.Provider>
  );
}
