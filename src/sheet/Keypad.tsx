import { ArrowRight, Check, Delete, PenLine, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Board } from './board';
import type { CircleInfo } from './circle';
import type { LineInfo } from './draft';
import type { PadInfo } from './pad';
import { ROOMS, type RoomInfo } from './rooms';
import { Thumb } from './SymDrawer';
import type { Art } from './symbols';

const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0'];
/** 누르는 순간 듣는다. 자판이나 보조 기술로 누른 것은 click으로만 온다. */
const press = (f: () => void) => ({
  onPointerDown: (e: React.PointerEvent) => { if (e.button === 0) { e.preventDefault(); f(); } },
  onClick: (e: React.MouseEvent) => { if (!e.detail) f(); }
});

/** 종이 위에 뜨는 숫자판. 삼성 자판을 띄우지 않으며, 재고 있는 벽이나 방을 가리지 않는 쪽에 뜬다. n이 바뀌면 자리를 다시 잡는다. */
function Panel({ board, n, label, children }: { board: Board; n: number; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(false);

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
  }, [n]);

  return <div className={`keypad${left ? ' left' : ''}`} ref={ref} role="group" aria-label={label}>{children}</div>;
}
const Keys = ({ to }: { to: { key: (d: string) => void; back: () => void } }) => (
  <div className="keypad-keys">
    {KEYS.map((k) => <button type="button" key={k} aria-label={`숫자 ${k}`} {...press(() => to.key(k))}>{k}</button>)}
    <button type="button" aria-label="한 자 지움" {...press(() => to.back())}><Delete size={24} /></button>
  </div>
);

/** 벽의 치수나 문, 창의 너비를 적는다 */
export function Keypad({ info, board }: { info: PadInfo; board: Board }) {
  const { pad } = board;
  return (
    <Panel board={board} n={info.n} label="치수 적기">
      <div className={`keypad-value${info.typed || !info.text ? '' : ' old'}`} aria-live="polite" aria-label="적은 치수"><b>{info.text || <span className="dim">{info.open ? '너비' : '길이'}</span>}</b> <span className="dim">mm</span></div>
      {info.whole !== null && (
        <div className="keypad-part">
          <button type="button" className={`btn ghost${info.whole ? ' on' : ''}`} aria-pressed={info.whole} onClick={() => pad.setWhole(true)}>벽 전체</button>
          <button type="button" className={`btn ghost${info.whole ? '' : ' on'}`} aria-pressed={!info.whole} onClick={() => pad.setWhole(false)}>이 칸만</button>
        </div>
      )}
      <Keys to={pad} />
      <div className="keypad-end">
        {info.has && <button type="button" className="btn ghost" aria-label="이 치수 지우기" title="이 치수 지우기" onClick={() => pad.drop()}><Trash2 size={19} /></button>}
        <button type="button" className="btn ghost" disabled={!info.next} onClick={() => pad.next()}>{info.open ? '다음 문·창' : '다음 벽'} <ArrowRight size={17} /></button>
        <button type="button" className="btn" data-close onClick={() => pad.close()}><Check size={18} /> 확인</button>
      </div>
    </Panel>
  );
}

/** 제도펜으로 그은 선의 길이를 적는다. 적지 않으면 그은 만큼 놓인다. */
export function LineCard({ info, board }: { info: LineInfo; board: Board }) {
  const { lines } = board;
  return (
    <Panel board={board} n={info.n} label="선 길이 적기">
      <div className={`keypad-value${info.typed ? '' : ' old'}`} aria-live="polite" aria-label="선 길이"><span className="dim">길이</span><b>{info.text || info.drawn}</b> <span className="dim">mm</span></div>
      {info.stops.length > 0 && (
        <div className="line-stops">
          {info.stops.map((s) => <button type="button" key={s.label} className="btn ghost" {...press(() => lines.take(s.mm))}><span className="dim">{s.label}</span> {s.mm.toLocaleString('ko-KR')}</button>)}
        </div>
      )}
      <Keys to={lines} />
      {info.note && <p className="line-note">{info.note}</p>}
      <div className="keypad-end">
        <button type="button" className="btn ghost" aria-label="이 선 버리기" title="이 선 버리기" onClick={() => lines.drop()}><Trash2 size={19} /></button>
        <button type="button" className="btn ghost" data-close onClick={() => lines.close()}><Check size={17} /> 끝내기</button>
        <button type="button" className="btn" onClick={() => board.lineNext()}>다음 선 <ArrowRight size={17} /></button>
      </div>
    </Panel>
  );
}

/** 원의 반지름이나 지름을 적는다. 적지 않으면 끈 만큼 놓인다. */
export function CircleCard({ info, board, setDia }: { info: CircleInfo; board: Board; setDia: (on: boolean) => void }) {
  const { circle } = board;
  const name = info.dia ? '지름' : '반지름';
  return (
    <Panel board={board} n={info.n} label="원 크기 적기">
      <div className={`keypad-value${info.typed ? '' : ' old'}`} aria-live="polite" aria-label="원 크기"><span className="dim">{name}</span><b>{info.text || info.drawn}</b> <span className="dim">mm</span></div>
      <div className="keypad-part">
        <button type="button" className={`btn ghost${info.dia ? '' : ' on'}`} aria-pressed={!info.dia} onClick={() => setDia(false)}>반지름</button>
        <button type="button" className={`btn ghost${info.dia ? ' on' : ''}`} aria-pressed={info.dia} title="지름으로 적기 (D)" onClick={() => setDia(true)}>지름</button>
      </div>
      <Keys to={circle} />
      <div className="keypad-end">
        <button type="button" className="btn ghost" aria-label="이 원 버리기" title="이 원 버리기" onClick={() => circle.drop()}><Trash2 size={19} /></button>
        <button type="button" className="btn" data-close onClick={() => circle.close()}><Check size={18} /> 확인</button>
      </div>
    </Panel>
  );
}

