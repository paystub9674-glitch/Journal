import { CalendarPlus, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isNative, Native } from '../core/native';
import { liveFeeds, presetsOf, unplaced } from '../core/phonecal';
import { connectPhone, getState, setSettings, useStore, type CalView } from '../core/store';

const VIEWS: [CalView, string][] = [['year', '연간 보기'], ['month', '월간 보기']];

/** 캘린더를 보고 있을 때만 왼쪽 메뉴의 Calendar 아래에 펼쳐지는 것 */
export function CalMenu({ done, edit, openSettings }: { /** 보기를 골랐다. 휴대폰에서는 메뉴를 닫는다. */ done: () => void; /** 프리셋을 고치는 창을 연다 */ edit: () => void; openSettings: () => void }) {
  const view = useStore((s) => s.settings.calView);
  const room = useStore((s) => !!s.safe.room);
  const calOff = useStore((s) => s.settings.calOff);
  const off = useStore((s) => s.settings.presetOff);
  const meta = useStore((s) => s.meta);
  const [link, setLink] = useState(false);
  useEffect(() => { if (isNative) void Native.calState().then(({ ok }) => setLink(!ok)); }, []);
  const flip = (id: string) => {
    const have = getState().settings.presetOff;
    void setSettings({ presetOff: have.includes(id) ? have.filter((x) => x !== id) : [...have, id] });
  };
  const left = meta.presets?.some((p) => !p.deleted) ? unplaced(meta, calOff).length : 0;
  return (
    <div className="cal-menu" role="group" aria-label="캘린더 보기">
      {VIEWS.map(([v, l]) => (
        <button type="button" key={v} className={`cal-view${(view === 'year') === (v === 'year') ? ' on' : ''}`} aria-pressed={(view === 'year') === (v === 'year')} onClick={() => { void setSettings({ calView: v }); done(); }}><span className="grow">{l}</span></button>
      ))}
      {presetsOf(meta, calOff).map((p) => (
        <label key={p.id} className="cal-toggle">
          <input type="checkbox" checked={!off.includes(p.id)} onChange={() => flip(p.id)} />
          <span className="grow">{p.name}</span>
        </label>
      ))}
      {link && !room ? <button type="button" className="cal-view" onClick={() => void connectPhone().then((ok) => ok && setLink(false))}><CalendarPlus size={16} /><span className="grow">휴대폰 캘린더 연결</span></button>
        : !room && !liveFeeds(meta.feeds).length && <button type="button" className="cal-view" onClick={openSettings}><CalendarPlus size={16} /><span className="grow">캘린더 추가</span></button>}
      {!room && <button type="button" className="cal-view" onClick={edit} title="캘린더를 프리셋에 넣고 빼기"><SlidersHorizontal size={16} /><span className="grow">Edit</span>{left > 0 && <span className="count" title={`어느 프리셋에도 넣지 않은 캘린더 ${left}개`}>{left}</span>}</button>}
    </div>
  );
}
