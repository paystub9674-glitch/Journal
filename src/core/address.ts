import { inMemory } from './db';
import { isNative } from './native';

/*
 * 메모마다 하나씩 있는 주소: https://…/Journal/#m/{메모 id}
 * id는 메모를 만들 때 무작위로 정해지고 지운 뒤에도 다시 쓰이지 않는다. 일기만 날짜로 정한다.
 * # 뒤의 글은 브라우저가 서버로 보내지 않으므로 어떤 메모를 열었는지 웹 서버에 남지 않는다.
 */
const HOME = 'https://paystub9674-glitch.github.io/Journal/';
/** 휴대폰 앱과 파일로 연 PC판에서는 웹 주소로 알려 준다 */
const web = !isNative && typeof location !== 'undefined' && location.protocol.startsWith('http');
const here = () => (web ? new URL('./', location.href).href : HOME);

const inHash = (hash: string) => /^#m\/([\w%.~-]{1,120})$/.exec(hash)?.[1] ?? null;
export const addressOf = (id: string) => `${here()}#m/${encodeURIComponent(id)}`;
/** 메모의 주소면 그 메모의 id */
export function noteAt(url: string): string | null {
  const base = [HOME, here()].find((b) => url.startsWith(`${b}#`));
  const id = base === undefined ? null : inHash(url.slice(base.length));
  return id && decodeURIComponent(id);
}

const WAITING = 'goto';
/** 주소로 찾아온 메모. 로그인하러 드롭박스에 다녀와도 잊지 않는다. */
export const wanted = () => (web ? sessionStorage.getItem(WAITING) : null);
export const forgetWanted = () => web && sessionStorage.removeItem(WAITING);
export function readAddress(): string | null {
  const id = web ? noteAt(location.href) : null;
  if (id) sessionStorage.setItem(WAITING, id);
  return wanted();
}
/** 열어 둔 메모의 주소를 주소창에 보인다. 방문 기록에는 쌓지 않는다. */
export function showAddress(id: string | null) {
  // 고른 폴더만 연 화면에서는 무엇을 열었는지 브라우저의 방문 기록에 남기지 않는다
  if (!web || inMemory()) return;
  const to = id ? addressOf(id) : here();
  if (location.href !== to && (id || location.hash.startsWith('#m/'))) history.replaceState(history.state, '', to);
}

/** QR에 담는 주소. 휴대폰의 카메라로 찍어 연다(pair.ts). */
export const inAddress = (ask: string) => `${here()}#in=${ask}`;
/** 휴대폰의 브라우저가 QR의 주소를 열었으면 거기 적힌 것 */
export const readIn = (): string | null => (web ? (/^#in=([\w.-]{80,200})$/.exec(location.hash)?.[1] ?? null) : null);
export const leaveIn = () => web && location.hash.startsWith('#in=') && history.replaceState(history.state, '', here());
/** 휴대폰의 브라우저에서 앱으로 넘기는 주소. 사람이 누른 단추로만 열린다. */
export const toApp = (ask: string) => `intent://in/${ask}#Intent;scheme=journal;package=app.journal.personal;end`;
