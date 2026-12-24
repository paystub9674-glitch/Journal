import { useState } from 'react';
import { changeLock, IDLE, lockWeb, PASSWORD_MIN, setIdle, turnOff, turnOn, webLock } from '../core/lock';
import { toast } from '../core/store';

/** PC 웹에서만 보이는 설정. 휴대폰 앱은 지문으로 잠근다. */
export function WebLockPart() {
  const [on, setOn] = useState(!!webLock());
  const [idle, pickIdle] = useState(webLock()?.idle ?? 15);
  const [doing, setDoing] = useState<'on' | 'change' | 'off' | null>(null);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const begin = (what: typeof doing) => { setDoing(what); setA(''); setB(''); setErr(''); };
  const go = async () => {
    // 켤 때는 a가 새 암호, b가 한 번 더. 바꿀 때는 a가 지금 암호, b가 새 암호다.
    const next = doing === 'on' ? a : b;
    if (doing !== 'off' && next.length < PASSWORD_MIN) return setErr(`암호는 ${PASSWORD_MIN}자 이상으로 정해 주세요`);
    if (doing === 'on' && a !== b) return setErr('두 암호가 서로 다릅니다');
    setBusy(true);
    setErr('');
    try {
      if (doing === 'on') await turnOn(a, idle);
      else if (!(await (doing === 'off' ? turnOff(a) : changeLock(a, b)))) return setErr('지금 암호가 맞지 않습니다');
      setOn(!!webLock());
      toast(doing === 'on' ? '이 브라우저를 잠갔습니다. 다음에 열 때부터 암호를 묻습니다' : doing === 'off' ? '브라우저 잠금을 껐습니다' : '암호를 바꿨습니다');
      begin(null);
    } catch {
      setErr('마치지 못했습니다. 창을 새로 열고 다시 해 주세요');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section>
      <h3>브라우저 잠금</h3>
      <p>Journal을 열 때 암호를 묻고, 한동안 쓰지 않으면 저절로 잠급니다. 이 브라우저에 저장하는 노트, 첨부, 드롭박스 연결 정보는 모두 AES-256으로 암호화합니다.</p>
      <p className="dim">이 브라우저에만 해당하며 드롭박스와 다른 기기의 노트는 그대로입니다. 새로고침을 해도 암호를 묻습니다. 암호는 어디에도 저장하지 않으므로, 잊으면 이 브라우저의 자료를 지우고 드롭박스에 다시 연결해야 합니다.</p>
      {doing ? (
        <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <input type="password" autoFocus value={a} onChange={(e) => setA(e.target.value)} placeholder={doing === 'on' ? `암호 (${PASSWORD_MIN}자 이상)` : '지금 암호'} aria-label={doing === 'on' ? '새 암호' : '지금 암호'} autoComplete={doing === 'on' ? 'new-password' : 'current-password'} />
          {doing !== 'off' && <input type="password" value={b} onChange={(e) => setB(e.target.value)} placeholder={doing === 'on' ? '한 번 더' : `새 암호 (${PASSWORD_MIN}자 이상)`} aria-label={doing === 'on' ? '암호 한 번 더' : '새 암호'} autoComplete="new-password" />}
          {err && <p className="error" role="alert">{err}</p>}
          <div className="field-row">
            <button type="submit" className="btn" disabled={busy || !a}>{busy ? '기다려 주세요…' : { on: '잠금 켜기', change: '바꾸기', off: '잠금 끄기' }[doing]}</button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => begin(null)}>취소</button>
          </div>
        </form>
      ) : on ? (
        <>
          <div className="field-row">
            <span className="grow">쓰지 않으면 잠그기</span>
            <select value={idle} aria-label="쓰지 않으면 잠그기" onChange={(e) => { const m = Number(e.target.value); pickIdle(m); void setIdle(m); }}>
              {IDLE.map((m) => <option key={m} value={m}>{m === 60 ? '1시간 뒤' : `${m}분 뒤`}</option>)}
            </select>
          </div>
          <div className="field-row">
            <button type="button" className="btn" onClick={() => lockWeb()}>지금 잠그기</button>
            <button type="button" className="btn ghost" onClick={() => begin('change')}>암호 바꾸기</button>
            <button type="button" className="btn ghost" onClick={() => begin('off')}>잠금 끄기</button>
          </div>
        </>
      ) : (
        <button type="button" className="btn" onClick={() => begin('on')}>잠금 켜기</button>
      )}
    </section>
  );
}
