/* 서식 도구 줄 */
import { useEditorState, type Editor } from '@tiptap/react';
import {
  ListChecks, ImagePlus, Brush, Paperclip, Table as TableIcon, Bold, Heading, Italic, Underline as UnderlineIcon, Strikethrough, Highlighter, List, ListOrdered,
  Link as LinkIcon, Quote, Code, Minus, Undo2, Redo2, PanelBottomClose
} from 'lucide-react';
import { useState } from 'react';
import { pickFiles } from '../../ui/files';
import { PopButton } from '../../ui/Popover';

export function Toolbar({ editor, busy, addFiles, draw, fold }: { editor: Editor; busy: boolean; addFiles: (f: File[]) => Promise<void>; draw: () => void; fold: () => void }) {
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
  return (
    <div className="toolbar" role="toolbar" aria-label="서식">
      <div className="tool-row">
      {B('체크리스트', <ListChecks size={z} />, () => run().toggleTaskList().run(), s.task)}
      {B('사진', <ImagePlus size={z} />, () => void pickFiles('image/*').then(addFiles), false, busy)}
      {B('스케치', <Brush size={z} />, draw)}
      {B('파일 첨부 (PDF·DWG 포함)', <Paperclip size={z} />, () => void pickFiles('').then(addFiles), false, busy)}
      <PopButton label="표" className={`icon${s.table ? ' on' : ''}`} icon={<TableIcon size={z} />}>
        {(close) => <TableMenu editor={editor} close={close} />}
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
      {B('서식 도구 접기', <PanelBottomClose size={z} />, fold)}
    </div>
  );
}

/** 표를 넣거나, 표 안이면 그 표에 할 일 */
export function TableMenu({ editor, close }: { editor: Editor; close: () => void }) {
  const run = () => editor.chain().focus();
  const ops: [string, () => void][] = editor.isActive('table')
    ? [
        ['아래에 행 추가', () => run().addRowAfter().run()],
        ['오른쪽에 열 추가', () => run().addColumnAfter().run()],
        ['행 지우기', () => run().deleteRow().run()],
        ['열 지우기', () => run().deleteColumn().run()],
        ['셀 합치기 / 나누기', () => run().mergeOrSplit().run()],
        ['제목 행 켜기 / 끄기', () => run().toggleHeaderRow().run()],
        ['표 지우기', () => run().deleteTable().run()]
      ]
    : [[2, 2], [3, 3], [5, 3], [5, 5]].map(([rows, cols]) => [`${rows}행 ${cols}열 표 넣기`, () => run().insertTable({ rows, cols, withHeaderRow: true }).run()]);
  return <div className="menu">{ops.map(([l, f]) => <button type="button" key={l} className="menu-item" onClick={() => { f(); close(); }}>{l}</button>)}</div>;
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
