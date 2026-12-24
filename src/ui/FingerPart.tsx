import { useEffect, useState } from 'react';
import { Lock, type LockState } from '../core/native';
import { keepFinger, toast, useStore } from '../core/store';

const quit = (e: unknown) => (e as { code?: string }).code === 'cancel';
const say = (e: unknown) => (e instanceof Error ? e.message : '바꾸지 못했습니다');

/** 휴대폰에서 지문으로 앱과 잠겨진 노트를 연다 */
export function FingerPart() {
  const vault = useStore((s) => !!s.meta.vault);
  const [st, setSt] = useState<LockState | null>(null);
  const [asking, setAsking] = useState(false);
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  // 휴대폰 설정에서 지문을 등록하고 돌아왔을 때도 다시 살핀다
  useEffect(() => {
    const look = () => void Lock.state().then(setSt, () => {});
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  if (!st) return null;

  const run = async (f: () => Promise<LockState>) => {
    setMsg('');
    try {
      setSt(await f());
    } catch (e) {
      if (!quit(e)) setMsg(say(e));
    }
  };
  const keep = async () => {
    setBusy(true);
    setMsg('');
    try {
      if (!(await keepFinger(pw))) return setMsg('비밀번호가 맞지 않습니다');
      setPw('');
      setAsking(false);
      setSt(await Lock.state());
      toast('이제 잠겨진 노트를 지문으로 엽니다');
    } catch (e) {
      if (!quit(e)) setMsg(say(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h3>지문으로 열기</h3>
      <label className="check-row">
        <input type="checkbox" checked={st.app} disabled={!st.screen} onChange={(e) => void run(() => Lock.setApp({ on: e.target.checked }))} />
        <span className="grow">Journal을 열 때 지문 확인</span>
      </label>
      <p className="dim">{st.screen ? '지문이 안 되면 휴대폰의 화면 잠금(PIN, 패턴)으로 열 수 있습니다. 1분 안에 돌아오면 다시 묻지 않습니다. 최근 앱 화면에서도 노트가 가려집니다.' : '휴대폰 설정에서 화면 잠금을 먼저 정해 주세요.'}</p>
      {st.app && <p className="dim">위젯, 알림, 삼성 검색에는 노트의 제목이 그대로 보입니다. 보이지 않게 하려면 위젯을 치우고 삼성 검색 설정을 꺼 주세요.</p>}
      {vault && (
        <>
          <label className="check-row">
            <input type="checkbox" checked={st.vault} disabled={st.finger !== 'ok' && !st.vault} onChange={(e) => (e.target.checked ? setAsking(true) : void run(Lock.forgetVault))} />
            <span className="grow">잠겨진 노트를 지문으로 열기</span>
          </label>
          {st.finger !== 'ok' && <p className="dim">{st.finger === 'empty' ? '휴대폰 설정에서 지문을 먼저 등록해 주세요.' : '이 휴대폰은 지문으로 잠그는 기능을 지원하지 않습니다.'}</p>}
          {asking && !st.vault && (
            <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void keep(); }}>
              <p className="dim">잠금 비밀번호를 한 번 확인한 다음 지문을 묻습니다. 비밀번호로도 계속 열 수 있습니다.</p>
              <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="잠금 비밀번호" aria-label="잠금 비밀번호" autoComplete="current-password" autoFocus />
              <div className="field-row">
                <button type="submit" className="btn" disabled={!pw || busy}>{busy ? '확인 중…' : '켜기'}</button>
                <button type="button" className="btn ghost" onClick={() => { setAsking(false); setPw(''); setMsg(''); }}>취소</button>
              </div>
            </form>
          )}
          <p className="dim">휴대폰에 지문을 새로 등록하면 저절로 꺼지므로, 그때는 비밀번호로 다시 켜 주세요.</p>
        </>
      )}
      {msg && <p className="error">{msg}</p>}
    </section>
  );
}
