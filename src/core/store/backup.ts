/* 백업 만들기와 되살리기 */
import { kvDrop, kvGet, kvSet } from '../db';
import { pool } from '../dropbox';
import type { Progress, Made, Opened, Restored } from '../backup';
import { lastBackup } from '../model';
import { fixSettings } from '../shape';
import { ROOT } from '../sync';
import { isThin } from '../thin';
import { DEFAULTS, set, state } from './state';
import { announce, bring, loadFeeds, reload, writing } from './disk';
import { changeMeta } from './folders';
import { keeping } from './history';
import { settleAll } from './bells';
import { pushNativeSoon } from './phone';
import { key } from './vault';
import { dbx, syncNow } from './session';

/* ---------- 백업 ---------- */
const DAY = 86_400_000;
/** 지금까지 쓴 것을 모두 zip 하나에 담아 sink에 쓴다 */
export async function saveBackup(o: { password: string; sink: WritableStream<Uint8Array>; history: boolean; on: (p: Progress) => void; signal: AbortSignal }): Promise<Made> {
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
/** 백업을 마친 때를 모든 기기가 나눈다. 한 달이 넘으면 메뉴에 알린다(model.ts의 backupLate) */
export async function backedUp(at = Date.now()): Promise<void> {
  if (state.safe.room || lastBackup(state.meta) >= at || at > Date.now() + DAY) return;
  await changeMeta((m) => (lastBackup(m) >= at ? m : { ...m, backup: at }));
}
/** 9.2까지는 백업한 때를 기기마다 적었고, 상주 기기는 따로 적었다. 가장 최근 것을 모은다 */
export async function gatherBackups(): Promise<void> {
  const own = (await kvGet<{ backup?: { at?: unknown } } | null>('resident'))?.backup?.at;
  await backedUp(Math.max(state.settings.backupAt ?? 0, typeof own === 'number' ? own : 0));
  for (const k of ['resident', 'residentLive', 'residentSeen', 'filesHeld']) await kvDrop(k);
}
/** 9.2까지 있던 상주 기기가 드롭박스에 올려 둔 소식을 치운다. 기기마다 한 번만 한다 */
export async function sweepResident(): Promise<void> {
  if (!dbx || state.safe.room || state.sync.status !== 'idle' || (await kvGet('residentGone'))) return;
  await dbx.remove(`${ROOT}/resident.json`);
  await kvSet('residentGone', true);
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
