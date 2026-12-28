import { useCallback, useEffect, useRef, useState } from 'react';
import { inAddress } from '../core/address';
import { Dropbox, finishBrief, newProof } from '../core/dropbox';
import { SAFE_KEY } from '../core/login';
import { takeHand } from '../core/move';
import { PASSWORD_MIN, webLock } from '../core/lock';
import { isNative } from '../core/native';
import { wait, type Bundle, type Way, type Waiting } from '../core/pair';
import { look, PROJECT, RelayError, take } from '../core/relay';
import { enter, handedToMe, useStore } from '../core/store';
import { say } from './DropboxLogin';
import { Qr } from './Qr';
import { isOffline } from '../core/net';

/** QR이 살아 있는 시간. 열어 두고 자리를 비운 화면이 남의 손에서 열리지 않게 짧게 두되, 휴대폰에서 폴더를 고를 틈은 준다. */
const LIFE = 240_000;
const EVERY = 2000;
/** QR로 로그인할 수 있게 준비되어 있는지 */
export const canQr = !!PROJECT || !!SAFE_KEY;

/**
 * 이미 로그인한 휴대폰의 카메라로 찍는 QR. 두 화면의 숫자가 같으면 같은 QR을 찍은 것이다.
 * @param fresh 아무것도 저장하지 않은 기기다. 받은 것을 저장하기 전에 브라우저 잠금 암호를 정할지 묻는다.
 */
export function QrLogin({ done, fresh }: { done?: () => void; fresh?: boolean }) {
  /** 드롭박스에는 이미 연결했고 열쇠만 받으면 된다 */
  const linked = useStore((s) => !!s.auth && !!s.safe.need);
  const [way, setWay] = useState<Way>(linked ? 'dropbox' : PROJECT ? 'relay' : 'code');
  const [round, setRound] = useState(0);
  const [w, setW] = useState<Waiting | null>(null);
  const [state, setState] = useState<'show' | 'late' | 'open' | 'lock'>('show');
  const [msg, setMsg] = useState('');
  const [key, setKey] = useState(SAFE_KEY);
  const [code, setCode] = useState('');
  const [got, setGot] = useState<Bundle | null>(null);
  const verifier = useRef('');
  const end = useRef(done);
  end.current = done;
  const again = () => { setMsg(''); setCode(''); setGot(null); setRound(round + 1); };
  /** 휴대폰이 건넨 것을 받았다 */
  const receive = useCallback(async (b: Bundle) => {
    // 고른 폴더만 여는 것이면 이 브라우저에 아무것도 적지 않으니 잠글 것도 없다
    if (fresh && !b.room && !isNative && !webLock()) { setGot(b); return setState('lock'); }
    await enter(b);
    end.current?.();
  }, [fresh]);
  const begin = async (password?: string) => {
    setMsg('');
    setState('open');
    try {
      await enter(got!, password);
      end.current?.();
    } catch (e) {
      setMsg(say(e));
      // 인터넷이 끊긴 것이면 받은 것을 그대로 두고 다시 할 수 있게 한다
      setState(isOffline(e) ? 'lock' : 'late');
    }
  };

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    setW(null);
    setState('show');
    void (async () => {
      const proof = way === 'code' ? await newProof() : null;
      verifier.current = proof?.verifier ?? '';
      const now = await wait(way, proof?.challenge);
      try {
        // 회사에서 막아 둔 곳이면 찍기 전에 안다
        if (way === 'relay') await look(now.id);
      } catch (e) {
        if (live) { setMsg(say(e)); setWay('code'); }
        return;
      }
      if (!live) return;
      setW(now);
      if (way === 'code') return;
      const until = Date.now() + LIFE;
      const see = async () => {
        if (!live) return;
        if (Date.now() > until) return setState('late');
        try {
          const text = document.visibilityState === 'visible' ? await (way === 'relay' ? take(now.id) : handedToMe(now.id)) : null;
          if (!live) return;
          if (text) {
            setState('open');
            return await receive(await now.open(text));
          }
        } catch (e) {
          if (!live) return;
          // 잠깐 끊긴 것이면 다시 본다
          if (!(e instanceof RelayError || isOffline(e))) { setMsg(say(e)); return setState('late'); }
        }
        timer = setTimeout(() => void see(), EVERY);
      };
      timer = setTimeout(() => void see(), EVERY);
    })();
    return () => { live = false; clearTimeout(timer); };
  }, [way, round, receive]);

  const typed = async () => {
    setState('open');
    setMsg('');
    try {
      let b: Bundle;
      const temp = new Dropbox(await finishBrief(key.trim(), verifier.current, code).catch((e) => {
        if (isOffline(e)) throw e;
        throw new Error('코드가 맞지 않거나 시간이 지났습니다. 새 QR을 찍어 다시 해 주세요');
      }));
      try {
        const text = await takeHand(temp, '', w!.id);
        if (!text) throw new Error('휴대폰에서 허용한 기록이 없습니다. 이 QR을 찍어 Journal에서 허용한 다음 나온 코드를 적어 주세요');
        b = await w!.open(text);
      } finally {
        // 꾸러미를 꺼내는 데만 쓰는 연결이다. 그다음부터는 건네받은 연결을 쓴다
        void temp.revoke().catch(() => {});
      }
      await receive(b);
    } catch (e) {
      setMsg(say(e));
      // 코드는 한 번만 쓸 수 있다
      if (isOffline(e)) setState('show');
      else { setCode(''); setRound(round + 1); }
    }
  };

  if (got && (state === 'lock' || state === 'open')) return <LockFirst busy={state === 'open'} msg={msg} go={(pw) => void begin(pw)} />;
  return (
    <div className="qr-login">
      <ol>
        <li>휴대폰의 <b>기본 카메라</b>로 이 그림을 찍고, 나온 주소를 눌러 <b>Journal</b>로 엽니다.</li>
        <li>휴대폰에 나온 숫자가 아래 숫자와 같으면 {way !== 'dropbox' && '열 폴더를 고르고 '}<b>허용</b>을 누른 다음 지문을 댑니다.</li>
        {way === 'code' && <li>휴대폰에서 드롭박스가 보여 주는 코드를 여기에 적습니다.</li>}
      </ol>
      <div className="qr-pair" aria-busy={!w || state === 'open'}>
        {state === 'late'
          ? <div className="qr late"><p>{msg ? '다시 해 주세요' : '시간이 지났습니다'}</p><button type="button" className="btn" onClick={again}>새 QR 보이기</button></div>
          : w ? <Qr text={inAddress(w.text)} label="휴대폰으로 찍을 로그인 QR" /> : <div className="qr late"><p className="dim">준비하는 중…</p></div>}
        <p className="pair-number" aria-label="두 화면에 같아야 하는 숫자">{(state !== 'late' && w?.number) || '··'}</p>
      </div>
      {state === 'open' && <p role="status">로그인하는 중…</p>}
      {msg && <p className="error" role="alert">{msg}</p>}
      {way === 'code' && (
        <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void typed(); }}>
          {!SAFE_KEY && <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="암호화 폴더의 App key" aria-label="암호화 폴더 App key" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} />}
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="휴대폰에 나온 코드" aria-label="휴대폰에 나온 코드" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} />
          <button type="submit" className="btn" disabled={!w || !code.trim() || !key.trim() || state === 'open'}>로그인</button>
        </form>
      )}
      {way !== 'dropbox' && PROJECT && <button type="button" className="btn ghost quiet" onClick={() => { setMsg(''); setCode(''); setWay(way === 'code' ? 'relay' : 'code'); }}>{way === 'code' ? '코드 없이 로그인' : '휴대폰에서 허용해도 열리지 않으면 코드로 로그인'}</button>}
    </div>
  );
}

