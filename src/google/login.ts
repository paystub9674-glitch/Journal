import { registerPlugin } from '@capacitor/core';
import { backTo, canLogin } from '../core/login';
import { isNative } from '../core/native';
import { GOOGLE_ID, SCOPE } from './app';
import { GoogleError } from './error';

/*
 * 구글 로그인. 한 시간짜리 열쇠만 받아 이 화면이 열려 있는 동안만 들고 있고, 어디에도 적지 않는다.
 * 웹은 작은 창에서 로그인하고, 휴대폰 앱은 휴대폰에 등록된 구글 계정을 쓴다.
 */
interface GooglePlugin {
  /** pick이면 계정부터 고르게 한다. drop은 더 쓸 수 없게 된 열쇠. 그만두면 code가 cancel, 구글 쪽 준비가 안 되었으면 setup인 오류가 난다. */
  token(o: { pick?: boolean; drop?: string }): Promise<{ token: string }>;
}
const Google = registerPlugin<GooglePlugin>('Google');
const AUTH: string = import.meta.env?.VITE_GOOGLE_AUTH ?? 'https://accounts.google.com/o/oauth2/v2/auth';
const LINE = 'journal-google';
const MARK = 'g-';

export const canGoogle = !!GOOGLE_ID && (isNative || canLogin);

let held: { token: string; until: number } | null = null;
/** 지금 답을 기다리는 로그인을 그만둔다 */
let stop: (() => void) | null = null;
export const giveUp = () => stop?.();
export const forget = () => void (held = null);

/** 구글 로그인을 마치고 돌아온 작은 창이면 답을 원래 화면에 넘기고 닫는다. 화면을 그리기 전에 불러 열쇠가 주소나 방문 기록에 남지 않게 한다. */
export function takeGoogle(): boolean {
  if (!canLogin) return false;
  const q = new URLSearchParams(location.hash.slice(1));
  if (!q.get('state')?.startsWith(MARK) || !(q.has('access_token') || q.has('error'))) return false;
  history.replaceState(null, '', location.pathname);
  const line = new BroadcastChannel(LINE);
  line.postMessage(Object.fromEntries(q));
  document.body.textContent = '구글 로그인을 마쳤습니다. 이 창을 닫고 Journal로 돌아가세요.';
  document.body.style.cssText = 'font: 16px/1.6 sans-serif; padding: 32px';
  setTimeout(() => { line.close(); window.close(); }, 100);
  return true;
}

async function native(o: { pick?: boolean; drop?: string }) {
  try {
    const { token } = await Google.token(o);
    // 휴대폰은 끝나는 때를 알려 주지 않는다. 끝났으면 쓰다가 401을 받고 다시 부른다.
    held = { token, until: Infinity };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'cancel') throw new GoogleError('cancel', '로그인을 그만두었습니다');
    throw new GoogleError(code === 'setup' ? 'setup' : 'login', e instanceof Error ? e.message : '구글에 로그인하지 못했습니다');
  }
}

/** 로그인한다. 웹에서는 누른 바로 그때 불러야 창이 막히지 않는다. */
export function signIn(pick = false): Promise<void> {
  stop?.();
  if (isNative) return native({ pick });
  const state = MARK + Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  const url = `${AUTH}?${new URLSearchParams({ client_id: GOOGLE_ID, redirect_uri: backTo(), response_type: 'token', scope: SCOPE, state, ...(pick ? { prompt: 'select_account' } : {}) })}`;
  const line = new BroadcastChannel(LINE);
  const win = window.open(url, LINE, 'popup,width=520,height=700');
  return new Promise<void>((ok, no) => {
    const end = (f: () => void) => { line.close(); stop = null; f(); };
    stop = () => end(() => { try { win?.close(); } catch { /* 이미 닫혔다 */ } no(new GoogleError('cancel', '로그인을 그만두었습니다')); });
    if (!win) return end(() => no(new GoogleError('login', '브라우저가 로그인 창을 막았습니다. 주소창 오른쪽의 막힌 창 표시를 눌러 허용한 다음 다시 눌러 주세요')));
    line.onmessage = ({ data }: MessageEvent<Record<string, string>>) => {
      // 내가 연 창의 답이 아니면 받지 않는다
      if (data.state !== state) return;
      if (data.error === 'access_denied') return end(() => no(new GoogleError('cancel', '로그인을 그만두었습니다')));
      if (!data.access_token) return end(() => no(new GoogleError('setup', `구글이 로그인을 받아 주지 않았습니다 (${data.error})`)));
      if (!data.scope?.split(' ').includes(SCOPE)) return end(() => no(new GoogleError('login', '드라이브에 파일을 만들 권한을 허용해야 백업할 수 있습니다. 다시 로그인해 주세요')));
      held = { token: data.access_token, until: Date.now() + (Number(data.expires_in) || 3600) * 1000 - 60_000 };
      end(ok);
    };
  });
}

export async function bearer(): Promise<string> {
  if (held && Date.now() < held.until) return held.token;
  held = null;
  throw new GoogleError('login', '구글 로그인이 끝났습니다. 다시 로그인하면 이어서 합니다');
}
/** 구글이 열쇠를 받아 주지 않는다. 휴대폰은 새것을 조용히 받아 오고, 웹은 다시 로그인해야 한다. */
export async function renew(bad: string) {
  if (held && held.token !== bad) return;
  held = null;
  if (isNative) await native({ drop: bad });
}
