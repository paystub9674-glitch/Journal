import { kvGet, kvSet, kvUpdate } from '../db';
import { DbxError, type Auth, type Entry, type Pass } from '../dropbox';
import { loadSafe, parseVault, type VaultFile } from '../keys';
import { SafeBox, VAULT } from '../safe';
import { fixPass, fixRooms, readJson } from '../shape';
import { ROOT } from '../sync/paths';
import { fromB64 } from '../vault';

/*
 * 고른 폴더만 열기. 남이 관리하는 PC에는 메모를 푸는 열쇠를 건네지 않는다.
 * 고른 폴더의 메모만 다른 열쇠로 한 번 더 감싸 암호화한 폴더 안에 따로 두고(방), PC에는 그 방의 열쇠와 몇 시간짜리 연결만 건넨다.
 *
 *   /Journal/room.json           지금 쓰는 방과 그 열쇠. 원래 열쇠로 감싸므로 PC는 읽을 수 없다
 *   /Journal/rooms/{방}/…        방 하나. 안쪽은 암호화한 폴더와 같은 모양이고 방의 열쇠로 감싼다
 *     vault.json  notes/…  files/…  meta.json(고른 폴더만)  pass.json(이어 쓸 연결. 없으면 닫은 방이다)
 *
 * 원래 메모와 방의 메모를 맞추는 일(bridge.ts)은 원래 열쇠가 있고 드롭박스 전체를 보는 기기가 동기화할 때마다 한다.
 */
export const ROOM = `${ROOT}/room.json`;
export const ROOMS = `${ROOT}/rooms/`;
export const PASS = `${ROOT}/pass.json`;
/** QR을 한 번 찍으면 쓸 수 있는 시간 */
export const HOURS = 8;
/** 다시 쓰지 않은 방을 치우기까지 */
export const KEEP = 7 * 86_400_000;

export interface Room {
  id: string;
  /** 방의 열쇠 */
  raw: string;
  vault: VaultFile;
  /** 고른 폴더. 그 안의 폴더까지 연다 */
  folders: string[];
  /** 사진과 파일도 건넬지 */
  files: boolean;
  at: number;
  /** 이때까지 쓸 수 있다. QR을 다시 찍어야 늘어난다 */
  until: number;
  /** 앞서 쓰던 방들. 거기서 고치고 올리지 못한 글을 이 방으로 들고 온다 */
  was?: string[];
}
export interface Rooms {
  v: 1;
  now: Room | null;
  /** 닫은 방. 거기서 고친 것을 마저 가져온 다음 지우고, 늦게 올라온 것을 풀 수 있게 하루는 적어 둔다 */
  old: Room[];
}
/** 이 기기가 본 room.json */
interface Seen { rooms: Rooms; rev: string | null }
const none = (): Rooms => ({ v: 1, now: null, old: [] });

export const loadRooms = async (): Promise<Rooms> => (await kvGet<Seen>('rooms'))?.rooms ?? none();
const readRooms = async (box: SafeBox): Promise<Seen> => {
  try {
    const d = await box.download(ROOM);
    return { rooms: readJson(await d.blob.text(), fixRooms) ?? none(), rev: d.rev };
  } catch (e) {
    if (e instanceof DbxError && e.notFound) return { rooms: none(), rev: null };
    throw e;
  }
};
/** 목록에서 방의 소식을 본다. 바뀐 것이 있으면 다리가 살펴보게 적어 둔다. @param whole 전체 목록을 받았다 */
export async function seeRooms(box: SafeBox, latest: Map<string, Entry>, whole: boolean): Promise<void> {
  const had = await kvGet<Seen>('rooms');
  const e = latest.get(ROOM);
  // 이 기능이 생기기 전의 목록에 지나갔을 수 있다
  if (!had || (e ? e['.tag'] !== 'file' || e.rev !== had.rev : whole && had.rev)) await kvSet('rooms', await readRooms(box));
  if ([...latest.keys()].some((p) => p.startsWith(ROOMS))) await kvSet('roomNews', true);
}
/** 방의 목록을 고친다. 다른 기기가 먼저 고쳤으면 그 위에 다시 한다 */
export async function editRooms(box: SafeBox, fn: (r: Rooms) => Rooms): Promise<Rooms> {
  for (let i = 0; ; i++) {
    const { rooms, rev } = await readRooms(box);
    const next = fn(rooms);
    try {
      const at = await box.upload(ROOM, JSON.stringify(next), rev ? { '.tag': 'update', update: rev } : 'add', !!rev);
      await kvSet('rooms', { rooms: next, rev: at } satisfies Seen);
      return next;
    } catch (e) {
      if (i > 4 || !(e instanceof DbxError && e.conflict)) throw e;
    }
  }
}

/** 방에 있는 메모를 다음에 다리를 놓을 때 다시 가져오게 한다 */
export async function takeAgain(room: string, id: string): Promise<void> {
  await kvUpdate<Record<string, string[]>>('roomAgain', {}, (l) => ({ ...l, [room]: [...new Set([...(l[room] ?? []), id])] }));
  await kvSet('roomNews', true);
}

const boxes = new WeakMap<SafeBox, SafeBox>();
const rootOf = (r: Room, box: SafeBox) => `${box.place.where?.root ?? box.place.root}/rooms/${r.id}`;
/**
 * 원래 열쇠가 있는 기기가 방 안을 보는 연결. 동기화할 때마다 드롭박스에 새로 이어지지 않게 하나를 계속 쓴다
 * @param loose 이미 지운 방을 다시 살펴본다
 */
export function roomBox(box: SafeBox, r: Room, loose = false): SafeBox {
  const [root, had] = [rootOf(r, box), boxes.get(box)];
  if (had?.place.root === root && !!had.place.loose === loose) return had;
  const far = new SafeBox(box.auth, fromB64(r.raw), { root, only: true, id: r.vault.id, vault: JSON.stringify(r.vault), room: r.id, loose });
  boxes.set(box, far);
  return far;
}

/* ---------- 방을 연 PC ---------- */
/** 건네받은 것 */
export interface Given {
  id: string;
  /** 방의 열쇠 파일에 적힌 이름표 */
  vault: string;
  until: number;
  folders: string[];
  files: boolean;
}
/** 방 하나만 보는 연결. 드롭박스가 앱 폴더를 맨 위로 보여 준다 */
export async function openRoom(auth: Auth, raw: string, g: Given): Promise<SafeBox> {
  const box = new SafeBox(auth, fromB64(raw), { root: `/rooms/${g.id}`, only: true, id: g.vault, vault: '', room: g.id });
  box.place.vault = JSON.stringify(parseVault((await box.readVault()).text));
  return box;
}
export const isRoom = (box: unknown): box is SafeBox => box instanceof SafeBox && !!box.place.room;

export interface Lent extends Pass { at: number }
export const readPass = async (far: SafeBox): Promise<Lent | null> => {
  try {
    return readJson(await (await far.download(PASS)).blob.text(), fixPass);
  } catch (e) {
    if (e instanceof DbxError && e.notFound) return null;
    throw e;
  }
};
/** 원래 열쇠. 다리만 쓴다 */
export const rootKey = async () => fromB64((await loadSafe())!.raw);
export const vaultAt = (r: Room, box: SafeBox) => rootOf(r, box) + VAULT;
