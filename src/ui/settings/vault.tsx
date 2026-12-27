/* 설정: 메모 잠금의 비밀번호 */
import { useState } from 'react';
import { useStore, changeVaultPassword, toast, lockNow } from '../../core/store';
import { VaultForm } from '../VaultForm';

export function VaultPart() {
  const vault = useStore((s) => s.meta.vault);
  const unlocked = useStore((s) => s.unlocked);
  const [changing, setChanging] = useState(false);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [msg, setMsg] = useState('');
  const change = async () => {
    if (b.length < 6) return setMsg('새 비밀번호는 6자 이상으로 정해 주세요');
    if (!(await changeVaultPassword(a, b))) return setMsg('지금 비밀번호가 맞지 않습니다');
    setChanging(false);
    setA('');
    setB('');
    setMsg('');
    toast('잠금 비밀번호를 바꿨습니다');
  };
  return (
    <section>
      <h3>메모 잠금</h3>
      <p className="dim">잠겨진 메모는 본문과 첨부가 암호화되어 드롭박스에도 읽을 수 없는 상태로 올라갑니다. 이미 드롭박스에 올라간 메모를 잠그면, 잠그기 전 내용이 드롭박스 버전 기록에 한동안 남을 수 있습니다. 업무위키로 이미 정리된 내용도 문서에 남습니다. 저장한 웹페이지도 함께 암호화합니다.</p>
      {!vault ? (
        <VaultForm quiet />
      ) : changing ? (
        <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void change(); }}>
          <input type="password" value={a} onChange={(e) => setA(e.target.value)} placeholder="지금 비밀번호" aria-label="지금 비밀번호" autoComplete="current-password" />
          <input type="password" value={b} onChange={(e) => setB(e.target.value)} placeholder="새 비밀번호" aria-label="새 비밀번호" autoComplete="new-password" />
          {msg && <p className="error">{msg}</p>}
          <div className="field-row">
            <button type="submit" className="btn">바꾸기</button>
            <button type="button" className="btn ghost" onClick={() => setChanging(false)}>취소</button>
          </div>
        </form>
      ) : (
        <div className="field-row">
          {unlocked && <button type="button" className="btn" onClick={lockNow}>지금 모두 잠그기</button>}
          <button type="button" className="btn ghost" onClick={() => setChanging(true)}>비밀번호 바꾸기</button>
        </div>
      )}
    </section>
  );
}
