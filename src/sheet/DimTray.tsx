import { useEffect, useRef } from 'react';
import { DIM_KINDS, DIM_SIZES, dimStroke, type DimKind, type DimStyle } from './dims';
import { paintInk, type Stroke } from './ink';
import { CAD_INKS, colorOf, PAPER, tinted } from './look';

const [W, H] = [112, 40];
/** 그 모양으로 그어 본 치수선 */
function Sample({ kind, dark }: { kind: DimKind; dark: boolean }) {
  const c = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = c.current?.getContext('2d');
    if (!g) return;
    const k = Math.min(3, devicePixelRatio || 1);
    c.current!.width = W * k;
    c.current!.height = H * k;
    g.setTransform(k, 0, 0, k, 0, 0);
    const [y, h] = [36, 11];
    const drawn: Stroke[] = [
      { id: 'wall', t: 'pen', c: '#1d2321', w: 2.2, p: [14, y, 0.5, W - 14, y, 0.5], g: { k: 'line', p: [14, y, W - 14, y] }, at: 0, ms: 0 },
      dimStroke([14, y], [W - 14, y], { v: 3600, k: kind, o: kind === 'near' ? h * 0.65 : h * 1.5 }, h, { id: 'dim' })
    ];
    paintInk(g, dark ? drawn.map((s) => tinted(s, s.d ? colorOf(s, 'dark') : CAD_INKS[0])) : drawn, undefined, { back: dark ? PAPER.dark : undefined });
  }, [kind, dark]);
  return <canvas className="pen-sample" ref={c} style={{ width: W, height: H, ...(dark && { background: PAPER.dark }) }} />;
}

/** 치수선의 모양과 글자 크기. 바꾸면 이 종이의 치수가 모두 바뀐다. */
export function DimTray({ now, set, dark = false, clear }: { now: DimStyle; set: (s: DimStyle) => void; dark?: boolean; /** 노란 치수를 모두 지운다. 없으면 할 것이 없다. */ clear?: () => void }) {
  return (
    <>
      <b>치수선 모양</b>
      <div className="dim-kinds">
        {DIM_KINDS.map(([k, name]) => (
          <button type="button" key={k} className={now.k === k ? 'on' : ''} aria-pressed={now.k === k} onClick={() => set({ ...now, k })}><Sample kind={k} dark={dark} /><span>{name}</span></button>
        ))}
      </div>
      <b>글자 크기</b>
      <div className="tray-row">
        {DIM_SIZES.map(([h, name]) => <button type="button" key={h} className={`btn ghost${now.h === h ? ' on' : ''}`} aria-pressed={now.h === h} onClick={() => set({ ...now, h })}>{name}</button>)}
      </div>
      <p className="dim">이 종이의 치수가 모두 바뀌고, 다음 종이도 이 모양으로 시작합니다.</p>
      <b>색</b>
      <ul className="dim-by">
        <li className="typed">직접 적은 값</li>
        <li className="guess">다른 치수로 알아낸 값</li>
        <li className="exact">블록의 정해진 크기. 블록을 누르면 적고, 다시 누르면 지웁니다.</li>
      </ul>
      {clear && <button type="button" className="btn ghost" onClick={clear}>노란 치수 모두 지우기</button>}
    </>
  );
}
