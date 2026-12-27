/* 설정: 알림과 다른 앱의 알림 */
import { Check } from 'lucide-react';
import { useState, useEffect } from 'react';
import { isNative, Native, type HeardApp, type HeardState, type NativeStatus } from '../../core/native';
import { useStore, toast, testAlert } from '../../core/store';
import { ensureNotifications } from '../notify';
import { beginAuth, finishAuth } from '../../core/dropbox';
import { tell } from '../../core/errors';
import { isOffline } from '../../core/net';

/** 직접 만든 프로그램이 보내는 알림 */
export function AlertPart() {
  const appKey = useStore((s) => s.auth?.appKey);
  const [busy, setBusy] = useState(false);
  const web = !isNative && location.protocol.startsWith('http');
  const copy = () => void navigator.clipboard.writeText(appKey!).then(() => toast('앱 키를 복사했습니다'), () => toast(`앱 키: ${appKey}`));
  const test = () => {
    setBusy(true);
    void testAlert().then(() => toast('Inbox 맨 위에 시험 알림이 왔는지 확인해 주세요'), (e) => toast(tell(e, '알림 시험', '인터넷 연결을 확인해 주세요'))).finally(() => setBusy(false));
  };
  return (
    <section>
      <h3>프로그램 알림 받기</h3>
      <p>직접 만든 프로그램이나 스크립트에서 오류가 나면 그 내용이 Inbox 맨 위에 고정된 메모로 들어옵니다. 같은 프로그램의 같은 제목은 메모 하나에 모이고, 메모를 보관하거나 지운 뒤에 온 알림은 새 메모가 됩니다.</p>
      {!appKey ? (
        <p className="warn">먼저 ‘동기화’에서 드롭박스에 연결해 주세요.</p>
      ) : (
        <>
          <details>
            <summary>PC에서 보내는 방법</summary>
            <ol>
              <li>{web ? <a href="./journal-alert.zip" download>journal-alert.zip</a> : <><b>journal-alert.zip</b>(PC에서 Journal 웹 주소를 열고 이 화면에서 받습니다)</>}을 받아 지우지 않을 폴더에 압축을 풉니다.</li>
              <li>그 폴더의 주소창에 <code>cmd</code>를 입력해 명령 창을 열고 <code>journal-alert -Connect</code>를 실행합니다.</li>
              <li>앱 키를 물으면 바로 아래의 <b>앱 키 복사</b>로 복사한 것을 붙여 넣고, 브라우저에 나온 코드를 붙여 넣습니다.</li>
            </ol>
            <div className="field-row"><button type="button" className="btn ghost" onClick={copy}>앱 키 복사</button></div>
            <p>이제 이 한 줄이면 알림이 옵니다. 배치 파일이나 작업 스케줄러에서는 전체 경로로 적습니다.</p>
            <pre>{'journal-alert "백업 실패" "디스크가 가득 참" -Source 백업'}</pre>
            <p>파이썬 프로그램은 같은 폴더의 <code>journal_alert.py</code>를 옆에 두고 맨 앞에 두 줄을 넣으면, 오류로 멈췄을 때 저절로 보냅니다.</p>
            <pre>{"import journal_alert\njournal_alert.install('백업')"}</pre>
            <p className="dim">이 연결은 드롭박스에 쓰기만 할 수 있고 메모를 읽지는 못합니다. 중간에 거치는 다른 서버는 없습니다.</p>
          </details>
          <p className="dim">PC에서는 Journal이 열려 있으면 1분 안에 뜨고, 휴대폰에는 앱이 닫혀 있어도 약 15분마다 확인해 알려 드립니다.</p>
          <div className="field-row">
            <button type="button" className="btn" disabled={busy} onClick={test}>{busy ? '보내는 중…' : '시험 알림 보내기'}</button>
          </div>
          <AlertKey appKey={appKey} />
        </>
      )}
    </section>
  );
}

