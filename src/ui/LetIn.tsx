import { MonitorSmartphone, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { allowUrl } from '../core/dropbox';
import { Lock } from '../core/native';
import { readAsk, type Ask } from '../core/pair';
import { letIn, relink, takeBack, taken, useStore } from '../core/store';
import { say } from './DropboxLogin';
import { Backdrop, useKeep } from './Modal';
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
  const box = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useKeep(box);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { void readAsk(text).then((a) => (a ? setAsk(a) : setMsg('Journal의 로그인 QR이 아닙니다'))); }, [text]);

  const give = async (a: Ask) => {
    setMsg('');
    setStep('busy');
    try {
      const b = await letIn(a);
      if (!b) return setStep('link');
      if (a.way === 'code') {
        setUrl(allowUrl(b.app!.appKey, a.challenge!));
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
            <button type="button" className="btn ghost" onClick={close}>끝냈습니다</button>
          </>
        ) : step === 'done' ? (
          <>
            <p role="status">로그인했습니다. 그 기기에는 암호화한 메모만 보입니다. 다 쓰면 그 기기에서 로그아웃하세요.</p>
            <button type="button" className="btn" onClick={close}>닫기</button>
          </>
        ) : ask ? (
          <>
            <p>로그인하려는 화면에 이 숫자가 보이나요?</p>
            <p className="pair-number">{ask.number}</p>
            <p className="dim">지금 내 앞에 있는 화면의 QR을 찍었을 때만 허용하세요. 남이 보낸 그림이나 주소라면 닫으세요. 허용하면 그 화면에서 메모를 모두 볼 수 있습니다.</p>
            {msg && <p className="error" role="alert">{msg}</p>}
            <button type="button" className="btn" disabled={step === 'busy'} onClick={() => void allow()}>{step === 'busy' ? '보내는 중…' : '같습니다. 허용'}</button>
            <button type="button" className="btn ghost" disabled={step === 'busy'} onClick={close}>아니요</button>
          </>
        ) : <p className={msg ? 'error' : 'dim'} role={msg ? 'alert' : undefined}>{msg || '확인하는 중…'}</p>}
      </div>
    </Backdrop>
  );
}
