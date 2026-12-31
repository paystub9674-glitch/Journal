/* 메모 하나를 열어 고치는 화면 */
import type { JSONContent } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import { ArrowLeft, Lock, Columns2, Type } from 'lucide-react';
import { useState, useEffect, useRef, useCallback, useMemo, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { addressOf } from '../../core/address';
import { dayKey } from '../../core/dates';
import { josa } from '../../core/josa';
import { dropDraft, keepDraft, jsonOf } from '../../core/draft';
import { docText, folderPath, type Note, type EventLink, type WebPage } from '../../core/model';
import { isNative } from '../../core/native';
import {
  useStore, readSecret, toast, getState, reviveNote, forkCopy, setContent, setTitle, attach, addPaper, beginEditing, bring, fetchOpened, holdNote, finishEditing, readAttachment, saveInk,
  readPage, dropUnlinked, setTrashed, setSettings, awayFolder
} from '../../core/store';
import { Fence } from '../../ui/Fence';
import { ScrollThumb } from '../../ui/ScrollThumb';
import { deriveAll } from '../../sheet/derive';
import { fromDrawing, type OldDrawing } from '../../sheet/ink';
import { AskSketch } from '../../sheet/AskSketch';
import type { Mode } from '../../sheet/look';
import { SheetView } from '../../sheet/SheetView';
import { nodeFor, filesIn } from '../../ui/carry';
import { LinkedEvents } from '../../ui/EventLinks';
import { pickFiles, saveBlob } from '../../ui/files';
import { openSpot } from '../../ui/spot';
import { Compare, ForkBar } from '../../ui/Forks';
import { useForkOf } from '../../ui/useForks';
import { Chips } from '../../ui/NoteView';
import { printNote } from '../../ui/printNote';
import { VaultForm } from '../../ui/VaultForm';
import { openedNote, webSoon } from '../../web/capture';
import { PageImages } from '../../web/PageImages';
import { PageView } from '../../web/PageView';
import { DropCard } from '../../web/DropCard';
import { WebMenu, WebCards } from '../../web/WebCards';
import { editors, type EditorHandle } from '../current';
import { extensions } from '../extensions';
import { EMPTY, isOdd, shown } from '../fit';
import { renew } from '../renew';
import { NoteMenu, FindBar } from '../NoteMenu';
import { EditorContext, type EditorCtx } from '../nodeViews';
import { findState, setFind, stepFind } from '../find';
import { toPlain, fromPlain } from '../plain';
import { Versions } from '../Versions';
import { ChooseBar, PickedTools, useFingers, type Choosing } from './Choose';
import { LedgerBar, Marks, Place, Related, TopActions } from './parts';
import { TableMenu, TableTools } from '../table';
import { Toolbar } from './Toolbar';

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
  /** 열면서 메모 안에서 찾기(swap이면 찾아 바꾸기)를 시작한다 */
  find?: boolean | 'swap';
  /** 열면서 제목에 커서를 둔다 */
  rename?: boolean;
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

function Body({ note, isNew, startWith, find, rename: naming1st, top, onClose, inline, openNote, openEvent, onBeside, phone, initial, web }: Props & { initial: JSONContent; web: Note['web'] }) {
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
  /** 썸네일을 지울지 묻는 주소 */
  const [dropping, setDropping] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  /** 이 메모 안에서 찾는 중이면 1 이상. 찾기를 다시 누르면 늘어난다. */
  const [finding, setFinding] = useState(find ? 1 : 0);
  const [swapping, setSwapping] = useState(find === 'swap');
  const again = (swap = false) => { setSwapping(swap); setFinding((n) => n + 1); };
  const titleBox = useRef<HTMLInputElement>(null);
  const toTitle = () => { titleBox.current?.focus(); titleBox.current?.select(); };
  /** 손가락으로 긴 글을 고르는 중 */
  const [choosing, setChoosing] = useState<Choosing | null>(null);
  /** 여백에서 누르기 시작한 자리. 글을 끌어 고르다가 여백에서 손을 떼면 여백을 누른 것으로 알려 오므로 가려낸다 */
  const scroller = useRef<HTMLDivElement>(null);
  const margin = useRef<{ x: number; y: number } | null>(null);
  const tools = useStore((s) => s.settings.tools) ?? !isNative;
  const [past, setPast] = useState(false);
  /** 두 기기에서 함께 고쳐 겹친 글과, 그것을 견주는 중인 짝 */
  const fork = useForkOf(id);
  const [comparing, setComparing] = useState<[string, string] | null>(null);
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
  const fingers = useFingers(editor);

  // 다른 기기에서 고친 내용이 도착하면, 입력 중이 아닐 때 화면에 반영한다
  const stored = storedOf(note);
  useEffect(() => {
    if (!editor || pending.current || saving.current || stored === seen.current) return;
    seen.current = stored;
    const show = (c: JSONContent | null) => {
      setOdd(isOdd(c));
      renew(editor, shown(c));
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
    fetchOpened(note);
    const hide = () => void flush().then(() => (document.hidden ? dropUnlinked(id) : undefined));
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', hide);
    const shut = holdNote(id);
    return () => {
      shut();
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', hide);
      void flush().then(() => finishEditing(id, isNew)).then(() => webSoon());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const started = useRef(false);
  useEffect(() => {
    if (started.current || !editor) return;
    started.current = true;
    if (startWith === 'photo') void pickFiles('image/*').then(addFiles);
    if (startWith === 'draw') setSketching(true);
    if (naming1st && !fixed) toTitle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const print = () => {
    if (!editor) return;
    toast('인쇄 화면이 열리면 프린터를 ‘PDF로 저장’으로 고르세요');
    const path = folderPath(getState().meta.folders, note.folderId).replaceAll('/', ' / ');
    void printNote({ title: title.trim(), sub: [path, `${dayKey(new Date(note.createdAt))} 작성`].filter(Boolean).join(' · '), html: editor.getHTML(), attachments: note.attachments })
      .catch((e: Error) => toast(e.message || 'PDF로 내보내지 못했습니다'));
  };

  useLayoutEffect(() => {
    const me: EditorHandle = {
      leave,
      flush,
      find: again,
      replace: () => { if (!fixed) again(true); return !fixed; },
      step: (d) => {
        if (!editor) return;
        if (finding && findState(editor).q) return setFind(editor, { at: findState(editor).at + d });
        const got = stepFind(editor, d);
        if (got === null) again();
        else if (got !== true) toast(`이 메모에 ‘${got}’${josa(got, '이')} 없습니다`);
        else if (!fixed) editor.view.focus();
      },
      rename: () => { if (!fixed) toTitle(); return !fixed; },
      add: (what) => {
        if (fixed) return false;
        if (what === 'sketch') setSketching(true);
        else if (!busy) void pickFiles(what === 'photo' ? 'image/*' : '').then(addFiles);
        return true;
      },
      table: () => {
        if (fixed || !editor) return false;
        editor.view.focus();
        const c = editor.view.coordsAtPos(editor.state.selection.head);
        openSpot({ x: c.left, y: c.bottom + 6 }, '표', (done) => <TableMenu editor={editor} close={done} />, true);
        return true;
      },
      print,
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

  /** 글자 수를 셀 글. 골라 둔 글이 있으면 그것도 */
  const said = () => {
    if (!editor) return { all: '', picked: '' };
    const { doc, selection: s } = editor.state;
    // 고른 것이 사진이나 파일뿐이면 고른 글로 보지 않는다
    const some = !!doc.textBetween(s.from, s.to, '\n').trim();
    return { all: docText(editor.getJSON(), true), picked: some ? docText({ type: 'doc', content: s.content().content.toJSON() as JSONContent[] }, true) : '' };
  };

  const actions = !note.trashed && (
    <>
      <TopActions note={note} leave={leave} flush={flush} />
      <NoteMenu note={note} open={{ leave, flush, find: again, replace: fixed ? undefined : () => again(true), choose: setChoosing, print, text: said, past: () => void flush().then(() => setPast(true)), dropCards: (urls) => void flush().then(() => setDropping(urls)) }} openNote={openNote} />
    </>
  );

  const beside = onBeside && <button type="button" className="icon" onClick={() => void flush().then(onBeside)} aria-label="옆에 다른 메모 열기" title="옆에 다른 메모 열기"><Columns2 size={20} /></button>;

  const head = (
    <div className="editor-top">
      <button type="button" className="icon" onClick={onClose} aria-label="닫기" title="닫기 (Esc)"><ArrowLeft size={20} /></button>
      {!note.trashed ? <Place note={note}>{beside}</Place> : beside}
      <WebMenu note={note} web={web} open={setPage} pics={setPics} save={savePageFile} drop={(u) => setDropping([u])} />
      {note.trashed && <span className="grow" />}
      <span className="top-actions">{actions}</span>
    </div>
  );

  return (
    <EditorContext.Provider value={ctx}>
      <div className={`editor${inline ? ' inline' : ''}`} data-note={id} data-color={note.color} role={inline ? undefined : 'dialog'} aria-label="메모 편집" inert={!!sheet || !!page || past || !!comparing}>
        {top && !sheet && !page && !past ? createPortal(head, top) : head}
        {note.ledger && !note.trashed && <LedgerBar note={note} ledger={note.ledger} />}
        {editor && !fixed && (tools
          ? <Toolbar editor={editor} busy={busy} addFiles={addFiles} draw={() => setSketching(true)} fold={() => void setSettings({ tools: false })} picked={fingers && !choosing ? <PickedTools editor={editor} more={() => setChoosing('from')} /> : undefined} />
          : <div className="tool-shut"><button type="button" className="icon tool-open" onMouseDown={(e) => e.preventDefault()} onClick={() => void setSettings({ tools: true })} aria-label="서식 도구 펼치기" title="서식 도구 펼치기"><Type size={19} /></button></div>)}
        {editor && fingers && !choosing && (fixed || !tools) && <div className="picked-tools" role="toolbar" aria-label="고른 글"><PickedTools editor={editor} more={() => setChoosing('from')} /></div>}
        {editor && choosing && <ChooseBar key={choosing} editor={editor} how={choosing} close={() => setChoosing(null)} />}
        {editor && finding > 0 && <FindBar editor={editor} again={finding} swap={swapping && !fixed} close={() => { setFinding(0); if (!fixed) editor.commands.focus(); }} />}
        <ScrollThumb of={scroller} />
        <div className="editor-scroll" ref={scroller} data-drop={fixed ? undefined : `body:${id}`} data-drag-scroll onPointerDown={(e) => { margin.current = e.target === e.currentTarget ? { x: e.clientX, y: e.clientY } : null; }}
          onClick={(e) => { const m = margin.current; if (m && e.target === e.currentTarget && !fixed && Math.hypot(e.clientX - m.x, e.clientY - m.y) < 6) editor?.commands.focus('end'); }}>
          {fork && !note.trashed && <ForkBar fork={fork} id={id} open={() => void flush().then(() => setComparing([fork.note.id, fork.copy.id]))} />}
          <Marks note={note} />
          {odd && !note.trashed && <p className="notice">더 새로운 Journal에서 쓴 서식이 있어 글자만 보입니다. 이 기기의 Journal을 새 버전으로 바꾸면 고칠 수 있습니다.</p>}
          {editor && !fixed && <TableTools key={String(editor.instanceId)} editor={editor} />}
          <div className="title-row"><input
            ref={titleBox}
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
          <WebCards note={note} web={web} open={setPage} pics={setPics} save={savePageFile} drop={(u) => setDropping([u])} />
          <Chips note={note} showFolder={!!awayFolder(note)} />
          <Related note={note} openNote={openNote} />
          <LinkedEvents note={note} open={(l) => void flush().then(() => openEvent(l))} />
          </Fence>
        </div>
        {note.trashed && (
          <div className="editor-foot">
            <span className="grow dim">Deleted에 있는 메모는 고칠 수 없습니다</span>
            <button type="button" className="btn" onClick={() => void setTrashed([id], false)}>되살리기</button>
          </div>
        )}
      </div>
      {sheet && <Fence key={sheet} where="필기장" close={() => closeSheet(false)}><SheetView key={sheet} noteId={id} attId={sheet} mode={made?.id === sheet ? made.mode : undefined} under={made?.id === sheet && made.under} onClose={closeSheet} /></Fence>}
      {sketching && createPortal(<AskSketch pick={(m, under) => void addDrawing(m, under)} close={() => { setSketching(false); if (isNew && startWith === 'draw') onClose(); }} />, document.body)}
      {dropping && editor && <DropCard note={id} urls={dropping} web={web} editor={editor} flush={flush} close={() => setDropping(null)} />}
      {past && <Fence where="이전 버전" close={() => setPast(false)}><Versions note={note} phone={phone} close={() => setPast(false)} /></Fence>}
      {comparing && <Fence where="겹친 글 견주기" close={() => setComparing(null)}><Compare at={comparing} close={() => setComparing(null)} settled={(how) => { if (how !== 'both' && id === comparing[1]) openNote(comparing[0]); }} /></Fence>}
      {page && web?.[page] && <Fence where="저장한 페이지" close={() => setPage(null)}><PageView url={page} page={web[page]} onClose={() => setPage(null)} /></Fence>}
      {pics && <Fence where="페이지의 이미지" close={() => setPics(null)}><PageImages key={pics} url={pics} page={web?.[pics]} onClose={() => setPics(null)} /></Fence>}
    </EditorContext.Provider>
  );
}