/** GitHub Actions처럼 내 컴퓨터가 아닌 곳에서 알림을 보낼 때 쓰는 연결 값. 화면에도 이 기기에도 남기지 않고 복사만 한다. */
function AlertKey({ appKey }: { appKey: string }) {
  const [verifier, setVerifier] = useState('');
  const [code, setCode] = useState('');
  const [key, setKey] = useState('');
  const [wide, setWide] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setMsg('');
    setKey('');
    setCode('');
    // 사파리와 휴대폰은 누른 바로 그때만 새 창을 열어 준다
    const a = await beginAuth(appKey, undefined, 'files.content.write');
    setVerifier(a.verifier);
    window.open(a.url, '_blank');
  };
  const finish = async () => {
    setBusy(true);
    setMsg('');
    try {
      const a = await finishAuth(appKey, verifier, code);
      setKey(`${appKey}:${a.refreshToken}`);
      setWide(/files\.content\.read/.test(a.scope));
      setVerifier('');
    } catch (e) {
      setMsg(isOffline(e) ? '인터넷 연결을 확인해 주세요' : `만들지 못했습니다. 코드를 다시 받아 주세요 (${tell(e, '연결 값 만들기')})`);
    } finally {
      setBusy(false);
    }
  };
  const copy = () => void navigator.clipboard.writeText(key).then(() => toast('연결 값을 복사했습니다'), () => setMsg('복사하지 못했습니다. 브라우저가 클립보드를 막고 있습니다'));
  return (
    <details className="alert-key">
      <summary>GitHub에서 보내는 방법 (전자결재 알림)</summary>
      <p>GitHub에서 하루 몇 번 저절로 도는 프로그램이 드롭박스에 알림을 넣으려면 <b>연결 값</b>이 필요합니다. 이 값은 GitHub의 <b>Secrets</b>에 넣습니다. Secrets는 프로그램만 꺼내 쓰는 금고라서, 넣은 다음에는 저장소의 주인도 다시 볼 수 없습니다.</p>
      <ol>
        <li>아래 <b>연결 값 만들기</b>를 누르고, 열린 드롭박스 화면에서 <b>허용</b>을 누릅니다. 나온 코드를 여기 붙여 넣고 <b>확인</b>을 누릅니다. 이 코드는 GitHub에 넣는 값이 아닙니다.</li>
        <li>새로 나온 <b>연결 값 복사</b>를 누릅니다. GitHub에 넣는 것은 이 값 하나입니다.</li>
        <li><a href="https://github.com/" target="_blank" rel="noopener noreferrer">GitHub</a>에서 알림을 보낼 프로그램의 저장소를 누르고, 위쪽의 <b>Settings</b> → 왼쪽의 <b>Secrets and variables</b> → <b>Actions</b> → 초록색 <b>New repository secret</b>을 누릅니다.</li>
        <li><b>Name</b> 칸에 <code>JOURNAL_ALERT_KEY</code>를 적고, <b>Secret</b> 칸에 복사한 값을 붙여 넣고, <b>Add secret</b>을 누릅니다.</li>
      </ol>
      <p className="dim">비밀값이므로 메모나 채팅에 붙여 넣지 마세요. 이 화면을 닫으면 다시 볼 수 없고, 잃어버리면 새로 만들면 됩니다. 이 연결은 드롭박스에 파일을 쓸 수만 있고 메모를 읽지 못합니다.</p>
      {key ? (
        <>
          <p><Check size={16} className="inline-ok" /> 연결 값을 만들었습니다 <code>{appKey.slice(0, 3)}…{key.slice(-4)}</code></p>
          {wide && <p className="warn">드롭박스가 읽기 권한까지 함께 주었습니다. 이 값을 다른 사람과 나누지 마세요.</p>}
          <div className="field-row"><button type="button" className="btn" onClick={copy}>연결 값 복사</button><button type="button" className="btn ghost" onClick={() => setKey('')}>지우기</button></div>
        </>
      ) : verifier ? (
        <form className="field-row" onSubmit={(e) => { e.preventDefault(); void finish(); }}>
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="드롭박스 코드" aria-label="알림용 드롭박스 코드" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} />
          <button type="submit" className="btn" disabled={!code.trim() || busy}>{busy ? '만드는 중…' : '확인'}</button>
        </form>
      ) : <div className="field-row"><button type="button" className="btn" onClick={() => void start()}>연결 값 만들기</button></div>}
      {msg && <p className="error">{msg}</p>}
    </details>
  );
}

const HEARD_KIND: [HeardApp['kind'], string][] = [['money', '카드, 은행, 간편결제'], ['talk', '문자, 카카오톡'], ['other', '다른 앱']];

