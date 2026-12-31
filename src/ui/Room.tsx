/* 1차 로그인한 화면이 끝났을 때 가리기와 다시 잇기 */
import { X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { report } from '../core/errors';
import type { Hitch } from '../core/net';
import { getState, logout, syncNow, unsentNow, useStore } from '../core/store';
import { say } from './DropboxLogin';
import { Backdrop } from './Modal';
import { QrLogin } from './QrLogin';

export const hourOf = (t: number) => new Date(t).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });

/** 시간이 끝났거나 다른 기기에서 로그아웃시켜 가려야 하는지 */
export function useOver() {
  const until = useStore((s) => s.safe.room?.until ?? null);
  const shut = useStore((s) => !!s.safe.room && !!s.sync.shut);
  const read = useCallback(() => until !== null && Date.now() >= until, [until]);
  const [late, setLate] = useState(read);
  useEffect(() => {
    const f = () => setLate(read());
    f();
    if (until === null) return;
    const t = setInterval(f, 3000);
    // 잠들었던 PC를 깨우면 바로 본다
    document.addEventListener('visibilitychange', f);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', f); };
  }, [read, until]);
  return late || shut;
}

/** 다른 기기가 메모를 건네는 동안에는 자주 본다. 더 오지 않으면 평소대로 돌아간다 */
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

/** 이만큼 이어서 되지 않을 때만 알린다. 그 전에는 말없이 다시 한다 */
const PATIENCE = 15_000;
const WHY: Record<Hitch, string> = {
  away: '이 컴퓨터가 인터넷에 연결되어 있지 않습니다',
  cut: '드롭박스와의 연결이 자꾸 끊깁니다',
  slow: '드롭박스가 답하지 않습니다',
  blocked: '이 네트워크나 보안 프로그램이 드롭박스를 막고 있습니다'
};
/** 통신 문제가 PATIENCE를 넘겼으면 그 까닭과, 아직 올리지 못한 것의 수 */
function useStuck(): { why: Hitch; left: number } | null {
  const { why, since, status } = useStore((s) => s.sync);
  const [now, setNow] = useState(() => Date.now());
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (since === undefined) return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, since + PATIENCE - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [since]);
  const late = !!why && since !== undefined && now - since >= PATIENCE;
  useEffect(() => {
    if (!late) return;
    let on = true;
    void unsentNow().then((x) => on && setLeft(x), () => {});
    return () => { on = false; };
  }, [late, status]);
  return late ? { why, left } : null;
}

/** 연결이 끊겼거나 올리지 못하고 있을 때 아래에 나오는 줄. 이 화면에는 Sync 메뉴가 없어 여기서 알린다 */
export function RoomLine() {
  const room = useStore((s) => !!s.safe.room);
  const { status, message, why } = useStore((s) => s.sync);
  const empty = useStore((s) => !s.notes.length);
  const stuck = useStuck();
  const [qr, setQr] = useState(false);
  useEager();
  if (!room) return null;
  const lost = status === 'lost';
  const text = lost ? '연결이 끝났습니다. 쓴 글은 창을 닫기 전까지 그대로 있습니다'
    : stuck ? `${WHY[stuck.why]}. ${stuck.left ? `아직 올리지 못한 것이 ${stuck.left}개 있으니 창을 닫지 마세요. ` : '쓴 글은 모두 올렸습니다. '}계속 다시 해 보고 있습니다`
    : status === 'error' && !why ? `동기화하지 못했습니다: ${message}`
    : empty ? '불러오는 중…' : '';
  return (
    <>
      {text && (
        <div className="room-line" role="status">
          <span>{text}</span>
          {lost && <button type="button" className="btn" onClick={() => setQr(true)}>다시 로그인</button>}
          {(stuck || (status === 'error' && !why)) && !lost && <button type="button" className="btn" disabled={status === 'busy'} onClick={() => void syncNow()}>지금 다시 하기</button>}
        </div>
      )}
      {qr && <RoomQr close={() => setQr(false)} />}
    </>
  );
}
/** 쓰던 화면을 닫지 않고 다시 로그인한다 */
function RoomQr({ close }: { close: () => void }) {
  return (
    <Backdrop close={close}>
      <div className="ask-save let-in" role="dialog" aria-label="다시 로그인">
        <div className="editor-top"><h2 className="grow">다시 로그인</h2><button type="button" className="icon" data-close onClick={close} aria-label="닫기"><X size={20} /></button></div>
        <QrLogin done={close} />
      </div>
    </Backdrop>
  );
}

/** 시간이 끝났거나 다른 기기에서 로그아웃시켰으면 메모를 가린다. 쓰던 글을 마저 올리고 바로 첫 화면으로 간다. 올리지 못했으면 다시 로그인할 때까지 들고 있는다. */
export function RoomOver() {
  const [left, setLeft] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const shut = useStore((s) => !!s.sync.shut);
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
      report(e, '1차 로그인한 화면 닫기');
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
      {left === null ? <p role="status" className="dim">닫는 중…</p> : (
        <>
          <p className="warn">아직 올리지 못한 것이 <b>{left}개</b> 있습니다. 다시 로그인하면 이어서 올립니다. 이 창을 닫으면 사라집니다.</p>
          <QrLogin />
          {!shut && <button type="button" className="btn ghost quiet" onClick={() => void send()}>다시 올려 보기</button>}
          <button type="button" className="btn ghost quiet" onClick={quit}>버리고 로그아웃</button>
          {msg && <p className="error" role="alert">{msg}</p>}
        </>
      )}
    </main>
  );
}
