import { useState } from 'react';
import { setupVault, unlockVault, useStore } from '../core/store';

/** 잠금 비밀번호를 처음 만들거나, 이미 있으면 입력받는다 */
export function VaultForm({ onDone, quiet }: { onDone?: () => void; /** 다른 내용과 함께 보일 때는 커서를 가져오지 않는다 */ quiet?: boolean }) {
  const exists = useStore((s) => !!s.meta.vault);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setMsg('');
    if (!exists && a.length < 6) return setMsg('6자 이상으로 정해 주세요');
    if (!exists && a !== b) return setMsg('두 비밀번호가 서로 다릅니다');
    setBusy(true);
    try {
      if (exists) {
        if (!(await unlockVault(a))) return setMsg('비밀번호가 맞지 않습니다');
      } else await setupVault(a);
      onDone?.();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '실패했습니다');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <b>{exists ? '잠금 비밀번호 입력' : '잠금 비밀번호 만들기'}</b>
      <input type="password" value={a} onChange={(e) => setA(e.target.value)} placeholder="비밀번호" aria-label="비밀번호" autoFocus={!quiet} autoComplete={exists ? 'current-password' : 'new-password'} />
      {!exists && (
        <>
          <input type="password" value={b} onChange={(e) => setB(e.target.value)} placeholder="한 번 더 입력" aria-label="비밀번호 확인" autoComplete="new-password" />
          <p className="warn">이 비밀번호를 잊으면 잠겨진 노트를 되찾을 방법이 없습니다. 제목은 잠기지 않습니다.</p>
        </>
      )}
      {msg && <p className="error">{msg}</p>}
      <button type="submit" className="btn" disabled={busy || !a}>{busy ? '확인 중…' : exists ? '열기' : '만들기'}</button>
    </form>
  );
}
