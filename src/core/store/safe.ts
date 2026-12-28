/* 드롭박스에 두는 메모를 암호화하기 */
import { kvGet, kvSet, kvSetAll, clearWiki, clearDrive } from '../db';
import { Dropbox, DbxError, type Auth } from '../dropbox';
import { quietly } from '../errors';
import { loadSafe, saveSafe, parseVault, openWith, respare, type Safe, type Where, type VaultFile } from '../keys';
import { shelter } from '../lock';
import { readLogs } from '../log';
import { boxOf, loadNext, readLink, adopt, readMoved, prepare, moveAll, giveUp, type Step } from '../move';
import { readWhere, VAULT, SafeBox } from '../safe';
import { sealedLeft, undoing, comeBack, undoAll, keepSealed } from '../back';
import { isNative, nativeAuth } from '../native';
import { closeRoom } from '../room/bridge';
import { loadRooms, type Given } from '../room/info';
import { noSafe, set, state, type SafeState } from './state';
import { channel, loadWiki, reload } from './disk';
import { dbx, inTurn, running, setBox, setUnfinished, soon, syncNow } from './session';

/** 암호화했으면 감싸고 푸는 연결을, 아니면 그냥 연결을 만든다 */
export async function boxFor(auth: Auth): Promise<Dropbox> {
  const s = await loadSafe();
  if (!s) return new Dropbox(auth);
  const box = boxOf(auth, s);
  box.place.room = (await kvGet<Given>('room'))?.id;
  const change = async (x: Partial<Safe>) => {
    const now = await loadSafe();
    if (now) await saveSafe({ ...now, ...x });
  };
  box.onVault = async (text) => {
    await change({ vault: parseVault(text) });
  };
  box.onMoved = async (root) => {
    await change({ root, where: box.place.where });
    if (isNative) await nativeAuth(auth, await loadSafe());
  };
  return box;
}
export async function showSafe(p: Partial<SafeState> = {}) {
  const s = await loadSafe();
  set({ safe: { ...noSafe, room: (await kvGet<Given>('room')) ?? null, lent: await lentNow(s), on: !!s, lite: !!s?.lite, guest: !!(await kvGet('guest')), root: s?.root ?? '', next: !!(await loadNext()), left: await seesLeft(s), undo: await seesUndo(s), rest: await sealedLeft(), ...p } });
}
/** 열어 준 방. 시간이 지났으면 없는 것으로 본다 */
async function lentNow(s: Safe | null): Promise<SafeState['lent']> {
  const r = s && !s.lite ? (await loadRooms()).now : null;
  return r && r.until > Date.now() ? { until: r.until, folders: r.folders, files: r.files } : null;
}
/** 암호화를 끄다가 만 기기가 있는지 */
const seesUndo = async (s: Safe | null): Promise<SafeState['undo']> => (!s?.vault.undo || s.lite ? null : (await undoing(s)) ? 'mine' : 'other');
const seesLeft = async (s: Safe | null) => !!s && !s.lite && !!(await kvGet('plainLeft'));
/** 동기화하면서 원래 파일을 다 지웠는지 화면에 알린다 */
export async function showLeft() {
  const s = await loadSafe();
  const [left, undo, rest, lent] = [await seesLeft(s), await seesUndo(s), await sealedLeft(), await lentNow(s)];
  if (left !== state.safe.left || undo !== state.safe.undo || rest !== state.safe.rest || lent?.until !== state.safe.lent?.until) set({ safe: { ...state.safe, left, undo, rest, lent } });
}
/** 암호화를 끈 뒤 원래 자리로 동기화를 잇는다 */
export async function backHome(where: Where | null) {
  const auth = state.auth!;
  const locks = globalThis.navigator?.locks;
  const go = () => comeBack(new Dropbox(auth), where);
  await (locks ? locks.request('journal-sync', go) : go());
  setBox(await boxFor(auth));
  setUnfinished(true);
  if (isNative) await nativeAuth(auth, null);
  await reload();
  await showSafe({ step: state.safe.step });
  channel?.postMessage('safe');
}
/** 다른 탭에서 암호화했거나 연결을 바꿨다 */
export const resafe = () => inTurn(async () => {
  await running;
  const auth = await kvGet<Auth>('auth');
  setBox(auth ? await boxFor(auth) : null);
  set({ auth: auth ?? null });
  await showSafe();
  await Promise.all([reload(), loadWiki()]);
  void syncNow();
});
/** 동기화가 끝나기를 기다렸다가, 다른 탭의 동기화도 막고 한다 */
async function alone<T>(fn: () => Promise<T>): Promise<T> {
  const was = dbx;
  setBox(null);
  clearTimeout(soon);
  try {
    await running;
    const locks = globalThis.navigator?.locks;
    return await (locks ? (locks.request('journal-sync', fn) as Promise<T>) : fn());
  } finally {
    if (!dbx) setBox(was);
  }
}

