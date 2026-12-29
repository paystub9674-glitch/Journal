/* 상주 기기로 정하기와, 다른 기기에서 그 기기가 잘 돌고 있는지 살피기. 맡은 일은 src/resident가 한다 */
import { file as fileAlert } from '../alerts';
import { kvGet, kvSet } from '../db';
import { DbxError } from '../dropbox';
import { deviceId } from '../hand';
import { isNative, Resident } from '../native';
import { BEACON, clock, editOwn, readBeacon, SILENT, SOURCE, untold, type Beacon, type Trouble } from '../resident';
import { announce, reload } from './disk';
import { dbx, online, syncSoon } from './session';
import { state } from './state';

const DAY = 86_400_000;

/** 문제를 Inbox의 고정한 메모에 적는다. 같은 문제는 메모 하나에 모은다 */
export async function raise(list: Trouble[], now = Date.now()): Promise<void> {
  if (!list.length) return;
  const folders = new Set(state.meta.folders.filter((f) => !f.deleted).map((f) => f.id));
  for (const t of list) await fileAlert({ id: `${t.key}:${now}`, source: SOURCE, title: t.title, plain: t.plain, body: t.detail.join('\n'), at: now, fold: true }, folders);
  await reload();
  announce();
  syncSoon();
}
/** 요즘 알리지 않은 것만 적는다 */
export async function raiseNew(list: Trouble[], now = Date.now()): Promise<number> {
  let fresh: Trouble[] = [];
  await editOwn((o) => {
    fresh = untold(list, o.told, now);
    return fresh.length ? { ...o, told: { ...o.told, ...Object.fromEntries(fresh.map((t) => [t.key, now])) } } : o;
  });
  await raise(fresh, now);
  return fresh.length;
}

/** 이 기기를 상주 기기로 정하거나 그만둔다 */
export async function setResident(on: boolean): Promise<void> {
  if (on) await editOwn((o) => ({ ...o, since: Date.now(), other: undefined, sent: undefined, mark: undefined, fails: undefined, why: undefined }));
  await Resident.set({ on });
  if (!on) await takeDown().catch(() => {});
}
/** 이 기기가 올린 소식을 치운다. 인터넷이 없어 치우지 못했으면 followResident가 나중에 치운다 */
async function takeDown() {
  if (!dbx) return;
  const got = await readBeacon(dbx);
  if (got?.beacon.device === (await deviceId())) await dbx.remove(BEACON);
}
/** 상주 기기를 더 쓰지 않는다. 고장 났거나 초기화한 기기를 다른 기기에서 뺄 때 쓴다 */
export const forgetResident = () => online().remove(BEACON);
export const residentNow = async (): Promise<Beacon | null> => (dbx ? ((await readBeacon(dbx))?.beacon ?? null) : null);

/** 하루에 한 번, 상주 기기가 소식을 올리고 있는지 본다. 끊겼으면 먼저 본 기기 하나만 메모를 남긴다. */
export async function followResident(now = Date.now()): Promise<void> {
  if (!dbx || state.safe.room || state.sync.status !== 'idle') return;
  const last = (await kvGet<number>('residentSeen')) ?? 0;
  if (now - last < DAY && last <= now) return;
  const got = await readBeacon(dbx);
  await kvSet('residentSeen', now);
  if (!got) return;
  const { beacon, rev } = got;
  if (beacon.device === (await deviceId())) {
    if (isNative && !(await Resident.state()).on) await dbx.remove(BEACON);
    return;
  }
  if (now - beacon.at < SILENT || beacon.told) return;
  try {
    await dbx.upload(BEACON, JSON.stringify({ ...beacon, told: now } satisfies Beacon), { '.tag': 'update', update: rev }, true);
  } catch (e) {
    // 다른 기기가 먼저 적었거나 상주 기기가 방금 돌아왔다
    if (e instanceof DbxError && e.conflict) return;
    throw e;
  }
  await raise([{
    key: 'silent', title: '상주 기기에서 소식이 없습니다',
    plain: `상주 기기 ${beacon.name}에서 ${clock(beacon.at)} 뒤로 소식이 없습니다. 기기가 꺼졌는지, Wi-Fi와 충전기가 연결되어 있는지 확인하고 Journal을 한 번 열어 주세요. 이제 쓰지 않는 기기이면 Setting > 상주 기기에서 뺄 수 있습니다.`,
    detail: ['아래는 Claude에게 그대로 전달하면 되는 내용입니다.', '문제: silent', `살핀 때: ${clock(now)}`, `상주 기기의 버전: Journal ${beacon.app}`, `마지막 소식: ${clock(beacon.at)}`, `마지막 동기화: ${clock(beacon.synced)}`,
      `마지막 백업: ${clock(beacon.backup?.at)}, 이어서 실패한 수 ${beacon.fails ?? 0}`, '볼 곳: android/app/src/main/java/app/journal/personal/Resident.java, ResidentService.java, src/resident/main.ts']
  }], now);
}
