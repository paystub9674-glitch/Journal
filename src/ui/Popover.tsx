import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** 버튼 옆에 뜨는 작은 창. 화면 밖으로 나가지 않게 위치를 맞춘다. */
export function Popover({ anchor, onClose, children, label }: { anchor: HTMLElement; onClose: () => void; children: ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const p = ref.current!.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const below = a.bottom + 6 + p.height <= vh - 8;
      setPos({
        left: Math.max(8, Math.min(a.left, vw - p.width - 8)),
        top: Math.max(8, below ? a.bottom + 6 : Math.min(a.top - p.height - 6, vh - p.height - 8))
      });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, [anchor]);

  useEffect(() => {
    const out = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.contains(t)) onClose();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
      anchor.focus();
    };
    window.addEventListener('pointerdown', out, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', out, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [anchor, onClose]);

  // 포털 안의 이벤트도 React 트리를 따라 올라가므로, 아래 깔린 카드가 눌리지 않게 여기서 멈춘다
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div ref={ref} className="popover" role="dialog" aria-label={label} onClick={stop} onPointerDown={stop} onKeyDown={stop} style={pos ?? { visibility: 'hidden', left: 0, top: 0 }}>
      {children}
    </div>,
    document.body
  );
}

export function PopButton({ label, className = 'icon', icon, children, disabled }: {
  label: string;
  className?: string;
  icon: ReactNode;
  disabled?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={btn} type="button" className={className} disabled={disabled} aria-label={label} title={label} aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
        {icon}
      </button>
      {open && btn.current && <Popover anchor={btn.current} label={label} onClose={() => setOpen(false)}>{children(() => setOpen(false))}</Popover>}
    </>
  );
}
