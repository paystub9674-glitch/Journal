import { Check, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { WebPage } from '../core/model';
import { isNative } from '../core/native';
import { setSettings, toast, useStore } from '../core/store';
import { fileSize } from '../editor/nodeViews';
import { saveAs } from '../ui/saveStream';
import { fitting, pageImages, picName, PIC_MIN, type Pic } from './images';

const SIZES = [0, 200, 400, 600, 800, 1200];

function Thumb({ p, on, turn }: { p: Pic; on: boolean; turn: () => void }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const u = URL.createObjectURL(p.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [p]);
  const about = `${p.w}×${p.h} · ${fileSize(p.blob.size)}`;
  return (
    <button type="button" className={`pic${on ? ' on' : ''}`} aria-pressed={on} onClick={turn} aria-label={`${p.name || '이미지'} ${about}`} title={p.name}>
      {url && <img src={url} alt="" loading="lazy" decoding="async" draggable={false} />}
      <span className="pic-tick" aria-hidden="true">{on && <Check size={15} strokeWidth={3} />}</span>
      <small>{about}</small>
    </button>
  );
}

/** 웹페이지에 있는 이미지를 늘어놓고 고른 것을 한꺼번에 저장한다 */
export function PageImages({ url, page, onClose }: { url: string; page?: WebPage; onClose: () => void }) {
  const [all, setAll] = useState<Pic[] | null>(null);
  const [say, setSay] = useState('페이지를 여는 중');
  const [err, setErr] = useState('');
  const [picked, setPicked] = useState<Set<Pic>>(new Set());
  const [saving, setSaving] = useState('');
  const min = useStore((s) => s.settings.picMin) ?? PIC_MIN;
  useEffect(() => {
    let live = true;
    pageImages(url, page, (s) => live && setSay(s)).then((l) => live && setAll(l), (e: Error) => live && setErr(e.message));
    return () => { live = false; };
    // 여는 동안 메모가 바뀌어도 다시 받지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  const list = useMemo(() => fitting(all ?? [], min), [all, min]);
  const chosen = list.filter((p) => picked.has(p));
  const every = list.length > 0 && chosen.length === list.length;
  const turn = (p: Pic) => setPicked((s) => { const n = new Set(s); if (!n.delete(p)) n.add(p); return n; });

  const save = async () => {
    let done = 0;
    const bad: string[] = [];
    for (const [i, p] of list.entries()) {
      if (!picked.has(p)) continue;
      setSaving(`${done + bad.length + 1}/${chosen.length}`);
      try {
        const put = await saveAs(picName(p, i, list.length), p.blob.type, true);
        if (!put) break;
        await put(async () => p.blob);
        done++;
        // 한꺼번에 내려받게 하면 브라우저가 몇 개를 빠뜨린다
        if (!isNative) await new Promise((r) => setTimeout(r, 350));
      } catch (e) {
        bad.push(e instanceof Error ? e.message : '저장하지 못했습니다');
      }
    }
    setSaving('');
    toast([done && `이미지 ${done}개를 ${isNative ? '다운로드 폴더에 ' : ''}저장했습니다`, bad.length && `${bad.length}개는 저장하지 못했습니다(${bad[0]})`].filter(Boolean).join('. ') || '저장하지 않았습니다');
  };

  return (
    <div className="sheet page-pics" role="dialog" aria-label="페이지 이미지">
      <div className="sheet-bar">
        <button type="button" className="icon" data-close onClick={onClose} aria-label="페이지 이미지 닫기" title="닫기"><X size={20} /></button>
        <div className="page-name"><b>페이지 이미지</b><span className="dim">{page?.title ?? url}</span></div>
      </div>
      {err ? <p className="edit-empty">{err}</p> : !all ? <p className="edit-empty" role="status">{say}…</p> : (
        <>
          <div className="pics-bar">
            <label className="check"><input type="checkbox" checked={every} disabled={!list.length} ref={(e) => { if (e) e.indeterminate = !every && chosen.length > 0; }} onChange={() => setPicked(new Set(every ? [] : list))} />전체 선택</label>
            <label className="pics-min">크기
              <select value={min} onChange={(e) => void setSettings({ picMin: Number(e.target.value) })} aria-label="보일 이미지의 가장 작은 크기">
                {SIZES.map((n) => <option key={n} value={n}>{n ? `${n}픽셀 이상` : '모두'} ({fitting(all, n).length})</option>)}
              </select>
            </label>
            <span className="grow" />
            <button type="button" className="btn" disabled={!chosen.length || !!saving} onClick={() => void save()}>{saving ? `저장하는 중 ${saving}` : chosen.length ? `${chosen.length}개 저장` : '저장'}</button>
          </div>
          {list.length ? <div className="pics">{list.map((p, i) => <Thumb key={i} p={p} on={picked.has(p)} turn={() => turn(p)} />)}</div>
            : <p className="edit-empty">{all.length ? `가로와 세로가 모두 ${min}픽셀을 넘는 이미지가 없습니다. 위에서 크기를 낮추면 작은 이미지 ${all.length}개가 보입니다` : '이 페이지에서 이미지를 찾지 못했습니다'}</p>}
        </>
      )}
    </div>
  );
}