/** 휴대폰에 온 카드와 간편결제 알림을 가계부에 적는다 */
export function HeardPart() {
  const [st, setSt] = useState<HeardState | null>(null);
  const auth = useStore((s) => s.auth);
  useEffect(() => {
    const f = () => { if (document.visibilityState === 'visible') void Native.heardState().then(setSt); };
    f();
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  if (!st) return null;
  const set = (o: Parameters<typeof Native.setHeard>[0]) => Native.setHeard(o).then(setSt, (e: Error) => toast(e.message));
  return (
    <section>
      <h3>결제 알림 받기</h3>
      <p>카드와 간편결제 알림에서 날짜, 거래처, 금액을 읽어 가계부에 적습니다. 결제를 취소한 것도 적고, 이체와 입금, 다른 알림은 적지 않습니다. 두 기기에 같은 알림이 오면 하나만 적습니다.</p>
      <label className="check-row"><input type="checkbox" checked={st.on} onChange={(e) => void set({ on: e.target.checked })} /><span className="grow">결제 알림 받기</span></label>
      {st.on && !auth && <p className="warn">먼저 ‘동기화’에서 드롭박스에 연결해 주세요. 두 기기에 같은 알림이 왔는지 드롭박스로 맞춥니다.</p>}
      {st.on && (
        <>
          <div className="check-row">
            <span className="grow">{st.access ? <><Check size={16} className="inline-ok" /> 알림 읽기 허용됨</> : '휴대폰 설정에서 Journal의 알림 읽기를 허용해야 합니다'}</span>
            {!st.access && <button type="button" className="btn" onClick={() => void Native.openHeardSettings({ page: 'access' })}>허용하기</button>}
          </div>
          {!st.access && (
            <details>
              <summary>Journal이 흐리게 나오거나 ‘제한된 설정’이라고 나올 때</summary>
              <ol>
                <li>아래 <b>앱 정보 열기</b>를 누릅니다.</li>
                <li>오른쪽 위 점 세 개 메뉴에서 <b>제한된 설정 허용</b>을 누릅니다.</li>
                <li>돌아와서 <b>허용하기</b>를 다시 누릅니다.</li>
              </ol>
              <button type="button" className="btn ghost" onClick={() => void Native.openHeardSettings({ page: 'app' })}>앱 정보 열기</button>
            </details>
          )}
          <label className="check-row"><input type="checkbox" checked={st.ask} onChange={(e) => void set({ ask: e.target.checked })} /><span className="grow">결제하면 산 물품을 알림으로 묻기</span></label>
          <p className="dim">알림에서 답장하듯 바로 적습니다. 전에 적은 것으로 저절로 채운 결제는 묻지 않습니다. 태블릿처럼 묻지 않아도 되는 기기에서는 끄세요.</p>
          {HEARD_KIND.map(([k, name]) => {
            const list = st.apps.filter((a) => a.kind === k);
            return list.length > 0 && (
              <details key={k} className="key-group">
                <summary>{name} <span className="dim">{list.filter((a) => a.on).length} / {list.length}</span></summary>
                {k === 'talk' && <p className="dim">카드사나 간편결제 회사가 보낸 결제 글만 읽습니다. 사람이 보낸 글은 적지 않습니다.</p>}
                {k === 'other' && <p className="dim">위 목록에 없는 결제 앱이 있으면 여기에서 켜 주세요.</p>}
                {list.map((a) => <label className="check-row" key={a.id}><input type="checkbox" checked={a.on} onChange={(e) => void set({ app: a.id, appOn: e.target.checked })} /><span className="grow">{a.name}</span></label>)}
              </details>
            );
          })}
          <p className="dim">알림은 휴대폰 안에서만 읽습니다. 적은 결제는 다른 메모처럼 드롭박스에 저장합니다.</p>
          {st.last > 0 && <p className="dim">마지막으로 적은 결제: {st.lastApp}, {new Date(st.last).toLocaleString('ko-KR')}</p>}
        </>
      )}
    </section>
  );
}

export function NotifyPart() {
  const [st, setSt] = useState<NativeStatus | null>(null);
  const [perm, setPerm] = useState('Notification' in window ? Notification.permission : 'denied');
  useEffect(() => {
    if (!isNative) return;
    const f = () => void Native.status().then(setSt);
    f();
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);

  const line = (ok: boolean, good: string, bad: string, fix: (() => void) | null) => (
    <div className="check-row">
      <span className="grow">{ok ? <><Check size={16} className="inline-ok" /> {good}</> : bad}</span>
      {!ok && fix && <button type="button" className="btn ghost" onClick={fix}>켜기</button>}
    </div>
  );
  return (
    <section>
      <h3>알림</h3>
      <p>알림이 울리면 폴더나 Archive에 있던 메모도 Inbox 맨 위로 나옵니다. 확인한 뒤 <b>보관</b>을 누르면 원래 있던 곳으로 돌아갑니다.</p>
      {isNative && st ? (
        <>
          {line(st.notifications, '알림 표시 허용됨', '알림 표시가 꺼져 있습니다', () => void Native.askNotifications().then(setSt))}
          {line(st.exactAlarm, '제시간에 울리기 허용됨', '정확한 시각에 울리도록 허용이 필요합니다', () => void Native.askExactAlarm())}
          {line(st.batteryFree, '배터리 제한 없음', '배터리 절약 때문에 늦을 수 있습니다', () => void Native.askBattery())}
          <p className="dim">PC에서 만든 알림은 앱이 닫혀 있어도 약 15분마다 드롭박스에서 받아옵니다.</p>
        </>
      ) : (
        <>
          {line(perm === 'granted', '이 브라우저의 알림 허용됨', perm === 'denied' ? '이 브라우저가 알림을 막고 있습니다. 주소창 왼쪽의 사이트 설정에서 알림을 허용해 주세요' : '이 브라우저의 알림이 꺼져 있습니다', perm === 'denied' ? null : () => void ensureNotifications().then(() => setPerm(Notification.permission)))}
          <p className="dim">PC에서는 이 화면이 열려 있을 때만 알림창이 뜹니다. 닫혀 있을 때는 휴대폰 앱이 알려 드립니다.</p>
        </>
      )}
    </section>
  );
}
