import { ChevronDown, SlidersHorizontal, Star } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { PopButton } from '../ui/Popover';
import type { FavPen, PenSettings } from './board';
import { paintInk, type Stroke } from './ink';
import { colorOf, PAPER } from './look';
import { Feeler, isExact, NIBS, type Nib } from './nibs';

const KINDS: (Nib | null)[] = [null, 'fountain', 'ball', 'pencil', 'brush'];
export const nibName = (n: Nib | null) => (n ? NIBS[n].name : '기본 펜');
/** 즐겨찾기에 둘 수 있는 펜의 수 */
const MOST = 8;
const same = (a: FavPen, b: FavPen) => a.nib === b.nib && a.ink === b.ink && a.size === b.size;

/** 그 펜으로 실제로 그어 본 모양 */
function sample({ nib, ink, size }: FavPen, w: number, h: number): Stroke {
  const feel = nib && new Feeler(nib, true);
  const p: number[] = [];
  const pad = 5 + size;
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const [x, y] = [pad + (w - pad * 2) * t, h / 2 - Math.sin(t * Math.PI * 2) * (h / 2 - pad * 0.8)];
    const force = 0.12 + 0.6 * Math.sin(Math.PI * Math.min(1, t * 1.15)) ** 2;
    const r = feel ? feel.next(x * 2, y * 2, i * 9, force) : force;
    if (i) feel?.settle(p);
    p.push(x, y, r);
  }
  return { id: 'sample', t: 'pen', c: ink, w: size, p, ...(nib ? { b: nib } : {}), ...(isExact(nib) ? { v: 2 } : {}), at: 0, ms: 0 };
}
function Sample({ pen, w, h, dark }: { pen: FavPen; w: number; h: number; dark?: boolean }) {
  const c = useRef<HTMLCanvasElement>(null);
  const { nib, ink, size } = pen;
  useEffect(() => {
    const g = c.current?.getContext('2d');
    if (!g) return;
    const k = Math.min(3, devicePixelRatio || 1);
    c.current!.width = w * k;
    c.current!.height = h * k;
    g.setTransform(k, 0, 0, k, 0, 0);
    const s = sample({ nib, ink, size: Math.min(size, h / 4) }, w, h);
    paintInk(g, [dark ? { ...s, c: colorOf(s, 'dark') } : s]);
  }, [nib, ink, size, w, h, dark]);
  return <canvas className="pen-sample" ref={c} style={{ width: w, height: h, ...(dark && { background: PAPER.dark }) }} />;
}

/** 펜 종류와 즐겨찾기. dark면 제도의 어두운 바탕에 그은 모양을 보인다. */
export function PenTray({ o, set, tune, dark }: { o: PenSettings; set: (p: Partial<PenSettings>) => void; tune: () => void; dark?: boolean }) {
  const now: FavPen = { nib: o.nib, ink: o.ink, size: o.size };
  const fav = o.favs.some((f) => same(f, now));
  return (
    <>
      <PopButton label="펜 종류" className="btn ghost pen-kind" t={nibName(o.nib)} icon={<><span>{nibName(o.nib)}</span><ChevronDown size={15} /></>}>
        {(close) => (
          <div className="menu pen-menu">
            {KINDS.map((nib) => (
              <button type="button" key={nib ?? 'basic'} className={`menu-item${o.nib === nib ? ' on' : ''}`} aria-pressed={o.nib === nib} onClick={() => { close(); set({ nib }); }}>
                <Sample pen={{ ...now, nib }} w={104} h={34} dark={dark} /> <span className="grow">{nibName(nib)}</span>
              </button>
            ))}
            <hr />
            <button type="button" className="menu-item" onClick={() => { close(); tune(); }}><SlidersHorizontal size={17} /> 필압과 손떨림 맞추기</button>
          </div>
        )}
      </PopButton>
      {o.favs.map((f, i) => (
        <button type="button" key={i} className={`pen-fav${same(f, now) ? ' on' : ''}`} aria-pressed={same(f, now)} aria-label={`즐겨찾는 펜: ${nibName(f.nib)}, 굵기 ${f.size}, 색 ${f.ink}`} title={nibName(f.nib)} onClick={() => set(f)}>
          <Sample pen={f} w={46} h={26} dark={dark} />
        </button>
      ))}
      <button type="button" className={`icon${fav ? ' fav' : ''}`} aria-pressed={fav} disabled={!fav && o.favs.length >= MOST}
        aria-label={fav ? '펜 즐겨찾기에서 빼기' : '이 펜을 즐겨찾기에 넣기'} title={fav ? '펜 즐겨찾기에서 빼기' : '이 펜을 즐겨찾기에 넣기'}
        onClick={() => set({ favs: fav ? o.favs.filter((f) => !same(f, now)) : [...o.favs, now] })}><Star size={18} fill={fav ? 'currentColor' : 'none'} /></button>
      <span className="sep" />
    </>
  );
}
