import { Node, mergeAttributes, type Extensions } from '@tiptap/core';
import { Highlight } from '@tiptap/extension-highlight';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { FileChipView, PhotoView } from './nodeViews';

/** 사진과 그림. 파일은 따로 저장하고 본문에는 id만 둔다. strokesId가 있으면 다시 그릴 수 있는 그림이다. */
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
  FileChip
];
