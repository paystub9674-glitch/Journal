import { CalendarPlus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { feedUrl } from '../core/ics';
import { uid, type Feed } from '../core/model';
import { isNative } from '../core/native';
import { phoneAccounts } from '../core/phonecal';
import { connectPhone, putFeed, removeFeed, useStore } from '../core/store';
import { waitingEdits } from '../core/sync';
import { live, refreshFeeds } from '../web/feeds';
import { canGrab, useGrabber } from '../web/grab';
import { PopButton } from './Popover';
import { AccountSwitch } from './Presets';

const COLORS = ['blue', 'green', 'orange', 'purple', 'teal', 'red'];
const COLOR_NAMES: Record<string, string> = { blue: '파랑', green: '초록', orange: '주황', purple: '보라', teal: '청록', red: '빨강' };

const FeedDot = ({ color }: { color: string }) => <i className={`feed-dot ${color.startsWith('#') ? '' : `feed-${color}`}`} style={color.startsWith('#') ? ({ '--kd': color } as React.CSSProperties) : undefined} />;

/** 휴대폰의 캘린더와, 비공개 주소로 구독해 읽기만 하는 구글 캘린더. 접을 수 있다. */
export function FeedSettings() {
  const feeds = live(useStore((s) => s.meta.feeds));
  const recs = useStore((s) => s.feeds);
  const meta = useStore((s) => s.meta);
  const accounts = phoneAccounts(meta);
  useGrabber();
  const [raw, setRaw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  /** 고쳤지만 휴대폰이 아직 가져가지 않은 일정 */
  const [waiting, setWaiting] = useState(0);
  useEffect(() => void waitingEdits().then((l) => setWaiting(l.length)), [recs]);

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
  const when = (at: number) => new Date(at).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const state = (f: Feed) => {
    const r = recs[f.id];
    if (r?.error) return <span className="error">{r.error}</span>;
    if (f.phone) return <span className="dim">{!r?.text ? '휴대폰이 일정을 보내면 나타납니다' : r.at ? `${when(r.at)}에 바뀐 것까지 읽음` : '휴대폰이 보낸 일정을 보여 줍니다'}</span>;
    if (!r?.text) return <span className="dim">{busy && canGrab() ? '일정을 받는 중…' : canGrab() ? '곧 일정을 받습니다' : '휴대폰 앱이나 PC 확장 프로그램이 일정을 받아옵니다'}</span>;
    return <span className="dim">{r.at ? `${when(r.at)}에 받음` : '다른 기기가 받은 일정을 보여 줍니다'}</span>;
  };
  return (
    <section>
      <details className="fold" open>
      <summary><h3>캘린더 함께 보기</h3><span className="dim">{feeds.some((f) => recs[f.id]?.error) ? '확인할 것이 있습니다' : feeds.length ? `${feeds.length}개` : ''}</span></summary>
      <div>
      <p>구글·삼성 캘린더의 일정을 Journal Calendar에서 함께 보고 고칩니다. {isNative ? '이 휴대폰에 동기화된 캘린더를 앱이 직접 읽고 씁니다.' : '휴대폰의 Journal 앱에서 캘린더를 연결하면 여기에도 나타납니다. 여기에서 고친 것은 휴대폰이 받아 캘린더에 옮기므로 구글에는 15분 넘게 지나 반영될 수 있습니다.'}</p>
      {waiting > 0 && <p className="dim">휴대폰이 옮기기를 기다리는 일정 {waiting}건</p>}
      {feeds.map((f) => (
        <div className="check-row" key={f.id}>
          <PopButton label={`${f.name || '캘린더'} 색상`} className="icon small" icon={<FeedDot color={f.color} />}>
            {(close) => (
              <div className="feed-colors">
                {COLORS.map((c) => <button type="button" key={c} className="icon" aria-label={COLOR_NAMES[c]} title={COLOR_NAMES[c]} onClick={() => { close(); void putFeed({ ...f, color: c }); }}><FeedDot color={c} /></button>)}
              </div>
            )}
          </PopButton>
          <span className="grow feed-line"><b>{f.name || '이름을 받는 중인 캘린더'}{f.phone && !f.phone.edit && <small className="dim"> 보기만</small>}</b>{state(f)}</span>
          <button type="button" className="icon small" onClick={() => window.confirm(`‘${f.name || '이 캘린더'}’를 목록에서 뺄까요? 캘린더의 일정은 그대로 남습니다.`) && void removeFeed(f)} aria-label={`${f.name || '캘린더'} 목록에서 빼기`} title="목록에서 빼기"><Trash2 size={17} /></button>
        </div>
      ))}
      {accounts.length > 0 && (
        <div className="account-list" role="group" aria-label="계정">
          <h4>계정</h4>
          <p className="dim">쓰지 않는 계정을 끄면 모든 기기에서 그 계정의 캘린더를 감춥니다. 휴대폰이 읽지 않고 드롭박스에 둔 사본도 지웁니다. 구글의 일정은 그대로이고, 다시 켜면 돌아옵니다.</p>
          {accounts.map((a) => <div className="check-row" key={a.id}><span className="grow">{a.id}<small className="dim">{a.on ? `캘린더 ${a.feeds.length}개` : '감춤'}</small></span><AccountSwitch id={a.id} on={a.on} /></div>)}
        </div>
      )}
      {isNative && <button type="button" className="btn ghost" onClick={() => void connectPhone()}><CalendarPlus size={17} /> {feeds.some((f) => f.phone) ? '휴대폰 캘린더 다시 찾기' : '휴대폰 캘린더 연결'}</button>}
      <details open={!feeds.length && !isNative}>
        <summary>비공개 주소로 보기만 하기</summary>
        <p>휴대폰에 없는 구글 캘린더는 비공개 주소로 볼 수 있습니다. 이렇게 넣은 캘린더는 Journal에서 고칠 수 없습니다.</p>
        <ol>
          <li>PC에서 <a href="https://calendar.google.com/calendar/u/0/r/settings" target="_blank" rel="noopener noreferrer">구글 캘린더 설정</a>을 엽니다. 휴대폰 앱에는 이 메뉴가 없습니다.</li>
          <li>왼쪽 <b>내 캘린더의 설정</b>에서 함께 볼 캘린더를 누릅니다.</li>
          <li>아래쪽 <b>캘린더 통합</b>에서 <b>iCal 형식의 비공개 주소</b>를 복사해 여기에 붙여 넣습니다.</li>
        </ol>
        <p className="dim">이 주소를 아는 사람은 누구나 일정을 볼 수 있으므로 다른 곳에 올리지 마세요. Journal은 내 드롭박스와 기기에만 저장합니다. 새 나갔다면 같은 화면에서 주소를 재설정하면 됩니다.</p>
        <form className="field-row" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input value={raw} onChange={(e) => { setRaw(e.target.value); setErr(''); }} placeholder="iCal 형식의 비공개 주소" aria-label="iCal 형식의 비공개 주소" inputMode="url" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        <button type="submit" className="btn" disabled={!raw.trim() || busy}>구독</button>
      </form>
      {err && <p className="error">{err}</p>}
      </details>
      </div>
      </details>
    </section>
  );
}
