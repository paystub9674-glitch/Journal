/** 지금 떠 있는 편집기. 단축어가 메모를 저장하고 닫거나 메모 안에서 찾을 때 쓴다. */
export interface EditorHandle {
  /** 저장을 마치고 하고 나서 메모를 닫는다 */
  leave: (act: () => Promise<unknown>) => Promise<void>;
  /** 메모 안에서 찾기를 연다. @returns 이미 찾는 중이면 false */
  find: () => boolean;
}
export const editors = new Map<string, EditorHandle>();
