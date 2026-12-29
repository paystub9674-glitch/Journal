/* 지금 이어진 드롭박스와, 동기화를 부르는 일 */
import { kvGet } from '../db';
import { Dropbox } from '../dropbox';
import { SafeBox } from '../safe';
import { onLook, state } from './state';
import { runSync } from './sync';

/* ---------- 동기화 ---------- */
export let dbx: Dropbox | null = null;
export const setBox = (d: Dropbox | null) => (dbx = d);
/** 드롭박스에 연결했지만 메모를 끝까지 받은 적이 없다. 이 기기에 있는 것만 보고 지우거나 알림을 울리면 안 된다. */
export let unfinished = false;
export const setUnfinished = (on: boolean) => (unfinished = on);
export let running: Promise<void> | null = null;
let again = false;
export let soon: ReturnType<typeof setTimeout> | undefined;

/** 연결을 바꾸는 일(잇기, 끊기, 열쇠 받기, 암호화)은 겹치지 않게 한 번에 하나씩 한다 */
let linking: Promise<unknown> = Promise.resolve();
export function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const p = linking.then(fn);
  linking = p.catch(() => {});
  return p;
}

export function syncSoon() {
  if (!dbx) return;
  clearTimeout(soon);
  soon = setTimeout(() => void syncNow(), 1200);
}

onLook(syncSoon);

/** 상주 기기는 Wi-Fi가 아니면 동기화하지 않는다 */
let held = false;
export const holdSync = (on: boolean) => void (held = on);

let flushRecords = false;
export const takeFlush = () => {
  const all = flushRecords;
  flushRecords = false;
  return all;
};
/** all: 방금 쓴 메모까지 기다리지 않고 업무 기록으로 내보낸다 */
export function syncNow(all = false): Promise<void> {
  if (!dbx || held) return Promise.resolve();
  flushRecords ||= all;
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await runSync();
      } while (again && state.sync.status === 'idle');
    } finally {
      running = null;
    }
  })();
  return running;
}
/** 메모를 끝까지 받으면 cursor가 생긴다 */
export const checkFinished = async () => void setUnfinished(!!dbx && !(await kvGet('cursor')));

/* ---------- 업무위키 ---------- */
export const online = () => {
  if (!dbx) throw new Error('드롭박스에 연결되어 있어야 합니다');
  return dbx;
};
/** 드롭박스를 있는 그대로 보는 연결. Drive에서 쓴다 */
export const outside = () => {
  const d = online();
  return d instanceof SafeBox ? d.bare : d;
};
/** 암호화한 폴더의 자리. 이 기기가 아직 열쇠를 받지 않았어도 안다 */
export const safeRoot = () => state.safe.root || state.safe.need?.root || '';
