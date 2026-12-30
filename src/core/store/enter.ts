/* 드롭박스에 잇기, 끊기, QR로 로그인하기 */
import { allRecs, kvSet, clearDrive, markFilesPending } from '../db';
import { allDrafts } from '../draft';
import { Dropbox, AuthLostError, type Auth } from '../dropbox';
import { loadSafe, saveSafe } from '../keys';
import { shelter, forget } from '../lock';
import { vaultIn, takeHand, readLink, writeLink, cutLink } from '../move';
import { sealFor, type Bundle, type Ask } from '../pair';
import { leave, look, drop } from '../relay';
import { closeRoom } from '../room/bridge';
import { makeRoom } from '../room/make';
import { SafeBox } from '../safe';
import { isNative, nativeAuth } from '../native';
import { moveIn, forgetRemote } from '../sync';
import { set, state, toast } from './state';
import { channel, loadWiki, reload, unsent } from './disk';
import { clearNative } from './phone';
import { dbx, inTurn, running, setBox, setUnfinished, soon, syncNow } from './session';
import { climb, enterRoom, unsentNow } from './room';
import { alone, boxFor, claude, setGuest, showSafe, unlock, widen } from './safe';

/* ---------- QR로 로그인하기 ---------- */
/** QR을 찍은 기기에서 건네받은 것으로 연다. 언제나 1차 로그인이고, 드롭박스에 이미 연결했지만 열쇠가 없던 기기만 열쇠를 받는다 */
export function enter(b: Bundle): Promise<void> {
  return inTurn(async () => {
    const { auth, safe } = state;
    if (b.room) return enterRoom(b);
    if (!auth || !safe.need) throw new Error('이미 로그인한 기기입니다');
    if (safe.need.id !== b.vault.id) throw new Error('QR을 찍은 휴대폰이 다른 드롭박스를 쓰고 있습니다. 같은 계정을 쓰는 휴대폰으로 찍어 주세요');
    return unlock(b.raw, b.vault);
  });
}
/** 이미 드롭박스에 연결한 기기가, 건네받을 것이 드롭박스에 와 있는지 본다 */
export const handedToMe = async (id: string) => {
  const { auth, safe } = state;
  return auth && safe.need ? takeHand(new Dropbox(auth), safe.need.root, id) : null;
};
/**
 * QR을 띄운 기기에 로그인에 필요한 것을 건넨다. 2차 로그인한 휴대폰에서 지문을 확인한 다음에 부른다.
 * 볼 수 있는 자리만 여는 열쇠와 몇 시간짜리 연결을 건네고, 메모는 건넨 다음 동기화하면서 보낸다(room/bridge.ts).
 * @returns 건넬 연결이 없으면 null. 드롭박스에서 허용하고(relink) 다시 부른다
 */