export async function setGuest(guest: boolean) {
  await kvSet('guest', guest);
  set({ safe: { ...state.safe, guest } });
}

/** 종이에 적어 둔 복구 열쇠를 넣었다. @returns 틀리면 false */
export function openSafe(typed: string): Promise<boolean> {
  return inTurn(async () => {
    const { auth, safe: { need } } = state;
    if (!auth || !need) return state.safe.on;
    const bare = new Dropbox(auth);
    // 화면을 켜 둔 사이 다른 기기에서 암호화를 껐으면 열쇠가 필요 없다
    const now = await readWhere(bare);
    if (now?.state !== 'done') {
      await showSafe();
      await syncNow();
      return !state.safe.need;
    }
    const file = await bare.download(need.file).catch((e) => { if (e instanceof DbxError && e.status === 409) return bare.download(need.root + VAULT); throw e; });
    const vault = parseVault(await file.blob.text());
    const raw = await openWith(vault, typed);
    if (raw) await unlock(raw, vault);
    return !!raw;
  });
}
/** 드롭박스에는 이미 연결했고 열쇠가 없던 기기를 연다 */
export async function unlock(raw: string, vault: VaultFile) {
  const auth = state.auth!;
  const need = state.safe.need!;
  const safe: Safe = { raw, root: need.root, vault, where: need };
  const app = state.safe.guest ? await readLink(boxOf(auth, safe), vault.id) : null;
  if (app) return narrow(app, raw, vault);
  await alone(async () => adopt(safe, await readMoved(boxOf(auth, safe))));
  await setGuest(false);
  await started();
}
/** 드롭박스 전체를 보던 기기에 암호화한 메모만 남긴다 */
async function narrow(app: Auth, raw: string, vault: VaultFile) {
  const old = new Dropbox(state.auth!);
  if (!isNative) await shelter();
  // 연결과 열쇠의 자리는 한 쌍이라 함께 바꾼다
  await alone(() => kvSetAll({ auth: app, safe: { raw, root: '', vault, lite: true } satisfies Safe, cursor: null, home: true, plainLeft: false, wikiCursor: null, wikiFound: null, guest: false }));
  await Promise.all([clearWiki(), clearDrive(true)]);
  set({ auth: app });
  await loadWiki();
  await started();
  await old.revoke().catch(quietly('예전 연결 끊기'));
}
/** 암호화한 메모만 보던 기기에 클로드를 연결한다. full은 드롭박스 전체를 보는 연결이다. */
export async function widen(full: Auth) {
  const s = (await loadSafe())!;
  const box = new Dropbox(full);
  try {
    const where = await readWhere(box);
    if (where?.state === 'off' && where.id === s.vault.id) {
      // 다른 기기에서 암호화를 껐다. 이 기기에만 있는 글을 지키며 원래 자리로 돌아간다
      await alone(async () => { await kvSetAll({ auth: full, root: null }); await comeBack(box, where); });
      set({ auth: full });
      return await started();
    }
    if (where?.state !== 'done' || where.id !== s.vault.id) throw new Error('이 드롭박스에는 지금 쓰는 메모가 없습니다. 메모를 암호화해 둔 드롭박스 계정으로 로그인해 주세요');
    await alone(() => kvSetAll({ auth: full, safe: { raw: s.raw, root: where.root, vault: s.vault, where } satisfies Safe, cursor: null, home: true, root: null }));
  } catch (e) {
    void box.revoke().catch(() => {});
    throw e;
  }
  set({ auth: full });
  await started();
}
/** 클로드 연결을 끊고 암호화한 메모만 남긴다. @returns 건네받을 연결이 없으면 false. 드롭박스에서 허용하고(relink) 다시 부른다 */
export function leaveClaude(): Promise<boolean> {
  return inTurn(async () => {
    const { box, s } = await claude();
    await syncNow(true);
    if (state.sync.status !== 'idle') throw new Error(state.sync.message || '먼저 동기화를 마쳐야 합니다. 인터넷 연결을 확인해 주세요');
    const app = await readLink(box, s.vault.id);
    if (app) await narrow(app, s.raw, s.vault);
    return !!app;
  });
}
/** 클로드를 연결한 기기에서만 하는 일에 쓴다 */
export async function claude() {
  const s = await loadSafe();
  if (!(dbx instanceof SafeBox) || !s || s.lite) throw new Error('클로드를 연결하고 메모를 암호화한 기기에서만 할 수 있습니다');
  return { box: dbx, s };
}

