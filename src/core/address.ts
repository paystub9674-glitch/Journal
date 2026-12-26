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
  if (!web) return;
  const to = id ? addressOf(id) : here();
  if (location.href !== to && (id || location.hash.startsWith('#m/'))) history.replaceState(history.state, '', to);
}

/** 회사 PC에서 여는 주소. App key는 어느 앱이 연결을 청하는지 알릴 뿐 비밀이 아니다. */
export const workAddress = (key: string) => `${here()}#work${key ? `=${key}` : ''}`;
/** 회사 PC로 쓰려고 연 주소면 거기 적힌 App key(없으면 빈 글) */
export function readWork(): string | null {
  const m = web ? /^#work(?:=([a-z0-9]{10,30}))?$/i.exec(location.hash) : null;
  return m && (m[1] ?? '');
}
export const leaveWork = () => web && location.hash.startsWith('#work') && history.replaceState(history.state, '', here());
