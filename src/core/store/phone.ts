/* 휴대폰에만 있는 것: 알림, 위젯, 삼성 Finder, 공유로 받기 */
import { Capacitor } from '@capacitor/core';
import { allRecs, inMemory, kvGet, putFile } from '../db';
import { dayKey, addDays } from '../dates';
import { report, quietly, receive, flush } from '../errors';
import { feedEvents, type FeedEvent } from '../ics';
import { shownBy, liveFeeds } from '../phonecal';
import { isNative, isResident, Native, nativeItems, Resident, nativeAlerts, indexItems, nativeLearned, widgetData, nativeAuth, Lock, type Go } from '../native';
import { setSettings, state } from './state';
import { findNote, mutate } from './disk';
import { addNote } from './notes';
import { settleAll, snooze } from './bells';
import { syncNow, syncSoon } from './session';

let nativeTimer: ReturnType<typeof setTimeout> | undefined;
export function pushNativeSoon() {
  // 1차 로그인한 화면의 것은 휴대폰에 남기지 않는다
  if (!isNative || isResident || inMemory()) return;
  clearTimeout(nativeTimer);
  // 넘기지 못하면 휴대폰의 알림이 옛것으로 남으므로 실패를 적어 둔다
  nativeTimer = setTimeout(() => void pushNative().catch((e) => report(e, '휴대폰에 알림 넘기기')), 200);
  clearTimeout(finderTimer);
  finderTimer = setTimeout(() => {
    for (const [push, what] of [[pushFinder, '휴대폰 검색에 넣기'], [pushLearned, '배운 결제 넘기기'], [pushWidget, '위젯 고치기']] as const) indexing = indexing.then(push).catch(quietly(what));
  }, 2500);
}
async function pushNative() {
  const [recs, cursor] = await Promise.all([allRecs(), kvGet<string | null>('cursor')]);
  const notes = recs.map((r) => r.note);
  await Native.setAll({
    items: nativeItems(notes),
    alerts: nativeAlerts(notes),
    dirty: recs.filter((r) => r.dirty).map((r) => r.id),
    cursor: cursor ?? null
  });
}

let finderTimer: ReturnType<typeof setTimeout>;
let indexing: Promise<unknown> = Promise.resolve();
/** 휴대폰의 검색이 찾아볼 메모를 바뀐 것만 넘긴다. 한꺼번에 너무 많이 넘기지 않게 나눈다. */
async function pushFinder() {
  const on = state.settings.finder;
  const { marks } = await Native.finderState();
  const items = on ? indexItems(state.shown) : [];
  const keep = new Set(items.map((x) => x.id));
  const put = items.filter((x) => marks[x.id] !== x.mark);
  await Native.setFinder({ on, put: put.slice(0, 50), drop: Object.keys(marks).filter((id) => !keep.has(id)) });
  for (let i = 50; i < put.length; i += 50) await Native.setFinder({ on, put: put.slice(i, i + 50), drop: [] });
}
let learned = '';
/** 가계부에서 배운 것이 바뀌었을 때만 휴대폰에 넘긴다 */
async function pushLearned() {
  const list = nativeLearned(state.shown);
  const now = JSON.stringify(list);
  if (now === learned) return;
  await Native.setLearned({ list });
  learned = now;
}
let widgeted = '';
let parsed: { of: unknown[]; day: string; events: FeedEvent[] } | null = null;
/** 홈 화면 위젯에 보일 것이 바뀌었을 때만 넘긴다. 구독한 달력은 바뀌었거나 날이 바뀌었을 때만 다시 읽는다. */
async function pushWidget() {
  const day = dayKey(new Date());
  const shown = shownBy(state.meta, state.settings);
  const live = liveFeeds(state.meta.feeds).filter((f) => state.feeds[f.id]?.text && shown(f.id));
  const of = live.flatMap((f) => [f.name, state.feeds[f.id].text]);
  if (parsed?.day !== day || parsed.of.length !== of.length || parsed.of.some((x, i) => x !== of[i])) {
    const all = await Promise.all(live.map((f) => feedEvents(f, state.feeds[f.id].text, day, addDays(day, 45)).catch(() => [])));
    parsed = { of, day, events: all.flat() };
  }
  const data = widgetData(state.shown, parsed.events);
  const now = JSON.stringify(data);
  if (now === widgeted) return;
  await Native.setWidget(data);
  widgeted = now;
}
/** 로그아웃할 때 휴대폰에 넘겨 둔 것(알림, 위젯, 검색, 지문으로 여는 열쇠)을 모두 거둔다 */
export async function clearNative() {
  clearTimeout(nativeTimer);
  clearTimeout(finderTimer);
  await nativeAuth(null, null);
  await indexing;
  await Native.setAll({ items: [], alerts: [], dirty: [], cursor: null });
  await Native.setFinder({ on: false, put: [], drop: [] });
  await Native.setLearned({ list: [] });
  await Native.setWidget({ items: [], pins: [] });
  await Native.clearTidy();
  await Resident.set({ on: false });
  await Lock.forgetVault();
}
/** 휴대폰의 검색에 메모를 보여 줄지 */
export async function setFinder(on: boolean) {
  await setSettings({ finder: on });
  await (indexing = indexing.then(pushFinder));
}

