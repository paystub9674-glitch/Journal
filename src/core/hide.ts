import { inDiary, type Folder, type Note } from './model';

/*
 * 암호화한 메모만 연결한 기기의 화면에서 숨기는 것. 메모는 이 기기에 그대로 있고 동기화도 하지만 목록, 찾기, 캘린더, 알림에 나오지 않는다.
 * 동기화와 정리처럼 메모 전체를 보아야 하는 일은 숨기지 않은 목록을 쓴다.
 */
export interface Hide {
  /** 일기와 가계부 */
  diary: boolean;
  /** 이 폴더와 그 안의 폴더 */
  folders: string[];
}
export const NO_FOLDERS: ReadonlySet<string> = new Set();

/** 숨길 폴더와 그 아래의 모든 폴더 */
export function darkFolders(folders: Folder[], hide: Hide | null): ReadonlySet<string> {
  if (!hide?.folders.length) return NO_FOLDERS;
  const out = new Set(hide.folders);
  for (let more = true; more; ) {
    more = false;
    for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) more = !!out.add(f.id);
  }
  return out;
}
export const isHidden = (n: Note, hide: Hide | null, dark: ReadonlySet<string>) => !!hide && ((hide.diary && inDiary(n)) || (!!n.folderId && dark.has(n.folderId)));
export const visible = (notes: Note[], hide: Hide | null, dark: ReadonlySet<string>) => (hide?.diary || dark.size ? notes.filter((n) => !isHidden(n, hide, dark)) : notes);
