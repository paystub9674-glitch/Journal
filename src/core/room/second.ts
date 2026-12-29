/*
 * 1차 로그인한 화면에서 드롭박스에 로그인하면(2차 로그인) 복구 열쇠를 적지 않고 원래 열쇠를 얻는다.
 * 원래 열쇠를 방의 열쇠로 감싸, 1차 로그인에 건넨 연결로는 볼 수 없는 자리(암호화한 폴더 밖)에 둔다.
 * 1차 로그인만 한 화면은 파일을 읽을 수 없고, 드롭박스에만 로그인한 기기는 방의 열쇠가 없어 풀 수 없다. 둘이 함께 있어야 열린다.
 */
import { DbxError, type Dropbox } from '../dropbox';
import { fixSecond, readJson } from '../shape';
import { ROOT } from '../sync/paths';
import { fromB64, toB64 } from '../vault';
import type { Room } from './info';

/** 새 버전을 두는 폴더에 함께 둔다. 8.7까지의 앱은 다른 자리에 있는 파일을 암호화하기 전의 메모로 보고 옮긴다 */
export const SECOND = `${ROOT}/app/second.json`;
const enc = new TextEncoder();

async function wrapKey(raw: Uint8Array<ArrayBuffer>, room: string): Promise<CryptoKey> {
  const k = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode(room), info: enc.encode('journal second 1') }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const told = (room: string, until: number) => enc.encode(`${room}\n${until}`);

async function read(dbx: Dropbox) {
  try {
    const d = await dbx.download(SECOND);
    return { ...readJson(await d.blob.text(), fixSecond), rev: d.rev };
  } catch (e) {
    if (e instanceof DbxError && e.notFound) return null;
    throw e;
  }
}
/** QR을 허용할 때마다 새로 적는다. @param root 원래 열쇠 */
export async function putSecond(dbx: Dropbox, room: Room, root: Uint8Array<ArrayBuffer>): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: told(room.id, room.until) }, await wrapKey(fromB64(room.raw), room.id), root));
  await dbx.put(SECOND, JSON.stringify({ v: 1, room: room.id, until: room.until, key: toB64(new Uint8Array([...iv, ...ct])) }), { mode: 'overwrite' });
}
/** 1차 로그인한 화면이 드롭박스에 로그인한 다음 원래 열쇠를 꺼낸다. 없거나 풀 수 없으면 null이고, 그때는 복구 열쇠를 적는다 */
export async function openSecond(dbx: Dropbox, room: string, raw: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | null> {
  const s = await read(dbx);
  if (!s?.key || s.room !== room || Date.now() > s.until!) return null;
  const all = fromB64(s.key);
  const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12), additionalData: told(room, s.until!) }, await wrapKey(raw, room), all.slice(12)).catch(() => null);
  return out && out.byteLength === 32 ? new Uint8Array(out) : null;
}
/** 방을 닫거나 쓰는 시간이 끝나면 치운다. 그 사이 다른 방의 것으로 바뀌었으면 두고, 읽을 수 없으면 지운다 */
export async function dropSecond(dbx: Dropbox, room: string): Promise<void> {
  const s = await read(dbx);
  if (s && (!s.room || s.room === room)) await dbx.removeAt(SECOND, s.rev);
}