export function letIn(ask: Ask): Promise<Bundle | null> {
  return inTurn(async () => {
    const { box, s } = await claude();
    let b: Bundle = { v: 1, raw: s.raw, vault: s.vault };
    if (ask.way !== 'dropbox') {
      const app = await readLink(box, s.vault.id);
      if (!app) return null;
      b = await makeRoom(box, app);
      await showSafe();
    }
    const sealed = await sealFor(ask, b);
    if (ask.way !== 'relay') await box.hand(ask.id, sealed);
    else if (!(await leave(ask.id, sealed))) throw new Error('이미 한 번 답한 QR입니다. 새 QR을 띄워 다시 찍어 주세요');
    return b;
  });
}
/** 건넨 것을 받아 갔는지 본다 */
export const taken = async (ask: Ask) => (ask.way === 'relay' ? (await look(ask.id)) === null : !(await (dbx as SafeBox).handed(ask.id)));
/** 받아 가지 않은 것을 치운다 */
export const takeBack = (ask: Ask) => (ask.way === 'relay' ? drop(ask.id) : (dbx as SafeBox).unhand(ask.id).then(() => {})).catch(() => {});
/** 로그인하는 기기에 건넬 연결을 드롭박스에서 다시 허용했다 */
export function relink(app: Auth) {
  return inTurn(async () => {
    const { box, s } = await claude();
    if ((await vaultIn(app)).id !== s.vault.id) throw new Error('지금 쓰는 암호화한 폴더가 아닙니다. 같은 드롭박스 계정으로 허용해 주세요');
    await writeLink(app, box);
  });
}
/** 1차 로그인한 화면과, 8.7까지 QR로 모든 메모를 열어 둔 기기를 모두 끊는다. 거기 이미 받아 둔 것은 지우지 못한다. */
export function logoutAll() {
  return inTurn(async () => {
    const { box } = await claude();
    // 1차 로그인한 화면에서 고친 것은 다음에 동기화할 때 마저 가져온다
    await closeRoom(box);
    await cutLink(box);
    await showSafe();
    void syncNow();
  });
}
/** 이 기기에서 로그아웃하고 여기 둔 것을 모두 지운다. @returns 올리지 못한 메모나 파일이 있으면 지우지 않고 그 수를 돌려준다 */
export function logout(force = false): Promise<number> {
  return inTurn(async () => {
    clearTimeout(soon);
    if (!force) {
      await syncNow(true);
      const left = state.safe.room ? await unsentNow() : (await allRecs()).filter((r) => r.dirty).length;
      if (left) return left;
    }
    const old = dbx;
    setBox(null);
    await running;
    // 버리기로 한 글을 창을 닫으면서 올리거나 다시 묻지 않는다
    unsent.clear();
    // 암호화한 메모만 보는 연결은 로그인한 기기들이 함께 쓰므로 끊지 않는다
    if (!state.safe.lite) await Promise.race([old?.revoke().catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
    if (isNative) await clearNative();
    await forget();
    return 0;
  });
}

/**
 * 8.7까지는 QR로도 모든 메모를 열 수 있었다. 그렇게 열어 둔 기기는 쓰던 것을 모두 올린 다음 로그아웃해 다시 로그인하게 한다.
 * 올리지 못한 것이 있으면 그대로 두고 다음에 동기화한 뒤에 다시 본다.
 */
export async function outgrow(): Promise<void> {
  const { lite, room } = state.safe;
  if (!lite || room || state.sync.status !== 'idle' || unsent.size || (await allDrafts()).length || (await unsentNow())) return;
  sessionStorage.setItem(AGAIN, '1');
  if (await logout()) sessionStorage.removeItem(AGAIN);
}
/** 로그인 화면에 한 번 보일 안내가 있다 */
export const AGAIN = 'journal-again';

/** 드롭박스에 로그인했다. 1차 로그인한 화면이면 2차 로그인이다. @param fresh 이 기기를 새로 쓰려고 로그인했다 */
export const connect = (auth: Auth, fresh = false) => inTurn(async () => {
  if (state.safe.room) return climb(auth);
  if (state.safe.lite) return widen(auth);
  await setGuest(fresh);
  await link(auth);
});
async function link(auth: Auth) {
  if (!isNative && state.safe.guest) await shelter();
  await kvSet('auth', auth);
  await moveIn(auth.account);
  // 새로 연결한 계정에 옛 이름의 폴더가 있는지 다시 살핀다
  await kvSet('root', null);
  setBox(await boxFor(auth));
  await showSafe();
  set({ auth, sync: { status: 'busy', at: null, message: '' } });
  if (isNative) await nativeAuth(auth, await loadSafe());
  channel?.postMessage('safe');
  await syncNow();
}

export function disconnect() {
  return inTurn(async () => {
    clearTimeout(soon);
    await running;
    const old = dbx;
    setBox(null);
    await kvSet('auth', null);
    // 다른 창과 탭도 함께 끊는다. 두면 거기서 동기화를 이어 간다
    channel?.postMessage('safe');
    // 인터넷이 없어도 이 기기에서는 바로 끊는다
    const revoked = await Promise.race([
      old?.revoke().then(() => true, (e) => e instanceof AuthLostError) ?? true,
      new Promise<boolean>((r) => setTimeout(r, 8000, false))
    ]);
    // 다른 창에서 하던 동기화가 끝난 다음에 지운다. 뒤늦게 적으면 다음에 연결할 때 헷갈린다
    await alone(async () => {
      await forgetRemote();
      await saveSafe(null);
      setUnfinished(false);
      await clearDrive(true);
      await markFilesPending();
    });
    if (isNative) await nativeAuth(null, null);
    await Promise.all([reload(), loadWiki()]);
    await showSafe();
    set({ auth: null, sync: { status: 'off', at: null, message: '' } });
    channel?.postMessage('safe');
    toast(revoked ? '드롭박스 연결을 끊었습니다' : '이 기기에서 연결을 끊었습니다. 접근 권한까지 없애려면 드롭박스 홈페이지의 설정 > 연결된 앱에서 Journal용으로 만든 앱을 해제해 주세요');
  });
}
