/* 다른 기기에서 암호화하거나 껐는지 살피기 */
import { Dropbox, AuthLostError, type Entry } from '../dropbox';
import { deviceId } from '../hand';
import type { Where } from '../keys';
import { SafeBox, readWhere } from '../safe';

/** 다른 기기에서 암호화했다. 열쇠를 받기 전에는 받지도 올리지도 않는다 */
export class MovedError extends Error {
  constructor(readonly where: Where) {
    super('다른 기기에서 드롭박스의 메모를 암호화했습니다. 이 기기를 한 번 열어 주면 이어서 동기화합니다');
  }
}
/** 다른 기기가 암호화하는 중이다. 끝날 때까지 올리지 않고 기다린다 */
export class MovingError extends Error {}
/** 옮기다 꺼진 기기를 언제까지나 기다리지는 않는다 */
const PATIENCE = 30 * 60_000;
export async function checkMoved(dbx: Dropbox, sign: Entry | undefined): Promise<void> {
  if (dbx instanceof SafeBox) return checkUndo(dbx);
  if (sign?.['.tag'] !== 'file') return;
  const w = await readWhere(dbx);
  if (!w) return;
  if (w.state === 'done') throw new MovedError(w);
  if (w.state === 'off') return;
  if (w.by !== (await deviceId()) && Date.now() - w.at < PATIENCE) throw new MovingError('다른 기기에서 메모를 암호화하고 있습니다. 끝날 때까지 기다립니다');
}

/** 다른 기기가 암호화를 끄는 중이거나 껐는지 본다. 그러면 암호화한 폴더에서 없어진 메모를 지운 것으로 보지 않는다 */
async function checkUndo(dbx: SafeBox): Promise<void> {
  const u = dbx.undo;
  if (!u) return;
  await dbx.stillOn();
  if (u.done) throw new AuthLostError('다른 기기에서 암호화를 껐습니다. 드롭박스로 다시 로그인해 주세요. 이 기기의 메모는 그대로 있습니다');
  if (u.by !== (await deviceId()) && Date.now() - u.at < PATIENCE) throw new MovingError('다른 기기에서 암호화를 끄고 있습니다. 끝날 때까지 기다립니다');
}
