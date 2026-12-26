import { LockKeyhole, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { openSafe, toast, useStore } from '../core/store';
import { Backdrop, useKeep } from './Modal';

/** 다른 기기에서 암호화한 뒤 이 기기에서 암호를 넣는 칸 */
export function SafeForm({ done, focus }: { done?: () => void; focus?: boolean }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setErr('');
    try {
      if (!(await openSafe(pw))) return setErr('암호가 맞지 않습니다. 복구 열쇠를 넣었다면 빠진 글자가 없는지 확인해 주세요');
      toast('암호를 확인했습니다. 이어서 동기화합니다');
      done?.();
    } catch (e) {
      setErr(e instanceof TypeError ? '인터넷 연결을 확인해 주세요' : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <input type="password" autoFocus={focus} value={pw} onChange={(e) => setPw(e.target.value)} placeholder="암호 또는 복구 열쇠" aria-label="암호화한 메모의 암호" autoComplete="current-password" disabled={busy} />
      {err && <p className="error" role="alert">{err}</p>}
      <div className="field-row"><button type="submit" className="btn" disabled={busy || !pw}>{busy ? '확인하는 중…' : '열기'}</button></div>
    </form>
  );
}
export const SAFE_WHY = '다른 기기에서 드롭박스의 메모를 암호화했습니다. 그때 정한 암호를 한 번만 넣으면 이 기기도 이어서 동기화합니다. 넣기 전까지 이 기기에서 쓴 메모는 이 기기에 그대로 있고, 넣은 다음에 올라갑니다.';

/** 암호화한 것을 알게 되면 한 번 묻는다. 나중에 하면 설정과 왼쪽 메뉴의 Sync에서 넣을 수 있다. */
export function SafeAsk() {
  const need = useStore((s) => !!s.safe.need);
  const [later, setLater] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!need) setLater(false); }, [need]);
  if (!need || later) return null;
  return (
    <Backdrop close={() => setLater(true)} late>
      <SafeDialog box={box} close={() => setLater(true)} />
    </Backdrop>
  );
}
function SafeDialog({ box, close }: { box: React.RefObject<HTMLDivElement | null>; close: () => void }) {
  useKeep(box);
  return (
    <div className="ask-save safe-ask" role="dialog" aria-label="암호화한 메모의 암호" ref={box} tabIndex={-1} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); close(); } }}>
      <div className="editor-top"><LockKeyhole size={19} aria-hidden /><h2 className="grow">암호를 넣어 주세요</h2><button type="button" className="icon" onClick={close} aria-label="나중에"><X size={20} /></button></div>
      <p>{SAFE_WHY}</p>
      <SafeForm focus done={close} />
    </div>
  );
}
