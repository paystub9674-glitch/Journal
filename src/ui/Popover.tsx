import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** 상태 표시줄 같은 것이 가리는 폭. styles.css가 재는 요소의 여백으로 알려 준다. */
export function safeArea() {
  const probe = document.createElement('div');
  probe.className = 'safe-probe';
  document.body.append(probe);
  const s = getComputedStyle(probe);
  const px = (v: string) => parseFloat(v) || 0;
  const out = { top: px(s.paddingTop), right: px(s.paddingRight), bottom: px(s.paddingBottom), left: px(s.paddingLeft) };
  probe.remove();
  return out;
}

/** 버튼 옆에 뜨는 작은 창. 화면 밖으로 나가지 않게 위치를 맞춘다. */
export function Popover({ anchor, onClose, children, label, keyboard }: { anchor: HTMLElement; onClose: () => void; children: ReactNode; label: string; /** 자판으로 열었으면 커서를 안으로 옮기고, 닫을 때 제자리로 돌려놓는다 */ keyboard?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const el = ref.current!;
      const vw = document.documentElement.clientWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      // 상태 표시줄, 카메라 구멍, 아래쪽 이동 막대에 걸치지 않게 한다
      const safe = safeArea();
      const [min, max] = [safe.top + 8, Math.max(safe.top + 120, vh - Math.max(8, vh < window.innerHeight - 80 ? 0 : safe.bottom + 8))];
      const w = el.offsetWidth;
      const h = Math.min(el.scrollHeight + el.offsetHeight - el.clientHeight, max - min);
      const below = a.bottom + 6 + h <= max;
      const next = {
        left: Math.max(safe.left + 8, Math.min(a.left, vw - safe.right - w - 8)),
        top: Math.max(min, below ? a.bottom + 6 : a.top - 6 - h >= min ? a.top - 6 - h : max - h),
        maxHeight: max - min
      };
      setPos((was) => (was && was.left === next.left && was.top === next.top && was.maxHeight === next.maxHeight ? was : next));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(ref.current!);
    // 자판이 올라오거나 기기를 돌리면 자리를 다시 잡는다
    const vv = window.visualViewport;
    vv?.addEventListener('resize', place);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      vv?.removeEventListener('resize', place);
      window.removeEventListener('resize', place);
    };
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
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => { if (placed) ref.current!.querySelector<HTMLElement>('[data-focus]')?.focus(); }, [placed]);
  useEffect(() => {
    if (!keyboard || !placed) return;
    const now = document.activeElement as HTMLElement | null;
    // 처음에 가 있을 칸이 정해져 있으면 이미 안에 있다. 닫을 때는 열기 전의 자리로 돌아간다
    const from = ref.current!.contains(now) ? opener : now;
    if (!ref.current!.contains(now)) ref.current!.querySelector<HTMLElement>('input:not([type="checkbox"]), .menu-item:not(:disabled), button')?.focus();
    return () => { if (!document.activeElement || document.activeElement === document.body) from?.focus({ preventScroll: true }); };
  }, [keyboard, placed, opener]);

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

export function PopButton({ label, title, className = 'icon', icon, children, disabled, shut }: {
  label: string;
  title?: string;
  className?: string;
  icon: ReactNode;
  disabled?: boolean;
  /** 닫힌 뒤에 부른다 */
  shut?: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<false | 'mouse' | 'keyboard'>(false);
  const close = () => { setOpen(false); shut?.(); };
  return (
    <>
      <button ref={btn} type="button" className={className} disabled={disabled} aria-label={label} title={title ?? label} aria-expanded={!!open}
        onClick={(e) => { e.stopPropagation(); if (open) close(); else setOpen(e.detail ? 'mouse' : 'keyboard'); }}>
        {icon}
      </button>
      {open && btn.current && <Popover anchor={btn.current} label={label} keyboard={open === 'keyboard'} onClose={close}>{children(close)}</Popover>}
    </>
  );
}
