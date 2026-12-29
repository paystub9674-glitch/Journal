/* 1차 로그인에 쓸 방을 만들어 QR을 띄운 화면에 건넨다 */
import { DbxError, type Auth } from '../dropbox';
import { makeVault, newSpare } from '../keys';
import { allowed, insideOf } from '../model';
import type { Part } from '../pair';
import type { SafeBox } from '../safe';
import { loadMeta } from '../sync/meta';
import { META } from '../sync/paths';
import { roomMeta } from './bridge';
import { FRESH, HOURS, LOOK, editRooms, loadRooms, readLook, roomBox, rootKey, vaultAt, type Room } from './info';
import { lend, writePass } from './pass';
import { putSecond } from './second';

const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, '0')).join('');

/**
 * 방을 연다. 쓰던 방이 있으면 이어 써서 바뀐 것만 올린다. 오래되었으면 열쇠부터 새로 만들고, 쓰던 방은 닫는다.
 * 어느 폴더를 볼 수 있는지는 설정에서 허가한 것을 다리(bridge.ts)가 동기화할 때마다 본다.
 * 메모를 올리는 일도 건넨 다음에 다리가 한다. QR이 곧 끝나기 때문이다.
 * @param app 암호화한 폴더만 보는 드롭박스 연결. 이것은 건네지 않고 짧은 연결만 새로 받아 건넨다
 */
export async function makeRoom(box: SafeBox, app: Auth): Promise<Part> {
  const pass = await lend(app);
  const until = Date.now() + HOURS * 3_600_000;
  const { now: had, old, look: kept } = await loadRooms();
  // 드롭박스에서 방을 직접 지웠으면 새로 만든다
  const there = !!had && (await box.bare.meta(vaultAt(had, box)).then(() => true, (e) => { if (e instanceof DbxError && e.notFound) return false; throw e; }));
  const reuse = there && Date.now() - had.at < FRESH;
  const look = there ? await readLook(roomBox(box, had)) : (kept ?? null);
  let room: Room;
  if (reuse) room = { ...had, until };
  else {
    const { vault, raw } = await makeVault(newSpare());
    room = { id: newId(), raw, vault, at: Date.now(), until, was: [...new Set([...(had?.was ?? []), ...old.map((r) => r.id), ...(had ? [had.id] : [])])].slice(-12) };
    await box.bare.put(vaultAt(room, box), JSON.stringify(vault), { mode: 'add' });
  }
  const far = roomBox(box, room);
  const { meta } = await loadMeta();
  await Promise.all([
    writePass(far, room.id, pass),
    putSecond(box, room, await rootKey()),
    ...(reuse ? [] : [far.put(META, JSON.stringify(roomMeta(meta, insideOf(meta.folders, allowed(meta)), new Set())), { mode: 'overwrite' }), ...(look ? [far.put(LOOK, look, { mode: 'overwrite' })] : [])])
  ]);
  await editRooms(box, (r) => ({ v: 2, now: room, old: r.now && r.now.id !== room.id ? [...r.old, r.now] : r.old, ...(look && { look }) }));
  return { v: 2, raw: room.raw, room: { id: room.id, vault: room.vault.id, until }, app: { appKey: app.appKey, refreshToken: '', account: '', pass: { token: pass.token, until: pass.until } } };
}
