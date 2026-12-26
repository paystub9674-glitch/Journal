import { useEffect, useRef, type ReactNode, type RefObject } from 'react';

/**
 * 화면을 덮는 창의 바탕. 창 바깥을 누르면 닫기만 한다.
 * 누르는 순간 닫으면 이어서 오는 클릭이 아래에 깔린 메모를 열어 버리므로, 바탕에서 누르고 바탕에서 뗐을 때 닫는다.
 */
export function Backdrop({ close, children, late }: { close: () => void; children: ReactNode; /** 두 번 눌러 연 창이 둘째 누름에 바로 닫히지 않게 한다 */ late?: boolean }) {
  const on = useRef(false);
  const ready = useRef(!late);
  useEffect(() => {
    const t = setTimeout(() => { ready.current = true; }, 350);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="modal" onPointerDown={(e) => { on.current = ready.current && e.target === e.currentTarget; }} onClick={(e) => { if (on.current && e.target === e.currentTarget) close(); }}>
      {children}
    </div>
  );
}

/** 창이 뜨면 커서를 창으로 옮겨 단축키를 받고, 닫히면 있던 곳이나 달력으로 돌려놓는다 */
export function useKeep(box: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    if (!box.current?.contains(was)) box.current?.focus({ preventScroll: true });
    return () => {
      const now = document.activeElement;
      if (now && now !== document.body && now.isConnected) return;
      (was?.isConnected && was !== document.body ? was : document.querySelector<HTMLElement>('.cal-grid'))?.focus({ preventScroll: true });
    };
  }, [box]);
}
