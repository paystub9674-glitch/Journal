import { CalendarPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isNative, Native } from '../core/native';
import { BELLS, OWN } from '../core/phonecal';
import { connectPhone, getState, setSettings, useStore, type CalView } from '../core/store';
import { live } from '../web/feeds';

const VIEWS: [CalView, string][] = [['year', '연간 보기'], ['month', '월간 보기']];

/** 캘린더를 보고 있을 때만 왼쪽 메뉴의 Calendar 아래에 펼쳐지는 것 */
export function CalMenu({ done, openSettings }: { /** 보기를 골랐다. 휴대폰에서는 메뉴를 닫는다. */ done: () => void; openSettings: () => void }) {
  const view = useStore((s) => s.settings.calView);
  const off = useStore((s) => s.settings.calOff);
  const feeds = live(useStore((s) => s.meta.feeds));
  const [link, setLink] = useState(false);
  useEffect(() => { if (isNative) void Native.calState().then(({ ok }) => setLink(!ok)); }, []);
  const flip = (id: string) => {
    const have = getState().settings.calOff;
    void setSettings({ calOff: have.includes(id) ? have.filter((x) => x !== id) : [...have, id] });
  };
  const row = (id: string, name: string, color: string) => (
    <label key={id} className="cal-toggle">
      <input type="checkbox" checked={!off.includes(id)} onChange={() => flip(id)} className={color.startsWith('#') ? '' : color ? `feed-${color}` : 'tone-own'} style={color.startsWith('#') ? ({ '--kd': color } as React.CSSProperties) : undefined} />
      <span className="grow">{name}</span>
    </label>
  );
  return (
    <div className="cal-menu" role="group" aria-label="캘린더 보기">
      {VIEWS.map(([v, l]) => (
        <button type="button" key={v} className={`cal-view${(view === 'year') === (v === 'year') ? ' on' : ''}`} aria-pressed={(view === 'year') === (v === 'year')} onClick={() => { void setSettings({ calView: v }); done(); }}>{l}</button>
      ))}
      {row(BELLS, 'Journal 리마인더', '')}
      {row(OWN, 'Journal 할 일·날짜·일기', '')}
      {feeds.map((f) => row(f.id, f.name || '이름을 받는 중인 캘린더', f.color))}
      {link ? <button type="button" className="cal-view" onClick={() => void connectPhone().then((ok) => ok && setLink(false))}><CalendarPlus size={16} /> 휴대폰 캘린더 연결</button>
        : !feeds.length && <button type="button" className="cal-view" onClick={openSettings}><CalendarPlus size={16} /> 캘린더 추가</button>}
    </div>
  );
}
