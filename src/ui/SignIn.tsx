import { useEffect, useState } from 'react';
import { leaveIn, readAddress, toApp } from '../core/address';
import { isNative } from '../core/native';
import { PROJECT } from '../core/relay';
import { AGAIN, connect, logout, useStore } from '../core/store';
import { DropboxLogin, say } from './DropboxLogin';
import { QrLogin } from './QrLogin';
import { SafeForm } from './SafeAsk';

/**
 * 처음 여는 기기에서 Journal 대신 보이는 로그인 화면. QR이 1차 로그인이고 드롭박스가 2차 로그인이다.
 * 이 프로그램이 무엇인지, 어디에 쓰는 것인지 알 만한 말은 적지 않는다.
 */
export function SignIn() {
  const need = useStore((s) => !!s.safe.need);
  const linked = useStore((s) => !!s.auth);
  const [byCode, setByCode] = useState(false);
  const [again] = useState(() => !!sessionStorage.getItem(AGAIN));
  // 메모의 주소로 왔으면 로그인한 다음에 연다
  useEffect(() => { readAddress(); sessionStorage.removeItem(AGAIN); }, []);
  const code = PROJECT && !byCode && <button type="button" className="btn ghost" onClick={() => setByCode(true)}>코드로 로그인</button>;
  const box = <DropboxLogin fresh done={(a) => connect(a, true)} />;
  return (
    <main className="sign-in" aria-label="로그인">
      {need ? <WithSpare /> : linked ? <p role="status" className="dim">불러오는 중…</p> : (
        <>
          {again && <p role="status">로그인 방식이 바뀌어 로그아웃했습니다. 다시 로그인해 주세요.</p>}
          <QrLogin first={byCode ? 'code' : 'qr'} />
          {isNative ? <>{box}{code}</> : <details className="other-way"><summary>다른 방법</summary>{box}{code}</details>}
        </>
      )}
    </main>
  );
}

/** 드롭박스에 로그인한 다음 */
function WithSpare() {
  const [msg, setMsg] = useState('');
  return (
    <>
      <p>종이에 적어 둔 <b>복구 열쇠</b>를 넣어 주세요.</p>
      <SafeForm focus />
      <details>
        <summary>복구 열쇠 대신 QR로 열기</summary>
        <QrLogin />
      </details>
      <button type="button" className="btn ghost quiet" onClick={() => void logout(true).catch((e) => setMsg(say(e)))}>로그인 취소</button>
      {msg && <p className="error" role="alert">{msg}</p>}
    </>
  );
}

/** 휴대폰의 카메라로 찍은 QR이 Journal 앱이 아니라 브라우저로 열렸다 */
export function OpenApp({ ask, close }: { ask: string; close: () => void }) {
  return (
    <main className="sign-in" aria-label="로그인 허용">
      <a className="btn" href={toApp(ask)}>앱으로 열기</a>
      <p className="dim">이 화면을 거치지 않으려면 앱의 Setting → 잠금과 암호화에서 <b>QR을 앱으로 바로 열기</b>를 켜세요.</p>
      <button type="button" className="btn ghost quiet" onClick={() => { leaveIn(); close(); }}>이 브라우저에서 쓰기</button>
    </main>
  );
}
