import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { feedUrl } from '../core/ics';
import { uid } from '../core/model';
import { putFeed, removeFeed, useStore } from '../core/store';
import { live, refreshFeeds } from '../web/feeds';
import { canGrab, useGrabber } from '../web/grab';
import { PopButton } from './Popover';

const COLORS = ['blue', 'green', 'orange', 'purple', 'teal', 'red'];
const COLOR_NAMES: Record<string, string> = { blue: '파랑', green: '초록', orange: '주황', purple: '보라', teal: '청록', red: '빨강' };

/** 구글 캘린더 구독. 비공개 주소로 읽기만 한다. */
export function FeedSettings() {
  const feeds = live(useStore((s) => s.meta.feeds));
  const recs = useStore((s) => s.feeds);
  useGrabber();
  const [raw, setRaw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const add = async () => {
    const u = feedUrl(raw);
    if ('error' in u) return setErr(u.error);
    if (feeds.some((f) => f.url === u.url)) return setErr('이미 구독한 캘린더입니다');
    setErr('');
    setBusy(true);
    try {
      await putFeed({ id: uid(), name: '', url: u.url, color: COLORS.find((c) => !feeds.some((f) => f.color === c)) ?? COLORS[feeds.length % COLORS.length] });
      setRaw('');
      await refreshFeeds();
    } finally {
      setBusy(false);
    }
  };
  const state = (id: string) => {
    const r = recs[id];
    if (r?.error) return <span className="error">{r.error}</span>;
    if (!r?.text) return <span className="dim">{busy && canGrab() ? '일정을 받는 중…' : canGrab() ? '곧 일정을 받습니다' : '휴대폰 앱이나 PC 확장 프로그램이 일정을 받아옵니다'}</span>;
    return <span className="dim">{r.at ? `${new Date(r.at).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}에 받음` : '다른 기기가 받은 일정을 보여 줍니다'}</span>;
  };
  return (
    <section>
      <h3>구글 캘린더 함께 보기</h3>
      <p>구글 캘린더의 일정을 Journal Calendar에 함께 보여 줍니다. 보기만 하고, 고치는 것은 구글 캘린더에서 합니다.</p>
      {feeds.map((f) => (
        <div className="check-row" key={f.id}>
          <PopButton label={`${f.name || '캘린더'} 색상`} className="icon small" icon={<i className={`feed-dot feed-${f.color}`} />}>
            {(close) => (
              <div className="feed-colors">
                {COLORS.map((c) => <button type="button" key={c} className="icon" aria-label={COLOR_NAMES[c]} title={COLOR_NAMES[c]} onClick={() => { close(); void putFeed({ ...f, color: c }); }}><i className={`feed-dot feed-${c}`} /></button>)}
              </div>
            )}
          </PopButton>
          <span className="grow feed-line"><b>{f.name || '이름을 받는 중인 캘린더'}</b>{state(f.id)}</span>
          <button type="button" className="icon small" onClick={() => window.confirm(`‘${f.name || '이 캘린더'}’ 구독을 끊을까요? 구글 캘린더의 일정은 그대로 남습니다.`) && void removeFeed(f)} aria-label={`${f.name || '캘린더'} 구독 끊기`} title="구독 끊기"><Trash2 size={17} /></button>
        </div>
      ))}
      <details open={!feeds.length}>
        <summary>비공개 주소 찾는 방법</summary>
        <ol>
          <li>PC에서 <a href="https://calendar.google.com/calendar/u/0/r/settings" target="_blank" rel="noopener noreferrer">구글 캘린더 설정</a>을 엽니다. 휴대폰 앱에는 이 메뉴가 없습니다.</li>
          <li>왼쪽 <b>내 캘린더의 설정</b>에서 함께 볼 캘린더를 누릅니다.</li>
          <li>아래쪽 <b>캘린더 통합</b>에서 <b>iCal 형식의 비공개 주소</b>를 복사해 여기에 붙여 넣습니다.</li>
        </ol>
        <p className="dim">이 주소를 아는 사람은 누구나 일정을 볼 수 있으므로 다른 곳에 올리지 마세요. Journal은 내 드롭박스와 기기에만 저장합니다. 새 나갔다면 같은 화면에서 주소를 재설정하면 됩니다.</p>
      </details>
      <form className="field-row" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input value={raw} onChange={(e) => { setRaw(e.target.value); setErr(''); }} placeholder="iCal 형식의 비공개 주소" aria-label="iCal 형식의 비공개 주소" inputMode="url" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        <button type="submit" className="btn" disabled={!raw.trim() || busy}>구독</button>
      </form>
      {err && <p className="error">{err}</p>}
    </section>
  );
}
