import { useEffect, useState } from 'react';
import { leaveIn, readAddress, toApp } from '../core/address';
import { SOLO } from '../core/lock';
import { isNative } from '../core/native';
import { connect, getState, logout, toast, useStore } from '../core/store';
import { useDevice } from './device';
import { DropboxLogin, say } from './DropboxLogin';
import { canQr, QrLogin } from './QrLogin';
import { SafeForm } from './SafeAsk';

/** 처음 여는 기기에서 Journal 대신 보이는 로그인 화면. 로그인하면 로그아웃할 때까지 다시 묻지 않는다. */
export function SignIn({ solo }: { solo: () => void }) {
  const { phone } = useDevice();
  const need = useStore((s) => !!s.safe.need);
  const linked = useStore((s) => !!s.auth);
  // 메모의 주소로 왔으면 로그인한 다음에 연다
  useEffect(() => { readAddress(); }, []);
  /** 휴대폰 화면에 뜬 QR은 그 휴대폰으로 찍을 수 없으니 뒤로 미룬다 */
  const qrFirst = canQr && !phone;
  const box = (
    <>
      <p>드롭박스에 로그인하고, 종이에 적어 둔 <b>복구 열쇠</b>를 넣습니다. 아직 메모를 암호화하지 않았다면 복구 열쇠는 묻지 않습니다.</p>
      <DropboxLogin fresh done={(a) => connect(a, true)} />
    </>
  );
  return (
    <main className="sign-in" aria-label="로그인">
      <h1>Journal</h1>
      {need ? <WithSpare /> : linked ? <p role="status" className="dim">메모를 찾는 중…</p> : (
        <>
          {qrFirst ? <QrLogin fresh /> : box}
          {(qrFirst || canQr) && (
            <details>
              <summary>{qrFirst ? '휴대폰이 없을 때' : '이미 로그인한 휴대폰으로 QR 찍기'}</summary>
              {qrFirst ? <><p className="warn"><b>남이 관리하는 PC에서는 쓰지 마세요.</b> 그런 PC는 웹 통신을 풀어 볼 수 있어 드롭박스 비밀번호까지 보일 수 있습니다. 위의 QR로 로그인하면 비밀번호를 이 PC에 넣지 않습니다.</p>{box}</> : <QrLogin fresh />}
            </details>
          )}
          <button type="button" className="btn ghost quiet" onClick={() => { localStorage.setItem(SOLO, '1'); solo(); }}>로그인하지 않고 이 기기에서만 쓰기</button>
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
      <p>메모가 암호화되어 있습니다. 종이에 적어 둔 <b>복구 열쇠</b>를 넣어 주세요. 이 기기에는 암호화한 메모만 남기고, 드롭박스의 다른 파일을 보는 연결은 바로 끊습니다.</p>
      <SafeForm focus />
      <details>
        <summary>복구 열쇠 대신 휴대폰으로 열기</summary>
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
      <h1>Journal</h1>
      <p>다른 기기의 로그인을 허용하려면 이 휴대폰에 설치한 Journal에서 여세요.</p>
      <a className="btn" href={toApp(ask)}>Journal로 열기</a>
      <p className="dim">눌러도 열리지 않으면 이 휴대폰에 Journal이 설치되어 있는지 확인해 주세요. 다음부터 이 화면을 거치지 않게 하려면 앱의 Setting → 잠금과 암호화에서 <b>QR을 Journal로 바로 열기</b>를 켜세요.</p>
      <button type="button" className="btn ghost quiet" onClick={() => { leaveIn(); close(); }}>이 브라우저에서 Journal 쓰기</button>
    </main>
  );
}

/** 이 기기에 둔 것을 모두 지운다. 드롭박스에 아직 올리지 못한 것이 있으면 한 번 더 묻는다. */
export async function askLogout() {
  const what = isNative ? '이 기기' : '이 브라우저';
  if (!window.confirm(getState().safe.room ? '로그아웃할까요? 여기서 고친 것은 드롭박스에 올린 다음 닫습니다.' : `로그아웃하고 ${what}에 받아 둔 메모를 모두 지울까요? 드롭박스와 다른 기기의 메모는 그대로 있습니다.`)) return;
  try {
    const left = await logout();
    if (left && window.confirm(`아직 드롭박스에 올리지 못한 메모가 ${left}개 있습니다. 지우면 되찾을 수 없습니다. 그래도 로그아웃할까요?`)) await logout(true);
  } catch (e) {
    toast(say(e));
  }
}
