import { useState } from 'react';
import { beginAuth, finishAuth, type Auth } from '../core/dropbox';
import { APP_KEY, backTo, canLogin, login, SAFE_KEY, SCOPES } from '../core/login';
import { useStore } from '../core/store';
import { tell } from '../core/errors';
import { readJson, withTexts } from '../core/shape';

export const say = (e: unknown) => tell(e, '드롭박스 로그인', '인터넷 연결을 확인해 주세요');
const PENDING = 'journal-auth';

/**
 * 드롭박스에 로그인하는 칸. 웹에서는 드롭박스 화면으로 다녀오고, 휴대폰 앱에서는 나온 코드를 옮겨 적는다.
 * @param fresh 이 기기를 새로 쓰려는 것이다(store/enter.ts의 connect)
 */
export function DropboxLogin({ fresh, done }: { fresh: boolean; done: (a: Auth) => Promise<void> }) {
  const known = useStore((s) => (s.safe.lite ? '' : s.auth?.appKey));
  // 휴대폰에서는 브라우저로 나갔다 오는 사이 앱이 다시 시작될 수 있어 진행 상태를 남겨 둔다
  const saved = readJson(localStorage.getItem(PENDING), withTexts('appKey', 'verifier'));
  const [appKey, setAppKey] = useState(APP_KEY || saved?.appKey || known || '');
  const [verifier, setVerifier] = useState(saved?.verifier ?? '');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const start = async () => {
    const k = appKey.trim();
    const a = await beginAuth(k);
    localStorage.setItem(PENDING, JSON.stringify({ appKey: k, verifier: a.verifier }));
    setVerifier(a.verifier);
    window.open(a.url, '_blank');
  };
  const finish = async () => {
    setBusy(true);
    setMsg('');
    try {
      const a = await finishAuth(appKey.trim(), verifier, code);
      localStorage.removeItem(PENDING);
      await done(a);
    } catch (e) {
      setMsg(say(e));
    } finally {
      setBusy(false);
    }
  };

  const byCode = (
    <>
      <div className="field-row"><button type="button" className="btn ghost" disabled={!appKey.trim()} onClick={() => void start()}>코드 받기</button></div>
      {verifier && (
        <>
          <p>열린 드롭박스 화면에서 <b>허용</b>을 누르고, 나온 코드를 붙여 넣으세요.</p>
          <div className="field-row">
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="드롭박스 코드" aria-label="드롭박스 코드" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <button type="button" className="btn" disabled={!code.trim() || busy} onClick={() => void finish()}>{busy ? '연결하는 중…' : '연결'}</button>
          </div>
        </>
      )}
    </>
  );

  return (
    <>
      {!APP_KEY && (
        <details open={!appKey}>
          <summary>처음 한 번만: 앱 키 만들기</summary>
          <ol>
            <li><a href="https://www.dropbox.com/developers/apps/create" target="_blank" rel="noopener noreferrer">드롭박스 앱 만들기</a>를 열고 로그인합니다.</li>
            <li><b>Scoped access</b>, <b>Full Dropbox</b>를 고르고 원하는 이름을 적은 뒤 <b>Create app</b>을 누릅니다.</li>
            <li><b>Permissions</b> 탭에서 <Scopes />를 켜고 <b>Submit</b>을 누릅니다.</li>
            <li><b>Settings</b> 탭의 <b>App key</b>를 복사해 아래에 붙여 넣습니다.</li>
            {canLogin && <li>같은 화면의 <b>OAuth 2</b> → <b>Redirect URIs</b>에 <code>{backTo()}</code>를 넣고 <b>Add</b>를 누릅니다. 그러면 코드를 옮겨 적지 않고 로그인할 수 있습니다.</li>}
          </ol>
          <p className="dim">앱 키는 비밀번호가 아니며, PC와 휴대폰에 같은 키를 씁니다. Full Dropbox를 고르는 것은 이미 만들어 둔 <b>업무위키</b> 폴더를 함께 쓰기 위해서입니다. Journal은 드롭박스의 <b>Journal</b>과 <b>업무위키</b> 두 폴더만 읽고 씁니다.</p>
        </details>
      )}
      {APP_KEY && canLogin ? (
        <>
          <div className="field-row"><button type="button" className="btn" onClick={() => void login(APP_KEY, fresh)}>Dropbox로 로그인</button></div>
          <p className="dim">아이디와 비밀번호, 2단계 인증 번호는 드롭박스 화면에만 적습니다. Journal에는 전해지지 않습니다.</p>
          <details open={!!verifier || undefined}>
            <summary>로그인이 되지 않을 때</summary>
            <p>드롭박스 화면에 <b>redirect_uri</b> 오류가 나오면 <a href="https://www.dropbox.com/developers/apps" target="_blank" rel="noopener noreferrer">드롭박스 앱 설정</a>의 <b>OAuth 2</b> → <b>Redirect URIs</b>에 <code>{backTo()}</code>를 넣고 <b>Add</b>를 누릅니다. 코드를 받아 연결할 수도 있습니다.</p>
            {byCode}
          </details>
        </>
      ) : (
        <>
          {!APP_KEY && (
            <div className="field-row">
              <input value={appKey} onChange={(e) => { setAppKey(e.target.value); setVerifier(''); }} placeholder="App key" aria-label="App key" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
              {canLogin && <button type="button" className="btn" disabled={!appKey.trim()} onClick={() => void login(appKey.trim(), fresh)}>Dropbox로 로그인</button>}
            </div>
          )}
          {byCode}
        </>
      )}
      {msg && <p className="error" role="alert">{msg}</p>}
    </>
  );
}
const Scopes = () => <>{SCOPES.map((s, i) => <span key={s}>{i > 0 && ', '}<code>{s}</code></span>)}</>;

/** 암호화한 메모를 두는 드롭박스 앱을 만드는 방법 */
export function SafeAppHelp({ open }: { open: boolean }) {
  if (SAFE_KEY) return null;
  return (
    <details open={open}>
      <summary>드롭박스 앱을 하나 더 만들기</summary>
      <ol>
        <li><a href="https://www.dropbox.com/developers/apps/create" target="_blank" rel="noopener noreferrer">드롭박스 앱 만들기</a>를 열고 로그인합니다.</li>
        <li><b>Scoped access</b>, <b>App folder</b>를 고르고 원하는 이름(예: Journal Safe와 숫자 몇 개)을 적은 뒤 <b>Create app</b>을 누릅니다. 이 이름이 폴더의 이름이 됩니다.</li>
        <li><b>Permissions</b> 탭에서 <Scopes />를 켜고 <b>Submit</b>을 누릅니다.</li>
        <li><b>Settings</b> 탭의 <b>App key</b>를 복사해 아래에 붙여 넣습니다. App secret은 쓰지 않습니다.</li>
      </ol>
    </details>
  );
}
