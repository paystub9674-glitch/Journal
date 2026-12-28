/* 방을 연 PC에 몇 시간짜리 드롭박스 연결을 이어 준다 */
import { kvGet, kvSet } from '../db';
import { Dropbox, type Auth } from '../dropbox';
import { readLink } from '../move';
import type { SafeBox } from '../safe';
import { PASS, readPass, type Lent, type Room } from './info';

/** 이만큼 지나면 새것으로 바꿔 둔다. 드롭박스의 짧은 연결은 네 시간쯤 간다 */
const EACH = 60 * 60_000;

/** 앱 폴더만 보는 짧은 연결을 새로 받는다 */
export async function lend(app: Auth): Promise<Lent> {
  return { ...(await new Dropbox(app).lend()), at: Date.now() };
}
export const writePass = async (far: SafeBox, id: string, p: Lent) => {
  await far.put(PASS, JSON.stringify(p), { mode: 'overwrite' });
  await kvSet(`pass:${id}`, { at: p.at, until: p.until });
};
/**
 * 방을 쓸 수 있는 동안 연결이 끊기지 않게 새것을 넣어 둔다. 끝나는 때를 넘겨 이어 주지는 않는다.
 * 안드로이드의 SyncWorker.java가 앱이 닫혀 있을 때 똑같이 한다.
 */
export async function keepPass(box: SafeBox, far: SafeBox, room: Room): Promise<void> {
  const key = `pass:${room.id}`;
  let known = await kvGet<Pick<Lent, 'at' | 'until'>>(key);
  if (!known) {
    const p = await readPass(far);
    if (p) await kvSet(key, (known = { at: p.at, until: p.until }));
  }
  const now = Date.now();
  if (now >= room.until || (known && (now - known.at < EACH || known.until >= room.until))) return;
  const app = await readLink(box, box.place.id);
  if (app) await writePass(far, room.id, await lend(app));
}
