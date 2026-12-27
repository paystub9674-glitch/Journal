import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { kvGet, kvSet } from '../core/db';
import { isNative } from '../core/native';
import { toast } from '../core/store';
import { addMonths, busyPng, type Busy } from './busyPng';
import { saveBlob } from './files';
import { Backdrop } from './Modal';
import { saveAs } from './saveStream';

const KEY = 'busyDays';
const none = (): Busy => ({ days: [], title: '미팅 불가 날짜', weekend: false });

/**
 * 미팅을 할 수 없는 날을 고르는 동안의 상태. 고른 날은 이 기기에만 남겨 두어 다음에 이어서 고칠 수 있다.
 * @returns busy가 null이면 고르는 중이 아니다
 */
export function useBusyDays(today: string) {
  const [busy, setBusy] = useState<Busy | null>(null);
  const keep = (b: Busy) => { setBusy(b); void kvSet(KEY, b); };
  return {
    busy,
    start: async () => {
      const was = (await kvGet<Busy>(KEY)) ?? none();
      setBusy({ ...was, days: was.days.filter((d) => d >= today) });
    },
    stop: () => setBusy(null),
    change: (part: Partial<Busy>) => busy && keep({ ...busy, ...part }),
    /** 여러 날을 한꺼번에 넣거나 뺀다. 지난 날은 고르지 않는다. */
    mark: (days: string[], on: boolean) => {
      if (!busy) return;
      const s = new Set(busy.days);
      for (const d of days) if (d >= today) s[on ? 'add' : 'delete'](d);
      keep({ ...busy, days: [...s].sort() });
    }
  };
}
export type BusyDays = ReturnType<typeof useBusyDays>;

/** 달력 위에 두는 줄 */
export function BusyBar({ days, make }: { days: BusyDays; make: () => void }) {
  const n = days.busy!.days.length;
  return (
    <div className="cal-offer busy-bar" role="group" aria-label="미팅 불가 날짜 고르기">
      <p>미팅이 안 되는 날을 누르세요{n > 0 && <b> {n}일</b>}</p>
      <label className="check"><input type="checkbox" checked={days.busy!.weekend} onChange={(e) => days.change({ weekend: e.target.checked })} />토·일 모두</label>
      <button type="button" className="btn ghost quiet" disabled={!n} onClick={() => days.change({ days: [] })}>모두 지우기</button>
      <button type="button" className="btn" disabled={!n && !days.busy!.weekend} onClick={make}>그림 만들기</button>
      <button type="button" className="icon small" data-t="x" onClick={days.stop} aria-label="미팅 불가 날짜 그만두기" title="그만두기"><X size={18} /></button>
    </div>
  );
}

const name = (m: string) => `${m.slice(0, 4)}년 ${Number(m.slice(5))}월`;
function Step({ label, value, min, max, set, after }: { label: string; after: string; value: string; min: string; max: string; set: (m: string) => void }) {
  return (
    <span className="busy-step" role="group" aria-label={label}>
      <button type="button" className="icon small" disabled={value <= min} onClick={() => set(addMonths(value, -1))} aria-label={`${label} 앞당기기`}><ChevronLeft size={18} /></button>
      <b>{name(value)}</b>
      <button type="button" className="icon small" disabled={value >= max} onClick={() => set(addMonths(value, 1))} aria-label={`${label} 미루기`}><ChevronRight size={18} /></button>
      {after}
    </span>
  );
}

/** 만든 그림을 보여 주고 저장하거나 보낸다 */
export function BusySheet({ days, today, close }: { days: BusyDays; today: string; close: () => void }) {
  const b = days.busy!;
  const now = today.slice(0, 7);
  const [from, setFrom] = useState(() => b.days[0]?.slice(0, 7) ?? now);
  const [to, setTo] = useState(() => b.days.at(-1)?.slice(0, 7) ?? now);
  const [img, setImg] = useState<{ url: string; blob: Blob } | null>(null);
  useEffect(() => {
    let live = true;
    busyPng(b, from, to, today).then((blob) => live && setImg({ blob, url: URL.createObjectURL(blob) }), (e: Error) => toast(e.message));
    return () => { live = false; };
  }, [b, from, to, today]);
  useEffect(() => () => { if (img) URL.revokeObjectURL(img.url); }, [img]);
  const file = `${b.title.trim() || '미팅 불가 날짜'} ${from}${to > from ? `~${to}` : ''}.png`;
  const share = (blob: Blob) => ({ files: [new File([blob], file.replace(/[\\/:*?"<>|]/g, '_'), { type: 'image/png' })] });
  const canShare = isNative || (matchMedia('(pointer: coarse)').matches && !!img && !!navigator.canShare?.(share(img.blob)));
  const save = async () => {
    if (!img) return;
    try {
      const put = await saveAs(file, 'image/png');
      if (!put) return;
      await put(async () => img.blob);
      toast(isNative ? '그림을 저장했습니다' : '그림을 내려받았습니다');
    } catch (e) {
      toast(e instanceof Error ? e.message : '그림을 저장하지 못했습니다');
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': img!.blob })]);
      toast('그림을 복사했습니다. 메신저나 메일에 붙여넣으세요');
    } catch {
      toast('이 브라우저에서는 그림을 복사할 수 없습니다. 저장해서 보내세요');
    }
  };
  return (
    <Backdrop close={close}>
      <div className="ask-save busy-sheet" role="dialog" aria-label="미팅 불가 날짜 그림">
        <h2>미팅 불가 날짜 그림</h2>
        <p className="dim">내 일정은 그림에 들어가지 않습니다</p>
        <div className="busy-view">{img && <img src={img.url} alt={`${name(from)}부터 ${name(to)}까지 미팅 불가 날짜`} />}</div>
        <input value={b.title} maxLength={60} onChange={(e) => days.change({ title: e.target.value })} aria-label="그림의 제목" placeholder="제목 (비워 두면 없음)" />
        <div className="busy-range"><Step label="첫 달" value={from} min={now} max={to} set={setFrom} after="부터" /><Step label="마지막 달" value={to} min={from} max={addMonths(from, 11)} set={setTo} after="까지" /></div>
        {canShare && <button type="button" className="btn" disabled={!img} onClick={() => void (isNative ? saveBlob(img!.blob, file) : navigator.share(share(img!.blob)).catch(() => {}))}>공유하기</button>}
        <button type="button" className={canShare ? 'btn ghost' : 'btn'} disabled={!img} onClick={() => void save()}>PNG로 저장</button>
        {!isNative && <button type="button" className="btn ghost" disabled={!img} onClick={() => void copy()}>그림 복사</button>}
        <button type="button" className="btn ghost" data-close onClick={close}>날짜 더 고르기</button>
      </div>
    </Backdrop>
  );
}
