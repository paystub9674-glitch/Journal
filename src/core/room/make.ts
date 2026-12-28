/* 고른 폴더로 방을 만들어 QR을 띄운 PC에 건넨다 */
import { DbxError, type Auth } from '../dropbox';
import { makeVault, newSpare } from '../keys';
import type { Part } from '../pair';
import type { SafeBox } from '../safe';
import { loadMeta } from '../sync/meta';
import { META } from '../sync/paths';
import { insideOf, roomMeta } from './bridge';
import { HOURS, editRooms, loadRooms, roomBox, vaultAt, type Room } from './info';
import { lend, writePass } from './pass';

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, '0')).join('');

/**
 * 방을 연다. 지난번과 같은 폴더면 쓰던 방을 이어 써서 바뀐 것만 올린다. 다른 폴더면 열쇠부터 새로 만들고, 쓰던 방은 닫는다.
 * 메모를 올리는 일은 건넨 다음에 다리(bridge.ts)가 한다. QR이 곧 끝나기 때문이다.
 * @param app 암호화한 폴더만 보는 드롭박스 연결. 이것은 건네지 않고 짧은 연결만 새로 받아 건넨다
 */
export async function makeRoom(box: SafeBox, app: Auth, folders: string[], files: boolean): Promise<Part> {
  const pass = await lend(app);
  const until = Date.now() + HOURS * 3_600_000;
  const { now: had, old } = await loadRooms();
  // 드롭박스에서 방을 직접 지웠으면 새로 만든다
  const there = !!had && had.files === files && same(had.folders, folders) && (await box.bare.meta(vaultAt(had, box)).then(() => true, (e) => { if (e instanceof DbxError && e.notFound) return false; throw e; }));
  let room: Room;
  if (there) room = { ...had, until };
  else {
    const { vault, raw } = await makeVault(newSpare());
    room = { id: newId(), raw, vault, folders, files, at: Date.now(), until, was: [...new Set([...(had?.was ?? []), ...old.map((r) => r.id), ...(had ? [had.id] : [])])].slice(-12) };
    await box.bare.put(vaultAt(room, box), JSON.stringify(vault), { mode: 'add' });
  }
  const far = roomBox(box, room);
  const { meta } = await loadMeta();
  await Promise.all([writePass(far, room.id, pass), there ? null : far.put(META, JSON.stringify(roomMeta(meta, insideOf(meta.folders, folders), new Set())), { mode: 'overwrite' })]);
  await editRooms(box, (r) => ({ v: 1, now: room, old: r.now && r.now.id !== room.id ? [...r.old, r.now] : r.old }));
  return { v: 1, raw: room.raw, room: { id: room.id, vault: room.vault.id, until, folders, files }, app: { appKey: app.appKey, refreshToken: '', account: '', pass: { token: pass.token, until: pass.until } } };
}
