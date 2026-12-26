import { stopShutting, useKey, whenLocked } from './atrest';
import { dropLock, readLock, turnAll, wipe, writeLock } from './db';
import { turnQuick, wipeQuick } from './draft';
import type { Vault } from './model';
import { readSpare, type VaultFile } from './keys';
import { localKey } from './safe';
import { changePassword, fromB64, makeKey, unwrap } from './vault';

/*
 * PC 웹 잠금. Journal을 열 때 암호를 묻고, 한동안 쓰지 않으면 다시 잠그며, 이 브라우저에 저장하는 것을 모두 암호화한다.
 * 이 브라우저에만 해당한다. 드롭박스와 다른 기기의 메모는 그대로다. 휴대폰 앱에는 지문 잠금이 따로 있다.
 */
export interface WebLock extends Vault {
  /** 이만큼(분) 쓰지 않으면 잠근다 */
  idle: number;
  /** 예전에 적힌 것까지 모두 감쌌는지. 도중에 꺼졌으면 다음에 열 때 마저 한다. */
  done: boolean;
  /** 회사 PC. 암호화한 폴더의 암호로 열고, 복구 열쇠로도 열린다. 시간이 지나도 잠그지 않고 열 때마다 묻는다. */
  work?: { spare: Vault };
}
export const IDLE = [5, 15, 30, 60];
export const PASSWORD_MIN = 8;

let lock: WebLock | null = null;
export const webLock = () => lock;
const put = (l: WebLock) => writeLock((lock = l));

const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('journal-lock');
let used = Date.now();
let told = 0;
const reopen = () => location.reload();
// 잠금 정보가 없는데 감싼 것이 있으면 새로 열어도 마찬가지이므로 되풀이하지 않는다
whenLocked(() => void readLock().then((l) => l && reopen()));

/** 잠겨 있으면 잠금 정보. 이때는 openLock으로 열기 전까지 저장소를 읽지 않는다. */
export const loadLock = async () => (lock = (await readLock<WebLock>()) ?? null);

export async function openLock(password: string): Promise<boolean> {
  const spare = lock?.work && readSpare(password);
  const raw = lock && ((await unwrap(lock, password)) ?? (spare ? await unwrap(lock.work!.spare, spare) : null));
  if (!raw) return false;
  useKey(lock!.work ? localKey(raw) : raw);
  if (!lock!.done) void finish();
  return true;
}
/** 다른 탭이 새로 열리기 직전에 적은 것까지 바꾸도록 한 번 더 훑는다 */
async function turnEach() {
  await turnAll();
  if (tabs) await new Promise((f) => setTimeout(f, 300));
  await turnAll();
  turnQuick();
}
async function finish() {
  await turnEach();
  // 그 사이 다른 탭에서 암호를 바꿨을 수 있다
  if (await loadLock()) await put({ ...lock!, done: true });
}

export async function turnOn(password: string, idle: number) {
  const { vault, raw } = await makeKey(password);
  await put({ ...vault, idle, done: false });
  useKey(raw);
  // 열쇠가 없는 다른 탭이 감싸지 않은 글을 쓰지 않게 새로 열게 한다
  tabs?.postMessage('reopen');
  await finish();
  watch();
}
/** 회사 PC로 연결할 때. 무엇이든 적기 전에 불러, 처음부터 감싼 것만 남긴다. */
export async function turnOnWork(v: VaultFile, raw: string) {
  await put({ ...v.pass, work: { spare: v.spare }, idle: 0, done: false });
  useKey(localKey(fromB64(raw)));
  tabs?.postMessage('reopen');
  await finish();
}
/** 집에서 암호를 바꿨다. 다음에 열 때부터 새 암호를 묻는다. */
export async function followVault(v: VaultFile) {
  if ((await loadLock())?.work) await put({ ...lock!, ...v.pass, work: { spare: v.spare } });
}
export async function turnOff(password: string): Promise<boolean> {
  if (!(await loadLock()) || !(await unwrap(lock!, password))) return false;
  await put({ ...lock!, done: false });
  // 열쇠를 가진 다른 탭이 계속 감싸서 적으면 끈 뒤에 읽지 못하므로 먼저 새로 열게 한다
  tabs?.postMessage('reopen');
  stopShutting();
  await turnEach();
  await dropLock();
  lock = null;
  useKey(null);
  tabs?.postMessage('reopen');
  return true;
}
export async function changeLock(old: string, next: string): Promise<boolean> {
  const v = (await loadLock()) && (await changePassword(lock!, old, next));
  if (v) await put({ ...lock!, ...v });
  return !!v;
}
export async function setIdle(idle: number) {
  if (await loadLock()) await put({ ...lock!, idle });
}

/** 암호를 잊었을 때. 이 브라우저에 둔 것을 모두 지우고 처음 상태로 돌린다. */
export async function forget() {
  await wipe();
  wipeQuick();
  tabs?.postMessage('reopen');
  reopen();
}

/** 화면을 가린 뒤 창을 새로 열어 열쇠와 글을 메모리에서 지운다. 가리는 일은 main.tsx가 맡는다. */
let hide: () => void = () => {};
export const onHide = (f: () => void) => (hide = f);
let closing = false;
export function lockWeb(all = true) {
  if (!lock || closing) return;
  closing = true;
  if (all) tabs?.postMessage('lock');
  hide();
  // 편집기가 닫히며 넘긴 마지막 글이 저장될 틈을 준다
  setTimeout(reopen, 700);
}

let watching = false;
/** 쓰지 않은 시간을 잰다. 다른 탭에서 쓰고 있으면 쓰는 것으로 친다. */
export function watch() {
  if (watching) return;
  watching = true;
  used = Date.now();
  const idle = () => !!lock?.idle && Date.now() - used >= lock.idle * 60_000;
  const use = () => {
    // 잠들었다 깨어난 컴퓨터에서 마우스를 먼저 움직여도 지난 시간을 잊지 않는다
    if (idle()) return lockWeb();
    used = Date.now();
    if (used - told > 20_000) {
      told = used;
      tabs?.postMessage('used');
    }
  };
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, use, { passive: true, capture: true });
  const look = () => idle() && lockWeb();
  setInterval(look, 10_000);
  document.addEventListener('visibilitychange', look);
}
tabs?.addEventListener('message', (e) => {
  if (e.data === 'reopen') reopen();
  else if (e.data === 'lock') lockWeb(false);
  else if (e.data === 'used') used = Date.now();
});
