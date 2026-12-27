import { FileText, NotebookPen, PencilRuler } from 'lucide-react';
import { Backdrop } from '../ui/Modal';
import type { Mode } from './look';

/** 새 스케치를 필기로 시작할지 제도로 시작할지 고른다 */
export const AskSketch = ({ pick, close }: { pick: (m: Mode, under?: boolean) => void; close: () => void }) => (
  <Backdrop close={close} late>
    <div className="ask-save ask-sketch" role="dialog" aria-label="새 스케치 고르기">
      <h2>새 스케치</h2>
      <div>
        <button type="button" className="btn ghost" onClick={() => pick('note')}><NotebookPen size={34} /><b>필기</b><span className="dim">흰 종이에 자유롭게</span></button>
        <button type="button" className="btn ghost" onClick={() => pick('plan')}><PencilRuler size={34} /><b>제도</b><span className="dim">벽과 치수로 도면을</span></button>
      </div>
      <button type="button" className="btn ghost" onClick={() => pick('plan', true)}><FileText size={18} /> PDF 도면을 깔고 제도</button>
      <p className="dim">그리는 중에도 바꿀 수 있습니다.</p>
      <button type="button" className="btn ghost" data-close onClick={close}>취소</button>
    </div>
  </Backdrop>
);
