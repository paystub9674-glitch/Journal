import { Check, RotateCcw, Search, Undo2 } from 'lucide-react';
import { useState } from 'react';
import type { GaugeInfo } from './board';
import { areaText, mmText, mText, pyeong, ratio } from './measure';
import type { SheetKind } from './kind';

const RATIOS = [30, 50, 100, 200, 300];
const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

interface Props {
  kind: SheetKind;
  pages: number;
  info: GaugeInfo;
  area: boolean;
  /** 축척을 맞추는 중 */
  fitting: boolean;
  /** 남길 수 없는 메모(읽기 모드 등) */
  fixed: boolean;
  /** 도면에 단위가 없어 짐작했을 때 */
  guess: string | null;
  back: () => void;
  clear: () => void;
  keep: () => void;
  /** 찍은 두 점 사이가 실제로 mm다 */
  calibrate: (mm: number, all: boolean) => void;
  /** 종이에 적힌 축척 */
  setRatio: (n: number, all: boolean) => void;
  cancelFit: () => void;
  /** 적힌 치수와 블록으로 알아서 찾는다 */
  find?: () => void;
}

/** 재는 동안 판 아래에 붙는 칸. 값을 보여 주고, 축척을 모르면 먼저 맞추게 한다. */
export function Gauge(p: Props) {
  const { info: i, area, fitting } = p;
  const [mm, setMm] = useState('');
  const [all, setAll] = useState(false);
  const [own, setOwn] = useState('');
  const value = Number(mm.replace(/,/g, ''));
  const typed = Number(own.replace(/,/g, ''));

  if (fitting) {
    const ready = i.points > 1;
    return (
      <form className="gauge" aria-label="축척 맞추기" onSubmit={(e) => { e.preventDefault(); if (ready && value > 0) p.calibrate(value, all); }}>
        <p>{ready ? '찍은 두 점 사이의 실제 길이를 적으세요' : i.points ? '반대쪽 끝을 찍으세요' : `길이를 아는 곳의 두 끝을 찍으세요${p.kind === 'pdf' ? '. 적힌 치수 가운데 긴 것이 정확합니다' : ''}`}</p>
        {i.points > 0 && (
          <div className="gauge-row">
            <input type="text" inputMode="decimal" value={mm} onChange={(e) => setMm(e.target.value)} disabled={!ready} placeholder="예: 3600" aria-label="실제 길이(mm)" size={8} /> mm
            <button type="submit" className="btn" disabled={!ready || !(value > 0)}>맞추기</button>
            <button type="button" className="icon" onClick={p.back} aria-label="한 점 지우기" title="한 점 지우기"><Undo2 size={18} /></button>
          </div>
        )}
        {p.kind === 'pdf' && !i.points && (
          <div className="gauge-row" role="group" aria-label="축척">
            <span>또는</span>
            {RATIOS.map((n) => <button type="button" key={n} className="btn ghost" onClick={() => p.setRatio(n, all)}>1:{n}</button>)}
            <input type="text" inputMode="numeric" value={own} onChange={(e) => setOwn(e.target.value)} placeholder="1:" aria-label="다른 축척" size={4}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (typed > 0) p.setRatio(typed, all); } }} />
            {typed > 0 && <button type="button" className="btn ghost" onClick={() => p.setRatio(typed, all)}>쓰기</button>}
          </div>
        )}
        {p.pages > 1 && <label><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> 모든 쪽에 적용</label>}
        {p.kind === 'pdf' && !i.points && <small>도면을 다른 크기의 종이로 옮긴 PDF면 적힌 축척과 다릅니다. 치수로 맞추세요.</small>}
        {p.kind === 'image' && <small>비스듬히 찍은 사진은 실제와 다르게 나옵니다</small>}
        {(i.scale !== null || (p.find && !i.points)) && (
          <div className="gauge-row">
            {p.find && !i.points && <button type="button" className="btn ghost" onClick={p.find}><Search size={16} /> 알아서 찾기</button>}
            {i.scale !== null && <button type="button" className="btn ghost" onClick={p.cancelFit}>그만두기</button>}
          </div>
        )}
      </form>
    );
  }

  const enough = i.points >= (area ? 3 : 2);
  const bad = area && enough && i.crossed;
  return (
    <div className="gauge" role="status" aria-label="잰 값">
      {!i.points ? <p>{area ? '둘레의 모서리를 차례로 찍으세요' : '잴 곳의 두 끝을 찍으세요. 이어 찍으면 더해집니다'}{coarse ? '. 길게 누르면 크게 보입니다' : ''}</p>
        : bad ? <p>둘레가 엇갈려 면적을 알 수 없습니다. 점을 끌어 옮기세요</p>
        : !enough ? <p>{area ? `모서리 ${3 - i.points}개를 더 찍으세요` : '반대쪽 끝을 찍으세요'}</p>
        : (
          <p className="gauge-value">
            <b>{area ? areaText(i.area, i.rough) : mmText(i.length, i.rough)}</b>
            <span>{area ? `${pyeong(i.area)} · 둘레 ${mText(i.length + i.closing)}` : `${mText(i.length)}${i.points > 2 ? ` · ${i.points - 1}구간` : ''}`}</span>
          </p>
        )}
      <div className="gauge-row">
        <button type="button" className="icon" disabled={!i.points} onClick={p.back} aria-label="한 점 지우기" title="한 점 지우기 (Backspace)"><Undo2 size={18} /></button>
        <button type="button" className="icon" disabled={!i.points} onClick={p.clear} aria-label="새로 재기" title="새로 재기 (Esc)"><RotateCcw size={18} /></button>
        {!p.fixed && <button type="button" className="btn" disabled={!enough || bad} onClick={p.keep} title="치수선으로 남기기 (Enter)"><Check size={16} /> 남기기</button>}
      </div>
      {p.guess && <small>{p.guess}</small>}
    </div>
  );
}

/** 지금 쓰는 축척을 짧게 */
export const scaleName = (kind: SheetKind, scale: number | null) =>
  scale === null ? '축척 맞추기' : kind === 'pdf' ? ratio(scale) : '맞춘 축척';
