/* 고른 폴더만 열기. 이미 로그인한 휴대폰이 열어 주는 일과, QR을 띄운 화면이 여는 일 */
import { allRecs, getFile, goMemory, inMemory, kvGet, kvSetAll, pendingFileIds, putFile, putRecs, wipe, type FileRec, type Rec } from '../db';
import { wipeQuick } from '../draft';
import { sameNote } from '../merge';
import { isBlank, noteFiles } from '../model';
import type { VaultFile } from '../keys';
import type { Part } from '../pair';
import { closeRoom } from '../room/bridge';
import { openRoom } from '../room/info';
import { withPast } from '../room/stamp';
import { reload } from './disk';
import { claude, showSafe } from './safe';
import { dbx, inTurn, running, setBox, setUnfinished, soon, syncNow } from './session';
import { set, state } from './state';

/**
 * 건네받은 방을 연다. 이 브라우저에는 아무것도 적지 않고 이 창의 메모리에만 둔다.
 * 이미 연 화면에서 QR을 다시 찍었으면 이어 쓴다. 다른 폴더를 골랐으면 그 폴더로 바꾸고, 올리지 못한 글은 들고 간다.
 */
export async function enterRoom(b: Part): Promise<void> {
  const was = state.safe.room;
  if (!was && (state.auth || state.notes.length)) throw new Error('이 브라우저에는 이미 Journal의 메모가 있습니다. 먼저 로그아웃하거나 시크릿 창에서 열어 주세요');
  if (was?.id === b.room.id) {
    dbx?.renew(b.app.pass);
    await kvSetAll({ auth: b.app, room: b.room });
    set({ auth: b.app });
    await showSafe();
    return syncNow();
  }
  // 받은 연결이 되는지 먼저 본다. 이 뒤로는 되돌릴 수 없다
  const box = await openRoom(b.app, b.raw, b.room);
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
  await kvSetAll({ auth: b.app, account: '', root: null, settings: state.settings, room: b.room, safe: { raw: b.raw, root: box.place.root, vault: JSON.parse(box.place.vault) as VaultFile, lite: true } });
  if (held) {
    await Promise.all(held.files.map(putFile));
    await putRecs(held.recs);
  }
  setBox(box);
  setUnfinished(true);
  // 화면이 처음 그려질 때부터 고른 폴더만 연 화면인 줄 알게 한다
  await showSafe();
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

/** 지난번에 열어 준 폴더. 다음에 QR을 찍을 때 미리 골라 둔다 */
export async function lastPick(): Promise<{ folders: string[]; files: boolean }> {
  const p = await kvGet<{ folders: string[]; files: boolean }>('roomPick');
  const live = new Set(state.meta.folders.filter((f) => !f.deleted).map((f) => f.id));
  return { folders: (p?.folders ?? []).filter((x) => live.has(x)), files: p?.files ?? true };
}

/** 열어 준 방을 닫는다. 그 화면은 다음에 동기화할 때 끊기고, 거기서 고친 것을 마저 가져온 다음 드롭박스에서 지운다 */
export function shutRoom(): Promise<void> {
  return inTurn(async () => {
    await closeRoom((await claude()).box);
    await showSafe();
    await syncNow();
  });
}
