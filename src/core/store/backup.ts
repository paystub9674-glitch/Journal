/* 백업 만들기와 되살리기 */
import { kvGet } from '../db';
import { pool } from '../dropbox';
import type { Progress, Made, Opened, Restored } from '../backup';
import type { VaultFile } from '../keys';
import { fixSettings } from '../shape';
import { isThin } from '../thin';
import { DEFAULTS, set, state } from './state';
import { announce, bring, loadFeeds, reload, writing } from './disk';
import { keeping } from './history';
import { settleAll } from './bells';
import { pushNativeSoon } from './phone';
import { key } from './vault';
import { dbx, syncNow } from './session';

/* ---------- 백업 ---------- */
/** 지금까지 쓴 것을 모두 zip 하나에 담아 sink에 쓴다 */
export async function saveBackup(o: { password: string; vault?: VaultFile; sink: WritableStream<Uint8Array>; history: boolean; on: (p: Progress) => void; signal: AbortSignal }): Promise<Made> {
  await keeping;
  // 미리보기 그림은 없어도 다시 만들 수 있으므로, 받지 못해도 백업은 한다
  const thin = dbx ? state.notes.filter(isThin) : [];
  let done = 0;
  await pool(thin, 6, async (n) => {
    if (!o.signal.aborted) await bring(n.id).catch(() => {});
    o.on({ what: '미리보기', done: ++done, total: thin.length });
  });
  return (await import('../backup')).makeBackup({ ...o, dbx });
}
export async function applyBackup(b: Opened, on: (p: Progress) => void): Promise<Restored> {
  const { restoreBackup } = await import('../backup');
  const r = await writing(() => restoreBackup(b, key, on));
  set({ settings: fixSettings(await kvGet('settings'), DEFAULTS) });
  await Promise.all([reload(), loadFeeds()]);
  await settleAll();
  announce();
  pushNativeSoon();
  void syncNow();
  return r;
}
