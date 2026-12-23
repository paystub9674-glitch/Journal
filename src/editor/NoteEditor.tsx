import type { JSONContent } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import {
  Archive, ArchiveRestore, ArrowLeft, Bell, Bold, Brush, Code, Folder, Heading, Highlighter, ImagePlus, Italic, Link as LinkIcon,
  List, ListChecks, ListOrdered, Lock, LockOpen, Minus, Palette, Paperclip, Pin, PinOff, Quote, Redo2, Strikethrough, Table as TableIcon,
  Tag, Trash2, Underline as UnderlineIcon, Undo2, X
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Note } from '../core/model';
import {
  addPaper, attach, finishEditing, forkCopy, getState, moveToFolder, patchNotes, readAttachment, readSecret, saveInk, setArchived, setColor,
  setContent, setLocked, setPinned, setTitle, setTrashed, toast, useStore
} from '../core/store';
import { deriveAll } from '../sheet/derive';
import { fromDrawing, type OldDrawing } from '../sheet/ink';
import { isSheet } from '../sheet/kind';
import { SheetView } from '../sheet/SheetView';
import { pickFiles } from '../ui/files';
import { ColorMenu, FolderMenu, ReminderMenu, TagMenu } from '../ui/menus';
import { Chips } from '../ui/NoteView';
import { PopButton } from '../ui/Popover';
import { VaultForm } from '../ui/VaultForm';
import { extensions } from './extensions';
import { EditorContext, type EditorCtx } from './nodeViews';

export type StartWith = 'text' | 'checklist' | 'draw' | 'photo';

const EMPTY: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };
const CHECKLIST: JSONContent = {
  type: 'doc',
  content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph' }] }] }]
};

export function NoteEditor(p: { note: Note; isNew: boolean; startWith?: StartWith; onClose: () => void; inline?: boolean }) {
  const unlocked = useStore((s) => s.unlocked);
  const { note } = p;
  if (note.locked && !unlocked)
    return (
      <div className={`editor${p.inline ? ' inline' : ''}`} data-color={note.color}>
        <div className="editor-top">
          <button type="button" className="icon" onClick={p.onClose} aria-label="닫기"><ArrowLeft size={20} /></button>
          <b className="grow">{note.title || '잠긴 메모'}</b>
        </div>
        <div className="unlock-box">
          <Lock size={28} />
          <VaultForm />
        </div>
      </div>
    );
  // 잠금 상태가 바뀌면 본문을 새로 읽어야 하므로 편집기를 다시 만든다
  return <Loaded key={`${note.id}:${note.locked}`} {...p} />;
}