let openHandler: (id: string) => void = () => {};
export const setOpenHandler = (f: typeof openHandler) => (openHandler = f);
/** 휴대폰의 검색에서 'Journal에서 더 보기'를 눌렀을 때 */
let searchHandler: (q: string) => void = () => {};
export const setSearchHandler = (f: typeof searchHandler) => (searchHandler = f);

/** 위젯에서 새 메모나 화면을 고르면 부른다 */
let goHandler: (to: Go) => void = () => {};
export const setGoHandler = (f: typeof goHandler) => (goHandler = f);

/** 카메라로 찍은 QR로 이 앱을 열었을 때 */
let pairHandler: (ask: string) => void = () => {};
export const setPairHandler = (f: typeof pairHandler) => (pairHandler = f);

let sharing: Promise<unknown> = Promise.resolve();
/** 다른 앱에서 공유한 것과 위젯에서 찍은 사진을 새 메모로 넣는다 */
const takeShared = () => (sharing = sharing.then(async () => {
  const { list } = await Native.takeShared();
  for (const { note, dir } of list) {
    let ok = true;
    try {
      for (const a of note.attachments) {
        const r = await fetch(Capacitor.convertFileSrc(`${dir}/${a.id}`));
        if (!r.ok) throw new Error('공유로 받은 파일을 읽지 못했습니다');
        await putFile({ id: a.id, blob: new Blob([await r.blob()], { type: a.mime }), uploaded: false });
      }
      // 이름이 정해져 있어, 넣고 나서 끊겼던 것이면 이미 있다
      if (!findNote(note.id)) await addNote(note);
    } catch {
      ok = false;
    }
    await Native.doneShared({ id: note.id, ok });
  }
  if (!list.length) return;
  await settleAll();
  pushNativeSoon();
  syncSoon();
}).catch(() => {}));

/** 화면 뒤에서 난 오류를 가져와 적는다. 적은 다음에 지우게 한다. */
export const takeNativeFaults = () => (navigator.locks ? navigator.locks.request('journal-faults', takeFaults) : takeFaults());
async function takeFaults() {
  const { list } = await Native.takeFaults();
  if (!list.length) return;
  receive(list);
  // 앞서 시작한 것이 있으면 그것이 끝난 다음에 이번 것을 적는다. 적기 전에 지우게 하면 잃는다
  await flush();
  await flush();
  await Native.doneFaults({ ids: list.map((x) => x.id) });
}

/** 알림창에서 누른 '확인', '1시간 뒤'와 알림을 눌러 연 메모를 가져온다 */
export async function takeNativeActions() {
  if (!isNative) return;
  const { actions, openId, query, go, pair } = await Native.takeActions();
  if (pair) pairHandler(pair);
  // 화면이 보이지 않을 때는 휴대폰이 드롭박스에 바로 올린다. 방금 찍은 사진을 열려는 것이면 기다리지 않고 가져온다.
  if (document.visibilityState === 'visible' || (openId && !findNote(openId))) await takeShared();
  await settleAll();
  for (const a of actions) {
    if (!findNote(a.id)) continue;
    if (a.type === 'done') await mutate(a.id, (n) => ((n.firedAt ?? 0) <= a.at ? { ...n, firedAt: null } : n));
    else await snooze(a.id, a.at);
  }
  if (actions.length) await settleAll();
  // 방금 휴대폰이 드롭박스에 올린 가계부 내역이면 아직 이 화면에 없다
  if (openId && !findNote(openId)) await Promise.race([syncNow(true), new Promise((r) => setTimeout(r, 8000))]);
  if (openId) openHandler(openId);
  else if (query) searchHandler(query);
  else if (go) goHandler(go);
}
