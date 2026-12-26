import { LockKeyhole } from 'lucide-react';
import { useEffect, useState } from 'react';
import { leaveWork } from '../core/address';
import { beginAuth, finishAuth, type Auth } from '../core/dropbox';
import { forget, webLock } from '../core/lock';
import { lacks, SAFE_KEY } from '../core/login';
import { connectWork, relinkWork, toast, useStore, workVault } from '../core/store';
import { Qr } from './Qr';

const say = (e: unknown) => (e instanceof TypeError ? '인터넷 연결을 확인해 주세요. 회사에서 드롭박스를 막아 두었으면 연결할 수 없습니다' : (e as Error).message);

/** 휴대폰으로 허용하고 나온 코드를 적는다 */
function Allow({ appKey, done }: { appKey: string; done: (a: Auth) => Promise<void> }) {
  const [ask, setAsk] = useState<{ url: string; verifier: string } | null>(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const start = () => void beginAuth(appKey).then(setAsk);
  useEffect(start, [appKey]);
  const go = async () => {
    setBusy(true);
    setMsg('');
    try {
      const a = await finishAuth(appKey, ask!.verifier, code).catch((e) => {
        if (e instanceof TypeError) throw e;
        setCode('');
        start();
        throw new Error('코드가 맞지 않거나 시간이 지났습니다. 새로 나온 그림을 다시 찍어 주세요');
      });
      if (lacks(a.scope).length) throw new Error(`드롭박스 앱의 권한이 모자랍니다: ${lacks(a.scope).join(', ')}`);
      await done(a);
    } catch (e) {
      setMsg(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <ol>
        <li>휴대폰 카메라로 이 그림을 찍어 열고, 드롭박스에서 <b>허용</b>을 누릅니다.{ask && <Qr text={ask.url} label="드롭박스에서 허용하는 주소" />}</li>
        <li>휴대폰에 나온 코드를 여기에 적습니다. 카카오톡의 ‘나와의 채팅’으로 보내 붙여 넣어도 됩니다.</li>
      </ol>
      <form className="field-row" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="드롭박스 코드" aria-label="회사 PC용 드롭박스 코드" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} />
        <button type="submit" className="btn" disabled={!ask || !code.trim() || busy}>{busy ? '확인하는 중…' : '다음'}</button>
      </form>
      {msg && <p className="error" role="alert">{msg}</p>}
      <p className="dim">이 PC에서는 드롭박스 홈페이지에 로그인하지 마세요. 코드는 한 번만 쓸 수 있고 지금 이 화면에서만 통합니다.</p>
    </>
  );
}

/** 회사 PC의 연결이 풀렸을 때 설정의 '동기화'에 나온다 */
export function WorkRelink({ appKey }: { appKey: string }) {
  return (
    <section>
      <h3>드롭박스 동기화</h3>
      <p className="warn">연결이 만료되었거나 집에서 연결을 해제했습니다. 다시 허용하면 이어서 동기화합니다.</p>
      <Allow appKey={appKey} done={async (a) => { await relinkWork(a); toast('다시 연결했습니다'); }} />
    </section>
  );
}

/** 이 브라우저를 회사 PC로 연결하는 화면. 드롭박스에 로그인하는 일은 휴대폰에서 하고 이 PC에서는 하지 않는다. */
export function WorkSetup({ given, close }: { /** 주소에 적혀 온 App key */ given: string; close: () => void }) {
  const [key, setKey] = useState(given || SAFE_KEY);
  const [ready, setReady] = useState(!!(given || SAFE_KEY));
  const [app, setApp] = useState<Auth | null>(null);
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  /** 이미 쓰던 브라우저면 암호화하지 않은 메모가 남아 있을 수 있다 */
  const used = useStore((s) => !!s.auth || s.notes.length > 0) || !!webLock();
  const [taken] = useState(used);
  const leave = () => { leaveWork(); close(); };
  const enter = async () => {
    setBusy(true);
    setMsg('');
    try {
      // 연결되면 이 화면은 Journal로 바뀌고, 메모는 받는 대로 나온다
      if (!(await connectWork(app!, pw))) return setMsg('암호가 맞지 않습니다');
      toast('이 PC를 연결했습니다');
    } catch (e) {
      setMsg(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="work-setup" aria-label="회사 PC에서 쓰기">
      <LockKeyhole size={28} aria-hidden />
      <h1>회사 PC에서 쓰기</h1>
      {taken ? (
        <>
          <p>이 브라우저에는 이미 Journal의 메모나 연결이 있습니다. 회사 PC로 쓰려면 이 브라우저에 있는 Journal 자료를 모두 지우고 새로 연결해야 합니다.</p>
          <p className="warn">드롭박스에 올리지 못한 글은 사라집니다. 집에서 쓰는 PC라면 지우지 말고 돌아가세요.</p>
          <div className="field-row wrap">
            <button type="button" className="btn ghost" onClick={leave}>돌아가기</button>
            <button type="button" className="btn danger" onClick={() => window.confirm('이 브라우저에 저장한 Journal 자료를 모두 지울까요? 되돌릴 수 없습니다.') && void forget()}>모두 지우고 새로 연결</button>
          </div>
        </>
      ) : !ready ? (
        <>
          <p>집에서 쓰는 기기의 Setting → 잠금과 암호화 → 회사 PC에서 쓰기에 나온 주소로 열면 이 단계는 건너뜁니다.</p>
          <form className="field-row" onSubmit={(e) => { e.preventDefault(); setReady(true); }}>
            <input autoFocus value={key} onChange={(e) => setKey(e.target.value)} placeholder="App folder 앱의 App key" aria-label="회사 PC용 App key" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <button type="submit" className="btn" disabled={!/^[a-z0-9]{10,30}$/i.test(key.trim())}>다음</button>
          </form>
          <button type="button" className="btn ghost quiet" onClick={leave}>돌아가기</button>
        </>
      ) : !app ? (
        <>
          <Allow appKey={key.trim()} done={async (a) => { await workVault(a); setApp(a); }} />
          <button type="button" className="btn ghost quiet" onClick={leave}>돌아가기</button>
        </>
      ) : (
        <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void enter(); }}>
          <p>집에서 정한 암호를 넣어 주세요. 이 PC에서 Journal을 열 때마다 같은 암호를 묻습니다.</p>
          <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder="암호" aria-label="암호화한 메모의 암호" autoComplete="off" disabled={busy} />
          <button type="submit" className="btn" disabled={busy || !pw}>{busy ? '여는 중…' : '연결'}</button>
        </form>
      )}
      {msg && <p className="error" role="alert">{msg}</p>}
    </main>
  );
}
