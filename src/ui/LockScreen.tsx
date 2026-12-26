import { LockKeyhole } from 'lucide-react';
import { useState } from 'react';
import { forget, openLock, webLock } from '../core/lock';

/** 이 브라우저를 잠갔을 때 Journal 대신 보이는 화면. open이 없으면 잠그는 중이다. */
export function LockScreen({ open }: { open?: () => void }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);
  /** 회사 PC는 암호화한 폴더의 암호로 연다 */
  const work = !!webLock()?.work;
  const go = async () => {
    setBusy(true);
    setErr('');
    if (await openLock(pw)) return open!();
    setBusy(false);
    setPw('');
    setErr(work ? '암호가 맞지 않습니다. 집에서 암호를 바꿨다면 옛 암호로 한 번 열어 주세요' : '암호가 맞지 않습니다');
  };
  return (
    <main className="web-lock">
      <LockKeyhole size={30} aria-hidden />
      <h1>Journal</h1>
      {!open ? <p className="dim">잠그는 중…</p> : lost ? (
        <>
          {work && <p>종이에 적어 둔 <b>복구 열쇠</b>를 암호 칸에 넣어도 열립니다. 그런 다음 집에서 쓰는 기기에서 암호를 새로 정하세요. 복구 열쇠가 없어도 이 브라우저만 지우고 새 암호로 다시 연결할 수 있습니다.</p>}
          {!work && <p>암호는 어디에도 저장하지 않으므로 찾을 수 없습니다. 이 브라우저에 저장한 것을 모두 지우고 드롭박스에 다시 연결하면 메모를 되찾을 수 있습니다.</p>}
          <p className="warn">드롭박스에 올리지 못한 글은 사라집니다.{!work && ' 드롭박스에 연결하지 않고 썼다면 모든 메모가 사라집니다.'}</p>
          <div className="field-row">
            <button type="button" className="btn danger" onClick={() => window.confirm('이 브라우저에 저장한 Journal 자료를 모두 지울까요? 되돌릴 수 없습니다.') && void forget()}>모두 지우고 다시 시작</button>
            <button type="button" className="btn ghost" onClick={() => setLost(false)}>돌아가기</button>
          </div>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder={work ? '암호 또는 복구 열쇠' : '암호'} aria-label="브라우저 잠금 암호" autoComplete="current-password" disabled={busy} />
          <button type="submit" className="btn" disabled={busy || !pw}>{busy ? '여는 중…' : '열기'}</button>
          {err && <p className="error" role="alert">{err}</p>}
          <button type="button" className="btn ghost quiet" onClick={() => setLost(true)}>암호를 잊었습니다</button>
        </form>
      )}
    </main>
  );
}
