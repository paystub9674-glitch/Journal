/**
 * 웹에서 쓰는 'Dropbox로 로그인'. 드롭박스의 로그인 화면으로 갔다가 이 주소로 돌아오면 바로 연결된다.
 * 아이디, 비밀번호, 2단계 인증 번호는 드롭박스 화면에만 적으므로 이 앱은 보지 못한다.
 */
import { beginAuth, DbxError, finishAuth, type Auth } from './dropbox';
import { isNative } from './native';
import { isObj, readJson, withTexts } from './shape';

/**
 * 드롭박스 앱의 App key. 비밀값이 아니다. 어느 앱이 연결을 청하는지 알릴 뿐이고, 메모를 읽으려면 드롭박스 계정으로 로그인해야 한다.
 * App secret은 쓰지 않으며 어디에도 적지 않는다. 비어 있으면 화면에서 직접 적는다.
 */
const BUILT = 'ztwhuw2ugtlrafi';
export const APP_KEY: string = import.meta.env?.VITE_DBX_KEY ?? BUILT;
/** 암호화한 메모를 두는 드롭박스 앱(App folder)의 App key. 이것도 비밀값이 아니다. 비어 있으면 화면에서 직접 적는다. */
export const SAFE_KEY: string = import.meta.env?.VITE_SAFE_KEY ?? '4frxus9l4itjj5l';
/** 연결을 허용할 때 드롭박스 앱이 가져야 하는 권한 */
export const SCOPES = ['files.metadata.read', 'files.content.read', 'files.content.write'];
/** 허용한 권한 가운데 빠진 것. 드롭박스가 알려 주지 않았으면 있는 것으로 본다 */
export const lacks = (scope: string) => (scope ? SCOPES.filter((x) => !scope.split(' ').includes(x)) : []);

/** 파일로 연 PC판과 휴대폰 앱은 돌아올 주소가 없어 코드를 옮겨 적는다 */
export const canLogin = !isNative && typeof location !== 'undefined' && location.protocol.startsWith('http');
/** 드롭박스 앱 설정의 Redirect URIs에 적은 것과 한 글자도 다르지 않아야 한다 */
export const backTo = () => new URL('./', location.href).href;

const GOING = 'journal-login';
const HOUR = 3_600_000;
interface Going {
  appKey: string;
  verifier: string;
  state: string;
  back: string;
  at: number;
  /** 이 기기를 새로 쓰려고 로그인하는 것이다(store/enter.ts의 connect) */
  guest?: boolean;
}

export async function login(appKey: string, guest = false) {
  const back = backTo();
  const { url, verifier, state } = await beginAuth(appKey, back);
  localStorage.setItem(GOING, JSON.stringify({ appKey, verifier, state, back, at: Date.now(), guest } satisfies Going));
  location.assign(url);
}

/* 1차 로그인한 화면은 다른 주소로 가면 로그아웃된다. 드롭박스를 작은 창에 띄우고, 돌아온 그 창이 답만 넘기고 닫힌다. */
const LINE = 'journal-dropbox';
/** 평소의 로그인에는 나올 수 없는 글자를 써서 작은 창의 답인지 가린다 */
const MARK = 'pop.';
let stop: (() => void) | null = null;
/** 작은 창에서 하던 로그인을 그만둔다 */
export const stopLogin = () => stop?.();

/** 작은 창이 드롭박스에서 돌아온 것이면 답을 넘기고 닫는다. 화면을 그리기 전에 불러 코드가 주소나 방문 기록에 남지 않게 한다. */
export function takePop(): boolean {
  if (!canLogin) return false;
  const q = new URLSearchParams(location.search);
  if (!q.get('state')?.startsWith(MARK)) return false;
  history.replaceState(null, '', location.pathname);
  const line = new BroadcastChannel(LINE);
  line.postMessage(q.toString());
  document.body.textContent = '로그인을 마쳤습니다. 이 창을 닫아 주세요.';
  document.body.style.cssText = 'font: 16px/1.6 sans-serif; padding: 32px';
  setTimeout(() => { line.close(); window.close(); }, 100);
  return true;
}

/** 작은 창에서 로그인한다. 누른 바로 그때 불러야 창이 막히지 않는다. @returns 그만두었으면 null */
export async function popLogin(appKey: string): Promise<Auth | null> {
  stop?.();
  const win = window.open('about:blank', LINE, 'popup,width=560,height=760');
  if (!win) throw new Error('브라우저가 로그인 창을 막았습니다. 주소창 오른쪽의 막힌 창 표시를 눌러 허용한 다음 다시 눌러 주세요');
  const back = backTo();
  const { url, verifier, state } = await beginAuth(appKey, back, undefined, MARK);
  const line = new BroadcastChannel(LINE);
  const code = await new Promise<string | null>((ok, no) => {
    stop = () => { try { win.close(); } catch { /* 이미 닫혔다 */ } ok(null); };
    line.onmessage = ({ data }: MessageEvent<string>) => {
      const q = new URLSearchParams(data);
      // 내가 연 창의 답이 아니면 받지 않는다
      if (q.get('state') !== state) return;
      if (q.get('error') === 'access_denied') return ok(null);
      const got = q.get('code');
      if (got) ok(got);
      else no(new DbxError(400, q.get('error_description') ?? q.get('error') ?? ''));
    };
    win.location.href = url;
  }).finally(() => { line.close(); stop = null; });
  return code ? finishAuth(appKey, verifier, code, back) : null;
}

/** 드롭박스에서 돌아온 것이면 주소에 붙은 코드를 떼어 낸다. 화면을 그리기 전에 불러 코드가 주소나 방문 기록에 남지 않게 한다. */
export function takeReply(): URLSearchParams | null {
  if (!canLogin) return null;
  const q = new URLSearchParams(location.search);
  if (!q.has('state') || !(q.has('code') || q.has('error'))) return null;
  history.replaceState(history.state, '', location.pathname + location.hash);
  return q;
}

/** @returns 연결 정보. 드롭박스 화면에서 취소했으면 null */
export async function finishLogin(q: URLSearchParams): Promise<{ auth: Auth; guest: boolean } | null> {
  const going = readJson(localStorage.getItem(GOING), (v) => (isObj(v) && typeof v.at === 'number' && withTexts('state', 'appKey', 'verifier', 'back')(v) ? (v as unknown as Going) : null));
  localStorage.removeItem(GOING);
  // 내가 누른 로그인의 답이 아니면 받지 않는다. 남의 계정으로 연결시키려는 주소일 수 있다.
  if (!going || q.get('state') !== going.state || Date.now() - going.at > HOUR) throw new Error('로그인을 마치지 못했습니다. Dropbox로 로그인을 다시 눌러 주세요');
  if (q.get('error') === 'access_denied') return null;
  const code = q.get('code');
  if (!code) throw new DbxError(400, q.get('error_description') ?? q.get('error') ?? '');
  return { auth: await finishAuth(going.appKey, going.verifier, code, going.back), guest: !!going.guest };
}
