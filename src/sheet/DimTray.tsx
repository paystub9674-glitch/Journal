import { useEffect, useRef } from 'react';
import { DIM_KINDS, DIM_SIZES, dimStroke, type DimKind, type DimStyle } from './dims';
import { paintInk } from './ink';

const [W, H] = [112, 40];
/** 그 모양으로 그어 본 치수선 */
function Sample({ kind }: { kind: DimKind }) {
  const c = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = c.current?.getContext('2d');
    if (!g) return;
    const k = Math.min(3, devicePixelRatio || 1);
    c.current!.width = W * k;
    c.current!.height = H * k;
    g.setTransform(k, 0, 0, k, 0, 0);
    const [y, h] = [36, 11];
    paintInk(g, [
      { id: 'wall', t: 'pen', c: '#1d2321', w: 2.2, p: [14, y, 0.5, W - 14, y, 0.5], g: { k: 'line', p: [14, y, W - 14, y] }, at: 0, ms: 0 },
      dimStroke([14, y], [W - 14, y], { v: 3600, k: kind, o: kind === 'near' ? h * 0.65 : h * 1.5 }, h, { id: 'dim' })
    ]);
  }, [kind]);
  return <canvas className="pen-sample" ref={c} style={{ width: W, height: H }} />;
}

/** 치수선의 모양과 글자 크기. 바꾸면 이 종이의 치수가 모두 바뀐다. */
export function DimTray({ now, set }: { now: DimStyle; set: (s: DimStyle) => void }) {
  return (
    <>
      <b>치수선 모양</b>
      <div className="dim-kinds">
        {DIM_KINDS.map(([k, name]) => (
          <button type="button" key={k} className={now.k === k ? 'on' : ''} aria-pressed={now.k === k} onClick={() => set({ ...now, k })}><Sample kind={k} /><span>{name}</span></button>
        ))}
      </div>
      <b>글자 크기</b>
      <div className="tray-row">
        {DIM_SIZES.map(([h, name]) => <button type="button" key={h} className={`btn ghost${now.h === h ? ' on' : ''}`} aria-pressed={now.h === h} onClick={() => set({ ...now, h })}>{name}</button>)}
      </div>
      <p className="dim">이 종이의 치수가 모두 바뀌고, 다음 종이도 이 모양으로 시작합니다.</p>
    </>
  );
}
