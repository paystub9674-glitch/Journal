/* 드롭박스에 잇기, 끊기, QR로 로그인하기 */
import { allRecs, kvSetAll, kvSet, clearDrive, markFilesPending } from '../db';
import { Dropbox, AuthLostError, type Auth } from '../dropbox';
import { loadSafe, saveSafe, type Safe } from '../keys';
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
import { enterRoom, unsentNow } from './room';
import { boxFor, claude, setGuest, showSafe, unlock, widen } from './safe';

/* ---------- QR로 로그인하기 ---------- */
/**
 * 로그인한 기기에서 건네받은 것으로 이 기기를 연다
 * @param password 이 브라우저를 열 때마다 물을 암호
 */
export function enter(b: Bundle, password?: string): Promise<void> {
  return inTurn(async () => {
    const { auth, safe } = state;
    if (b.room) {
      if (auth && safe.need) throw new Error('드롭박스에 이미 로그인한 화면입니다. 고른 폴더만 열려면 먼저 로그인을 취소하고 새 QR을 찍어 주세요');
      return enterRoom(b);
    }
    if (safe.room) throw new Error('고른 폴더만 연 화면입니다. 휴대폰에서도 ‘고른 폴더만’으로 허용해 주세요');
    const { raw, vault, app } = b;
    const other = new Error('QR을 찍은 휴대폰이 다른 드롭박스를 쓰고 있습니다. 같은 계정을 쓰는 휴대폰으로 찍어 주세요');
    if (auth && safe.need) {
      if (safe.need.id !== vault.id) throw other;
      return unlock(raw, vault);
    }
    if (!app || (auth && !safe.lite)) throw new Error('이미 로그인한 기기입니다');
    const now = await vaultIn(app);
    // 로그인이 풀렸던 기기다. 다른 드롭박스의 메모와 섞이면 안 된다
    const had = await loadSafe();
    if (now.id !== vault.id || (had && had.vault.id !== now.id)) throw other;
    if (!isNative) await shelter(password);
    await link(app, { raw, root: '', vault: now, lite: true });
  });
}
/** 이미 드롭박스에 연결한 기기가, 건네받을 것이 드롭박스에 와 있는지 본다 */
export const handedToMe = async (id: string) => {
  const { auth, safe } = state;
  return auth && safe.need ? takeHand(new Dropbox(auth), safe.need.root, id) : null;
};
/**
 * QR을 띄운 기기에 로그인에 필요한 것을 건넨다. 클로드를 연결한 휴대폰에서 지문을 확인한 다음에 부른다.
 * @param only 고른 폴더. 주면 그 폴더만 여는 열쇠와 몇 시간짜리 연결을 건넨다. 메모는 건넨 다음 동기화하면서 보낸다(room/bridge.ts)
 * @returns 건넬 연결이 없으면 null. 드롭박스에서 허용하고(relink) 다시 부른다
 */
export function letIn(ask: Ask, only?: { folders: string[]; files: boolean }): Promise<Bundle | null> {
  return inTurn(async () => {
    const { box, s } = await claude();
    const app = await readLink(box, s.vault.id);
    if (!app) return null;
    const b: Bundle = only ? await makeRoom(box, app, only.folders, only.files) : { v: 1, raw: s.raw, vault: s.vault, app };
    if (only) {
      await kvSet('roomPick', only);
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
/** 암호화한 메모만 연결한 기기를 모두 로그아웃시킨다. 거기 이미 받아 둔 것은 지우지 못한다. */
export function logoutAll() {
  return inTurn(async () => {
    const { box } = await claude();
    // 고른 폴더만 연 화면도 함께 닫는다. 거기서 고친 것은 다음에 동기화할 때 마저 가져온다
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

/** @param fresh 이 기기를 새로 쓰려고 로그인했다. 암호화한 드롭박스면 암호화한 메모만 연결한다 */
export const connect = (auth: Auth, fresh = false) => inTurn(async () => {
  if (state.safe.lite) return widen(auth);
  await setGuest(fresh);
  await link(auth);
});
async function link(auth: Auth, safe?: Safe) {
  await kvSetAll({ auth, ...(safe && { safe, cursor: null }) });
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
    // 인터넷이 없어도 이 기기에서는 바로 끊는다
    const revoked = await Promise.race([
      old?.revoke().then(() => true, (e) => e instanceof AuthLostError) ?? true,
      new Promise<boolean>((r) => setTimeout(r, 8000, false))
    ]);
    await forgetRemote();
    await saveSafe(null);
    setUnfinished(false);
    await clearDrive(true);
    await markFilesPending();
    if (isNative) await nativeAuth(null, null);
    await Promise.all([reload(), loadWiki()]);
    await showSafe();
    set({ auth: null, sync: { status: 'off', at: null, message: '' } });
    toast(revoked ? '드롭박스 연결을 끊었습니다' : '이 기기에서 연결을 끊었습니다. 접근 권한까지 없애려면 드롭박스 홈페이지의 설정 > 연결된 앱에서 Journal용으로 만든 앱을 해제해 주세요');
  });
}
