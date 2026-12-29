/* 단축키로 하는 일 가운데 화면과 상관없는 것 */
import { editors } from '../../editor/current';
import type { Note } from '../../core/model';
import { getState, toast, syncNow, setTrashed, isAway, takeOut, putAway, setPinned, setFav, setReadOnly } from '../../core/store';
import type { Cmd } from '../keys';

/** 치던 글까지 저장하고 동기화한 뒤 어떻게 되었는지 알린다 */
export async function saveAll() {
  await Promise.all([...editors.values()].map((x) => x.flush()));
  if (getState().sync.status === 'off') return toast('이 기기에 저장했습니다. 드롭박스를 연결하면 다른 기기와 맞춥니다');
  await syncNow();
  const { status, message } = getState().sync;
  // 1차 로그인한 화면은 이 기기에 아무것도 저장하지 않는다
  if (getState().safe.room) return toast(status === 'idle' ? '저장했습니다' : status === 'error' ? `동기화하지 못했습니다: ${message}` : '아직 올리지 못했습니다. 창을 닫지 마세요');
  toast(
    status === 'offline' ? '이 기기에 저장했습니다. 인터넷에 연결되면 동기화합니다'
    : status === 'lost' ? '이 기기에 저장했습니다. 드롭박스를 다시 연결해 주세요'
    : status === 'locked' ? '이 기기에 저장했습니다. 이 기기를 열어 주면 이어서 동기화합니다'
    : status === 'wait' ? '이 기기에 저장했습니다. 다른 기기에서 하고 있는 암호화 작업이 끝나면 동기화합니다'
    : status === 'error' ? `이 기기에 저장했지만 동기화하지 못했습니다: ${message}`
    : '저장하고 동기화했습니다'
  );
}

/** 지금 시각이나 날짜를 커서 자리에 넣는다. id는 열어 둔 메모 */
export function insertText(text: string, id: string | undefined) {
  const el = document.activeElement as HTMLInputElement | null;
  if (el?.matches('input:not([type]), input[type="text"], textarea') && !el.readOnly) return void document.execCommand('insertText', false, text);
  if (!id) return toast('메모를 연 다음 눌러 주세요');
  if (!editors.get(id)?.insert(text)) toast('읽기 모드이거나 잠겨진 메모라 넣을 수 없습니다');
}

type Act = Extract<Cmd, 'trash' | 'archive' | 'pin' | 'fav' | 'read'>;
/** 단축키로 메모에 하는 일. 모두 그렇게 되어 있으면 되돌린다. say: 화면에 보이지 않는 메모라 말로 알린다 */
export async function actOn(c: Act, ids: string[], list: Note[], say: boolean) {
  if (c === 'trash') await setTrashed(ids, true);
  else if (c === 'archive') await (list.every(isAway) ? takeOut(ids) : putAway(ids));
  else if (c === 'pin') await setPinned(ids, !list.every((n) => n.pinned));
  else if (c === 'fav') await setFav(ids, !list.every((n) => n.fav));
  else {
    const on = !list.every((n) => n.readOnly);
    await Promise.all(ids.map((id) => setReadOnly(id, on)));
    if (say) toast(on ? '읽기 모드로 바꿨습니다' : '읽기 모드를 껐습니다');
  }
}
