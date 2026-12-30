/* 메일의 PDF를 받는 폴더를 잇고 끊기. 가져오는 일은 core/mail.ts가 동기화할 때 한다 */
import type { Auth } from '../dropbox';
import { findBox, lookNow } from '../mail';
import { changeMeta } from './folders';
import { online, syncNow } from './session';
import { state, toast } from './state';

/** 구글 스크립트가 쓸 폴더를 찾아 모든 기기에 알린다 */
export async function linkMail(app: Auth): Promise<void> {
  const mail = await findBox(online(), app);
  await changeMeta((m) => ({ ...m, mail }));
  lookNow();
  await syncNow();
}
export async function fetchMail(): Promise<void> {
  const count = () => state.notes.filter((n) => n.came?.from === 'mail').length;
  const had = count();
  lookNow();
  await syncNow();
  // 가져왔거나 잘못되었으면 동기화가 알린다
  if (state.sync.status === 'idle' && count() === had) toast('새로 온 메일이 없습니다');
}
/** 그만 받거나 다시 받는다 */
export const holdMail = (off: boolean) =>
  changeMeta((m) => (m.mail ? { ...m, mail: { root: m.mail.root, file: m.mail.file, updatedAt: Date.now(), ...(off && { off }) } } : m));