function Loaded(p: Parameters<typeof NoteEditor>[0]) {
  const [doc, setDoc] = useState<JSONContent | null>(p.note.locked ? null : (p.note.content ?? EMPTY));
  useEffect(() => {
    if (!p.note.locked) return;
    readSecret(p.note).then((c) => setDoc(c ?? EMPTY), () => toast('잠긴 내용을 풀지 못했습니다'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return doc && <Body {...p} initial={doc} />;
}

function Body({ note, isNew, startWith, onClose, inline, initial }: Parameters<typeof NoteEditor>[0] & { initial: JSONContent }) {
  const id = note.id;
  const [title, setLocalTitle] = useState(note.title);
  /** 전체 화면으로 펼친 첨부 */
  const [sheet, setSheet] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** 저장소에 있는 본문으로 마지막에 확인한 값. 다른 기기의 변경이 들어왔는지 가리는 기준 */
  const seen = useRef(JSON.stringify(note.locked ? note.enc : note.content));
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 저장 중에는 내가 저장한 값이 '새로 도착한 변경'으로 보여 입력을 되돌리는 일을 막는다 */
  const saving = useRef(false);
  const editorRef = useRef<Editor | null>(null);

  const flush = useCallback(async () => {
    if (!pending.current) return;
    clearTimeout(pending.current);
    pending.current = null;
    const cur = getState().notes.find((n) => n.id === id);
    const ed = editorRef.current;
    if (!cur || !ed) return;
    const doc = ed.getJSON();
    saving.current = true;
    try {
      if (JSON.stringify(cur.locked ? cur.enc : cur.content) !== seen.current) await forkCopy(cur);
      await setContent(id, doc);
      const after = getState().notes.find((n) => n.id === id);
      seen.current = JSON.stringify(after?.locked ? after.enc : after?.content);
    } finally {
      saving.current = false;
    }
  }, [id]);

  const addFiles = useCallback(async (files: File[], at?: number) => {
    setBusy(true);
    try {
      for (const f of files) {
        const a = await attach(id, f, f.name || (f.type.startsWith('image/') ? '사진.png' : '파일'));
        const node = isSheet(a)
          ? { type: 'sheet', attrs: { attId: a.id, name: a.name } }
          : f.type.startsWith('image/')
          ? { type: 'photo', attrs: { attId: a.id } }
          : { type: 'fileChip', attrs: { attId: a.id, name: a.name } };
        const ed = editorRef.current;
        if (!ed) return;
        if (at !== undefined) ed.chain().insertContentAt(at, node).run();
        else ed.chain().focus().insertContent([node, { type: 'paragraph' }]).run();
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : '첨부하지 못했습니다');
    } finally {
      setBusy(false);
      void deriveAll();
    }
  }, [id]);

  const addDrawing = useCallback(async () => {
    try {
      const a = await addPaper(id);
      const ed = editorRef.current;
      // 새 그림 메모면 맨 위 빈 줄 자리에, 아니면 커서 자리에 넣는다
      if (ed?.isEmpty) ed.commands.setContent({ type: 'doc', content: [{ type: 'sheet', attrs: { attId: a.id, name: '' } }, { type: 'paragraph' }] }, { emitUpdate: true });
      else ed?.chain().focus().insertContent([{ type: 'sheet', attrs: { attId: a.id, name: '' } }, { type: 'paragraph' }]).run();
      setSheet(a.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : '종이를 만들지 못했습니다');
    }
  }, [id]);

  const editor = useEditor({
    extensions: useMemo(extensions, []),
    content: startWith === 'checklist' ? CHECKLIST : initial,
    autofocus: isNew && startWith !== 'draw' ? 'end' : false,
    editable: !note.trashed,
    editorProps: {
      attributes: { 'aria-label': '메모 본문', spellcheck: 'false' },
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
        void addFiles(files, v.posAtCoords({ left: e.clientX, top: e.clientY })?.pos);
        return true;
      }
    },
    onUpdate: () => {
      if (pending.current) clearTimeout(pending.current);
      pending.current = setTimeout(() => void flush(), 400);
    }
  });
  editorRef.current = editor;

  // 다른 기기에서 고친 내용이 도착하면, 입력 중이 아닐 때 화면에 반영한다
  const stored = JSON.stringify(note.locked ? note.enc : note.content);
  useEffect(() => {
    if (!editor || pending.current || saving.current || stored === seen.current) return;
    seen.current = stored;
    if (note.locked) void readSecret(note).then((c) => c && editor.commands.setContent(c, { emitUpdate: false }));
    else if (JSON.stringify(editor.getJSON()) !== stored) editor.commands.setContent(note.content ?? EMPTY, { emitUpdate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored, editor]);

  useEffect(() => editor?.setEditable(!note.trashed), [editor, note.trashed]);

  const titleFocus = useRef(false);
  useEffect(() => {
    if (!titleFocus.current) setLocalTitle(note.title);
  }, [note.title]);

  useEffect(() => {
    const hide = () => void flush();
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', hide);
      void flush().then(() => finishEditing(id, isNew));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const started = useRef(false);
  useEffect(() => {
    if (started.current || !editor) return;
    started.current = true;
    if (startWith === 'photo') void pickFiles('image/*').then(addFiles);
    if (startWith === 'draw') void addDrawing();
  }, [startWith, addFiles, addDrawing, editor]);

  const ctx = useMemo<EditorCtx>(
    () => ({
      attachments: note.attachments,
      derived: note.derived ?? {},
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
    [id, note.attachments, note.derived]
  );

  /** 아무것도 쓰지 않은 종이는 메모에 남기지 않는다 */
  const closeSheet = (blank: boolean) => {
    const attId = sheet;
    setSheet(null);
    if (!blank || !editor) return;
    editor.state.doc.descendants((n, pos) => {
      if (n.type.name !== 'sheet' || n.attrs.attId !== attId) return;
      editor.view.dispatch(editor.state.tr.delete(pos, pos + n.nodeSize));
      return false;
    });
  };

  const leave = async (act: () => Promise<unknown>) => {
    await flush();
    await act();
    onClose();
  };

  return (
    <EditorContext.Provider value={ctx}>
      <div className={`editor${inline ? ' inline' : ''}`} data-color={note.color} role={inline ? undefined : 'dialog'} aria-label="메모 편집" inert={!!sheet}>
        <div className="editor-top">
          <button type="button" className="icon" onClick={onClose} aria-label="닫기" title="닫기">{inline ? <X size={20} /> : <ArrowLeft size={20} />}</button>
          <input
            className="title-input"
            value={title}
            placeholder="제목"
            aria-label="제목"
            readOnly={note.trashed}
            onFocus={() => (titleFocus.current = true)}
            onBlur={() => (titleFocus.current = false)}
            onChange={(e) => { setLocalTitle(e.target.value); void setTitle(id, e.target.value); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); editor?.commands.focus('start'); } }}
          />
          {!note.trashed && (
            <button type="button" className={`icon${note.pinned ? ' on' : ''}`} onClick={() => void setPinned([id], !note.pinned)} aria-pressed={note.pinned} aria-label={note.pinned ? '고정 해제' : '고정'} title={note.pinned ? '고정 해제' : '고정'}>
              {note.pinned ? <PinOff size={20} /> : <Pin size={20} />}
            </button>
          )}
        </div>
        {editor && !note.trashed && <Toolbar editor={editor} busy={busy} addFiles={addFiles} draw={() => void addDrawing()} />}
        <div className="editor-scroll" onClick={(e) => e.target === e.currentTarget && editor?.commands.focus('end')}>
          <EditorContent editor={editor} />
          <Chips note={note} />
        </div>
        <Footer note={note} leave={leave} flush={flush} />
      </div>
      {sheet && <SheetView key={sheet} noteId={id} attId={sheet} onClose={closeSheet} />}
    </EditorContext.Provider>
  );
}

function Toolbar({ editor, busy, addFiles, draw }: { editor: Editor; busy: boolean; addFiles: (f: File[]) => Promise<void>; draw: () => void }) {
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
    <button type="button" className={`icon${active ? ' on' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={on} aria-label={label} title={label} aria-pressed={active} disabled={disabled}>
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
      {B('체크리스트', <ListChecks size={z} />, () => run().toggleTaskList().run(), s.task)}
      {B('사진', <ImagePlus size={z} />, () => void pickFiles('image/*').then(addFiles), false, busy)}
      {B('필기와 그림', <Brush size={z} />, draw)}
      {B('파일 첨부 (PDF·DWG 포함)', <Paperclip size={z} />, () => void pickFiles('').then(addFiles), false, busy)}
      <PopButton label="표" className={`icon${s.table ? ' on' : ''}`} icon={<TableIcon size={z} />}>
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
      <PopButton label="링크" className={`icon${s.link ? ' on' : ''}`} icon={<LinkIcon size={z} />}>
        {(close) => <LinkMenu editor={editor} close={close} />}
      </PopButton>
      {B('인용', <Quote size={z} />, () => run().toggleBlockquote().run(), s.quote)}
      {B('코드', <Code size={z} />, () => run().toggleCodeBlock().run(), s.code)}
      {B('구분선', <Minus size={z} />, () => run().setHorizontalRule().run())}
      <span className="sep" />
      {B('실행 취소', <Undo2 size={z} />, () => run().undo().run(), false, !s.undo)}
      {B('다시 실행', <Redo2 size={z} />, () => run().redo().run(), false, !s.redo)}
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

function Footer({ note, leave, flush }: { note: Note; leave: (f: () => Promise<unknown>) => Promise<void>; flush: () => Promise<void> }) {
  const unlocked = useStore((s) => s.unlocked);
  const ids = [note.id];
  const z = 20;
  if (note.trashed)
    return (
      <div className="editor-foot">
        <span className="grow dim">휴지통에 있는 메모는 고칠 수 없습니다</span>
        <button type="button" className="btn" onClick={() => void setTrashed(ids, false)}>되살리기</button>
      </div>
    );
  const lock = async () => {
    await flush();
    await setLocked(note.id, !note.locked).catch((e: Error) => toast(e.message));
  };
  return (
    <div className="editor-foot">
      <PopButton label="알림" className={`icon${note.reminder || note.snoozeAt ? ' on' : ''}`} icon={<Bell size={z} />}>{(close) => <ReminderMenu note={note} close={close} />}</PopButton>
      <PopButton label="색상" icon={<Palette size={z} />}>{(close) => <ColorMenu value={note.color} onPick={(c) => { void setColor(ids, c); close(); }} />}</PopButton>
      <PopButton label="폴더" className={`icon${note.folderId ? ' on' : ''}`} icon={<Folder size={z} />}>{(close) => <FolderMenu value={note.folderId} onPick={(f) => { void moveToFolder(ids, f); close(); }} />}</PopButton>
      <PopButton label="태그" className={`icon${note.tags.length ? ' on' : ''}`} icon={<Tag size={z} />}>{() => <TagMenu notes={[note]} />}</PopButton>
      {unlocked ? (
        <button type="button" className={`icon${note.locked ? ' on' : ''}`} onClick={() => void lock()} aria-label={note.locked ? '잠금 해제' : '잠그기'} title={note.locked ? '잠금 해제' : '잠그기'}>
          {note.locked ? <LockOpen size={z} /> : <Lock size={z} />}
        </button>
      ) : (
        <PopButton label="잠그기" icon={<Lock size={z} />}>
          {(close) => <div className="menu pad"><VaultForm onDone={() => { close(); void lock(); }} /></div>}
        </PopButton>
      )}
      <span className="grow" />
      <button type="button" className="icon" onClick={() => void leave(() => (note.archived ? patchNotes(ids, { archived: false, archivedAt: null }) : setArchived(ids, true)))} aria-label={note.archived ? '보관함에서 꺼내기' : '보관'} title={note.archived ? '보관함에서 꺼내기' : '보관'}>
        {note.archived ? <ArchiveRestore size={z} /> : <Archive size={z} />}
      </button>
      <button type="button" className="icon" onClick={() => void leave(() => setTrashed(ids, true))} aria-label="휴지통으로" title="휴지통으로"><Trash2 size={z} /></button>
    </div>
  );
}
