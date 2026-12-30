/*
 * 상주 기기의 화면 없는 페이지(ResidentPage.java). 앱 화면과 같은 저장소를 보고, 앱을 닫아 둔 동안 맡은 일을 한다.
 * 언제 일할지는 ResidentService.java가 정해 residentTick을 부르고, 한 차례를 마치면 Resident.done으로 알린다.
 * 앱 화면이 보이는 동안의 동기화와 웹페이지 받기는 앱 화면이 하므로 쉬고, 백업과 감시만 한다.
 */
import { followErrors, quietly, report } from '../core/errors';
import { deviceId } from '../core/hand';
import { deviceName } from '../core/log';
import { isResident, Resident } from '../core/native';
import { BEACON, BEAT, backupDue, editOwn, readBeacon, readOwn, type Beacon, type Own } from '../core/resident';
import { loadSafe } from '../core/keys';
import { setLine } from '../core/line';
import { onMoved } from '../core/net';
import { getState, init, keepUp, online, setSyncedHandler, syncNow, resting } from '../core/store';
import { holdSync } from '../core/store/session';
import { takeNativeFaults } from '../core/store/phone';
import { capturing, webSoon } from '../web/capture';
import { holdGrab } from '../web/grab';
import { backup } from './backup';
import { watch } from './watch';

interface Tick {
  wifi: boolean;
  plugged: boolean;
  /** 기기의 빈 공간 */
  free?: number;
  /** 앱 화면이 보이는 중 */
  shown: boolean;
  /** 화면에서 '지금 하기'를 눌렀다 */
  ask: 'backup' | 'watch' | '';
}
const HOUR = 3_600_000;
/** 웹페이지를 받는 동안 이만큼까지 기다린다. 남은 것은 다음 차례에 이어서 한다 */
const GRAB = 3 * 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (t: number) => `${new Date(t).getMonth() + 1}월 ${new Date(t).getDate()}일`;

let now: Tick = { wifi: false, plugged: false, shown: true, ask: '' };
const asks = new Set<Tick['ask']>();
let stop = new AbortController();
let turning = false;

/** 다른 기기를 상주 기기로 정했으면 그만둔다 */
async function replaced(own: Own, me: string): Promise<boolean> {
  const got = await readBeacon(online());
  if (!got || got.beacon.device === me || got.beacon.since <= own.since) return false;
  await editOwn((o) => ({ ...o, other: got.beacon.name }));
  await Resident.quit();
  return true;
}
/** 잘 돌고 있다고 다른 기기에 알린다. 백업의 결과가 바뀌면 바로 알린다. @returns 다른 기기가 맡아 그만두었으면 false */
async function beat(me: string): Promise<boolean> {
  const own = await readOwn();
  const mark = [own.since, own.days, own.backup?.at, own.fails, await deviceName(), __APP__].join();
  if (own.mark === mark && Date.now() - (own.sent ?? 0) < BEAT && (own.sent ?? 0) <= Date.now()) return true;
  if (await replaced(own, me)) return false;
  const b: Beacon = { v: 1, device: me, name: await deviceName(), app: __APP__, since: own.since, at: Date.now(), days: own.days, ...(own.synced && { synced: own.synced }), ...(own.backup && { backup: own.backup }), ...(own.fails && { fails: own.fails }) };
  await online().upload(BEACON, JSON.stringify(b), 'overwrite');
  await editOwn((o) => ({ ...o, sent: b.at, mark }));
  return true;
}

/** 한 차례 일한다. @returns 알림에 보일 말 */
async function turn(): Promise<string> {
  const ask = new Set(asks);
  asks.clear();
  if (!now.wifi) return '';
  const me = await deviceId();
  if (!getState().auth) return '드롭박스에 연결하면 일을 시작합니다';
  if (!now.shown) {
    await syncNow();
    const { sync, safe } = getState();
    if (sync.status === 'idle') await editOwn((o) => ({ ...o, synced: Date.now() }));
    if (sync.status === 'idle' && !now.shown) {
      webSoon(0);
      await sleep(50);
      for (const from = Date.now(); capturing() && Date.now() - from < GRAB; ) {
        await sleep(1000);
        void Resident.alive();
      }
      // 앱을 닫아 둔 동안 첨부를 받아 둔다. 많으면 다음 차례에 이어서 한다
      if (!resting()) {
        const going = keepUp();
        for (const from = Date.now(); Date.now() - from < GRAB && !now.shown && now.wifi; ) {
          if (await Promise.race([going.then(() => true), sleep(1000).then(() => false)])) break;
          void Resident.alive();
        }
      }
    }
    if (sync.status === 'lost' || safe.need) {
      if (Date.now() - ((await readOwn()).watched ?? 0) > HOUR) await watch();
      return sync.status === 'lost' ? '드롭박스에 다시 연결해 주세요. 눌러서 Journal을 열면 됩니다' : '복구 열쇠를 넣어 주세요. 눌러서 Journal을 열면 됩니다';
    }
  }
  const linked = getState().sync.status === 'idle' || now.shown;
  let own = await readOwn();
  if (linked && Date.now() - (own.sent ?? 0) > HOUR && (await replaced(own, me))) return '';

  if (linked && now.wifi && (ask.has('backup') || backupDue(own, Date.now())) && (await loadSafe())) {
    const { path, ok } = await Resident.folder();
    if (path && ok) await backup(stop.signal);
  }
  if (now.wifi && (ask.has('watch') || Date.now() - (own.watched ?? 0) > HOUR || (own.watched ?? 0) > Date.now())) {
    await takeNativeFaults().catch(quietly('화면 뒤의 오류 가져오기'));
    await watch(ask.has('watch'));
    if (!now.shown) await syncNow();
  }
  if (linked && now.wifi && !(await beat(me))) return '';
  own = await readOwn();
  return own.fails ? '백업하지 못해 다시 해 보고 있습니다' : own.backup ? `동기화와 이상 감시를 하고 있습니다. 마지막 백업 ${day(own.backup.at)}` : '동기화와 이상 감시를 하고 있습니다';
}

async function go() {
  turning = true;
  let said = '';
  try {
    do said = await turn();
    while (asks.size && now.wifi);
  } catch (e) {
    // 인터넷이 끊긴 것은 적지 않는다. 다음 차례에 다시 한다
    report(e, '상주 기기');
  }
  turning = false;
  await Resident.done({ said });
}

declare global {
  interface Window { residentTick?: (t: Tick) => void }
}
/** 동기화가 나아가는 동안 멈추지 않았다고 알린다. 다른 화면이 끝나기를 기다리기만 할 때는 알리지 않아, 오래 막히면 서비스가 풀어 준다 */
let told = 0;
const alive = () => {
  if (Date.now() - told < 10_000 && Date.now() >= told) return;
  told = Date.now();
  void Resident.alive();
};

async function start() {
  holdSync(true);
  holdGrab(true);
  setLine({ net: 'none' });
  followErrors();
  onMoved(alive);
  setSyncedHandler(() => webSoon());
  if (!(await init())) return;
  window.residentTick = (t) => {
    now = t;
    setLine({ net: t.wifi && !t.shown ? 'wifi' : 'none', plugged: t.plugged, free: t.free ?? null });
    if (t.ask) asks.add(t.ask);
    holdSync(!t.wifi || t.shown);
    holdGrab(!t.wifi || t.shown);
    if (t.wifi && stop.signal.aborted) stop = new AbortController();
    if (!t.wifi) stop.abort();
    if (!turning) void go();
  };
  await Resident.ready();
}
// 브라우저에서 이 주소를 열었으면 Journal로 보낸다
if (isResident) void start();
else location.replace('./');
