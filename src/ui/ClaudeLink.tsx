import { Check, Plug, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { connect, getState, leaveClaude, relink, toast, useStore } from '../core/store';
import { DropboxLogin, say } from './DropboxLogin';
import { Backdrop, useKeep } from './Modal';
import { AppStep } from './SafePart';

/** 왼쪽 메뉴 맨 아래의 '클로드 연결'. 암호화한 메모만 보던 기기를 드롭박스 전체에 연결해 모든 기능을 켠다. */
export function ClaudeLink({ close, toSafe }: { close: () => void; toSafe: () => void }) {
  const { lite, on } = useStore((s) => s.safe);
  const [step, setStep] = useState<'see' | 'busy' | 'link'>('see');
  const [msg, setMsg] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useKeep(box);
  const cut = async () => {
    setMsg('');
    setStep('busy');
    try {
      if (!(await leaveClaude())) return setStep('link');
      toast('클로드 연결을 끊었습니다. 이 기기에는 암호화한 메모만 남겼습니다');
      close();
    } catch (e) {
      setMsg(say(e));
      setStep('see');
    }
  };
  return (
    <Backdrop close={() => step !== 'busy' && close()} late>
      <div className="ask-save claude-link" role="dialog" aria-label="클로드 연결" ref={box} tabIndex={-1}>
        <div className="editor-top"><Plug size={19} aria-hidden /><h2 className="grow">클로드 연결</h2><button type="button" className="icon" data-close disabled={step === 'busy'} onClick={close} aria-label="닫기"><X size={20} /></button></div>
        {lite ? (
          <>
            <p>지금은 암호화한 메모만 연결되어 있습니다. 클로드를 연결하면 이 기기에서도 <b>Drive, Wiki, Proposal, Claude에게 묻기, 백업</b>까지 모두 쓸 수 있습니다.</p>
            <p className="warn">연결하는 동안 이 기기는 드롭박스 전체를 볼 수 있습니다. 여럿이 쓰거나 남이 관리하는 PC라면 연결하지 마세요. 그런 PC는 웹 통신을 풀어 볼 수 있어 드롭박스 비밀번호까지 보일 수 있습니다.</p>
            <DropboxLogin fresh={false} done={async (a) => { await connect(a); if (!getState().safe.lite) { toast('클로드를 연결했습니다'); close(); } }} />
          </>
        ) : step === 'link' ? <AppStep why="암호화한 메모만 보는 연결이 없습니다. 드롭박스에서 한 번 허용해 주세요." back={() => setStep('see')} done={async (a) => { await relink(a); await cut(); }} /> : (
          <>
            <p><Check size={16} className="inline-ok" /> 이 기기는 클로드를 연결했습니다. 드롭박스 전체와 모든 기능을 쓸 수 있습니다.</p>
            {on ? (
              <>
                <p>연결을 끊으면 암호화한 메모만 남기고, 이 기기에 받아 둔 Drive 파일과 업무위키는 지웁니다. 일기와 가계부는 숨깁니다. 언제든 다시 연결할 수 있습니다.</p>
                {msg && <p className="error" role="alert">{msg}</p>}
                <button type="button" className="btn ghost" disabled={step === 'busy'} onClick={() => void cut()}>{step === 'busy' ? '끊는 중…' : '연결 끊기'}</button>
              </>
            ) : (
              <>
                <p>메모를 암호화하면 다른 PC에서는 드롭박스에 로그인하지 않고 휴대폰으로 QR을 찍어 암호화한 메모만 쓸 수 있습니다.</p>
                <button type="button" className="btn" onClick={() => { close(); toSafe(); }}>메모 암호화 보기</button>
              </>
            )}
          </>
        )}
      </div>
    </Backdrop>
  );
}
