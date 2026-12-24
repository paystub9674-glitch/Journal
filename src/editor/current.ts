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
}
export const editors = new Map<string, EditorHandle>();
