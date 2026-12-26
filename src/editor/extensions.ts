import { Extension, InputRule, Node, mergeAttributes, type Extensions } from '@tiptap/core';
import { Highlight } from '@tiptap/extension-highlight';
import { BulletList, OrderedList, TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { Find } from './find';
import { FileChipView, PhotoView, SheetBox } from './nodeViews';

/** 사진. 파일은 따로 저장하고 본문에는 id만 둔다. strokesId는 1.0에서 그린 그림에만 있다. */
export const Photo = Node.create({
  name: 'photo',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({ attId: { default: null }, strokesId: { default: null } }),
  parseHTML: () => [{ tag: 'div[data-photo]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-photo': '' })],
  addNodeView: () => ReactNodeViewRenderer(PhotoView)
});

export const FileChip = Node.create({
  name: 'fileChip',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({ attId: { default: null }, name: { default: '' } }),
  parseHTML: () => [{ tag: 'div[data-file]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-file': '' })],
  addNodeView: () => ReactNodeViewRenderer(FileChipView)
});

/** 도면·PDF·종이. 첫 쪽 그림을 보여 주고 누르면 전체 화면으로 열린다. */
export const Sheet = Node.create({
  name: 'sheet',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({ attId: { default: null }, name: { default: '' } }),
  parseHTML: () => [{ tag: 'div[data-sheet]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-sheet': '' })],
  addNodeView: () => ReactNodeViewRenderer(SheetBox)
});

/**
 * 글자를 치는 동안 바꾸는 글자. 줄 맨 앞의 '* '는 '• '로, '->'는 '→'로 바꾸고 코드 안에서는 그대로 둔다.
 * 바뀐 바로 뒤에 지우기(Backspace)를 누르면 친 그대로 돌아온다.
 */
const Swap = Extension.create({
  name: 'swap',
  addInputRules: () => [
    new InputRule({ find: (t) => (/(^|\n)[ \t]*\* $/.test(t) ? { index: t.length - 2, text: '* ' } : null), handler: ({ state, range }) => { state.tr.insertText('• ', range.from, range.to); } }),
    new InputRule({ find: /->$/, handler: ({ state, range }) => { state.tr.insertText('→', range.from, range.to); } })
  ]
});

/** 말머리와 번호는 도구 단추나 단축키로 정할 때만 붙인다. '- '나 '1. '을 쳐도 목록으로 바꾸지 않는다. */
const byHand = { addInputRules: () => [] };

export const extensions = (): Extensions => [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    bulletList: false,
    orderedList: false,
    link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
    // 목록 뒤에 빈 줄이 자동으로 붙으면 커서가 목록 밖에 놓인다
    trailingNode: { notAfter: ['paragraph', 'taskList', 'bulletList', 'orderedList'] }
  }),
  BulletList.extend(byHand),
  OrderedList.extend(byHand),
  Swap,
  Highlight,
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit.configure({ table: { resizable: true } }),
  Placeholder.configure({ placeholder: '메모 작성…' }),
  Photo,
  FileChip,
  Sheet,
  Find
];
