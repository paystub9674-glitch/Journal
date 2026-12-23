import { Eraser, Highlighter, Pen, Redo2, Trash2, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface Stroke {
  t: 'pen' | 'mark' | 'erase';
  c: string;
  w: number;
  /** x, y, 필압이 번갈아 들어간다 */
  p: number[];
}
export interface Strokes {
  w: number;
  h: number;
  s: Stroke[];
}

const INKS = ['#1d2321', '#d23f31', '#e8820c', '#2f8f4e', '#1f6fd1', '#7a4fc4'];
const SIZES = [2, 4, 8, 16];

function paint(g: CanvasRenderingContext2D, s: Stroke) {
  g.save();
  g.lineCap = g.lineJoin = 'round';
  g.strokeStyle = g.fillStyle = s.c;
  if (s.t === 'erase') g.globalCompositeOperation = 'destination-out';
  const p = s.p;
  if (s.t === 'mark') {
    g.globalAlpha = 0.35;
    g.lineWidth = s.w * 4;
    g.beginPath();
    g.moveTo(p[0], p[1]);
    for (let i = 3; i < p.length; i += 3) g.lineTo(p[i], p[i + 1]);
    if (p.length === 3) g.lineTo(p[0] + 0.1, p[1]);
    g.stroke();
  } else {
    const k = s.t === 'erase' ? 5 : 1;
    if (p.length === 3) {
      g.beginPath();
      g.arc(p[0], p[1], (s.w * k) / 2, 0, 7);
      g.fill();
    }
    for (let i = 3; i < p.length; i += 3) {
      g.lineWidth = s.w * k * (0.5 + p[i + 2]);
      g.beginPath();
      g.moveTo(p[i - 3], p[i - 2]);
      g.lineTo(p[i], p[i + 1]);
      g.stroke();
    }
  }
  g.restore();
}

export function DrawPad({ initial, onSave, onCancel }: { initial: Strokes | null; onSave: (png: Blob, s: Strokes) => void; onCancel: () => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const doc = useRef<Strokes>(initial ?? { w: 0, h: 0, s: [] });
  const redo = useRef<Stroke[]>([]);
  const live = useRef<Stroke | null>(null);
  const [tool, setTool] = useState<Stroke['t']>('pen');
  const [ink, setInk] = useState(INKS[0]);
  const [size, setSize] = useState(4);
  const [, bump] = useState(0);

  const redraw = useCallback(() => {
    const c = canvas.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    g.setTransform(c.width / doc.current.w, 0, 0, c.height / doc.current.h, 0, 0);
    doc.current.s.forEach((s) => paint(g, s));
    if (live.current) paint(g, live.current);
  }, []);

  useEffect(() => {
    const el = wrap.current;
    const c = canvas.current;
    if (!el || !c) return;
    const fit = () => {
      const box = el.getBoundingClientRect();
      const d = doc.current;
      if (!d.w) {
        d.w = Math.round(box.width);
        d.h = Math.round(box.height);
      }
      const k = Math.min(box.width / d.w, box.height / d.h);
      c.style.width = `${d.w * k}px`;
      c.style.height = `${d.h * k}px`;
      const px = Math.max(2, window.devicePixelRatio);
      c.width = d.w * px;
      c.height = d.h * px;
      redraw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [redraw]);

  const at = (e: PointerEvent | React.PointerEvent) => {
    const b = canvas.current!.getBoundingClientRect();
    const r = (n: number) => Math.round(n * 10) / 10;
    return [
      r(((e.clientX - b.left) / b.width) * doc.current.w),
      r(((e.clientY - b.top) / b.height) * doc.current.h),
      e.pointerType === 'pen' ? r(e.pressure) : 0.5
    ];
  };

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || live.current) return;
    canvas.current!.setPointerCapture(e.pointerId);
    live.current = { t: tool, c: ink, w: size, p: at(e) };
    redraw();
  };
  const move = (e: React.PointerEvent) => {
    if (!live.current) return;
    const evs = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const x of evs.length ? evs : [e.nativeEvent]) live.current.p.push(...at(x));
    redraw();
  };
  const up = () => {
    if (!live.current) return;
    doc.current.s.push(live.current);
    live.current = null;
    redo.current = [];
    redraw();
    bump((n) => n + 1);
  };

  const step = (from: Stroke[], to: Stroke[]) => {
    const s = from.pop();
    if (s) to.push(s);
    redraw();
    bump((n) => n + 1);
  };

  const save = () => {
    const src = canvas.current!;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const g = out.getContext('2d')!;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(src, 0, 0);
    out.toBlob((b) => b && onSave(b, doc.current), 'image/png');
  };

  const n = doc.current.s.length;
  return (
    <div className="draw" role="dialog" aria-label="그리기">
      <div className="draw-bar">
        <button type="button" className="btn ghost" onClick={onCancel}>취소</button>
        <span className="grow" />
        <button type="button" className="icon" disabled={!n} onClick={() => step(doc.current.s, redo.current)} aria-label="실행 취소"><Undo2 size={20} /></button>
        <button type="button" className="icon" disabled={!redo.current.length} onClick={() => step(redo.current, doc.current.s)} aria-label="다시 실행"><Redo2 size={20} /></button>
        <button type="button" className="icon" disabled={!n} onClick={() => { redo.current = doc.current.s.reverse(); doc.current.s = []; redraw(); bump((x) => x + 1); }} aria-label="모두 지우기"><Trash2 size={20} /></button>
        <button type="button" className="btn" disabled={!n} onClick={save}>그림 넣기</button>
      </div>
      <div className="draw-area" ref={wrap}>
        <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      </div>
      <div className="draw-bar tools">
        {([['pen', Pen, '펜'], ['mark', Highlighter, '형광펜'], ['erase', Eraser, '지우개']] as const).map(([t, I, label]) => (
          <button type="button" key={t} className={`icon${tool === t ? ' on' : ''}`} onClick={() => setTool(t)} aria-label={label} aria-pressed={tool === t} title={label}><I size={20} /></button>
        ))}
        <span className="sep" />
        {INKS.map((c) => (
          <button type="button" key={c} className={`ink${ink === c ? ' on' : ''}`} style={{ background: c }} onClick={() => { setInk(c); if (tool === 'erase') setTool('pen'); }} aria-label={`색 ${c}`} />
        ))}
        <span className="sep" />
        {SIZES.map((w) => (
          <button type="button" key={w} className={`icon${size === w ? ' on' : ''}`} onClick={() => setSize(w)} aria-label={`굵기 ${w}`}><i className="dot" style={{ width: w + 3, height: w + 3 }} /></button>
        ))}
      </div>
    </div>
  );
}
