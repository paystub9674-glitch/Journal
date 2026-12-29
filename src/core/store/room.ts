/* 1차 로그인한 화면이 하는 일. 열기, 2차 로그인으로 넘어가기, 닫기 */
import { allRecs, getFile, goDisk, goMemory, inMemory, kvSetAll, pendingFileIds, putFile, putRecs, wipe, type FileRec, type Rec } from '../db';
import { wipeQuick } from '../draft';
import { sameNote } from '../merge';
import { isBlank, noteFiles } from '../model';
import { DbxError, Dropbox, type Auth } from '../dropbox';
import { loadSafe, parseVault, type Safe, type VaultFile, type Where } from '../keys';
import { shelter } from '../lock';
import { boxOf } from '../move';
import { isNative, nativeAuth } from '../native';
import type { Part } from '../pair';
import { closeRoom } from '../room/bridge';
import { openRoom, readLook } from '../room/info';
import { wearLook } from '../room/look';
import { openSecond } from '../room/second';
import { withPast } from '../room/stamp';
import { readWhere, SealError, VAULT } from '../safe';
import { moveIn } from '../sync';
import { META } from '../sync/paths';
import { fromB64, toB64 } from '../vault';
import { reload, unsent } from './disk';
import { claude, showSafe } from './safe';
import { dbx, inTurn, running, setBox, setUnfinished, soon, syncNow } from './session';
import { set, state } from './state';

/**
 * 건네받은 방을 연다. 이 브라우저에는 아무것도 적지 않고 이 창의 메모리에만 둔다.
 * 이미 연 화면에서 QR을 다시 찍었으면 이어 쓴다. 그 사이 방이 새로 만들어졌으면 그 방으로 바꾸고, 올리지 못한 글은 들고 간다.
 */
export async function enterRoom(b: Part): Promise<void> {
  const was = state.safe.room;
  if (!was && (state.auth || state.notes.length)) throw new Error('이 기기에는 이미 저장된 메모가 있습니다. 먼저 로그아웃하거나 시크릿 창에서 열어 주세요');
  if (was?.id === b.room.id) {
    dbx?.renew(b.app.pass);
    await kvSetAll({ auth: b.app, room: b.room });
    set({ auth: b.app });
    await showSafe();
    return syncNow();
  }
  // 받은 연결이 되는지 먼저 본다. 이 뒤로는 되돌릴 수 없다
  const box = await openRoom(b.app, b.raw, b.room);
  const look = await readLook(box);
  const held = was ? await left(was.id) : null;
  setBox(null);
  clearTimeout(soon);
  await running;
  if (inMemory()) await wipe();
  else {
    await goMemory();
    wipeQuick();
  }
  // 전에 이 브라우저에 적어 둔 표시도 남기지 않는다
  for (const s of [localStorage, sessionStorage]) for (const k of Object.keys(s)) if (/^journal|^(goto|look|renewed)$/.test(k)) s.removeItem(k);
  await kvSetAll({ auth: b.app, account: '', root: null, room: b.room, safe: { raw: b.raw, root: box.place.root, vault: JSON.parse(box.place.vault) as VaultFile, lite: true } });
  if (held) {
    await Promise.all(held.files.map(putFile));
    await putRecs(held.recs);
  }
  const settings = await wearLook(state.settings, look);
  await kvSetAll({ settings });
  setBox(box);
  setUnfinished(true);
  // 화면이 처음 그려질 때부터 1차 로그인한 화면인 줄 알게 한다
  await showSafe();
  set({ settings });
  set({ auth: b.app, notes: [], sync: { status: 'busy', at: null, message: '' } });
  await reload();
  await syncNow();
}
/** 올리지 못한 글과 그 첨부. 같은 메모가 새 방에도 있으면 합쳐지고, 없으면 새 메모가 된다 */
async function left(was: string): Promise<{ recs: Rec[]; files: FileRec[] }> {
  const recs = (await allRecs()).filter((r) => r.dirty && !isBlank(r.note) && !(r.base && sameNote(r.base, r.note))).map((r): Rec => {
    const { room, born: _, ...n } = r.note;
    // 원래 메모에 이어 붙일 수 있게, 앞의 방에서 받은 표를 남긴다
    const note = withPast({ ...n, room: { ...room, of: room?.of ?? was } }, r.base);
    return { id: r.id, note, base: null, rev: null, dirty: true, ...(r.base && { was: r.base }) };
  });
  const ids = new Set([...(await pendingFileIds()), ...recs.flatMap((r) => noteFiles(r.note))]);
  const files = (await Promise.all([...ids].map(getFile))).filter((f) => !!f).map((f) => ({ ...f, uploaded: false }));
  return { recs, files };
}
/** 아직 드롭박스에 올리지 못한 메모의 수 */
export const unsentNow = async () => (await allRecs()).filter((r) => r.dirty).length + (await pendingFileIds()).length;

/** 원래 열쇠를 감싸 둔 파일을 받는다. 암호화한 폴더의 이름을 바꿨어도 고유 번호로 찾는다 */
export async function vaultFor(dbx: Dropbox, where: Where): Promise<VaultFile> {
  const file = await dbx.download(where.file).catch((e) => { if (e instanceof DbxError && e.status === 409) return dbx.download(where.root + VAULT); throw e; });
  return parseVault(await file.blob.text());
}
/**
 * 2차 로그인. 1차 로그인한 화면에서 드롭박스에 로그인하면 이 기기에 저장하고 모든 것을 쓰는 보통 화면으로 새로 연다.
 * 1차 로그인에 쓴 열쇠로 원래 열쇠를 꺼낼 수 없으면(room/second.ts) 새로 열린 화면이 복구 열쇠를 묻는다.
 */
export async function climb(auth: Auth): Promise<void> {
  const [full, room, mine] = [new Dropbox(auth), state.safe.room!, (await loadSafe())!];
  let safe: Safe | null = null;
  try {
    await syncNow(true);
    if (await unsentNow()) throw new Error('아직 올리지 못한 글이 있습니다. 인터넷 연결을 확인하고 다시 해 주세요');
    const where = await readWhere(full);
    if (where?.state !== 'done') throw new Error('이 드롭박스에는 지금 보는 메모가 없습니다. 같은 계정으로 로그인해 주세요');
    const raw = await openSecond(full, room.id, fromB64(mine.raw));
    if (raw) {
      safe = { raw: toB64(raw), root: where.root, vault: await vaultFor(full, where), where };
      // 열쇠가 맞는지 이 화면을 닫기 전에 본다
      await boxOf(auth, safe).download(META).catch((e) => { if (!(e instanceof SealError)) throw e; safe = null; });
    }
  } catch (e) {
    void full.revoke().catch(() => {});
    throw e;
  }
  const { settings } = state;
  setBox(null);
  clearTimeout(soon);
  await running;
  await goDisk();
  if (!isNative) await shelter();
  await kvSetAll({ auth, safe, settings, cursor: null, root: null, guest: !safe });
  await moveIn(auth.account);
  if (isNative) await nativeAuth(auth, safe);
  unsent.clear();
  location.reload();
}

/** 1차 로그인한 화면을 닫는다. 그 화면은 다음에 동기화할 때 끊기고, 거기서 고친 것을 마저 가져온 다음 드롭박스에서 지운다 */
export function shutRoom(): Promise<void> {
  return inTurn(async () => {
    await closeRoom((await claude()).box);
    await showSafe();
    await syncNow();
  });
}