/** 문이나 창의 너비를 직접 적는다 */
export function WideCard({ label, now, board, save, close }: { label: string; now: number; board: Board; save: (mm: number) => void; close: () => void }) {
  const [wide, setWide] = useState('');
  return (
    <Panel board={board} n={0} label={`${label} 적기`}>
      <div className={`keypad-value${wide ? '' : ' old'}`} aria-live="polite" aria-label={label}><span className="dim">{label}</span><b>{(+wide || now).toLocaleString('ko-KR')}</b> <span className="dim">mm</span></div>
      <Keys to={{ key: (d) => setWide((w) => (w + d).replace(/^0+/, '').slice(0, 5)), back: () => setWide((w) => w.slice(0, -1)) }} />
      <div className="keypad-end">
        <button type="button" className="btn ghost" onClick={close}>취소</button>
        <button type="button" className="btn" data-close onClick={() => { if (+wide >= 100) save(+wide); else close(); }}><Check size={18} /> 확인</button>
      </div>
    </Panel>
  );
}

/** 복사한 것을 얼마나 떨어뜨릴지 적는다. 마주 보는 변 사이의 빈 거리다. */
export function ApartCard({ now, board, save, close }: { /** 지난번에 적은 거리 */ now: number | null; board: Board; save: (mm: number) => void; close: () => void }) {
  const [far, setFar] = useState('');
  const mm = far ? +far : now;
  return (
    <Panel board={board} n={0} label="복사할 거리 적기">
      <div className={`keypad-value${far || now === null ? '' : ' old'}`} aria-live="polite" aria-label="복사할 거리"><span className="dim">빈 거리</span><b>{mm === null ? <span className="dim">0</span> : mm.toLocaleString('ko-KR')}</b> <span className="dim">mm</span></div>
      <Keys to={{ key: (d) => setFar((w) => (w + d).replace(/^0+(?=\d)/, '').slice(0, 6)), back: () => setFar((w) => w.slice(0, -1)) }} />
      <p className="line-note plain">0을 적으면 맞붙여 놓습니다</p>
      <div className="keypad-end">
        <button type="button" className="btn ghost" onClick={close}>취소</button>
        <button type="button" className="btn" data-close disabled={mm === null} onClick={() => save(mm!)}>쪽 고르기 <ArrowRight size={17} /></button>
      </div>
    </Panel>
  );
}

/** 방 이름을 고르고 천장 높이를 적는다. 목록에 없는 이름은 펜으로 쓴다. */
export function RoomCard({ info, board, write }: { info: RoomInfo; board: Board; write: () => void }) {
  const { rooms } = board;
  return (
    <Panel board={board} n={info.n} label="방 이름과 천장 높이">
      <div className="room-names">
        {ROOMS.map((r) => <button type="button" key={r} className={`btn ghost${info.name === r ? ' on' : ''}`} aria-pressed={info.name === r} {...press(() => rooms.name(r))}>{r}</button>)}
        <button type="button" className="btn ghost" title="목록에 없는 이름은 펜으로 쓰기" onClick={() => { rooms.close(); write(); }}><PenLine size={16} /> 쓰기</button>
      </div>
      <div className="keypad-value" aria-live="polite" aria-label="천장 높이"><span className="dim">천장 높이</span><b>{info.text || <span className="dim">CH</span>}</b> <span className="dim">mm</span></div>
      <Keys to={rooms} />
      {info.area && <p className="line-note plain room-area">{info.area} <button type="button" className="btn ghost" onClick={() => rooms.bare()}>면적 지우기</button></p>}
      <div className="keypad-end">
        {info.has && <button type="button" className="btn ghost" aria-label="이 방 이름 지우기" title="이 방 이름 지우기" onClick={() => rooms.drop()}><Trash2 size={19} /></button>}
        <button type="button" className="btn" data-close onClick={() => rooms.close()}><Check size={18} /> 확인</button>
      </div>
    </Panel>
  );
}

/** 직접 그린 것을 블록으로 담는다. 가로 길이를 적지 않으면 그린 크기 그대로 놓인다. */
export function MakeCard({ art, guess, sure, board, save, close }: { art: Art; /** 가로 길이(mm). 제도에서는 그린 크기 그대로이고, 아니면 적은 치수로 어림한 것이다. */ guess: number | null; sure?: boolean; board: Board; save: (name: string, wide: number | null) => void; close: () => void }) {
  const [name, setName] = useState('');
  const [wide, setWide] = useState('');
  return (
    <Panel board={board} n={0} label="블록으로 담기">
      <div className="make-top"><Thumb y={art} /><input type="text" aria-label="블록 이름" placeholder="이름 (비워도 됩니다)" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></div>
      <div className="keypad-value" aria-live="polite" aria-label="가로 길이"><span className="dim">가로 길이</span><b>{wide || <span className="dim">{guess ? `${sure ? '' : '약 '}${guess.toLocaleString()}` : '그린 크기'}</span>}</b> <span className="dim">mm</span></div>
      <Keys to={{ key: (d) => setWide((w) => (w + d).replace(/^0+/, '').slice(0, 5)), back: () => setWide((w) => w.slice(0, -1)) }} />
      <div className="keypad-end">
        <button type="button" className="btn ghost" onClick={close}>취소</button>
        <button type="button" className="btn" data-close onClick={() => save(name.trim(), +wide || null)}><Check size={18} /> 담기</button>
      </div>
    </Panel>
  );
}
