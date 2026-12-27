import { ArrowLeft, ChevronRight, Cloud, FileText, Folder, Paperclip, Tablet } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchDrive, listDrive, parentOf, sortDrive, why, type DriveItem } from '../core/drive';
import { isNative } from '../core/native';
import { getState, readAttachment, toast, useStore } from '../core/store';
import { pickFiles } from '../ui/files';
import { Backdrop } from '../ui/Modal';
import { sheetKind } from './kind';
import { MM } from './look';
import type { PlanPdf } from './pdf';
import { findScale, PT_MM, type ScaleFound } from './scale';
import { pack, paintUnder, type Plate, type Under } from './under';
import { quietly, tell } from '../core/errors';

type Step = { k: 'from' } | { k: 'drive' } | { k: 'page'; pdf: PlanPdf; name: string } | { k: 'scale'; pdf: PlanPdf; name: string; page: number; plate: Plate; found: ScaleFound };
const isPdf = (name: string, mime = '') => sheetKind({ name, mime }) === 'pdf';
const PERS = [30, 50, 60, 100, 150, 200, 300, 500];
/** 쪽이 많은 도면집은 앞쪽부터 이만큼씩 보인다 */
const SHOWN = 12;

/** 밑에 깔 PDF 도면을 고르고, 적힌 치수로 알아낸 축척을 확인한다 */
export function UnderPick({ noteId, done, close }: { noteId: string; done: (u: Omit<Under, 'at'>) => void; close: () => void }) {
  const [step, setStep] = useState<Step>({ k: 'from' });
  const [busy, setBusy] = useState('');
  const open = useRef<PlanPdf | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; open.current?.close(); }; }, []);
  const linked = useStore((s) => !!s.auth);
  const safe = useStore((s) => s.safe);
  /** 메모에 붙여 둔 PDF. 이 메모의 것부터 최근에 고친 메모의 것까지 */
  const attached = useMemo(() => {
    const notes = getState().notes.filter((n) => !n.trashed && (!n.locked || n.id === noteId)).sort((a, b) => +(b.id === noteId) - +(a.id === noteId) || b.updatedAt - a.updatedAt);
    return notes.flatMap((n) => n.attachments.filter((a) => sheetKind(a) === 'pdf').map((a) => ({ a, note: n.id === noteId ? '이 메모' : n.title || '제목 없음' }))).slice(0, 12);
  }, [noteId]);

  const read = async (pdf: PlanPdf, name: string, page: number) => {
    setBusy('도면의 선과 치수를 읽는 중…');
    try {
      const plate = await pdf.plate(page);
      if (!live.current) return;
      if (!plate.fill.length) {
        toast('이 쪽에는 선이 없습니다. 종이를 스캔한 PDF는 깔 수 없고, CAD에서 뽑은 PDF여야 합니다');
        if (pdf.count < 2) setStep({ k: 'from' });
        return;
      }
      if (plate.cut) toast('선이 너무 많아 아주 짧은 선은 뺐습니다');
      setStep({ k: 'scale', pdf, name, page, plate, found: findScale(plate) });
    } catch (e) {
      quietly('밑그림의 선 읽기')(e);
      toast('도면을 읽지 못했습니다');
    } finally {
      if (live.current) setBusy('');
    }
  };
  const take = async (name: string, get: () => Promise<Blob>) => {
    setBusy('PDF를 여는 중…');
    try {
      const blob = await get();
      const { openPlan } = await import('./pdf');
      const pdf = await openPlan(blob);
      if (!live.current) return pdf.close();
      open.current?.close();
      open.current = pdf;
      setBusy('');
      if (pdf.count > 1) setStep({ k: 'page', pdf, name });
      else await read(pdf, name, 0);
    } catch (e) {
      if (!live.current) return;
      setBusy('');
      toast(tell(e, '밑그림 PDF 열기', '인터넷에 연결되어 있어야 받을 수 있습니다'));
    }
  };
  const choose = async () => {
    // 안드로이드는 종류로 거르면 파일이 보이지 않기도 한다
    const [f] = await pickFiles(isNative ? '' : '.pdf,application/pdf');
    if (!f) return;
    if (!isPdf(f.name, f.type)) return toast('PDF 파일을 골라 주세요');
    await take(f.name, async () => f);
  };

  return (
    <Backdrop close={close}>
      <div className={`ask-save under-pick ${step.k}`} role="dialog" aria-label="PDF 도면 깔기">
        <h2>{step.k === 'from' ? 'PDF 도면 깔기' : step.k === 'drive' ? '드롭박스에서 고르기' : step.k === 'page' ? '깔 쪽 고르기' : '축척 확인'}</h2>
        {busy ? <p className="dim" role="status">{busy}</p> : step.k === 'from' ? (
          <>
            <p className="dim">CAD에서 뽑은 PDF를 실제 크기로 밑에 깔고, 그 위에 벽을 긋거나 블록을 놓습니다. 축척은 도면에 적힌 치수로 알아냅니다.</p>
            <button type="button" className="btn ghost" onClick={() => void choose()}><Tablet size={18} /> 이 기기의 파일</button>
            {/* 회사 PC의 연결은 다른 폴더를 볼 수 없다 */}
            {!safe.lite && <button type="button" className="btn ghost" disabled={!linked} onClick={() => setStep({ k: 'drive' })}><Cloud size={18} /> 드롭박스</button>}
            {attached.length > 0 && (
              <div className="under-list" role="group" aria-label="메모에 붙인 PDF">
                {attached.map(({ a, note }) => (
                  <button type="button" className="menu-item" key={a.id} onClick={() => void take(a.name, () => readAttachment(a))}><Paperclip size={17} /><span className="grow">{a.name}</span><small className="dim">{note}</small></button>
                ))}
              </div>
            )}
          </>
        ) : step.k === 'drive' ? <DrivePdf pick={(f) => void take(f.name, async () => (await fetchDrive(f)).blob)} back={() => setStep({ k: 'from' })} />
          : step.k === 'page' ? <Pages pdf={step.pdf} pick={(i) => void read(step.pdf, step.name, i)} />
          : <Scale {...step} done={done} />}
        <button type="button" className="btn ghost" data-close onClick={close}>취소</button>
      </div>
    </Backdrop>
  );
}

