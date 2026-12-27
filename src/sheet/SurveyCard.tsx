import { Check, RotateCcw, Undo2, X } from 'lucide-react';
import { useState } from 'react';
import { areaLine } from './area';
import type { Board } from './board';
import type { SurveyInfo } from './survey';

/** 제도에서 거리나 면적을 재는 동안 값을 보이는 칸 */
export function SurveyCard({ info: i, board, off, under, close }: { /** 밑에 깐 도면을 잰 길이에 맞춘다 */ under: ((how: { mm: number } | 'move') => void) | null; info: SurveyInfo; board: Board; /** 아직 적은 치수에 맞추지 않은 곳이 있다 */ off: boolean; close: () => void }) {
  const { survey } = board;
  /** 밑 도면에서 잰 길이의 실제 값을 적는 중 */
  const [real, setReal] = useState<string | null>(null);
  const dist = i.k === 'dist';
  const area = i.all - i.out;
  const ready = dist ? i.mm !== null && survey.ends.length > 1 : !i.bad && (survey.loops.length > 0 || i.open > 2);
  return (
    <div className="survey" role="group" aria-label={dist ? '거리 재기' : '면적 재기'}>
      {!dist && (
        <div className="survey-pick">
          <button type="button" className={`btn ghost${i.off ? '' : ' on'}`} aria-pressed={!i.off} onClick={() => survey.exclude(false)}>전체 면적</button>
          <button type="button" className={`btn ghost out${i.off ? ' on' : ''}`} aria-pressed={i.off} disabled={!survey.loops.length} onClick={() => survey.exclude(true)}>제외할 면적</button>
        </div>
      )}
      <div className="survey-value" role="status" aria-label="잰 값">
        {dist ? (i.mm === null ? <span className="dim">{i.any ? '반대쪽 끝을 누르세요' : '잴 곳을 펜으로 그으세요'}</span> : <b>{i.mm.toLocaleString('ko-KR')} mm</b>)
          : i.bad ? <span className="dim">둘레가 엇갈렸습니다</span>
          : i.all ? <><b>{areaLine(area)}</b>{i.out > 0 && <span className="dim">전체 {(i.all / 1e6).toFixed(2)} − 제외 {(i.out / 1e6).toFixed(2)}</span>}</>
          : <span className="dim">{i.open ? '다음 모서리를 누르세요' : '잴 곳의 둘레를 펜으로 두르세요'}</span>}
        {!dist && i.off && i.all > 0 && !i.out && <span className="dim">제외할 곳이 있으면 이어서 두르세요</span>}
      </div>
      <div className="survey-end">
        <button type="button" className="icon" disabled={!i.any} onClick={() => survey.undo()} aria-label="하나 지우기" title="하나 지우기"><Undo2 size={19} /></button>
        <button type="button" className="icon" disabled={!i.any} onClick={() => survey.clear()} aria-label="새로 재기" title="새로 재기"><RotateCcw size={19} /></button>
        <button type="button" className="icon" data-close onClick={close} aria-label="재기 끝내기" title="재기 끝내기"><X size={20} /></button>
        <button type="button" className="btn" disabled={!ready} onClick={() => survey.keep()}><Check size={18} /> 확인</button>
      </div>
      {under && dist && ready && (
        <div className="survey-under">
          {real === null ? (
            <>
              <button type="button" className="btn ghost" onClick={() => setReal('')}>밑 도면을 이 길이에 맞추기</button>
              <button type="button" className="btn ghost" onClick={() => under('move')}>밑 도면을 이만큼 옮기기</button>
            </>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); if (+real > 0) { under({ mm: +real }); setReal(null); } }}>
              <label>잰 곳의 실제 길이 <input type="text" inputMode="numeric" aria-label="실제 길이" value={real} autoFocus maxLength={6} onChange={(e) => setReal(e.target.value.replace(/\D/g, ''))} /> mm</label>
              <button type="submit" className="btn" disabled={!(+real > 0)}>맞추기</button>
              <button type="button" className="btn ghost" onClick={() => setReal(null)}>취소</button>
            </form>
          )}
        </div>
      )}
      {off && i.any && <p className="survey-note">아직 치수에 맞추지 않아 그린 크기로 잽니다. 맞추면 값도 바뀝니다.</p>}
    </div>
  );
}
