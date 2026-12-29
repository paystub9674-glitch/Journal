import { ChevronRight, FlipHorizontal2, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { quietly } from '../core/errors';
import type { Board } from './board';
import { perText, tidyScale } from './over';
import { findScale } from './scale';
import { namesOf, seekBlocks, type Hit } from './seek';
import type { PageSource } from './source';
import type { SymItem } from './symbols';

/** 축척 하나와 그렇게 본 까닭 */
interface Offer { mm: number; why: string[]; hits: Hit[] }
/** 치수로 본 것과 블록으로 본 것이 이만큼 안에서 같으면 같은 축척으로 본다 */
const SAME = 0.03;

/**
 * PDF 한 쪽의 축척을 정하는 칸. 적힌 치수와 도면에서 찾은 블록으로 알아낸 것을 보이고, 없거나 틀리면 직접 맞추게 한다.
 * 이름은 재기의 축척 맞추기(Gauge)와 같은 자리에 붙는다.
 */
export function ScaleCard({ board, src, page, pages, now, symbols, trial, choose, chosen, done, points, close }: {
  board: Board; src: PageSource; page: number; pages: number;
  /** 지금 쓰는 축척(1pt가 몇 mm인지) */
  now: number | null;
  symbols: ReadonlyMap<string, SymItem>;
  /** 대 본 블록대로의 축척 */
  trial: number | null;
  /** 블록 서랍을 연다 */
  choose: () => void;
  /** 서랍에서 고른 블록 */
  chosen: string | null;
  done: (mm: number, all: boolean) => void;
  /** 두 점을 찍어 맞춘다 */
  points: () => void;
  close: () => void;
}) {
  const [offers, setOffers] = useState<Offer[]>([]);
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState<'read' | 'seek' | null>('read');
  /** 종이를 스캔한 것이라 선이 없다 */
  const [scan, setScan] = useState(false);
  const [own, setOwn] = useState(false);
  const [all, setAll] = useState(false);
  /** 도면에서 찾는 블록. 찾는 동안 서랍이 바뀌어도 처음부터 다시 찾지 않는다. */
  const items = useRef(symbols);
  const pick = own && chosen !== null ? symbols.get(chosen) : undefined;
  const offer = offers[at];

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const plate = await src.plate!(page);
        if (!live) return;
        if (!plate.fill.length) { setScan(true); setOwn(true); return; }
        const said = findScale(plate);
        let list: Offer[] = said.list.map((g) => ({ mm: g.mm, hits: [], why: [`적힌 치수 ${said.all}곳 가운데 ${g.hits}곳과 맞습니다`] }));
        setOffers(list);
        setBusy('seek');
        const found = await seekBlocks(plate, [...items.current.values()], () => live);
        if (!live) return;
        for (const f of found) {
          const names = namesOf(f.hits);
          const same = list.find((x) => Math.abs(x.mm / f.mm - 1) < SAME);
          list = same ? list.map((x) => (x === same ? { ...x, hits: f.hits, why: [...x.why, `도면에서 찾은 ${names}의 크기와도 맞습니다`] } : x))
            : [...list, { mm: tidyScale(f.mm), hits: f.hits, why: [`${names}로 보이는 것을 찾았습니다`] }];
        }
        for (const n of said.said) {
          const mm = tidyScale(n * (25.4 / 72));
          if (!list.some((x) => Math.abs(x.mm / mm - 1) < SAME)) list = [...list, { mm, hits: [], why: ['도면에 이 축척이 적혀 있습니다'] }];
        }
        setOffers(list);
        if (!list.length) setOwn(true);
      } catch (e) {
        quietly('PDF의 축척 알아보기')(e);
        if (live) setOwn(true);
      } finally {
        if (live) setBusy(null);
      }
    })();
    return () => { live = false; };
  }, [src, page]);
  // 찾은 블록을 그 자리에 겹쳐 보인다
  useEffect(() => {
    board.showHits(page, !own && offer?.hits.length ? offer.hits : null, (id) => items.current.get(id));
    return () => board.showHits(page, null, () => undefined);
  }, [board, page, offer, own]);
  useEffect(() => {
    board.tryBlock(page, pick ?? null, offers[0]?.mm ?? now ?? undefined);
    // 서랍에서 다른 것을 고를 때만 바꾼다. 맞춰 둔 크기가 되돌아가지 않게 한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, page, pick?.id]);
  useEffect(() => () => board.tryBlock(page, null), [board, page]);

  const every = pages > 1 && <label><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> 모든 쪽에 적용</label>;
  const where = pages > 1 ? `${page + 1}쪽의 ` : '';
  // 찾기가 끝나는 순간에 눌러도 다른 단추가 눌리지 않게, 찾는 동안에도 단추를 같은 자리에 둔다
  if (!own) return (
    <div className="gauge scale-card" role="group" aria-label="축척 맞추기" aria-busy={!!busy}>
      <p role="status">{busy === 'read' ? <>{where}선과 치수를 읽는 중…</> : !offer ? '적힌 치수가 없어 블록을 찾는 중…'
        : <>{where}축척은 <b>{perText(offer.mm)}</b>로 보입니다. {offer.why.join('. ')}.{busy === 'seek' && <span className="dim"> 블록으로도 확인하는 중…</span>}</>}</p>
      <div className="gauge-row">
        <button type="button" className="btn" disabled={!offer} onClick={() => done(offer.mm, all)}>이 축척으로</button>
        <button type="button" className="btn ghost" disabled={offers.length < 2} onClick={() => setAt((at + 1) % offers.length)}>다른 후보 {offer ? at + 1 : 0}/{offers.length} <ChevronRight size={16} /></button>
        <button type="button" className="btn ghost" onClick={() => setOwn(true)}>직접 맞추기</button>
        <button type="button" className="btn ghost" data-close onClick={close}>취소</button>
      </div>
      {every}
    </div>
  );
  return (
    <div className="gauge scale-card" role="group" aria-label="축척 맞추기">
      {trial === null ? (
        <>
          <p>{scan ? '선이 없는(스캔한) PDF라 저절로 알아낼 수 없습니다. ' : !busy && !offers.length ? '저절로 알아내지 못했습니다. ' : ''}크기를 아는 블록을 도면의 같은 물건에 맞추거나, 길이를 아는 두 곳을 찍으세요.</p>
          <div className="gauge-row">
            <button type="button" className="btn" onClick={choose}>블록으로 맞추기</button>
            <button type="button" className="btn" onClick={points}>두 점으로 맞추기</button>
            {offers.length > 0 && <button type="button" className="btn ghost" onClick={() => setOwn(false)}>뒤로</button>}
            <button type="button" className="btn ghost" data-close onClick={close}>취소</button>
          </div>
        </>
      ) : (
        <>
          <p>도면의 같은 물건 위로 끌고, 모서리를 끌어 크기를 맞추세요. 지금은 <b aria-live="polite">{perText(tidyScale(trial))}</b></p>
          <div className="gauge-row">
            <button type="button" className="btn" onClick={() => done(tidyScale(trial), all)}>이 축척으로</button>
            <button type="button" className="icon" onClick={() => board.trialTurn('turn')} aria-label="90° 돌리기" title="90° 돌리기"><RotateCw size={18} /></button>
            <button type="button" className="icon" onClick={() => board.trialTurn('flip')} aria-label="뒤집기" title="뒤집기"><FlipHorizontal2 size={18} /></button>
            <button type="button" className="btn ghost" onClick={choose}>다른 블록</button>
            <button type="button" className="btn ghost" data-close onClick={close}>취소</button>
          </div>
        </>
      )}
      {every}
    </div>
  );
}