/** 드롭박스의 폴더를 다니며 PDF를 고른다 */
function DrivePdf({ pick, back }: { pick: (f: DriveItem) => void; back: () => void }) {
  const [at, setAt] = useState('');
  const [list, setList] = useState<DriveItem[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    setList(null);
    setErr('');
    listDrive(at).then((l) => live && setList(sortDrive(l.filter((x) => x.folder || isPdf(x.name)), 'name')), (e) => live && setErr(why(e)));
    return () => { live = false; };
  }, [at]);
  return (
    <>
      <div className="drive-at">
        <button type="button" className="icon" onClick={() => (at ? setAt(parentOf(at)) : back())} aria-label={at ? '위 폴더로' : '뒤로'} title={at ? '위 폴더로' : '뒤로'}><ArrowLeft size={19} /></button>
        <b>{at ? at.slice(1).replaceAll('/', ' / ') : 'Drive'}</b>
      </div>
      <div className="drive-dirs">
        {err ? <p className="dim">{err}</p> : !list ? <p className="dim">목록을 받는 중…</p> : !list.length ? <p className="dim">이 폴더에는 PDF가 없습니다</p> : list.map((x) => (
          <button type="button" className="menu-item" key={x.path} onClick={() => (x.folder ? setAt(x.path) : pick(x))}>
            {x.folder ? <Folder size={18} /> : <FileText size={18} />}<span className="grow">{x.name}</span>{x.folder && <ChevronRight size={16} />}
          </button>
        ))}
      </div>
    </>
  );
}

