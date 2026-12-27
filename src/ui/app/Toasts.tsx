/* 화면 아래에 뜨는 말 */
import { useState, useEffect, useRef } from 'react';
import { onToast, type Toast } from '../../core/store';

export function Toasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(() => {
    let n = 0;
    onToast((t) => {
      const id = ++n;
      setToasts([{ ...t, id }]);
      setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 6000);
    });
  }, []);
  return <div className="toasts" role="status">{toasts.map((t) => <ToastRow key={t.id} toast={t} gone={() => setToasts((x) => x.filter((y) => y.id !== t.id))} />)}</div>;
}
/** 알림 메시지. 좌우 어느 쪽으로든 밀면 바로 사라진다. 되돌리기는 사라진 뒤에도 Ctrl+Z로 된다. */
function ToastRow({ toast: t, gone }: { toast: Toast; gone: () => void }) {
  const from = useRef<{ x: number; y: number; at: number; id: number } | null>(null);
  const [dx, setDx] = useState(0);
  const slid = useRef(false);
  const end = (e: React.PointerEvent) => {
    const f = from.current;
    if (!f || f.id !== e.pointerId) return;
    from.current = null;
    const quick = Math.abs(dx) > 24 && Math.abs(dx) / Math.max(1, e.timeStamp - f.at) > 0.35;
    if (e.type === 'pointerup' && (Math.abs(dx) > 64 || quick)) {
      setDx(Math.sign(dx) * innerWidth);
      setTimeout(gone, 160);
    } else setDx(0);
  };
  return (
    <div className="toast" style={{ transform: dx ? `translateX(${dx}px)` : undefined, opacity: dx ? Math.max(0, 1 - Math.abs(dx) / 260) : undefined, transition: from.current ? 'none' : undefined }}
      onPointerDown={(e) => { slid.current = false; if (e.button === 0) from.current = { x: e.clientX, y: e.clientY, at: e.timeStamp, id: e.pointerId }; }}
      onPointerMove={(e) => {
        const f = from.current;
        if (!f || f.id !== e.pointerId) return;
        const d = e.clientX - f.x;
        if (!slid.current) {
          if (Math.abs(d) < 8) return;
          slid.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        setDx(d);
      }}
      onPointerUp={end} onPointerCancel={end}
      onClickCapture={(e) => { if (slid.current) { e.stopPropagation(); e.preventDefault(); } }}>
      <span className="grow">{t.text}</span>
      {t.action && <button type="button" onClick={() => { t.action!.run(); gone(); }}>{t.action.label}</button>}
    </div>
  );
}
