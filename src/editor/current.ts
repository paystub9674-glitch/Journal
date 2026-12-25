import type { JSONContent } from '@tiptap/core';

/** 지금 떠 있는 편집기. 단축키가 메모를 저장하고 닫거나 메모 안에서 찾을 때 쓴다. */
export interface EditorHandle {
  /** 저장을 마치고 하고 나서 메모를 닫는다 */
  leave: (act: () => Promise<unknown>) => Promise<void>;
  /** 아직 저장하지 않은 것을 저장한다 */
  flush: () => Promise<void>;
  /** 메모 안에서 찾기를 열고 커서를 옮긴다 */
  find: () => void;
  /** 커서 자리에 글을 넣는다. @returns 고칠 수 없는 메모면 false */
  insert: (text: string) => boolean;
  /** 끌어 온 메모의 주소를 놓은 자리에 넣는다 */
  link: (notes: { id: string; name: string }[], x: number, y: number) => void;
  /** 놓으면 들어갈 자리. 본문 밖이면 null */
  aim: (x: number, y: number) => { left: number; top: number; height: number } | null;
  /** 덩어리 하나를 놓은 자리에, 자리가 없으면 맨 아래에 넣고 저장한다. @returns 고칠 수 없으면 false */
  place: (node: JSONContent, at?: { x: number; y: number }) => Promise<boolean>;
  /** 본문에서 첨부를 빼고 저장한다. @returns 고칠 수 없으면 false */
  drop: (attId: string) => Promise<boolean>;
  /** 파일을 본문 맨 아래에 붙인다 */
  files: (files: File[]) => Promise<void>;
}
export const editors = new Map<string, EditorHandle>();
