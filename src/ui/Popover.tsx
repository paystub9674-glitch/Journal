import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** 버튼 옆에 뜨는 작은 창. 화면 밖으로 나가지 않게 위치를 맞춘다. */
export function Popover({ anchor, onClose, children, label, keyboard }: { anchor: HTMLElement; onClose: () => void; children: ReactNode; label: string; /** 자판으로 열었으면 커서를 안으로 옮기고, 닫을 때 제자리로 돌려놓는다 */ keyboard?: boolean }) {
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

  // 자리를 잡기 전에는 숨어 있어 커서를 받지 못한다
  const placed = !!pos;
  useEffect(() => { if (placed) ref.current!.querySelector<HTMLElement>('[data-focus]')?.focus(); }, [placed]);
  useEffect(() => {
    if (!keyboard || !placed) return;
    const from = document.activeElement as HTMLElement | null;
    if (!ref.current!.contains(from)) ref.current!.querySelector<HTMLElement>('input:not([type="checkbox"]), .menu-item:not(:disabled), button')?.focus();
    return () => { if (!document.activeElement || document.activeElement === document.body) from?.focus({ preventScroll: true }); };
  }, [keyboard, placed]);

  /** 위아래 화살표로 항목 사이를 움직인다 */
  const arrows = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    const el = e.target as HTMLElement;
    if (!d || el.tagName === 'SELECT' || el.matches('input[type="date"], input[type="time"]')) return;
    const all = [...ref.current!.querySelectorAll<HTMLElement>('.menu-item:not(:disabled)')];
    const at = all.indexOf(el);
    const to = all[at < 0 && d < 0 ? all.length - 1 : at + d];
    if (!to) return;
    e.preventDefault();
    to.focus();
  };

  // 포털 안의 이벤트도 React 트리를 따라 올라가므로, 아래 깔린 카드가 눌리지 않게 여기서 멈춘다
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div ref={ref} className="popover" role="dialog" aria-label={label} onClick={stop} onPointerDown={stop} onKeyDown={(e) => { stop(e); arrows(e); }} style={pos ?? { visibility: 'hidden', left: 0, top: 0 }}>
      {children}
    </div>,
    document.body
  );
}

export function PopButton({ label, t, title, className = 'icon', icon, children, disabled }: {
  label: string;
  /** 터미널 화면에서 그림 대신 보여 줄 글 */
  t?: string;
  title?: string;
  className?: string;
  icon: ReactNode;
  disabled?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<false | 'mouse' | 'keyboard'>(false);
  return (
    <>
      <button ref={btn} type="button" className={className} disabled={disabled} aria-label={label} title={title ?? label} data-t={t} aria-expanded={!!open}
        onClick={(e) => { e.stopPropagation(); setOpen(open ? false : e.detail ? 'mouse' : 'keyboard'); }}>
        {icon}
      </button>
      {open && btn.current && <Popover anchor={btn.current} label={label} keyboard={open === 'keyboard'} onClose={() => setOpen(false)}>{children(() => setOpen(false))}</Popover>}
    </>
  );
}
