import { Node, mergeAttributes, type Extensions } from '@tiptap/core';
import { Highlight } from '@tiptap/extension-highlight';
import { TaskItem, TaskList } from '@tiptap/extension-list';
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

export const extensions = (): Extensions => [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
    // 목록 뒤에 빈 줄이 자동으로 붙으면 커서가 목록 밖에 놓인다
    trailingNode: { notAfter: ['paragraph', 'taskList', 'bulletList', 'orderedList'] }
  }),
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
