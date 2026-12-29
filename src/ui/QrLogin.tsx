import { useCallback, useEffect, useRef, useState } from 'react';
import { inAddress } from '../core/address';
import { Dropbox, finishBrief, newProof } from '../core/dropbox';
import { SAFE_KEY } from '../core/login';
import { takeHand } from '../core/move';
import { wait, type Bundle, type Way, type Waiting } from '../core/pair';
import { look, PROJECT, RelayError, take } from '../core/relay';
import { enter, handedToMe, useStore } from '../core/store';
import { say } from './DropboxLogin';
import { Qr } from './Qr';
import { isOffline } from '../core/net';

/** QR이 살아 있는 시간. 열어 두고 자리를 비운 화면이 남의 손에서 열리지 않게 짧게 둔다. */
const LIFE = 240_000;
const EVERY = 2000;
/**
 * 이미 로그인한 휴대폰의 카메라로 찍는 QR. 두 화면의 숫자가 같으면 같은 QR을 찍은 것이다.
 * @param first 첫 화면에 놓은 것이다. 설명과 단추를 적지 않고, 코드로 로그인할지는 바깥에서 정한다.
 */
export function QrLogin({ done, first }: { done?: () => void; first?: 'qr' | 'code' }) {
  /** 드롭박스에는 이미 연결했고 열쇠만 받으면 된다 */
  const linked = useStore((s) => !!s.auth && !!s.safe.need);
  const [way, setWay] = useState<Way>(linked ? 'dropbox' : PROJECT ? 'relay' : 'code');
  const [round, setRound] = useState(0);
  const [w, setW] = useState<Waiting | null>(null);
  const [state, setState] = useState<'show' | 'late' | 'open'>('show');
  const [msg, setMsg] = useState('');
  const [key, setKey] = useState(SAFE_KEY);
  const [code, setCode] = useState('');
  const verifier = useRef('');
  const end = useRef(done);
  end.current = done;
  const again = () => { setMsg(''); setCode(''); setRound(round + 1); };
  const turn = (to: Way) => { setMsg(''); setCode(''); setWay(to); };
  useEffect(() => { if (first === 'code') { setMsg(''); setWay('code'); } }, [first]);
  /** 휴대폰이 건넨 것을 받았다 */
  const receive = useCallback(async (b: Bundle) => {
    await enter(b);
    end.current?.();
  }, []);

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
        // 막아 둔 곳이면 찍기 전에 안다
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
        if (!text) throw new Error('허용한 기록이 없습니다. 이 QR을 찍어 허용한 다음 나온 코드를 적어 주세요');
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

  return (
    <div className="qr-login">
      <div className="qr-pair" aria-busy={!w || state === 'open'}>
        {state === 'late'
          ? <div className="qr late"><p>{msg ? '다시 해 주세요' : '시간이 지났습니다'}</p><button type="button" className="btn" onClick={again}>새 QR 보이기</button></div>
          : w ? <Qr text={inAddress(w.text)} label="로그인 QR" /> : <div className="qr late"><p className="dim">준비하는 중…</p></div>}
        <p className="pair-number" aria-label="두 화면에 같아야 하는 숫자">{(state !== 'late' && w?.number) || '··'}</p>
      </div>
      {state === 'open' && <p role="status">로그인하는 중…</p>}
      {msg && <p className="error" role="alert">{msg}</p>}
      {way === 'code' && (
        <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void typed(); }}>
          {!SAFE_KEY && <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="암호화 폴더의 App key" aria-label="암호화 폴더 App key" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} />}
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="코드" aria-label="코드" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} />
          <button type="submit" className="btn" disabled={!w || !code.trim() || !key.trim() || state === 'open'}>로그인</button>
        </form>
      )}
      {!first && way !== 'dropbox' && PROJECT && <button type="button" className="btn ghost quiet" onClick={() => turn(way === 'code' ? 'relay' : 'code')}>{way === 'code' ? '코드 없이 로그인' : '코드로 로그인'}</button>}
    </div>
  );
}
