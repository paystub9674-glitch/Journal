import { LogIn, X } from 'lucide-react';
import { useRef } from 'react';
import { connect, getState, toast, useStore } from '../core/store';
import { DropboxLogin } from './DropboxLogin';
import { Backdrop, useKeep } from './Modal';

/** 왼쪽 메뉴 맨 아래의 '2차 로그인'. 드롭박스에 로그인하면 이 기기에 저장하고 모든 기능을 쓴다 */
export function SecondLogin({ close }: { close: () => void }) {
  const fresh = useStore((s) => !s.auth);
  const box = useRef<HTMLDivElement>(null);
  useKeep(box);
  return (
    <Backdrop close={close} late>
      <div className="ask-save second-login" role="dialog" aria-label="2차 로그인" ref={box} tabIndex={-1}>
        <div className="editor-top"><LogIn size={19} aria-hidden /><h2 className="grow">2차 로그인</h2><button type="button" className="icon" data-close onClick={close} aria-label="닫기"><X size={20} /></button></div>
        <DropboxLogin fresh={fresh} done={async (a) => {
          await connect(a, fresh);
          // 1차 로그인한 화면이었으면 곧 새로 열린다
          if (getState().safe.room) return;
          toast('로그인했습니다');
          close();
        }} />
      </div>
    </Backdrop>
  );
}