function Pages({ pdf, pick }: { pdf: PlanPdf; pick: (i: number) => void }) {
  const [pics, setPics] = useState<string[]>([]);
  const [most, setMost] = useState(SHOWN);
  useEffect(() => {
    let live = true;
    void (async () => {
      for (let i = pics.length; i < Math.min(pdf.count, most) && live; i++) {
        const url = await pdf.thumb(i, 320).catch(() => '');
        if (live) setPics((p) => [...p.slice(0, i), url]);
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf, most]);
  return (
    <>
      <div className="under-pages">
        {Array.from({ length: Math.min(pdf.count, most) }, (_, i) => (
          <button type="button" key={i} className="btn ghost" aria-label={`${i + 1}쪽`} onClick={() => pick(i)}>{pics[i] ? <img src={pics[i]} alt="" /> : <span className="under-wait" />}<span>{i + 1}</span></button>
        ))}
      </div>
      {pdf.count > most && <button type="button" className="btn ghost" onClick={() => setMost(most + SHOWN)}>{pdf.count - most}쪽 더 보기</button>}
    </>
  );
}

const perName = (mm: number, per: number | null) => (per ? `1/${per}` : `약 1/${Math.round(mm / PT_MM).toLocaleString('ko-KR')}`);
function Scale({ name, page, plate, found, done }: { name: string; page: number; plate: Plate; found: ScaleFound; done: (u: Omit<Under, 'at'>) => void }) {
  const [best] = found.list;
  /** 치수를 읽지 못했으면 도면에 적힌 축척, 그것도 없으면 1/100로 시작한다 */
  const [mm, setMm] = useState(best?.mm ?? (found.said[0] ?? 100) * PT_MM);
  const [own, setOwn] = useState('');
  const d = useMemo(() => pack(plate), [plate]);
  const u = useMemo<Omit<Under, 'at'>>(() => ({ name, page, w: plate.w, h: plate.h, k: mm / MM, d }), [name, page, plate, mm, d]);
  const pic = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = pic.current;
    if (!c) return;
    const k = Math.min(1360 / plate.w, 720 / plate.h);
    [c.width, c.height] = [Math.round(plate.w * k), Math.round(plate.h * k)];
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.setTransform(k, 0, 0, k, 0, 0);
    paintUnder(g, { name: '', page: 0, w: plate.w, h: plate.h, k: 1, at: [0, 0], d }, 1.4 / k, 'black');
  }, [plate, d]);
  const same = (n: number) => Math.abs(mm / (n * PT_MM) - 1) < 0.0005;
  const [w, h] = [plate.w, plate.h].map((n) => ((n * mm) / 1000).toFixed(1));
  const listed = [...new Set([...found.said, ...PERS])].sort((a, b) => a - b);
  const typed = +own;
  return (
    <>
      <canvas ref={pic} className="under-pic" />
      {best ? (
        <p>적힌 치수 {found.all}곳 가운데 <b>{best.hits}곳</b>이 <b>{perName(best.mm, best.per)}</b>과 맞습니다.{!best.per && ' 종이에 맞춰 줄이거나 늘려 뽑은 도면으로 보입니다.'}</p>
      ) : <p>치수를 글자로 읽지 못했습니다. 축척을 골라 주세요. 깔고 난 뒤 ‘거리 재기’로 아는 길이를 재어 맞출 수도 있습니다.</p>}
      <div className="under-scales" role="group" aria-label="축척">
        {found.list.filter((g) => !g.per || !listed.includes(g.per)).map((g) => <button type="button" key={g.mm} className={`btn ghost${mm === g.mm ? ' on' : ''}`} aria-pressed={mm === g.mm} onClick={() => setMm(g.mm)}>{perName(g.mm, g.per)}</button>)}
        {listed.map((n) => <button type="button" key={n} className={`btn ghost${same(n) ? ' on' : ''}`} aria-pressed={same(n)} onClick={() => setMm(n * PT_MM)}>1/{n}</button>)}
        <label>1/<input type="text" inputMode="numeric" aria-label="축척 직접 적기" value={own} placeholder="직접" maxLength={5} onChange={(e) => { const v = e.target.value.replace(/\D/g, ''); setOwn(v); if (+v >= 1) setMm(+v * PT_MM); }} /></label>
      </div>
      {found.list.length > 1 && <p className="dim">한 장에 축척이 다른 그림이 더 있습니다: {found.list.slice(1).map((g) => `${perName(g.mm, g.per)}(${g.hits}곳)`).join(', ')}</p>}
      <p className="dim">도면 전체가 {w} × {h} m로 놓입니다.</p>
      <button type="button" className="btn" disabled={own !== '' && !(typed >= 1)} onClick={() => done(u)}>이 축척으로 깔기</button>
    </>
  );
}
