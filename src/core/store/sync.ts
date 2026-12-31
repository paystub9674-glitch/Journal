/* 동기화 한 바퀴와 그 결과를 화면에 알리기 */
import { sendAlert } from '../alerts';
import { kvGet } from '../db';
import { Dropbox, AuthLostError, type Auth } from '../dropbox';
import { quietly, tell, report } from '../errors';
import { loadSafe } from '../keys';
import type { Note } from '../model';
import { setCarry } from '../room/bridge';
import { SafeBox, OffError, RoomLostError } from '../safe';
import { hitchOf, isOffline } from '../net';
import { isNative, nativeAuth } from '../native';
import { loadMeta, syncOnce, loadBad, loadHeld, answerHeld, MovedError, MovingError, type Follow } from '../sync';
import { set, shape, state, toast, type State } from './state';
import { announce, channel, findNote, loadFeeds, loadWiki, outdate, reload, revs, unsent, version } from './disk';
import { sweepVersions } from './history';
import { emptyOldTrash } from './notes';
import { settleAll } from './bells';
import { pushNativeSoon } from './phone';
import { dropUnused } from './files';
import { followAll } from './asked';
import { checkFinished, dbx, online, setUnfinished, soon, syncNow, takeFlush } from './session';
import { outgrow } from './enter';
import { backHome, resafe, setGuest, showLeft, showSafe } from './safe';

/** 내가 만든 프로그램이 보낸 알림을 메모에 적은 뒤에 부른다 */
let onAlerted: (notes: Note[]) => void = () => {};
export const setAlertHandler = (f: typeof onAlerted) => (onAlerted = f);
/** 프로그램이 보낸 것처럼 알림을 하나 보내 본다 */
export async function testAlert() {
  await sendAlert(online(), { source: '시험', title: '알림 시험', body: '이 메모가 Inbox 맨 위에 고정되어 보이면 잘 되는 것입니다.' });
  await syncNow();
}

/** 새로 받은 첨부에서 글자를 읽는 일 등, 동기화가 끝난 뒤 이어서 할 일 */
let onSynced: () => void = () => {};
export const setSyncedHandler = (f: () => void) => (onSynced = f);

let partial: ReturnType<typeof setTimeout> | undefined;
/** 메모가 많을수록 다시 읽는 데 오래 걸리므로 그만큼 뜸하게 한다 */
const reloadSoon = (first?: State['first']) =>
  void (partial ??= setTimeout(() => {
    void reload()
      // 다시 읽지 못해도 다음에 또 읽을 수 있게 자리를 비운다
      .finally(() => { partial = undefined; })
      .then(() => { if (first && state.first) set({ first }); })
      .catch(quietly('받은 메모 다시 읽기'));
  }, 400 + state.notes.length / 4));
/** 도중에 끊긴 뒤에도 하던 받기가 조금 더 이어질 수 있다 */
const busy = () => state.sync.status === 'busy';
/** 처음 연결했을 때 받는 대로 보여 준다 */
const firstLook: Follow = {
  packed: async (recs) => {
    const { meta } = await loadMeta();
    // 이보다 먼저 읽기 시작한 reload가 이 메모들을 지우지 않게 한다
    outdate();
    const have = new Set(state.notes.map((n) => n.id));
    for (const r of recs) revs.set(r.id, r.rev);
    const notes = [...state.notes, ...recs.filter((r) => !have.has(r.id)).map((r) => r.note)];
    set({ meta: shape(meta), notes, first: busy() ? { done: notes.length, all: 0 } : null });
  },
  read: () => reloadSoon(),
  some: (done, all) => {
    if (all < 30 || !busy()) return;
    if (!state.first) set({ first: { done, all } });
    reloadSoon({ done, all });
  },
  pulled: async (n) => {
    setUnfinished(false);
    if (!n && !state.first) return;
    clearTimeout(partial);
    partial = undefined;
    await Promise.all([reload(), loadFeeds()]);
    set({ first: null });
  }
};
setCarry((carry) => set({ carry }));
/** 휴대폰의 뒤쪽 동기화가 열쇠를 기다리고 있었으면 이제 기다리지 않아도 된다고 한 번 알린다 */
let freed: Dropbox | null = null;

/** 까닭 없이 없어진 메모를 남길지 지울지 답한다. 끊겨 있으면 다음에 동기화할 때 한다 */
export async function settleHeld(answer: 'keep' | 'drop') {
  await answerHeld(answer);
  set({ held: await loadHeld() });
  await syncNow();
}

