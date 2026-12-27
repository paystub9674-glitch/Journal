import { LockKeyhole, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getState, openSafe, toast, useStore } from '../core/store';
import { useDevice } from './device';
import { say } from './DropboxLogin';
import { Backdrop, useKeep } from './Modal';
import { QrLogin } from './QrLogin';

/** @param guest 처음 로그인한 기기였다 */
const opened = (guest = false) => {
  const { lite } = getState().safe;
  toast(lite ? '로그인했습니다' : guest ? '로그인했습니다. 암호화한 메모만 보는 연결이 없어 드롭박스 전체에 연결했습니다. 왼쪽 메뉴의 ‘클로드 연결’에서 끊을 수 있습니다' : '이 기기를 열었습니다. 이어서 동기화합니다');
};

/** 종이에 적어 둔 복구 열쇠를 넣는 칸 */
export function SafeForm({ done, focus }: { done?: () => void; focus?: boolean }) {
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setErr('');
    const { guest } = getState().safe;
    try {
      if (!(await openSafe(typed))) return setErr('복구 열쇠가 맞지 않습니다. 빠지거나 바뀐 글자가 없는지 종이와 견주어 주세요');
      opened(guest);
      done?.();
    } catch (e) {
      setErr(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <input autoFocus={focus} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="복구 열쇠 (4자씩 7묶음)" aria-label="복구 열쇠" autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} disabled={busy} />
      {err && <p className="error" role="alert">{err}</p>}
      <div className="field-row"><button type="submit" className="btn" disabled={busy || !typed}>{busy ? '확인하는 중…' : '열기'}</button></div>
    </form>
  );
}
/** 다른 기기에서 암호화한 뒤 이 기기를 여는 두 가지 방법 */
export function SafeOpen({ done, focus }: { done?: () => void; focus?: boolean }) {
  const { phone } = useDevice();
  const spare = <><p>종이에 적어 둔 <b>복구 열쇠</b>를 넣습니다. 띄어쓰기와 대소문자는 구별하지 않습니다.</p><SafeForm done={done} focus={focus} /></>;
  const qr = <QrLogin done={() => { opened(); done?.(); }} />;
  return (
    <>
      <p>다른 기기에서 드롭박스의 메모를 암호화했습니다. 이 기기를 한 번만 열어 주면 이어서 동기화합니다. 그때까지 여기서 쓴 메모는 이 기기에 그대로 있다가 연 다음에 올라갑니다.</p>
      {phone ? spare : qr}
      <details>
        <summary>{phone ? '암호화한 휴대폰으로 QR 찍기' : '휴대폰 대신 복구 열쇠 넣기'}</summary>
        {phone ? qr : spare}
      </details>
    </>
  );
}

/** 암호화한 것을 알게 되면 한 번 묻는다. 나중에 하면 설정과 왼쪽 메뉴의 Sync에서 열 수 있다. */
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
    <div className="ask-save safe-ask" role="dialog" aria-label="암호화한 메모 열기" ref={box} tabIndex={-1} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); close(); } }}>
      <div className="editor-top"><LockKeyhole size={19} aria-hidden /><h2 className="grow">이 기기를 열어 주세요</h2><button type="button" className="icon" onClick={close} aria-label="나중에"><X size={20} /></button></div>
      <SafeOpen focus />
    </div>
  );
}
