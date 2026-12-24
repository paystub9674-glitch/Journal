import { useRef, type ReactNode } from 'react';

/**
 * 화면을 덮는 창의 바탕. 창 바깥을 누르면 닫기만 한다.
 * 누르는 순간 닫으면 이어서 오는 클릭이 아래에 깔린 노트를 열어 버리므로, 바탕에서 누르고 바탕에서 뗐을 때 닫는다.
 */
export function Backdrop({ close, children }: { close: () => void; children: ReactNode }) {
  const on = useRef(false);
  return (
    <div className="modal" onPointerDown={(e) => { on.current = e.target === e.currentTarget; }} onClick={(e) => { if (on.current && e.target === e.currentTarget) close(); }}>
      {children}
    </div>
  );
}
