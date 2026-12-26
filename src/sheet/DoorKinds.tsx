import { Pencil } from 'lucide-react';
import { dimText } from './dims';
import { DOOR_KINDS, openWay, WIDES, type DoorKind, type OpenKind } from './opens';

const SHOW = { a: [4, 25], b: [44, 25], s: 1 } as const;
/** 평면도에서 보이는 모양 */
function Shape({ k }: { k: DoorKind }) {
  const w = k === 'swing' ? { a: [13, 25], b: [35, 25], s: 1 } as const : SHOW;
  const d = openWay(k, { a: [...w.a], b: [...w.b], s: w.s }).map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
  return (
    <svg width="48" height="32" viewBox="0 0 48 32" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={`M0 25H${w.a[0]}M${w.b[0]} 25H48`} strokeWidth="2.5" /><path d={d} />
    </svg>
  );
}

/** 문의 종류 고르기 */
export const DoorKinds = ({ now, pick }: { now: OpenKind; pick: (k: DoorKind) => void }) => (
  <>
    {DOOR_KINDS.map(([k, name]) => (
      <button type="button" key={k} className={`btn ghost door-kind${now === k ? ' on' : ''}`} aria-pressed={now === k} onClick={() => pick(k)}><Shape k={k} /><span>{name}</span></button>
    ))}
  </>
);

/** 문이나 창의 너비 고르기. 목록에 없는 너비는 직접 적는다. */
export const Wides = ({ k, now, pick, write }: { k: OpenKind; now: number | null; pick: (mm: number) => void; write: () => void }) => {
  const list = now === null || WIDES[k].includes(now) ? WIDES[k] : [...WIDES[k], now];
  return (
    <span className="wides" role="group" aria-label={k === 'window' ? '창 너비' : '문 너비'}>
      {list.map((mm) => <button type="button" key={mm} className={`btn ghost${now === mm ? ' on' : ''}`} aria-pressed={now === mm} onClick={() => pick(mm)}>{dimText(mm)}</button>)}
      <button type="button" className="btn ghost" aria-label="너비 직접 적기" data-t="직접" onClick={write}><Pencil size={16} /></button>
    </span>
  );
};
