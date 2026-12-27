import type { JSONContent } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import {
  Archive, ArrowLeft, Bell, Bold, BookOpenText, Brush, ChevronDown, Code, Columns2, Folder, Heading, Inbox, Highlighter, ImagePlus, Italic, Link as LinkIcon,
  List, ListChecks, ListOrdered, Lock, Minus, NotebookPen, PanelBottomClose, Paperclip, Pin, Quote, Redo2, Star, Strikethrough, Table as TableIcon,
  Trash2, Type, Underline as UnderlineIcon, Undo2, Unlink
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { addressOf } from '../core/address';
import { nameOf } from '../core/calendar';
import { dayKey } from '../core/dates';
import { filler, LEDGER_KIND, signed } from '../core/diary';
import { dropDraft, jsonOf, keepDraft } from '../core/draft';
import { allKeywords, docText, folderPath, inDiary, type EventLink, type Ledger, type Note, type WebPage } from '../core/model';
import { isNative } from '../core/native';
import { notesIn } from '../core/urls';
import { nextDue } from '../core/reminders';
import {
  addPaper, attach, awayFolder, beginEditing, bring, finishEditing, forkCopy, getState, isAway, moveToFolder, openHere, putAway, readAttachment, readPage, readSecret, reviveNote, saveInk,
  setContent, setFav, setPinned, setReadOnly, setSettings, setTitle, setTrashed, takeOut, toast, unlinkNotes, useStore
} from '../core/store';
import { Fence } from '../ui/Fence';
import { deriveAll } from '../sheet/derive';
import { fromDrawing, type OldDrawing } from '../sheet/ink';
import { AskSketch } from '../sheet/AskSketch';
import type { Mode } from '../sheet/look';
import { SheetView } from '../sheet/SheetView';
import { filesIn, nodeFor } from '../ui/carry';
import { LinkedEvents } from '../ui/EventLinks';
import { pickFiles, saveBlob } from '../ui/files';
import { LedgerForm } from '../ui/Ledger';
import { FolderMenu, offered, ReminderMenu } from '../ui/menus';
import { Chips } from '../ui/NoteView';
import { ArchiveIcon } from '../ui/icons';
import { printNote } from '../ui/printNote';
import { PopButton } from '../ui/Popover';
import { clock, pathIn, stamp, useTerm } from '../ui/Terminal';
import { VaultForm } from '../ui/VaultForm';
import { openedNote, webSoon } from '../web/capture';
import { PageImages } from '../web/PageImages';
import { PageView } from '../web/PageView';
import { WebCards, WebMenu } from '../web/WebCards';
import { editors, type EditorHandle } from './current';
import { extensions } from './extensions';
import { EMPTY, isOdd, shown } from './fit';
import { FindBar, NoteMenu } from './NoteMenu';
import { EditorContext, type EditorCtx } from './nodeViews';
import { fromPlain, toPlain } from './plain';
import { Versions } from './Versions';

export type StartWith = 'text' | 'checklist' | 'draw' | 'photo';

/** 사진이나 필기가 골라져 있으면 그것을 바꿔 버리지 않고 바로 아래에 넣는다 */
function addHere(ed: Editor, content: JSONContent[]) {
  const s = ed.state.selection;
  if (s instanceof NodeSelection) ed.chain().focus().insertContentAt(s.to, content).run();
  else ed.chain().focus().insertContent(content).run();
}
const CHECKLIST: JSONContent = {
  type: 'doc',
  content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph' }] }] }]
};

interface Props {
  note: Note;
  isNew: boolean;
  startWith?: StartWith;
  /** 열면서 메모 안에서 찾기를 시작한다 */
  find?: boolean;
  /** 터미널 화면에서 맨 아래 명령 줄에 메모 버튼을 놓을 자리 */
  bar?: HTMLElement | null;
  /** 계층형에서 메모의 위쪽 줄(뒤로 가기, 폴더, 단추들)을 놓을 맨 위 줄의 자리. 없으면 메모 위에 놓는다. */
  top?: HTMLElement | null;
  onClose: () => void;
  inline?: boolean;
  /** 다른 메모를 연다(이어 둔 메모를 눌렀을 때) */
  openNote: (id: string) => void;
  /** 이어 둔 일정을 캘린더에서 연다 */
  openEvent: (l: EventLink) => void;
  /** 옆에 다른 메모를 함께 띄운다. 화면이 넓을 때만 준다. */
  onBeside?: () => void;
  phone: boolean;
}

export function NoteEditor(p: Props) {
  const unlocked = useStore((s) => s.unlocked);
  const { note } = p;
  if (note.locked && !unlocked) {
    const head = (
      <div className="editor-top">
        <button type="button" className="icon" onClick={p.onClose} aria-label="닫기"><ArrowLeft size={20} /></button>
        <b className="grow">{note.title || '잠겨진 메모'}</b>
      </div>
    );
    return (
      <div className={`editor${p.inline ? ' inline' : ''}`} data-color={note.color}>
        {p.top ? createPortal(head, p.top) : head}
        <div className="unlock-box">
          <Lock size={28} />
          <VaultForm />
        </div>
      </div>
    );
  }
  // 잠금 상태가 바뀌면 본문을 새로 읽어야 하므로 편집기를 다시 만든다
  return <Loaded key={`${note.id}:${note.locked}`} {...p} />;
}

/** 저장소에 있는 본문을 견줄 글자로 바꾼 것. 화면을 그릴 때마다 묻기 때문에 같은 본문이면 다시 바꾸지 않는다. */
const texts = new WeakMap<object, string>();
const storedOf = (n: Note | undefined): string | undefined => {
  const v = n && (n.locked ? n.enc : n.content);
  if (!v) return JSON.stringify(v);
  let s = texts.get(v);
  if (s === undefined) texts.set(v, (s = JSON.stringify(v)));
  return s;
};

function Loaded(p: Props) {
  const [doc, setDoc] = useState<JSONContent | null>(p.note.locked ? null : (p.note.content ?? EMPTY));
  /** 잠겨진 메모와 함께 감춰 둔 웹페이지 */
  const [web, setWeb] = useState<Note['web']>();
  useEffect(() => {
    openedNote(p.note.id);
    if (!p.note.locked) return;
    readSecret(p.note).then((c) => { setWeb(c?.web); setDoc(c?.content ?? EMPTY); }, () => toast('잠겨진 내용을 풀지 못했습니다'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return doc && <Body {...p} initial={doc} web={p.note.locked ? web : p.note.web} />;
}

function Body({ note, isNew, startWith, find, bar, top, onClose, inline, openNote, openEvent, onBeside, phone, initial, web }: Props & { initial: JSONContent; web: Note['web'] }) {
  const id = note.id;
  const [title, setLocalTitle] = useState(note.title);
  /** 전체 화면으로 펼친 첨부 */
  const [sheet, setSheet] = useState<string | null>(null);
  /** 새 스케치를 필기로 할지 제도로 할지 고르는 중 */
  const [sketching, setSketching] = useState(false);
  /** 방금 만든 스케치와 그 쓰임 */
  const [made, setMade] = useState<{ id: string; mode: Mode; /** PDF 도면을 까는 것부터 시작한다 */ under?: boolean } | null>(null);
  /** 펼쳐 놓은 웹페이지의 주소 */
  const [page, setPage] = useState<string | null>(null);
  /** 이미지를 골라 저장하는 웹페이지의 주소 */
  const [pics, setPics] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 이 메모 안에서 찾는 중이면 1 이상. 찾기를 다시 누르면 늘어난다. */
  const [finding, setFinding] = useState(find ? 1 : 0);
  const again = () => setFinding((n) => n + 1);
  const term = useTerm();
  const tools = useStore((s) => s.settings.tools) ?? !isNative;
  const [past, setPast] = useState(false);
  /** 제목과 본문을 고칠 수 없는지 */
  /** 이 앱이 모르는 서식이 들어 있어 글자만 보이는지 */
  const [odd, setOdd] = useState(() => isOdd(initial));
  const fixed = note.trashed || !!note.readOnly || odd;

  /** 저장소에 있는 본문으로 마지막에 확인한 값. 다른 기기의 변경이 들어왔는지 가리는 기준 */
  const seen = useRef(storedOf(note));
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 아직 메모에 옮겨 적지 않은 글을 치기 시작한 때 */
  const since = useRef(0);
  const line = useRef<Promise<void>>(Promise.resolve());
  /** 아직 메모에 옮겨 적지 않은 제목 */
  const naming = useRef<string | null>(null);
  /** 저장 중에는 내가 저장한 값이 '새로 도착한 변경'으로 보여 입력을 되돌리는 일을 막는다 */
  const saving = useRef(false);
  const last = useRef(note);
  last.current = note;
  const editorRef = useRef<Editor | null>(null);

  const put = useCallback(async () => {
    if (!pending.current) return;
    clearTimeout(pending.current);
    pending.current = null;
    since.current = 0;
    const cur = getState().notes.find((n) => n.id === id);
    const ed = editorRef.current;
    if (!ed) return;
    const doc = ed.getJSON();
    if (!cur) {
      // 치는 사이 다른 기기가 지운 메모다. 치던 글을 살린다.
      if (!last.current.locked) await reviveNote(last.current, { content: doc, text: docText(doc), ...(naming.current !== null ? { title: naming.current } : {}) });
      return dropDraft(id);
    }
    // 치는 사이 다른 기기가 잠갔다. 초안을 남겨 두었다가 잠금을 풀 때 옮겨 적는다.
    if (cur.locked && !getState().unlocked) return last.current.locked ? undefined : keepDraft(id, () => ({ id, at: Date.now(), json: JSON.stringify(doc) }));
    saving.current = true;
    try {
      if (storedOf(cur) !== seen.current) await forkCopy(cur);
      await setContent(id, doc);
      seen.current = storedOf(getState().notes.find((n) => n.id === id));
      // 옮겨 적는 사이 더 친 글이 있으면 초안을 남겨 둔다
      if (!pending.current && naming.current === null) await dropDraft(id);
    } finally {
      saving.current = false;
    }
    webSoon();
  }, [id]);
  /** 앞의 저장이 끝난 다음에 이어서 한다. 겹치면 내가 방금 쓴 글을 다른 기기에서 온 글로 잘못 본다. */
  const flush = useCallback(() => {
    const next = saving.current ? line.current.then(put, put) : put();
    line.current = next.catch(() => {});
    return next;
  }, [put]);

  /** 글자마다 초안을 적어 바로 꺼져도 잃지 않는다. 잠겨진 메모의 본문은 적지 않는다. */
  const draft = (ed: Editor | null) => {
    const title = naming.current;
    const doc = pending.current && ed && !note.locked ? ed.state.doc : null;
    keepDraft(id, () => ({ id, at: Date.now(), ...(title !== null ? { title } : {}), ...(doc ? { json: jsonOf(doc) } : {}) }));
  };
  const rename = async (v: string) => {
    setLocalTitle(v);
    naming.current = v;
    draft(editorRef.current);
    await setTitle(id, v);
    if (naming.current !== v) return;
    naming.current = null;
    if (!pending.current && !saving.current) await dropDraft(id);
  };

  const addFiles = useCallback(async (files: File[], at?: number) => {
    setBusy(true);
    try {
      for (const f of files) {
        const a = await attach(id, f, f.name || (f.type.startsWith('image/') ? '사진.png' : '파일'));
        const node = nodeFor(a);
        const ed = editorRef.current;
        if (!ed) return;
        if (at !== undefined) ed.chain().insertContentAt(at, node).run();
        else addHere(ed, [node, { type: 'paragraph' }]);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : '첨부하지 못했습니다');
    } finally {
      setBusy(false);
      void deriveAll();
    }
  }, [id]);

  const addDrawing = useCallback(async (mode: Mode, under?: boolean) => {
    setSketching(false);
    try {
      const a = await addPaper(id);
      const ed = editorRef.current;
      // 새 스케치 메모면 맨 위 빈 줄 자리에, 아니면 커서 자리에 넣는다
      if (ed?.isEmpty) ed.commands.setContent({ type: 'doc', content: [{ type: 'sheet', attrs: { attId: a.id, name: '' } }, { type: 'paragraph' }] }, { emitUpdate: true });
      else if (ed) addHere(ed, [{ type: 'sheet', attrs: { attId: a.id, name: '' } }, { type: 'paragraph' }]);
      setMade({ id: a.id, mode, under });
      setSheet(a.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : '종이를 만들지 못했습니다');
    }
  }, [id]);

  const editor = useEditor({
    extensions: useMemo(extensions, []),
    content: startWith === 'checklist' ? CHECKLIST : shown(initial),
    autofocus: isNew && startWith !== 'draw' ? 'end' : false,
    editable: !fixed,
    editorProps: {
      attributes: { 'aria-label': '메모 본문', spellcheck: 'false' },
      clipboardTextSerializer: toPlain,
      clipboardTextParser: fromPlain,
      handlePaste: (_v, e) => {
        const files = [...(e.clipboardData?.files ?? [])];
        // 엑셀이나 워드에서 복사하면 글과 그림이 함께 온다. 그때는 글을 우선한다.
        if (!files.length || e.clipboardData?.getData('text/html')) return false;
        void addFiles(files);
        return true;
      },
      handleDrop: (v, e, _s, moved) => {
        const files = [...(e.dataTransfer?.files ?? [])];
        if (moved || !files.length) return false;
        void addFiles(filesIn(e.dataTransfer!), v.posAtCoords({ left: e.clientX, top: e.clientY })?.pos);
        return true;
      }
    },
    onUpdate: ({ editor: ed }) => {
      if (pending.current) clearTimeout(pending.current);
      const now = Date.now();
      since.current ||= now;
      // 잠겨진 메모는 초안을 남기지 않으므로 곧바로 암호화해 적는다
      pending.current = setTimeout(() => void flush(), note.locked ? 0 : now - since.current > 2000 ? 0 : 400);
      draft(ed);
    }
  });
  editorRef.current = editor;

  // 다른 기기에서 고친 내용이 도착하면, 입력 중이 아닐 때 화면에 반영한다
  const stored = storedOf(note);
  useEffect(() => {
    if (!editor || pending.current || saving.current || stored === seen.current) return;
    seen.current = stored;
    const show = (c: JSONContent | null) => {
      setOdd(isOdd(c));
      editor.commands.setContent(shown(c), { emitUpdate: false });
    };
    if (note.locked) void readSecret(note).then((c) => c && show(c.content));
    else if (JSON.stringify(editor.getJSON()) !== stored) show(note.content);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored, editor]);

  // 고친 것이 아니므로 저장을 일으키지 않게 한다
  useEffect(() => editor?.setEditable(!fixed, false), [editor, fixed]);

  const titleFocus = useRef(false);
  useEffect(() => {
    if (!titleFocus.current) setLocalTitle(note.title);
  }, [note.title]);

  useEffect(() => {
    beginEditing(id);
    // 새 기기에서는 글만 먼저 받아 둔다. 연 메모의 나머지는 바로 받는다.
    void bring(id).catch(() => {});
    const hide = () => void flush();
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', hide);
    openHere.set(id, (openHere.get(id) ?? 0) + 1);
    return () => {
      openHere.set(id, openHere.get(id)! - 1);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', hide);
      // 자리만 옮긴 것이면 아직 빈 메모라도 지우지 않는다
      void flush().then(() => (openHere.get(id) ? undefined : finishEditing(id, isNew))).then(() => webSoon());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const started = useRef(false);
  useEffect(() => {
    if (started.current || !editor) return;
    started.current = true;
    if (startWith === 'photo') void pickFiles('image/*').then(addFiles);
    if (startWith === 'draw') setSketching(true);
  }, [startWith, addFiles, editor]);

  const ctx = useMemo<EditorCtx>(
    () => ({
      noteId: id,
      attachments: note.attachments,
      derived: note.derived ?? {},
      fixed,
      open: (a) => setSheet(a.id),
      editDrawing: (pos, strokesId) => {
        const a = note.attachments.find((x) => x.id === strokesId);
        if (!a) return;
        void (async () => {
          const old = JSON.parse(await (await readAttachment(a)).text()) as OldDrawing;
          const paper = await addPaper(id);
          await saveInk(id, paper.id, new Blob([JSON.stringify(fromDrawing(old))], { type: 'application/json' }));
          const ed = editorRef.current;
          ed?.view.dispatch(ed.state.tr.setNodeMarkup(pos, ed.schema.nodes.sheet, { attId: paper.id, name: '' }));
          setSheet(paper.id);
        })().catch((e: Error) => toast(e.message));
      }
    }),
    [id, note.attachments, note.derived, fixed]
  );

  /** 아무것도 쓰지 않은 종이는 메모에 남기지 않는다 */
  const closeSheet = (blank: boolean) => {
    const attId = sheet;
    setSheet(null);
    // 새로 만들 때 고른 것은 그때 한 번만 쓴다
    setMade(null);
    // 필기가 골라진 채로 두면 이어서 치는 글이 필기를 지우므로 커서를 바로 아래로 옮긴다
    const ed = editorRef.current;
    const s = ed?.state.selection;
    if (ed && s instanceof NodeSelection) ed.view.dispatch(ed.state.tr.setSelection(TextSelection.near(ed.state.doc.resolve(s.to), 1)));
    if (!blank || !editor) return;
    editor.state.doc.descendants((n, pos) => {
      if (n.type.name !== 'sheet' || n.attrs.attId !== attId) return;
      editor.view.dispatch(editor.state.tr.delete(pos, pos + n.nodeSize));
      return false;
    });
  };

  const savePageFile = (url: string, w: WebPage) =>
    void readPage(w).then((b) => saveBlob(b, `${w.title ?? new URL(url).hostname}.mhtml`)).catch((e: Error) => toast(e.message));

  const leave = async (act: () => Promise<unknown>) => {
    await flush();
    await act();
    onClose();
  };

  useLayoutEffect(() => {
    const me: EditorHandle = {
      leave,
      flush,
      find: again,
      insert: (text) => {
        if (fixed || !editor) return false;
        // 한 번도 누르지 않은 메모면 맨 끝에 넣는다
        const fresh = !editor.isFocused && editor.state.selection.from <= 1;
        return editor.chain().focus(fresh ? 'end' : null).insertContent({ type: 'text', text }).run();
      },
      link: (list, x, y) => {
        if (fixed || !editor) return;
        const text = (n: { id: string; name: string }): JSONContent => ({ type: 'text', text: n.name, marks: [{ type: 'link', attrs: { href: addressOf(n.id) } }] });
        const pos = editor.view.posAtCoords({ left: x, top: y })?.pos;
        const at = pos === undefined ? null : editor.state.doc.resolve(pos);
        // 글줄 위에 하나를 놓으면 그 자리에 이어 적고, 여러 개거나 줄 밖이면 한 줄에 하나씩 적는다
        if (at?.parent.inlineContent && !at.parent.type.spec.code && list.length === 1) editor.chain().insertContentAt(pos!, [text(list[0]), { type: 'text', text: ' ' }]).run();
        else editor.chain().insertContentAt(at?.depth ? at.after(1) : (pos ?? editor.state.doc.content.size), list.map((n) => ({ type: 'paragraph', content: [text(n)] }))).run();
      },
      aim: (x, y) => {
        const pos = !fixed && editor?.view.posAtCoords({ left: x, top: y })?.pos;
        if (!editor || typeof pos !== 'number') return null;
        const c = editor.view.coordsAtPos(pos);
        return { left: c.left, top: c.top, height: c.bottom - c.top };
      },
      place: async (node, at) => {
        if (fixed || !editor) return false;
        const pos = at && editor.view.posAtCoords({ left: at.x, top: at.y })?.pos;
        if (pos === undefined) editor.chain().insertContentAt(editor.state.doc.content.size, [node, { type: 'paragraph' }]).run();
        else editor.chain().insertContentAt(pos, node).run();
        await flush();
        return true;
      },
      drop: async (attId) => {
        if (fixed || !editor) return false;
        const { tr } = editor.state;
        editor.state.doc.descendants((n, pos) => { if (n.attrs.attId === attId) tr.delete(tr.mapping.map(pos), tr.mapping.map(pos + n.nodeSize)); });
        editor.view.dispatch(tr);
        await flush();
        return true;
      },
      files: async (files) => { if (!fixed && editor) await addFiles(files, editor.state.doc.content.size); }
    };
    editors.set(id, me);
    return () => { if (editors.get(id) === me) editors.delete(id); };
  });

  const print = () => {
    if (!editor) return;
    toast('인쇄 화면이 열리면 프린터를 ‘PDF로 저장’으로 고르세요');
    const path = folderPath(getState().meta.folders, note.folderId).replaceAll('/', ' / ');
    void printNote({ title: title.trim(), sub: [path, `${dayKey(new Date(note.createdAt))} 작성`].filter(Boolean).join(' · '), html: editor.getHTML(), attachments: note.attachments })
      .catch((e: Error) => toast(e.message || 'PDF로 내보내지 못했습니다'));
  };
  const actions = !note.trashed && (
    <>
      <TopActions note={note} leave={leave} flush={flush} />
      <NoteMenu note={note} open={{ leave, flush, find: again, print, text: () => ({ all: editor ? docText(editor.getJSON()) : '', picked: editor ? editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, '\n') : '' }), past: () => void flush().then(() => setPast(true)) }} openNote={openNote} />
      {bar && <button type="button" className="icon danger" data-t="/삭제" onClick={() => void leave(() => setTrashed([id], true))} aria-label="메모 삭제" title="메모 삭제 (Ctrl+D)"><Trash2 size={20} /></button>}
    </>
  );

  const beside = onBeside && <button type="button" className="icon" data-t="/나란히" onClick={() => void flush().then(onBeside)} aria-label="옆에 다른 메모 열기" title="옆에 다른 메모 열기"><Columns2 size={20} /></button>;

  const head = (
    <div className="editor-top">
      <button type="button" className="icon" onClick={onClose} data-t={phone ? '<' : 'x'} aria-label="닫기" title="닫기 (Esc)"><ArrowLeft size={20} /></button>
      {!term && !note.trashed ? <div className={`place-box${beside ? ' with' : ''}`}><Place note={note} />{beside}</div> : beside}
      <WebMenu note={note} web={web} open={setPage} pics={setPics} save={savePageFile} />
      {term ? <span className="term-prompt"><span className="ps">journal:</span><Place note={note} term /><span className="ps">$ </span><b>open &quot;{title || nameOf(note)}&quot;</b></span> : note.trashed && <span className="grow" />}
      {bar && !sheet && !page && !past ? createPortal(actions, bar) : <span className="top-actions">{actions}</span>}
    </div>
  );

  return (
    <EditorContext.Provider value={ctx}>
      <div className={`editor${inline ? ' inline' : ''}`} data-note={id} data-color={note.color} role={inline ? undefined : 'dialog'} aria-label="메모 편집" inert={!!sheet || !!page || past}>
        {top && !sheet && !page && !past ? createPortal(head, top) : head}
        {note.ledger && !note.trashed && <LedgerBar note={note} ledger={note.ledger} />}
        {editor && !fixed && (tools
          ? <Toolbar editor={editor} busy={busy} addFiles={addFiles} draw={() => setSketching(true)} fold={() => void setSettings({ tools: false })} />
          : <div className="tool-shut"><button type="button" className="icon tool-open" onMouseDown={(e) => e.preventDefault()} onClick={() => void setSettings({ tools: true })} data-t="/서식" aria-label="서식 도구 펼치기" title="서식 도구 펼치기"><Type size={19} /></button></div>)}
        {editor && finding > 0 && <FindBar editor={editor} again={finding} close={() => { setFinding(0); if (!fixed) editor.commands.focus(); }} />}
        <div className="editor-scroll" data-drop={fixed ? undefined : `body:${id}`} data-drag-scroll onClick={(e) => e.target === e.currentTarget && !fixed && editor?.commands.focus('end')}>
          {!term && <Marks note={note} />}
          {odd && !note.trashed && <p className="notice">더 새로운 Journal에서 쓴 서식이 있어 글자만 보입니다. 이 기기의 Journal을 새 버전으로 바꾸면 고칠 수 있습니다.</p>}
          <div className="title-row"><input
            className="title-input"
            value={title}
            placeholder="제목"
            aria-label="제목"
            readOnly={fixed}
            onFocus={() => (titleFocus.current = true)}
            onBlur={() => (titleFocus.current = false)}
            onChange={(e) => void rename(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); editor?.commands.focus('start'); } }}
          /></div>
          <EditorContent editor={editor} />
          <Fence small where="메모 아래쪽" of={note}>
          <WebCards note={note} web={web} open={setPage} pics={setPics} />
          <Chips note={note} showFolder={!!awayFolder(note)} />
          <Related note={note} openNote={openNote} />
          <LinkedEvents note={note} open={(l) => void flush().then(() => openEvent(l))} />
          </Fence>
          {term && <div className="tildes" aria-hidden="true">{'~\n'.repeat(80)}</div>}
        </div>
        {term && <Status note={note} />}
        {note.trashed && (
          <div className="editor-foot">
            <span className="grow dim">Deleted에 있는 메모는 고칠 수 없습니다</span>
            <button type="button" className="btn" onClick={() => void setTrashed([id], false)}>되살리기</button>
          </div>
        )}
      </div>
      {sheet && <Fence key={sheet} where="필기장" close={() => closeSheet(false)}><SheetView key={sheet} noteId={id} attId={sheet} mode={made?.id === sheet ? made.mode : undefined} under={made?.id === sheet && made.under} onClose={closeSheet} /></Fence>}
      {sketching && createPortal(<AskSketch pick={(m, under) => void addDrawing(m, under)} close={() => { setSketching(false); if (isNew && startWith === 'draw') onClose(); }} />, document.body)}
      {past && <Fence where="이전 버전" close={() => setPast(false)}><Versions note={note} phone={phone} close={() => setPast(false)} /></Fence>}
      {page && web?.[page] && <Fence where="저장한 페이지" close={() => setPage(null)}><PageView url={page} page={web[page]} onClose={() => setPage(null)} /></Fence>}
      {pics && <Fence where="페이지의 이미지" close={() => setPics(null)}><PageImages key={pics} url={pics} page={web?.[pics]} onClose={() => setPics(null)} /></Fence>}
    </EditorContext.Provider>
  );
}

/** 터미널 화면에서 메모 맨 아래에 두는 한 줄 */
function Status({ note }: { note: Note }) {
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
function Place({ note, term }: { note: Note; term?: boolean }) {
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
function Marks({ note }: { note: Note }) {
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
function LedgerBar({ note, ledger }: { note: Note; ledger: Ledger }) {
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

function Related({ note, openNote }: { note: Note; openNote: (id: string) => void }) {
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

/** 터미널 화면에서 그림 대신 보여 줄 글 */
const SHORT: Record<string, string> = {
  체크리스트: '[ ]', 사진: '사진', 스케치: '스케치', '파일 첨부 (PDF·DWG 포함)': '첨부', 굵게: 'B', '제목 크기': '#', 기울임: 'I', 밑줄: 'U', 취소선: 'S', 형광펜: '형광펜',
  '글머리 목록': '-', '번호 목록': '1.', 인용: '>', 코드: '{}', 구분선: '---', '실행 취소': 'undo', '다시 실행': 'redo', '서식 도구 접기': '/접기'
};
function Toolbar({ editor, busy, addFiles, draw, fold }: { editor: Editor; busy: boolean; addFiles: (f: File[]) => Promise<void>; draw: () => void; fold: () => void }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      undo: e.can().undo(),
      redo: e.can().redo(),
      heading: e.isActive('heading'),
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      highlight: e.isActive('highlight'),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      quote: e.isActive('blockquote'),
      code: e.isActive('codeBlock'),
      link: e.isActive('link'),
      table: e.isActive('table')
    })
  });
  const run = () => editor.chain().focus();
  const B = (label: string, icon: React.ReactNode, on: () => void, active = false, disabled = false) => (
    <button type="button" data-t={SHORT[label]} className={`icon${active ? ' on' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={on} aria-label={label} title={label} aria-pressed={active} disabled={disabled}>
      {icon}
    </button>
  );
  const z = 18;
  const tableOps: [string, () => void][] = [
    ['아래에 행 추가', () => run().addRowAfter().run()],
    ['오른쪽에 열 추가', () => run().addColumnAfter().run()],
    ['행 지우기', () => run().deleteRow().run()],
    ['열 지우기', () => run().deleteColumn().run()],
    ['셀 합치기 / 나누기', () => run().mergeOrSplit().run()],
    ['제목 행 켜기 / 끄기', () => run().toggleHeaderRow().run()],
    ['표 지우기', () => run().deleteTable().run()]
  ];
  return (
    <div className="toolbar" role="toolbar" aria-label="서식">
      <div className="tool-row">
      {B('체크리스트', <ListChecks size={z} />, () => run().toggleTaskList().run(), s.task)}
      {B('사진', <ImagePlus size={z} />, () => void pickFiles('image/*').then(addFiles), false, busy)}
      {B('스케치', <Brush size={z} />, draw)}
      {B('파일 첨부 (PDF·DWG 포함)', <Paperclip size={z} />, () => void pickFiles('').then(addFiles), false, busy)}
      <PopButton label="표" t="표" className={`icon${s.table ? ' on' : ''}`} icon={<TableIcon size={z} />}>
        {(close) => (
          <div className="menu">
            {s.table
              ? tableOps.map(([l, f]) => <button type="button" key={l} className="menu-item" onClick={() => { f(); close(); }}>{l}</button>)
              : [[2, 2], [3, 3], [5, 3], [5, 5]].map(([r, c]) => (
                  <button type="button" key={`${r}${c}`} className="menu-item" onClick={() => { run().insertTable({ rows: r, cols: c, withHeaderRow: true }).run(); close(); }}>{r}행 {c}열 표 넣기</button>
                ))}
          </div>
        )}
      </PopButton>
      <span className="sep" />
      {B('굵게', <Bold size={z} />, () => run().toggleBold().run(), s.bold)}
      {B('제목 크기', <Heading size={z} />, () => run().toggleHeading({ level: 2 }).run(), s.heading)}
      {B('기울임', <Italic size={z} />, () => run().toggleItalic().run(), s.italic)}
      {B('밑줄', <UnderlineIcon size={z} />, () => run().toggleUnderline().run(), s.underline)}
      {B('취소선', <Strikethrough size={z} />, () => run().toggleStrike().run(), s.strike)}
      {B('형광펜', <Highlighter size={z} />, () => run().toggleHighlight().run(), s.highlight)}
      <span className="sep" />
      {B('글머리 목록', <List size={z} />, () => run().toggleBulletList().run(), s.bullet)}
      {B('번호 목록', <ListOrdered size={z} />, () => run().toggleOrderedList().run(), s.ordered)}
      <PopButton label="링크" t="링크" className={`icon${s.link ? ' on' : ''}`} icon={<LinkIcon size={z} />}>
        {(close) => <LinkMenu editor={editor} close={close} />}
      </PopButton>
      {B('인용', <Quote size={z} />, () => run().toggleBlockquote().run(), s.quote)}
      {B('코드', <Code size={z} />, () => run().toggleCodeBlock().run(), s.code)}
      {B('구분선', <Minus size={z} />, () => run().setHorizontalRule().run())}
      <span className="sep" />
      {B('실행 취소', <Undo2 size={z} />, () => run().undo().run(), false, !s.undo)}
      {B('다시 실행', <Redo2 size={z} />, () => run().redo().run(), false, !s.redo)}
      </div>
      {B('서식 도구 접기', <PanelBottomClose size={z} />, fold)}
    </div>
  );
}

function LinkMenu({ editor, close }: { editor: Editor; close: () => void }) {
  const cur = (editor.getAttributes('link').href as string | undefined) ?? '';
  const [href, setHref] = useState(cur);
  const apply = () => {
    const url = /^[a-z][a-z0-9+.-]*:/i.test(href.trim()) ? href.trim() : `https://${href.trim()}`;
    const c = editor.chain().focus().extendMarkRange('link');
    if (editor.state.selection.empty && !cur) c.insertContent({ type: 'text', text: href.trim(), marks: [{ type: 'link', attrs: { href: url } }] }).run();
    else c.setLink({ href: url }).run();
    close();
  };
  return (
    <form className="menu" onSubmit={(e) => { e.preventDefault(); if (href.trim()) apply(); }}>
      <div className="field-row"><input autoFocus value={href} onChange={(e) => setHref(e.target.value)} placeholder="https://" aria-label="주소" inputMode="url" /></div>
      <div className="field-row end">
        {/^https?:/i.test(cur) && <a className="btn ghost" href={cur} target="_blank" rel="noopener noreferrer">열기</a>}
        {cur && <button type="button" className="btn ghost" onClick={() => { editor.chain().focus().extendMarkRange('link').unsetLink().run(); close(); }}>링크 빼기</button>}
        <button type="submit" className="btn" disabled={!href.trim()}>적용</button>
      </div>
    </form>
  );
}

/** 오른쪽 위: 상단 고정, 리마인더, 읽기 모드, 보관 */
function TopActions({ note, leave, flush }: { note: Note; leave: (f: () => Promise<unknown>) => Promise<void>; flush: () => Promise<void> }) {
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