/**
 * 잠깐 끊긴 것이면 다음 차례(25초)를 기다리지 않고 바로 다시 한다. 회사 네트워크는 쉬고 있던 연결을 말없이 끊는 일이 잦아,
 * 처음 한 번이 실패하고 다음은 된다. 저장하지 않는 1차 로그인한 화면은 될 때까지 10초마다 한다.
 */
const QUICK = [1000, 3000, 6000];
const ROOM_WAIT = 10_000;
let tries = 0;
let next: ReturnType<typeof setTimeout> | undefined;
function retry(client: Dropbox) {
  const wait = QUICK[tries++] ?? (state.safe.room ? ROOM_WAIT : 0);
  clearTimeout(next);
  if (wait) next = setTimeout(() => dbx === client && void syncNow(), wait);
}

export async function runSync() {
  const client = dbx;
  if (!client) return;
  clearTimeout(soon);
  clearTimeout(next);
  const began = Date.now();
  set({ sync: { ...state.sync, status: 'busy', message: '' } });
  const started = version;
  await checkFinished();
  try {
    // 탭을 여러 개 열어도 동기화는 한 번에 하나만 한다
    const locks = globalThis.navigator?.locks;
    const all = takeFlush();
    // 차례를 기다리는 사이 다른 창에서 연결을 끊었거나 바꿨으면 예전 연결로 하지 않는다
    const go = async () => ((await kvGet<Auth>('auth'))?.refreshToken === client.auth.refreshToken ? syncOnce(client, all, firstLook) : null);
    const got = await (locks ? locks.request('journal-sync', go) : go());
    if (!got) {
      set({ sync: { ...state.sync, status: 'idle', why: undefined, since: undefined } });
      return void resafe();
    }
    const { wiki, alerted, orders, mailed } = got;
    tries = 0;
    if (started === version) unsent.clear();
    await Promise.all([reload(), loadFeeds()]);
    if (mailed) toast(`메일의 PDF를 Inbox에 넣었습니다. 새 메모 ${mailed}개`);
    if (orders.length) await followAll(orders);
    announce();
    if (wiki) {
      await loadWiki();
      channel?.postMessage('wiki');
    }
    await settleAll();
    pushNativeSoon();
    await showLeft();
    set({ sync: { status: 'idle', at: Date.now(), message: '' }, bad: Object.values(await loadBad()), held: await loadHeld() });
    if (alerted.length) onAlerted(alerted.map(findNote).filter((n) => !!n));
    // 다른 기기에서 되살린 메모를 지우지 않도록 동기화가 끝난 뒤에만 비운다
    // 1차 로그인한 화면에서는 치울 일이 없다. 원래 메모가 있는 기기가 한다
    if (!state.safe.room) { await emptyOldTrash(); await sweepVersions(); }
    await dropUnused().catch(quietly('안 쓰는 파일 비우기'));
    // 암호화하지 않은 드롭박스다. 나중에 암호화하더라도 이 기기는 연결한 그대로 둔다
    if (state.safe.guest) await setGuest(false);
    // 열쇠를 기다리는 사이 다른 기기에서 암호화를 껐다
    if (state.safe.need) await showSafe();
    if (isNative && freed !== client && !(client instanceof SafeBox)) {
      freed = client;
      await nativeAuth(state.auth, null, true);
    }
    onSynced();
    if (state.safe.lite) void outgrow().catch(quietly('예전 방식의 로그인 끝내기'));
  } catch (x) {
    let e = x;
    if (x instanceof OffError && state.auth && dbx === client) {
      try {
        await backHome(x.where);
        return await runSync();
      } catch (y) {
        e = y;
      }
    }
    clearTimeout(partial);
    partial = undefined;
    const status = e instanceof MovedError ? 'locked' : e instanceof MovingError ? 'wait' : e instanceof AuthLostError ? 'lost' : isOffline(e) ? 'offline' : 'error';
    const message = status === 'error' ? tell(e, '동기화') : (e as Error).message;
    // 저장소까지 잘못되었더라도 '동기화 중'에서 멈추지 않는다
    try {
      await Promise.all([reload(), loadWiki()]);
      await showLeft();
      if (e instanceof MovedError && state.auth && !(await loadSafe())) set({ safe: { ...state.safe, need: e.where } });
    } catch (x) {
      report(x, '동기화가 멈춘 뒤 메모 다시 읽기');
    }
    const why = status === 'offline' || status === 'error' ? hitchOf(e) : undefined;
    set({ sync: { ...state.sync, status, message, why, since: why && (state.sync.since ?? began), ...(e instanceof RoomLostError && { shut: true }) }, first: null });
    // 이 기기가 인터넷에 이어져 있지 않으면 다시 이어질 때 한다(start.ts)
    if (why && why !== 'away' && dbx === client) retry(client);
  }
}
