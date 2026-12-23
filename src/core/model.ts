import type { JSONContent } from '@tiptap/core';

export type Repeat = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Reminder {
  /** 처음 정한 시각. 반복 계산의 기준이 된다. */
  start: number;
  /** 다음에 울릴 시각 */
  at: number;
  repeat: Repeat;
}

export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  /** 잠긴 메모의 첨부는 암호화된 채로 저장된다 */
  enc?: boolean;
}

export interface Sealed {
  iv: string;
  ct: string;
}

export interface Note {
  id: string;
  title: string;
  content: JSONContent | null;
  /** 검색과 미리보기에 쓰는 본문 텍스트 */
  text: string;
  color: ColorId;
  pinned: boolean;
  archived: boolean;
  archivedAt: number | null;
  trashed: boolean;
  trashedAt: number | null;
  folderId: string | null;
  tags: string[];
  reminder: Reminder | null;
  snoozeAt: number | null;
  /** 알림이 울렸고 아직 확인하지 않은 시각 */
  firedAt: number | null;
  locked: boolean;
  enc: Sealed | null;
  attachments: Attachment[];
  createdAt: number;
  editedAt: number;
  updatedAt: number;
}

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  updatedAt: number;
  deleted?: boolean;
}

export interface Tag {
  id: string;
  name: string;
  updatedAt: number;
  deleted?: boolean;
}

export interface Vault {
  salt: string;
  iter: number;
  iv: string;
  wrapped: string;
  updatedAt: number;
}

export interface Meta {
  folders: Folder[];
  tags: Tag[];
  vault: Vault | null;
}

export const COLORS = [
  { id: 'default', name: '기본' },
  { id: 'red', name: '빨강' },
  { id: 'orange', name: '주황' },
  { id: 'yellow', name: '노랑' },
  { id: 'green', name: '초록' },
  { id: 'teal', name: '청록' },
  { id: 'blue', name: '파랑' },
  { id: 'cerulean', name: '남색' },
  { id: 'purple', name: '보라' },
  { id: 'pink', name: '분홍' },
  { id: 'brown', name: '갈색' },
  { id: 'gray', name: '회색' }
] as const;
export type ColorId = (typeof COLORS)[number]['id'];

export const uid = () => crypto.randomUUID();

export function newNote(init: Partial<Note> = {}): Note {
  const now = Date.now();
  return {
    id: uid(),
    title: '',
    content: null,
    text: '',
    color: 'default',
    pinned: false,
    archived: false,
    archivedAt: null,
    trashed: false,
    trashedAt: null,
    folderId: null,
    tags: [],
    reminder: null,
    snoozeAt: null,
    firedAt: null,
    locked: false,
    enc: null,
    attachments: [],
    createdAt: now,
    editedAt: now,
    updatedAt: now,
    ...init
  };
}

export const emptyMeta = (): Meta => ({ folders: [], tags: [], vault: null });

export function isBlank(n: Note): boolean {
  return !n.locked && !n.title.trim() && !n.text.trim() && n.attachments.length === 0 && !hasStructure(n.content);
}

function hasStructure(doc: JSONContent | null): boolean {
  if (!doc) return false;
  if (doc.type === 'table' || doc.type === 'photo' || doc.type === 'fileChip' || doc.type === 'horizontalRule') return true;
  return (doc.content ?? []).some(hasStructure);
}

/** 문서에서 검색용 텍스트를 뽑는다 */
export function docText(doc: JSONContent | null): string {
  if (!doc) return '';
  const out: string[] = [];
  const walk = (n: JSONContent) => {
    if (n.type === 'text') out.push(n.text ?? '');
    else if (n.type === 'hardBreak') out.push('\n');
    else if (n.type === 'fileChip') out.push(`${n.attrs?.name ?? ''}\n`);
    else {
      (n.content ?? []).forEach(walk);
      if (n.type === 'tableCell' || n.type === 'tableHeader') out.push('\t');
      else if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'codeBlock') out.push('\n');
    }
  };
  walk(doc);
  return out.join('').replace(/\n\t/g, '\t').replace(/\n{3,}/g, '\n\n').trim();
}

/** 문서가 실제로 쓰고 있는 첨부 id */
export function docAttachmentIds(doc: JSONContent | null): Set<string> {
  const ids = new Set<string>();
  const walk = (n: JSONContent) => {
    if (n.attrs?.attId) ids.add(n.attrs.attId);
    if (n.attrs?.strokesId) ids.add(n.attrs.strokesId);
    (n.content ?? []).forEach(walk);
  };
  if (doc) walk(doc);
  return ids;
}
