import { isNative } from '../core/native';
import { getState, logout, toast } from '../core/store';
import { say } from './DropboxLogin';

/** 이 기기에 둔 것을 모두 지운다. 드롭박스에 아직 올리지 못한 것이 있으면 한 번 더 묻는다. */
export async function askLogout() {
  const what = isNative ? '이 기기' : '이 브라우저';
  if (!window.confirm(getState().safe.room ? '로그아웃할까요?' : `로그아웃하고 ${what}에 받아 둔 메모를 모두 지울까요? 드롭박스와 다른 기기의 메모는 그대로 있습니다.`)) return;
  try {
    const left = await logout();
    if (left && window.confirm(`아직 올리지 못한 메모가 ${left}개 있습니다. 지우면 되찾을 수 없습니다. 그래도 로그아웃할까요?`)) await logout(true);
  } catch (e) {
    toast(say(e));
  }
}
