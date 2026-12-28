/* 고른 폴더만 연 화면의 남은 시간, QR 다시 찍기, 시간이 끝났을 때 가리기 */
import { X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { report } from '../core/errors';
import { getState, logout, syncNow, toast, unsentNow, useStore } from '../core/store';
import { say } from './DropboxLogin';
import { Backdrop } from './Modal';
import { QrLogin } from './QrLogin';

/** 끝나기 이만큼 전부터 남은 시간을 보인다 */
const SOON = 15 * 60_000;
export const hourOf = (t: number) => new Date(t).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });

/** 끝나기까지 몇 분 남았는지. 넉넉하면 Infinity, 끝났으면 0, 고른 폴더만 연 화면이 아니면 null. 값이 바뀔 때만 다시 그린다 */
function useLeft(): number | null {
  const until = useStore((s) => s.safe.room?.until ?? null);
  const read = useCallback(() => {
    if (until === null) return null;
    const left = until - Date.now();
    return left > SOON ? Infinity : Math.max(0, Math.ceil(left / 60_000));
  }, [until]);
  const [left, setLeft] = useState(read);
  useEffect(() => {
    const f = () => setLeft(read());
    f();
    const t = setInterval(f, 3000);
    // 잠들었던 PC를 깨우면 바로 본다
    document.addEventListener('visibilitychange', f);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', f); };
  }, [read]);
  return left;
}
/** 시간이 끝났거나 휴대폰에서 로그아웃시켜 가려야 하는지 */
export function useOver() {
  const shut = useStore((s) => !!s.safe.room && !!s.sync.shut);
  return useLeft() === 0 || shut;
}

/** 휴대폰이 메모를 건네는 동안에는 자주 본다. 더 오지 않으면 평소대로 돌아간다 */
function useEager() {
  const id = useStore((s) => s.safe.room?.id);
  useEffect(() => {
    if (!id) return;
    let [n, end] = [-1, 0];
    const t = setInterval(() => {
      const { notes, sync } = getState();
      if (notes.length !== n) [n, end] = [notes.length, Date.now() + 3 * 60_000];
      if (Date.now() > end) clearInterval(t);
      else if (sync.status === 'idle' && document.visibilityState === 'visible') void syncNow();
    }, 4000);
    return () => clearInterval(t);
  }, [id]);
}

/** 끝나기 전에, 또는 연결이 끊겼을 때 아래에 나오는 줄 */
export function RoomLine() {
  const left = useLeft();
  const lost = useStore((s) => s.sync.status === 'lost');
  const empty = useStore((s) => !!s.safe.room && !s.notes.length);
  const [qr, setQr] = useState(false);
  useEager();
  const soon = left !== null && left > 0 && left < Infinity;
  // 필기장이나 뷰어를 크게 띄워 두면 아래의 줄이 보이지 않는다
  useEffect(() => { if (soon) toast('곧 로그아웃됩니다. 계속 쓰려면 QR을 다시 찍어 주세요', { label: 'QR 다시 찍기', run: () => setQr(true) }); }, [soon]);
  if (!left) return null;
  const text = lost ? '연결이 끝났습니다. QR을 다시 찍으면 이어서 씁니다. 여기서 쓴 글은 창을 닫기 전까지 그대로 있습니다'
    : soon ? `${left}분 뒤에 로그아웃됩니다`
    : empty ? '휴대폰이 메모를 보내면 여기에 차례로 나타납니다' : '';
  return (
    <>
      {text && (
        <div className="room-line" role="status">
          <span>{text}</span>
          {(lost || soon) && <button type="button" className="btn" onClick={() => setQr(true)}>QR 다시 찍기</button>}
        </div>
      )}
      {qr && <RoomQr close={() => setQr(false)} />}
    </>
  );
}
/** 쓰던 화면을 닫지 않고 QR을 다시 찍는다 */
export function RoomQr({ close }: { close: () => void }) {
  return (
    <Backdrop close={close}>
      <div className="ask-save let-in" role="dialog" aria-label="QR 다시 찍기">
        <div className="editor-top"><h2 className="grow">QR 다시 찍기</h2><button type="button" className="icon" data-close onClick={close} aria-label="닫기"><X size={20} /></button></div>
        <p>휴대폰에서 같은 폴더를 허용하면 지금부터 8시간 더 씁니다. 다른 폴더를 고르면 그 폴더로 바뀝니다.</p>
        <QrLogin done={() => { toast(`${hourOf(getState().safe.room!.until)}까지 쓸 수 있습니다`); close(); }} />
      </div>
    </Backdrop>
  );
}

/** 시간이 끝났거나 휴대폰에서 로그아웃시켰으면 메모를 가린다. 올리지 못한 글이 없으면 바로 로그아웃하고, 있으면 QR을 다시 찍을 때까지 들고 있는다. */
export function RoomOver() {
  const [left, setLeft] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const shut = useStore((s) => !!s.sync.shut);
  const why = shut ? '휴대폰에서 로그아웃시켜' : '시간이 끝나';
  const live = useRef(true);
  const send = useCallback(async () => {
    setLeft(null);
    try {
      // 편집기가 닫히면서 넘긴 마지막 글까지 올린다
      await new Promise((r) => setTimeout(r, 800));
      await syncNow(true);
      const n = await unsentNow();
      if (!live.current) return;
      if (n) setLeft(n);
      else await logout(true);
    } catch (e) {
      report(e, '고른 폴더만 연 화면 닫기');
      if (live.current) setLeft(await unsentNow().catch(() => 1));
    }
  }, []);
  useEffect(() => {
    live.current = true;
    void send();
    return () => { live.current = false; };
  }, [send]);
  const quit = () => window.confirm(`올리지 못한 것 ${left}개를 버리고 로그아웃할까요? 되찾을 수 없습니다.`) && void logout(true).catch((e: unknown) => setMsg(say(e)));
  return (
    <main className="sign-in" aria-label="로그인">
      <h1>Journal</h1>
      {left === null ? <p role="status" className="dim">{why} 닫는 중…</p> : (
        <>
          <p className="warn">{why} 메모를 가렸습니다. 아직 드롭박스에 올리지 못한 것이 <b>{left}개</b> 있습니다. QR을 다시 찍으면 이어서 올리고 계속 쓸 수 있습니다. 이 창을 닫으면 그 글은 사라집니다.</p>
          <QrLogin />
          {!shut && <button type="button" className="btn ghost quiet" onClick={() => void send()}>다시 올려 보기</button>}
          <button type="button" className="btn ghost quiet" onClick={quit}>버리고 로그아웃</button>
          {msg && <p className="error" role="alert">{msg}</p>}
        </>
      )}
    </main>
  );
}
