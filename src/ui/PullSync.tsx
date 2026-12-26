import { Check, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getState, syncNow, toast } from '../core/store';
import { holding } from './dnd';
import { buzz } from './haptic';

/** 이만큼 내려오면 놓았을 때 동기화한다(px) */
const ENOUGH = 62;
/** 동기화하는 동안 목록을 내려 두는 만큼 */
const REST = 54;
/** 아무리 당겨도 이보다 더 내려오지는 않는다. 끝으로 갈수록 뻑뻑해진다. */
const MOST = 116;
const damp = (dy: number) => MOST * (1 - Math.exp(-dy / (MOST * 1.25)));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 메모 목록의 맨 위에서 손가락으로 당기면 동기화한다. 목록을 담은 칸의 맨 앞에 놓는다. */
export function PullSync() {
  const box = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<'pull' | 'busy' | 'done'>('pull');

  useEffect(() => {
    const tip = box.current!;
    const pane = tip.parentElement!;
    /** 글이 굴러가는 목록. 메모가 하나도 없으면 안내 글 */
    const body = () => pane.querySelector<HTMLElement>('.notes') ?? pane.querySelector<HTMLElement>('.empty');
    let from: { x: number; y: number } | null = null;
    let pulling = false;
    let busy = false;
    let px = 0;
    const put = (n: number, ease = false) => {
      px = n;
      tip.style.setProperty('--p', `${n}px`);
      tip.style.setProperty('--k', String(Math.min(1, n / ENOUGH)));
      tip.classList.toggle('ready', n >= ENOUGH);
      for (const el of [tip, body()]) el?.classList.toggle('settling', ease);
      const el = body();
      if (el) el.style.transform = n ? `translateY(${n}px)` : '';
      pane.classList.toggle('pulling', n > 0);
    };
    const start = (e: TouchEvent) => {
      from = null;
      const el = body();
      if (busy || e.touches.length !== 1 || !el?.contains(e.target as Node) || el.scrollTop > 0) return;
      from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const move = (e: TouchEvent) => {
      if (!from) return;
      const dx = e.touches[0].clientX - from.x;
      const dy = e.touches[0].clientY - from.y;
      if (!pulling) {
        // 메모를 길게 눌러 끌고 있거나, 옆으로 밀거나, 위로 넘기는 중이면 당기는 것이 아니다
        if (holding() || e.touches.length > 1 || dy < 0 || Math.abs(dx) > dy) {
          if (holding() || Math.abs(dx) + Math.abs(dy) > 4) from = null;
          return;
        }
        pulling = true;
      }
      if (e.cancelable) e.preventDefault();
      const was = px >= ENOUGH;
      put(damp(Math.max(0, dy)));
      if (!was && px >= ENOUGH) buzz('lift');
    };
    const sync = async () => {
      busy = true;
      setPhase('busy');
      put(REST, true);
      // 금방 끝나도 돌아가는 모습이 보이게 한다
      await Promise.all([syncNow(), wait(650)]);
      const { status, message } = getState().sync;
      if (status === 'idle') {
        setPhase('done');
        buzz('drop');
        await wait(520);
      } else
        toast(status === 'off' ? '드롭박스에 연결하면 다른 기기와 동기화합니다' : status === 'offline' ? '인터넷에 연결되어 있지 않습니다. 연결되면 동기화합니다' : status === 'lost' ? '드롭박스를 다시 연결해 주세요' : status === 'locked' ? '암호화한 메모의 암호를 넣으면 이어서 동기화합니다' : status === 'wait' ? '다른 기기에서 암호화하고 있습니다. 끝나면 동기화합니다' : `동기화하지 못했습니다: ${message}`);
      put(0, true);
      await wait(240);
      setPhase('pull');
      busy = false;
    };
    const end = () => {
      from = null;
      if (!pulling) return;
      pulling = false;
      if (px >= ENOUGH) void sync();
      else put(0, true);
    };
    pane.addEventListener('touchstart', start, { passive: true });
    pane.addEventListener('touchmove', move, { passive: false });
    pane.addEventListener('touchend', end);
    pane.addEventListener('touchcancel', end);
    return () => {
      pane.removeEventListener('touchstart', start);
      pane.removeEventListener('touchmove', move);
      pane.removeEventListener('touchend', end);
      pane.removeEventListener('touchcancel', end);
    };
  }, []);

  return (
    <div className={`pull-sync ${phase}`} ref={box} role="status" aria-label={phase === 'busy' ? '동기화하는 중' : phase === 'done' ? '동기화했습니다' : undefined}>
      <span>{phase === 'done' ? <Check size={20} /> : <RefreshCw size={20} />}</span>
    </div>
  );
}
