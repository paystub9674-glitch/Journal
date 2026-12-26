import { ArrowRight, Check, Delete, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { Board } from './board';
import type { PadInfo } from './pad';

const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0'];
/** 누르는 순간 듣는다. 자판이나 보조 기술로 누른 것은 click으로만 온다. */
const press = (f: () => void) => ({
  onPointerDown: (e: React.PointerEvent) => { if (e.button === 0) { e.preventDefault(); f(); } },
  onClick: (e: React.MouseEvent) => { if (!e.detail) f(); }
});

/** 벽의 치수를 적는 큰 숫자판. 삼성 자판을 띄우지 않으며, 재고 있는 벽을 가리지 않는 쪽에 뜬다. */
export function Keypad({ info, board }: { info: PadInfo; board: Board }) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(false);
  const { pad } = board;

  useLayoutEffect(() => {
    const el = ref.current!;
    const room = el.parentElement!.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = el;
    // 휴대폰에서는 화면 아래를 모두 쓴다
    if (w > room.width - 60) return board.showPad({ bottom: h });
    const b = board.padBox();
    if (!b) return;
    /** 그쪽에 두면 벽을 얼마나 가리는지 */
    const over = (onLeft: boolean) => {
      const [x0, x1] = onLeft ? [0, w + 16] : [room.width - w - 16, room.width];
      return Math.max(0, Math.min(b[2], x1) - Math.max(b[0], x0)) * Math.max(0, b[3] - Math.max(b[1], room.height - h - 16));
    };
    const side = over(left) ? (over(!left) < over(left) ? !left : left) : left;
    setLeft(side);
    board.showPad(over(side) ? { [side ? 'left' : 'right']: w + 16 } : {});
    // 벽이 바뀔 때만 자리를 다시 잡는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.n]);

  return (
    <div className={`keypad${left ? ' left' : ''}`} ref={ref} role="group" aria-label="치수 적기">
      <div className={`keypad-value${info.typed || !info.text ? '' : ' old'}`} aria-live="polite" aria-label="적은 치수"><b>{info.text || <span className="dim">길이</span>}</b> <span className="dim">mm</span></div>
      {info.whole !== null && (
        <div className="keypad-part">
          <button type="button" className={`btn ghost${info.whole ? ' on' : ''}`} aria-pressed={info.whole} onClick={() => pad.setWhole(true)}>벽 전체</button>
          <button type="button" className={`btn ghost${info.whole ? '' : ' on'}`} aria-pressed={!info.whole} onClick={() => pad.setWhole(false)}>이 칸만</button>
        </div>
      )}
      <div className="keypad-keys">
        {KEYS.map((k) => <button type="button" key={k} aria-label={`숫자 ${k}`} {...press(() => pad.key(k))}>{k}</button>)}
        <button type="button" aria-label="한 자 지움" data-t="지움" {...press(() => pad.back())}><Delete size={24} /></button>
      </div>
      <div className="keypad-end">
        {info.has && <button type="button" className="btn ghost" aria-label="이 치수 지우기" data-t="삭제" title="이 치수 지우기" onClick={() => pad.drop()}><Trash2 size={19} /></button>}
        <button type="button" className="btn ghost" disabled={!info.next} onClick={() => pad.next()}>다음 벽 <ArrowRight size={17} /></button>
        <button type="button" className="btn" data-close onClick={() => pad.close()}><Check size={18} /> 확인</button>
      </div>
    </div>
  );
}