/** 휴대폰에서 허용한 다음, 메모와 열쇠를 이 브라우저에 적기 전에 묻는다 */
function LockFirst({ busy, msg, go }: { busy: boolean; msg: string; go: (password?: string) => void }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [err, setErr] = useState('');
  const set = () => {
    if (a.length < PASSWORD_MIN) return setErr(`암호는 ${PASSWORD_MIN}자 이상으로 정해 주세요`);
    if (a !== b) return setErr('두 암호가 서로 다릅니다');
    setErr('');
    go(a);
  };
  return (
    <div className="qr-login">
      <p><b>휴대폰에서 허용했습니다.</b> 이제 이 브라우저에 메모가 모두 저장됩니다.</p>
      <p>남이 관리하거나 여럿이 쓰는 PC라면 암호를 정하세요. Journal을 열 때마다 묻고, 암호를 모르면 이 PC에 저장한 것을 풀 수 없습니다. 잊으면 QR로 다시 로그인하면 됩니다.</p>
      <form className="vault-form" onSubmit={(e) => { e.preventDefault(); set(); }}>
        <input type="password" autoFocus value={a} onChange={(e) => setA(e.target.value)} placeholder={`암호 (${PASSWORD_MIN}자 이상)`} aria-label="새 암호" autoComplete="new-password" disabled={busy} />
        <input type="password" value={b} onChange={(e) => setB(e.target.value)} placeholder="한 번 더" aria-label="암호 한 번 더" autoComplete="new-password" disabled={busy} />
        {(err || msg) && <p className="error" role="alert">{err || msg}</p>}
        <button type="submit" className="btn" disabled={busy || !a}>{busy ? '로그인하는 중…' : '암호 정하고 열기'}</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => go()}>암호 없이 열기</button>
      </form>
    </div>
  );
}
