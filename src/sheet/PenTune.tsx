import { useCallback, useEffect, useRef, useState, type PointerEvent as Press } from 'react';
import { toast } from '../core/store';
import { Backdrop } from '../ui/Modal';
import { paintInk, type Stroke } from './ink';
import { Feeler, isExact, tiltOf, wayOfPen, type Nib } from './nibs';
import { GAP, Spine } from './ribbon';
import { measure, Steady, type Dot, type Tune } from './tune';

const BOXES = [
  ['살살', '힘을 빼고 가볍게'],
  ['보통', '평소에 쓰는 힘으로'],
  ['세게', '힘주어 굵게'],
  ['천천히 곧게', '왼쪽에서 오른쪽으로 천천히 한 줄']
] as const;
const HIGH = 92;

function strokeOf(dots: Dot[], nib: Nib, tune: Tune | null): Stroke {
  const feel = new Feeler(nib, true, tune);
  const calm = Steady.of(tune);
  const spine = isExact(nib) ? new Spine(GAP) : null;
  const p: number[] = [];
  for (const d of dots) {
    const { x, y } = calm?.next(d.x, d.y, d.t) ?? d;
    const r = feel.next(d.x, d.y, d.t, d.f, d.tilt, d.way);
    if (p.length) feel.settle(p);
    if (spine) spine.add(p, x, y, r);
    else p.push(x, y, r);
  }
  return { id: 'tune', t: 'pen', c: '#1d2321', w: 3, b: nib, ...(spine ? { v: 2 } : {}), p, at: 0, ms: 0 };
}

/** 한 칸. 펜으로 쓴 것만 받는다. */
function Pad({ name, hint, dots, nib, tune, add }: { name: string; hint: string; dots: Dot[][]; nib: Nib; tune: Tune | null; add: (d: Dot[]) => void }) {
  const c = useRef<HTMLCanvasElement>(null);
  const live = useRef<{ id: number; dots: Dot[] } | null>(null);
  const draw = useCallback(() => {
    const el = c.current;
    const g = el?.getContext('2d');
    if (!el || !g) return;
    const k = Math.min(3, devicePixelRatio || 1);
    Object.assign(el, { width: el.clientWidth * k, height: el.clientHeight * k });
    g.setTransform(k, 0, 0, k, 0, 0);
    paintInk(g, [...dots, ...(live.current ? [live.current.dots] : [])].map((d) => strokeOf(d, nib, tune)));
  }, [dots, nib, tune]);
  useEffect(draw, [draw]);
  const at = (e: PointerEvent): Dot => {
    const b = c.current!.getBoundingClientRect();
    return { x: e.clientX - b.x, y: e.clientY - b.y, t: e.timeStamp, f: Math.min(1, e.pressure), tilt: tiltOf(e), way: wayOfPen(e) };
  };
  const down = (e: Press) => {
    if (e.pointerType !== 'pen') return void toast('펜으로 써야 힘을 잴 수 있습니다');
    e.currentTarget.setPointerCapture(e.pointerId);
    live.current = { id: e.pointerId, dots: [at(e.nativeEvent)] };
    draw();
  };
  const move = (e: Press) => {
    if (live.current?.id !== e.pointerId) return;
    const all = e.nativeEvent.getCoalescedEvents?.() ?? [];
    live.current.dots.push(...(all.length ? all : [e.nativeEvent]).map(at));
    draw();
  };
  const up = (e: Press) => {
    const l = live.current;
    if (l?.id !== e.pointerId) return;
    live.current = null;
    // 잘못 찍은 점은 세지 않는다
    if (l.dots.length > 3) add(l.dots);
    else draw();
  };
  return (
    <div className="tune-pad">
      <b>{name}</b> <span className="dim">{hint}</span>
      <canvas ref={c} style={{ height: HIGH }} aria-label={`${name} 쓰는 칸`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
    </div>
  );
}

/** 네 칸에 써 본 것으로 필압과 손떨림을 맞춘다 */
export function PenTune({ nib, now, lent, save, close }: { nib: Nib; now: Tune | null; lent: boolean; save: (t: Tune | null) => void; close: () => void }) {
  const [dots, setDots] = useState<Dot[][][]>(() => BOXES.map(() => []));
  const full = dots.every((d) => d.length);
  const got = full ? measure(dots[0], dots[1], dots[2], dots[3]) : null;
  const tune = got && typeof got !== 'string' ? got : null;
  return (
    <Backdrop close={close}>
      <div className="reads tune" role="dialog" aria-label="필압과 손떨림 맞추기">
        <h2>필압과 손떨림 맞추기</h2>
        <p className="dim">칸마다 아무 글이나 한두 번 써 보세요. 만년필, 볼펜, 붓펜에 적용되고, 연필에는 손떨림만 적용됩니다. 기본 펜은 그대로입니다. 맞춘 값은 드롭박스로 나누어, 아직 맞추지 않은 기기에서도 씁니다.</p>
        <div className="tune-pads">
          {BOXES.map(([name, hint], i) => <Pad key={name} name={name} hint={hint} dots={dots[i]} nib={nib} tune={tune} add={(d) => setDots((l) => l.map((x, k) => (k === i ? [...x, d] : x)))} />)}
        </div>
        {typeof got === 'string' ? <p className="error">{got}</p> : <p>{tune ? '맞춘 값으로 다시 그렸습니다. 마음에 들면 저장하세요.' : now ? lent ? '다른 기기에서 맞춘 값을 쓰고 있습니다. 여기서 맞추면 이 기기의 값을 따로 씁니다.' : '이미 맞춘 값을 쓰고 있습니다.' : '네 칸을 모두 쓰면 맞춘 모습을 보여 드립니다.'}</p>}
        <div className="gauge-row">
          {now && <button type="button" className="btn ghost" onClick={() => { save(null); close(); }}>기본값으로</button>}
          <button type="button" className="btn ghost" disabled={!dots.some((d) => d.length)} onClick={() => setDots(BOXES.map(() => []))}>다시 쓰기</button>
          <button type="button" className="btn ghost" data-close onClick={close}>취소</button>
          <button type="button" className="btn" disabled={!tune} onClick={() => { save(tune); close(); }}>저장</button>
        </div>
      </div>
    </Backdrop>
  );
}