/** 새 자리로 동기화를 시작한다 */
async function started() {
  const auth = state.auth!;
  setBox(await boxFor(auth));
  setUnfinished(true);
  if (isNative) await nativeAuth(auth, await loadSafe());
  await reload();
  await showSafe();
  channel?.postMessage('safe');
  await syncNow();
}

/** 암호화를 준비한다. 아직 아무것도 옮기지 않는다. app은 앱 폴더만 보는 연결이다. */
export function prepareSafe(app: Auth, spare: string) {
  return inTurn(async () => {
    if (!state.auth) throw new Error('드롭박스에 연결되어 있어야 합니다');
    // 전에 암호화했다가 끈 폴더를 다 비운 다음에 새로 만든다
    if (await sealedLeft()) await syncNow(true);
    if (await sealedLeft()) await syncNow(true);
    if (await sealedLeft()) throw new Error('전에 쓰던 암호화한 폴더를 아직 비우지 못했습니다. 동기화를 마친 다음 다시 해 주세요');
    await prepare(new Dropbox(state.auth), app, spare);
    await showSafe();
  });
}
/** 모두 암호화해 옮기고 원래 파일을 지운다. 도중에 끊기면 다시 불러 이어서 한다. */
export function startSafe(on?: (s: Step) => void) {
  return inTurn(async () => {
    const { auth } = state;
    const next = await loadNext();
    if (!auth || !next) throw new Error('먼저 복구 열쇠를 만들어 주세요');
    const step = (s: Step) => { on?.(s); set({ safe: { ...state.safe, step: s } }); };
    step({ what: '이 기기의 글을 모두 올리는 중', done: 0, all: 0 });
    await syncNow(true);
    if (state.sync.status !== 'idle') { await showSafe(); throw new Error(state.sync.message || '먼저 동기화를 마쳐야 합니다. 인터넷 연결을 확인해 주세요'); }
    try {
      await alone(async () => {
        const { safe, map } = await moveAll(new Dropbox(auth), next, step);
        await adopt(safe, map);
      });
    } catch (e) {
      await showSafe();
      throw e;
    }
    step({ what: '원래 파일을 지우는 중', done: 1, all: 1 });
    await started();
  });
}
/** 옮기기를 그만둔다. 원래 파일은 그대로다. */
export function stopSafe() {
  return inTurn(async () => {
    if (state.auth) await giveUp(new Dropbox(state.auth));
    await showSafe();
  });
}
/** 암호화를 끄고 원래 자리로 되돌린다. 도중에 끊기면 다시 불러 이어서 한다. */
export function startUndo(on?: (s: Step) => void) {
  return inTurn(async () => {
    const step = (s: Step) => { on?.(s); set({ safe: { ...state.safe, step: s } }); };
    try {
      const { box: sealed } = await claude();
      step({ what: '이 기기의 글을 모두 올리는 중', done: 0, all: 0 });
      // 고른 폴더만 연 화면에서 고친 것을 마저 가져온 다음 닫는다
      if ((await loadRooms()).now) await closeRoom(sealed);
      await syncNow(true);
      // 그 사이 다른 기기에서 껐다
      if (!(await loadSafe())) return;
      if (state.sync.status !== 'idle') throw new Error(state.sync.message || '먼저 동기화를 마쳐야 합니다. 인터넷 연결을 확인해 주세요');
      if (await kvGet('plainLeft')) throw new Error('암호화하기 전의 원래 파일을 아직 다 지우지 못했습니다. 동기화를 한 번 더 누른 다음 다시 해 주세요');
      const { box } = await claude();
      await alone(() => undoAll(box, step));
      step({ what: '암호화한 폴더를 비우는 중', done: 1, all: 1 });
      await backHome(null);
      await syncNow(true);
      // 비운 다음 그 사이 올라온 것이 없는지 한 번 더 본다
      await syncNow(true);
    } finally {
      await showSafe();
    }
  });
}
/** 끄다가 그만둔다. 전처럼 암호화한 채로 쓴다. */
export function stopUndo() {
  return inTurn(async () => {
    const { box } = await claude();
    await alone(() => keepSealed(box));
    await showSafe();
    await syncNow(true);
  });
}
/** 복구 열쇠를 새로 만든다 */
export function renewSafe(spare: string) {
  return inTurn(async () => {
    const { box, s } = await claude();
    const { text, rev } = await box.readVault();
    await box.writeVault(JSON.stringify(await respare(parseVault(text), s.raw, spare)), rev);
  });
}
/** 암호화하기 전에, 이 계정의 Journal을 쓰는 기기와 그 버전을 본다 */
export const safeDevices = () => readLogs(dbx);
