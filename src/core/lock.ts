import { stopShutting, setKey, whenLocked } from './atrest';
import { dropLock, inMemory, readLock, turnAll, wipe, writeLock } from './db';
import { turnQuick, wipeQuick } from './draft';
import type { Vault } from './model';
import { changePassword, fromB64, makeKey, toB64, unwrap, wrap } from './vault';

/*
 * PC 웹 잠금. Journal을 열 때 암호를 묻고, 한동안 쓰지 않으면 다시 잠그며, 이 브라우저에 저장하는 것을 모두 암호화한다.
 * 이 브라우저에만 해당한다. 드롭박스와 다른 기기의 메모는 그대로다. 휴대폰 앱에는 지문 잠금이 따로 있다.
 *
 * QR로 로그인한 브라우저는 묻지 않아도 언제나 감싸서 저장한다(shelter). 푸는 열쇠가 같은 브라우저에 있으므로 이 PC를 쓰는 사람을 막지는 못하고,
 * 파일을 훑는 프로그램이나 PC의 백업에 글이 그대로 드러나지 않게 할 뿐이다. 사람도 막으려면 여기에 암호를 더한다. 로그인할 때 먼저 묻는다.
 */
export interface WebLock extends Vault {
  /** 이만큼(분) 쓰지 않으면 잠근다 */
  idle: number;
  /** 예전에 적힌 것까지 모두 감쌌는지. 도중에 꺼졌으면 다음에 열 때 마저 한다. */
  done: boolean;
  /** 암호를 없애도 계속 감싸서 저장한다 */
  kept?: true;
}
interface Shelter {
  self: string;
  done: boolean;
}
/** 로그인하지 않고 쓰기로 했다는 표시(localStorage) */
export const SOLO = 'journal-solo';
export const IDLE = [5, 15, 30, 60];
export const PASSWORD_MIN = 8;
/** 로그인하면서 암호를 정했을 때 쓰지 않으면 잠그는 시간(분). 설정에서 바꾼다. */
const LOGIN_IDLE = 60;

let lock: WebLock | Shelter | null = null;
/** 암호를 묻는 잠금 */
export const webLock = () => (lock && !('self' in lock) ? lock : null);
const put = (l: WebLock | Shelter) => writeLock((lock = l));
const read = async () => (lock = (await readLock<WebLock | Shelter>()) ?? null);

const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('journal-lock');
let used = Date.now();
let told = 0;
const reopen = () => location.reload();
// 잠금 정보가 없는데 감싼 것이 있으면 새로 열어도 마찬가지이므로 되풀이하지 않는다
whenLocked(() => void readLock().then((l) => l && reopen()));

/** 잠겨 있으면 잠금 정보. 이때는 openLock으로 열기 전까지 저장소를 읽지 않는다. */
export async function loadLock() {
  await read();
  if (lock && 'self' in lock) {
    setKey(fromB64(lock.self));
    if (!lock.done) void finish();
  }
  return webLock();
}

export async function openLock(password: string): Promise<boolean> {
  const l = webLock();
  const raw = l && (await unwrap(l, password));
  if (!raw) return false;
  setKey(raw);
  if (!l.done) void finish();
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
  if (await read()) await put({ ...lock!, done: true });
}

export async function turnOn(password: string, idle: number) {
  await read();
  if (lock && 'self' in lock) {
    // 이미 감싸 두었으므로 그 열쇠를 암호로 잠그기만 한다
    const { self, done } = lock;
    await put({ ...(await wrap(password, fromB64(self))), idle, done, kept: true });
    tabs?.postMessage('reopen');
    return watch();
  }
  const { vault, raw } = await makeKey(password);
  await put({ ...vault, idle, done: false });
  setKey(raw);
  // 열쇠가 없는 다른 탭이 감싸지 않은 글을 쓰지 않게 새로 열게 한다
  tabs?.postMessage('reopen');
  await finish();
  watch();
}
/**
 * 이제부터 언제나 감싸서 저장한다. 무엇이든 적기 전에 불러, 이 브라우저에 글이 그대로 남지 않게 한다.
 * @param password 정하면 처음부터 이 암호로 잠근다. 나중에 켜면 그 전에 적어 둔 열쇠의 흔적이 디스크에 남을 수 있다.
 */
export async function shelter(password?: string) {
  await read();
  if (password && !webLock()) await turnOn(password, LOGIN_IDLE);
  if (lock) return 'self' in lock ? undefined : put({ ...lock, kept: true });
  const raw = crypto.getRandomValues(new Uint8Array(32));
  await put({ self: toB64(raw), done: false });
  setKey(raw);
  tabs?.postMessage('reopen');
  await finish();
}
export async function turnOff(password: string): Promise<boolean> {
  await read();
  const l = webLock();
  const raw = l && (await unwrap(l, password));
  if (!raw) return false;
  if (l.kept) {
    await put({ self: toB64(raw), done: l.done });
    return true;
  }
  await put({ ...l, done: false });
  // 열쇠를 가진 다른 탭이 계속 감싸서 적으면 끈 뒤에 읽지 못하므로 먼저 새로 열게 한다
  tabs?.postMessage('reopen');
  stopShutting();
  await turnEach();
  await dropLock();
  lock = null;
  setKey(null);
  tabs?.postMessage('reopen');
  return true;
}
export async function changeLock(old: string, next: string): Promise<boolean> {
  await read();
  const l = webLock();
  const v = l && (await changePassword(l, old, next));
  if (v) await put({ ...l, ...v });
  return !!v;
}
export async function setIdle(idle: number) {
  await read();
  const l = webLock();
  if (l) await put({ ...l, idle });
}

/** 로그아웃하거나 암호를 잊었을 때. 이 기기에 둔 것을 모두 지우고 처음 상태로 돌린다. */
export async function forget() {
  await wipe();
  wipeQuick();
  localStorage.removeItem(SOLO);
  tabs?.postMessage('reopen');
  reopen();
}

/** 화면을 가린 뒤 창을 새로 열어 열쇠와 글을 메모리에서 지운다. 가리는 일은 main.tsx가 맡는다. */
let hide: () => void = () => {};
export const onHide = (f: () => void) => (hide = f);
let closing = false;
export function lockWeb(all = true) {
  if (!webLock() || closing) return;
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
  const idle = () => !!webLock()?.idle && Date.now() - used >= webLock()!.idle * 60_000;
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
  // 고른 폴더만 연 창은 이 브라우저에 저장한 것이 없어 다른 탭과 상관이 없다. 새로 열면 로그아웃되고 올리지 못한 글을 잃는다
  if (inMemory()) return;
  if (e.data === 'reopen') reopen();
  else if (e.data === 'lock') lockWeb(false);
  else if (e.data === 'used') used = Date.now();
});
