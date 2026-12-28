import { MonitorSmartphone, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { allowUrl } from '../core/dropbox';
import { Lock } from '../core/native';
import { readAsk, type Ask } from '../core/pair';
import { getState, lastPick, letIn, relink, syncNow, takeBack, taken, useStore } from '../core/store';
import { say } from './DropboxLogin';
import { Backdrop, useKeep } from './Modal';
import { PickRoom, type Choice } from './PickRoom';
import { hourOf } from './Room';
import { AppStep } from './SafePart';

/** QR을 띄운 화면이 받아 가기를 기다리는 시간 */
const PATIENCE = 40_000;
type Step = 'ask' | 'busy' | 'link' | 'code' | 'done';

/** 카메라로 찍은 QR의 기기에 로그인을 허용할지 묻는다. 휴대폰 앱에만 나온다. */
export function LetIn({ text, close, toSafe }: { text: string; close: () => void; toSafe?: () => void }) {
  const safe = useStore((s) => s.safe);
  const auth = useStore((s) => !!s.auth);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [step, setStep] = useState<Step>('ask');
  const [msg, setMsg] = useState('');
  const [url, setUrl] = useState('');
  const [pick, setPick] = useState<Choice>({ whole: false, folders: [], files: true });
  /** 고른 폴더의 메모를 다 보냈는지 */
  const [sent, setSent] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useKeep(box);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // 지난번에 고른 폴더를 미리 골라 둔다. 먼저 보이고 나중에 채우면 그 사이에 고른 것이 지워진다
  useEffect(() => {
    void Promise.all([readAsk(text), lastPick().catch(() => ({ folders: [], files: true }))]).then(([a, p]) => {
      if (!a) return setMsg('Journal의 로그인 QR이 아닙니다');
      // 드롭박스에 이미 로그인한 화면이면 열쇠만 건네므로 고를 것이 없다
      setPick({ whole: a.way === 'dropbox', ...p });
      setAsk(a);
    });
  }, [text]);

  const give = async (a: Ask) => {
    setMsg('');
    setStep('busy');
    try {
      const b = await letIn(a, pick.whole ? undefined : { folders: pick.folders, files: pick.files });
      if (!b) return setStep('link');
      // 그 화면이 받아 가는 동안 메모를 보내기 시작한다
      if (!pick.whole) void syncNow().then(() => live.current && setSent(getState().sync.status === 'idle'));
      if (a.way === 'code') {
        // 그 화면의 통신을 누가 들여다보아도 오래가는 연결은 지나가지 않게, 몇 시간이면 끝나는 것만 받게 한다
        setUrl(allowUrl(b.app!.appKey, a.challenge!, { token_access_type: 'online' }));
        return setStep('code');
      }
      for (const end = Date.now() + PATIENCE; Date.now() < end; ) {
        await new Promise((r) => setTimeout(r, 1500));
        if (await taken(a).catch(() => false)) return setStep('done');
      }
      await takeBack(a);
      throw new Error('그 화면이 받아 가지 않았습니다. 시간이 지난 QR이면 새 QR을 띄워 다시 찍고, 그래도 안 되면 그 화면에서 ‘코드로 로그인’을 눌러 주세요');
    } catch (e) {
      if (live.current) { setMsg(say(e)); setStep('ask'); }
    }
  };
  const allow = async () => {
    try {
      if (!(await Lock.state()).screen) return setMsg('이 휴대폰에 화면 잠금이 없습니다. 휴대폰의 설정에서 지문이나 PIN을 켠 다음 다시 찍어 주세요');
      await Lock.confirm({ title: '로그인 허용', text: `화면의 숫자가 ${ask!.number}인 기기` });
    } catch {
      return setMsg('본인 확인을 취소했습니다');
    }
    await give(ask!);
  };

  const no = !auth || safe.need ? '이 휴대폰에서 아직 로그인하지 않았거나 메모를 열지 않았습니다. 먼저 여기서 로그인한 다음 다시 찍어 주세요' : !safe.on ? '아직 메모를 암호화하지 않았습니다. 이 휴대폰에서 먼저 암호화하면 다른 기기를 QR로 로그인시킬 수 있습니다' : safe.lite ? '이 기기에는 암호화한 메모만 연결되어 있습니다. 클로드를 연결한 휴대폰으로 찍어 주세요' : '';
  const until = safe.lent?.until;
  const none = !pick.whole && !pick.folders.length;
  const canStart = auth && !safe.on && !safe.need && !!toSafe;
  return (
    <Backdrop close={() => step !== 'busy' && close()} late>
      <div className="ask-save let-in" role="dialog" aria-label="로그인 허용" ref={box} tabIndex={-1}>
        <div className="editor-top"><MonitorSmartphone size={19} aria-hidden /><h2 className="grow">로그인 허용</h2><button type="button" className="icon" data-close disabled={step === 'busy'} onClick={close} aria-label="닫기"><X size={20} /></button></div>
        {no && !msg ? (
          <>
            <p>{no}</p>
            <button type="button" className="btn" onClick={() => { close(); if (canStart) toSafe?.(); }}>{canStart ? '암호화하러 가기' : '닫기'}</button>
          </>
        ) : step === 'link' ? <AppStep why="로그인하는 기기에 건넬 연결이 없습니다. 드롭박스에서 한 번 허용하면 다음부터는 묻지 않습니다." back={close} done={async (a) => { await relink(a); await give(ask!); }} />
        : step === 'code' ? (
          <>
            <p>아래를 눌러 드롭박스에서 <b>허용</b>을 누르고, 나온 코드를 로그인하려는 화면에 적으세요. 한 번만 쓸 수 있고 그 화면에서만 통하는 코드입니다.</p>
            <button type="button" className="btn" onClick={() => window.open(url, '_blank')}>드롭박스에서 코드 보기</button>
            {!pick.whole && <Sending sent={sent} />}
            <button type="button" className="btn ghost" onClick={close}>끝냈습니다</button>
          </>
        ) : step === 'done' ? (
          <>
            {pick.whole ? <p role="status">로그인했습니다. 그 기기에는 암호화한 메모만 보입니다. 다 쓰면 그 기기에서 로그아웃하세요.</p>
              : <><p role="status">로그인했습니다. 고른 폴더의 메모만 보이고, {until ? <><b>{hourOf(until)}</b>까지 쓸 수 있습니다. </> : ''}창을 닫으면 로그아웃됩니다.</p><Sending sent={sent} /></>}
            <button type="button" className="btn" onClick={close}>닫기</button>
          </>
        ) : ask ? (
          <>
            <p>로그인하려는 화면에 이 숫자가 보이나요?</p>
            <p className="pair-number">{ask.number}</p>
            <p className="dim">지금 내 앞에 있는 화면의 QR을 찍었을 때만 허용하세요. 남이 보낸 그림이나 주소라면 닫으세요.{ask.way === 'dropbox' && ' 허용하면 그 화면에서 메모를 모두 볼 수 있습니다.'}</p>
            {ask.way !== 'dropbox' && <PickRoom value={pick} set={setPick} />}
            {msg && <p className="error" role="alert">{msg}</p>}
            <button type="button" className="btn" disabled={step === 'busy' || none} onClick={() => void allow()}>{step === 'busy' ? '보내는 중…' : none ? '열 폴더를 고르세요' : pick.whole ? '같습니다. 모두 허용' : '같습니다. 허용'}</button>
            <button type="button" className="btn ghost" disabled={step === 'busy'} onClick={close}>아니요</button>
          </>
        ) : <p className={msg ? 'error' : 'dim'} role={msg ? 'alert' : undefined}>{msg || '확인하는 중…'}</p>}
      </div>
    </Backdrop>
  );
}

/** 고른 폴더의 메모를 보내는 동안. 휴대폰이 앱을 멈추면 보내기도 멈춘다 */
export function Sending({ sent }: { sent?: boolean }) {
  const carry = useStore((s) => s.carry);
  if (!carry) return sent ? <p className="dim" role="status">메모를 모두 보냈습니다.</p> : sent === false ? <p className="dim" role="status">메모를 보내는 중입니다. 이 화면을 닫지 마세요.</p> : null;
  return (
    <div role="status">
      <p>{carry.what === 'notes' ? '메모를' : '사진과 파일을'} 보내는 중 {carry.done.toLocaleString()} / {carry.all.toLocaleString()}</p>
      <progress className="wide-bar" value={carry.done} max={carry.all} aria-label="보내는 중" />
      <p className="dim">다 보낼 때까지 이 화면을 켜 두세요. 도중에 닫아도 다음에 Journal을 열면 이어서 보냅니다.</p>
    </div>
  );
}
