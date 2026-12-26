import { Archive, ArrowLeft, Bell, CalendarDays, Check, Cloud, FileSearch, Keyboard, LockKeyhole, MessageCircleQuestion, NotebookPen, Palette, Smartphone, X, type LucideIcon } from 'lucide-react';
import { useEffect, useReducer, useRef, useState } from 'react';
import { beginAuth, finishAuth } from '../core/dropbox';
import { APP_KEY, backTo, canLogin, login, SCOPES } from '../core/login';
import { importKeep, type ImportResult } from '../core/keepImport';
import { importPdfs, SAMSUNG, type PdfImportResult } from '../core/pdfImport';
import { isNative, Native, type FinderState, type HeardApp, type HeardState, type NativeStatus } from '../core/native';
import { nameOf } from '../core/calendar';
import { loadHand } from '../core/hand';
import { deviceName } from '../core/log';
import { changeVaultPassword, clearHand, connect, disconnect, keepTagged, keepTagsToFolders, lockNow, setDeviceName, setFinder, setSettings, syncNow, testAlert, toast, useStore, type Theme } from '../core/store';
import { deriveAll } from '../sheet/derive';
import { capturing, captureAll, leftOver, onCapture } from '../web/capture';
import { useGrabber } from '../web/grab';
import { prepareNow, Reader, waiting, type ReaderStatus } from '../sheet/read';
import { BackupPart } from './BackupPart';
import { useDevice } from './device';
import { LogPart, LostPart, TwinPart } from './FindPart';
import { FingerPart } from './FingerPart';
import { FeedSettings } from './FeedSettings';
import { pickFiles } from './files';
import { KEY_GROUPS } from './keys';
import { ensureNotifications } from './notify';
import { TidySettings } from './TidySettings';
import { VaultForm } from './VaultForm';
import { Backdrop } from './Modal';
import { SafePart } from './SafePart';
import { VersionPart } from './UpdatePart';
import { WebLockPart } from './WebLockSettings';
import { WorkRelink } from './WorkSetup';

export type SettingPart = 'keys' | 'cal' | 'sync' | 'safe';
type Tab = 'look' | 'sync' | 'notes' | 'cal' | 'bell' | 'safe' | 'find' | 'backup' | 'claude' | 'phone' | 'keys';
const TABS: [Tab, string, LucideIcon, string][] = [
  ['look', '일반', Palette, '화면 테마, 버전'],
  ['sync', '동기화', Cloud, '드롭박스, 이 기기의 이름'],
  ['notes', '메모', NotebookPen, '웹페이지 저장, 글자 인식'],
  ['cal', '캘린더', CalendarDays, '보여 줄 캘린더와 구독'],
  ['bell', '알림', Bell, '알림 허용, 프로그램 알림'],
  ['safe', '잠금과 암호화', LockKeyhole, '드롭박스 암호화, 메모와 앱 잠금'],
  ['find', '찾기와 복구', FileSearch, '중복 메모, 사라진 메모, 기록'],
  ['backup', '백업과 가져오기', Archive, 'zip 백업, 구글 킵, 삼성 노트'],
  ['claude', 'Claude', MessageCircleQuestion, '업무위키 정리, 묻기'],
  ...(isNative ? [['phone', '휴대폰', Smartphone, '빠른 메모, 위젯, Finder'] as [Tab, string, LucideIcon, string]] : []),
  ['keys', '단축키', Keyboard, '자판으로 쓰는 법']
];

/**
 * 비슷한 것끼리 탭으로 나눈 설정. 넓은 화면은 왼쪽에 탭을 두고, 휴대폰은 목록에서 골라 들어간다.
 * @param part 바로 열 탭
 * @param inner 휴대폰의 뒤로 가기가 먼저 부른다. 목록으로 돌아갔으면 true
 */
export function Settings({ part, inner, open, close }: { part?: SettingPart; inner: React.RefObject<(() => boolean) | null>; open: (id: string) => void; close: () => void }) {
  const theme = useStore((s) => s.settings.theme);
  const off = useStore((s) => s.sync.status === 'off' || s.sync.status === 'lost');
  const bad = useStore((s) => s.bad.length > 0 || s.sync.status === 'error' || s.sync.status === 'lost');
  const { phone } = useDevice();
  /** 회사 PC에는 메모 전체를 다루는 것과 Claude에 관한 것이 없다 */
  const work = useStore((s) => s.safe.work);
  const tabs = work ? TABS.filter(([k]) => !['find', 'backup', 'claude'].includes(k)) : TABS;
  const [tab, setTab] = useState<Tab | null>(part ?? (off ? 'sync' : null));
  useEffect(() => { if (part) setTab(part); }, [part]);
  const at = tab ?? (phone ? null : 'look');
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => { scroll.current?.scrollTo(0, 0); }, [at]);
  useEffect(() => {
    inner.current = () => { if (!phone || !tab) return false; setTab(null); return true; };
    return () => { inner.current = null; };
  });
  const name = TABS.find(([k]) => k === at)?.[1];
  const move = (e: React.KeyboardEvent) => {
    const to = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!to) return;
    e.preventDefault();
    const i = (tabs.findIndex(([k]) => k === at) + to + tabs.length) % tabs.length;
    setTab(tabs[i][0]);
    (e.currentTarget.children[i] as HTMLElement).focus();
  };
  return (
    <Backdrop close={close}>
      <div className="settings tabs" role="dialog" aria-label="Setting" data-at={at ?? undefined}>
        <div className="editor-top">
          {phone && at && <button type="button" className="icon" onClick={() => setTab(null)} aria-label="설정 목록" title="설정 목록"><ArrowLeft size={20} /></button>}
          <h2 className="grow">{phone && name ? name : 'Setting'}</h2>
          <button type="button" className="icon" onClick={close} aria-label="닫기"><X size={20} /></button>
        </div>
        <div className="settings-body">
          {(!phone || !at) && (
            <div className="settings-tabs" role={phone ? undefined : 'tablist'} aria-orientation={phone ? undefined : 'vertical'} aria-label="설정 갈래" onKeyDown={phone ? undefined : move}>
              {tabs.map(([k, l, Icon, what]) => (
                <button type="button" key={k} role={phone ? undefined : 'tab'} aria-selected={phone ? undefined : at === k} tabIndex={phone || at === k ? 0 : -1} className={at === k ? 'on' : ''} onClick={() => setTab(k)}>
                  <Icon size={18} /><span className="grow">{l}{phone && <small className="dim">{what}</small>}</span>{k === 'sync' && bad && <i className="dot-bad" aria-label="확인할 것이 있습니다" />}
                </button>
              ))}
            </div>
          )}
          {at && (
            <div className="settings-scroll" ref={scroll} role={phone ? undefined : 'tabpanel'} aria-label={name}>
              {at === 'look' && (
                <>
                  <section>
                    <h3>화면</h3>
                    <div className="seg themes" role="group" aria-label="화면 테마">
                      {([['system', '기기 설정대로'], ['light', '밝게'], ['dark', '어둡게'], ['terminal', '터미널']] as [Theme, string][]).map(([t, l]) => (
                        <button type="button" key={t} className={theme === t ? 'on' : ''} aria-pressed={theme === t} onClick={() => void setSettings({ theme: t })}>{l}</button>
                      ))}
                    </div>
                  </section>
                  <VersionPart />
                </>
              )}
              {at === 'sync' && <><DropboxPart /><BadPart /><DevicePart /></>}
              {at === 'notes' && <><WebPart /><ReadPart /></>}
              {at === 'cal' && <FeedSettings />}
              {at === 'bell' && <><NotifyPart />{isNative && <HeardPart />}{!work && <AlertPart />}</>}
              {at === 'safe' && <><SafePart toBackup={() => setTab('backup')} /><VaultPart />{!isNative && !work && <WebLockPart />}{isNative && <FingerPart />}</>}
              {at === 'find' && <><TwinPart open={open} /><LostPart open={open} /><LogPart open={open} /></>}
              {at === 'backup' && <><BackupPart /><KeepPart /><SamsungPart /></>}
              {at === 'claude' && <><TidySettings /><ClaudePart /></>}
              {at === 'phone' && <><QuickPart /><WidgetPart /><FinderPart /></>}
              {at === 'keys' && <KeysPart />}
            </div>
          )}
        </div>
      </div>
    </Backdrop>
  );
}

/** 읽거나 올리지 못해 건너뛴 파일. 나머지는 계속 동기화한다. */
function BadPart() {
  const bad = useStore((s) => s.bad);
  const notes = useStore((s) => s.shown);
  const busy = useStore((s) => s.sync.status === 'busy');
  if (!bad.length) return null;
  const nameIt = (path: string) => { const id = /\/notes\/([^/]+)\.json$/.exec(path)?.[1]; const x = id && notes.find((y) => y.id === id); return x ? `메모 ‘${nameOf(x)}’` : id ? '읽을 수 없는 메모 파일' : path.replace(/^\/journal\//, ''); };
  return (
    <section>
      <h3>건너뛴 파일 {bad.length}개</h3>
      <p className="warn">아래 파일만 동기화하지 못했고 나머지는 모두 동기화했습니다. 동기화할 때마다 다시 해 보고, 되면 이 목록에서 사라집니다.</p>
      <ul className="bads">{bad.map((b) => <li key={b.path}><b>{nameIt(b.path)}</b><small className="dim">{b.path}</small><span>{b.why}</span></li>)}</ul>
      <p className="dim">파일이 깨졌으면 드롭박스 웹사이트에서 그 파일의 <b>버전 기록</b>을 열어 이전 것으로 되돌릴 수 있습니다.</p>
      <div className="field-row"><button type="button" className="btn ghost" disabled={busy} onClick={() => void syncNow()}>다시 해 보기</button></div>
    </section>
  );
}

/** 메모 기록에 적히는 이 기기의 이름 */
function DevicePart() {
  const [name, setName] = useState('');
  const [was, setWas] = useState('');
  useEffect(() => { void deviceName().then((x) => { setName(x); setWas(x); }); }, []);
  const save = async () => { await setDeviceName(name); const x = await deviceName(); setName(x); setWas(x); toast('이 기기의 이름을 정했습니다'); };
  return (
    <section>
      <h3>이 기기의 이름</h3>
      <p>메모 기록에 어느 기기에서 고치거나 지웠는지 이 이름으로 적습니다.</p>
      <form className="field-row" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} aria-label="이 기기의 이름" />
        <button type="submit" className="btn" disabled={name.trim() === was}>저장</button>
      </form>
    </section>
  );
}

/** 단축키 소개. Ctrl+/로도 연다. */
const KeysPart = () => KEY_GROUPS.map((g) => (
  <section key={g.title} className="key-group">
    <h3>{g.title}</h3>
    <dl className="keys">{g.keys.map(([k, what]) => <div key={k}><dt>{k}</dt><dd>{what}</dd></div>)}</dl>
  </section>
));

/** 직접 만든 프로그램이 보내는 알림 */
function AlertPart() {
  const appKey = useStore((s) => s.auth?.appKey);
  const [busy, setBusy] = useState(false);
  const web = !isNative && location.protocol.startsWith('http');
  const copy = () => void navigator.clipboard.writeText(appKey!).then(() => toast('앱 키를 복사했습니다'), () => toast(`앱 키: ${appKey}`));
  const test = () => {
    setBusy(true);
    void testAlert().then(() => toast('Inbox 맨 위에 시험 알림이 왔는지 확인해 주세요'), (e: Error) => toast(e instanceof TypeError ? '인터넷 연결을 확인해 주세요' : e.message)).finally(() => setBusy(false));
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
      setMsg(e instanceof TypeError ? '인터넷 연결을 확인해 주세요' : `만들지 못했습니다. 코드를 다시 받아 주세요 (${(e as Error).message})`);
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
function HeardPart() {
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

/** Claude 앱에서 메모를 읽게 하는 준비 */
function ClaudePart() {
  const at = useStore((s) => s.settings.claudeAt);
  return (
    <section>
      <h3>Claude에게 묻기</h3>
      <p>검색창의 말풍선 단추를 누르고 묻거나 시킬 말을 적으면 Claude 앱이 열립니다. Claude가 드롭박스의 메모를 읽어 답하고, 시킨 일은 Journal이 받아서 합니다. 본문을 고치거나 지우는 일은 Proposal에서 확인해야 바뀝니다. 쓰시던 Claude 구독으로 동작하며 API 키나 추가 요금이 필요하지 않습니다.</p>
      <details>
        <summary>처음 한 번 준비하기</summary>
        <ol>
          <li>Claude의 <b>설정 → 커넥터</b>에서 <b>Dropbox</b>를 연결합니다. Journal과 같은 드롭박스 계정이어야 합니다.</li>
          <li>Claude가 파일을 읽거나 저장해도 되는지 물으면 허용합니다.</li>
        </ol>
        <p className="dim">잠겨진 메모는 Claude가 읽을 수 없습니다. 메모를 고친 직후라면 드롭박스에 올라갈 때까지 몇 초 걸립니다.</p>
      </details>
      {!isNative && (
        <div className="cycle">
          <span>이 PC에서 여는 곳</span>
          <div className="seg" role="group" aria-label="Claude를 여는 곳">
            {([['app', 'Claude 앱'], ['web', '브라우저']] as const).map(([k, l]) => <button type="button" key={k} className={at === k ? 'on' : ''} aria-pressed={at === k} onClick={() => void setSettings({ claudeAt: k })}>{l}</button>)}
          </div>
        </div>
      )}
    </section>
  );
}

/** 갤럭시의 Finder에서 메모를 찾게 한다 */
function FinderPart() {
  const on = useStore((s) => s.settings.finder);
  const [st, setSt] = useState<FinderState | null>(null);
  useEffect(() => {
    const f = () => void Native.finderState().then(setSt);
    f();
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [on]);
  return (
    <section>
      <h3>휴대폰 검색(Finder)</h3>
      <p>갤럭시 앱 서랍의 검색창(Finder)에서 메모의 제목, 본문, 키워드, 첨부에서 읽은 글자를 찾습니다. 잠겨진 메모와 Deleted에 있는 메모는 나오지 않습니다.</p>
      <label className="check-row"><input type="checkbox" checked={on} onChange={(e) => void setFinder(e.target.checked).then(() => Native.finderState().then(setSt))} /><span className="grow">Finder에서 메모 찾기</span></label>
      {on && st && (
        <>
          <p className="dim">{st.asked ? <><Check size={16} className="inline-ok" /> 메모 {Object.keys(st.marks).length}개를 넣어 두었고, Finder가 {new Date(st.asked).toLocaleString('ko-KR')}에 찾아보았습니다</> : `메모 ${Object.keys(st.marks).length}개를 넣어 두었습니다. Finder가 아직 찾아보지 않았습니다.`}</p>
          {!st.asked && <p className="dim">나오지 않으면 Finder를 열고 오른쪽 위 메뉴의 <b>설정</b>에서 검색할 앱 목록의 <b>Journal</b>을 켜 주세요.</p>}
        </>
      )}
    </section>
  );
}

const PENDING = 'journal-auth';

function DropboxPart() {
  const auth = useStore((s) => s.auth);
  const sync = useStore((s) => s.sync);
  // 휴대폰에서는 브라우저로 나갔다 오는 사이 앱이 다시 시작될 수 있어 진행 상태를 남겨 둔다
  const saved = JSON.parse(localStorage.getItem(PENDING) ?? 'null') as { appKey: string; verifier: string } | null;
  const [appKey, setAppKey] = useState(APP_KEY || saved?.appKey || auth?.appKey || '');
  const [verifier, setVerifier] = useState(saved?.verifier ?? '');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const relink = sync.status === 'lost';
  const work = useStore((s) => s.safe.work);

  if (auth && !relink)
    return (
      <section>
        <h3>드롭박스 동기화</h3>
        <p>
          <Check size={16} className="inline-ok" /> 연결됨
          {sync.at && <span className="dim"> · 마지막 동기화 {new Date(sync.at).toLocaleString('ko-KR')}</span>}
        </p>
        {work && <p className="dim">암호화한 폴더만 연결했습니다. 연결을 끊으려면 ‘잠금과 암호화’로 가세요.</p>}
        {!isNative && <p className="dim">글은 모두 이 브라우저에 두고, 30일 동안 열지 않은 사진과 파일은 이 브라우저에서만 비웁니다. 드롭박스에는 그대로 있어 다시 열면 받아 옵니다.</p>}
        {sync.status === 'error' && <p className="error">{sync.message}</p>}
        <div className="field-row">
          <button type="button" className="btn" disabled={sync.status === 'busy'} onClick={() => void syncNow()}>{sync.status === 'busy' ? '동기화하는 중…' : '지금 동기화'}</button>
          {!work && <button type="button" className="btn ghost" onClick={() => window.confirm('이 기기의 연결을 끊고 드롭박스 접근 권한을 없앨까요? 이 기기와 드롭박스에 있는 메모는 그대로 남습니다.') && void disconnect()}>연결 끊기</button>}
        </div>
      </section>
    );

  // 회사 PC를 드롭박스 전체에 연결하지 않게 처음 허용한 앱으로만 다시 잇는다
  if (work) return <WorkRelink appKey={auth!.appKey} />;

  const start = async () => {
    const k = appKey.trim();
    const a = await beginAuth(k);
    localStorage.setItem(PENDING, JSON.stringify({ appKey: k, verifier: a.verifier }));
    setVerifier(a.verifier);
    window.open(a.url, '_blank');
  };
  const finish = async () => {
    setBusy(true);
    setMsg('');
    try {
      const a = await finishAuth(appKey.trim(), verifier, code);
      localStorage.removeItem(PENDING);
      await connect(a);
      toast('드롭박스에 연결했습니다');
    } catch (e) {
      setMsg(e instanceof TypeError ? '인터넷 연결을 확인해 주세요' : String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  const byCode = (
    <>
      <div className="field-row"><button type="button" className="btn ghost" disabled={!appKey.trim()} onClick={() => void start()}>코드 받기</button></div>
      {verifier && (
        <>
          <p>열린 드롭박스 화면에서 <b>허용</b>을 누르고, 나온 코드를 붙여 넣으세요.</p>
          <div className="field-row">
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="드롭박스 코드" aria-label="드롭박스 코드" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <button type="button" className="btn" disabled={!code.trim() || busy} onClick={() => void finish()}>{busy ? '연결하는 중…' : '연결'}</button>
          </div>
        </>
      )}
    </>
  );

  return (
    <section>
      <h3>드롭박스 동기화</h3>
      {relink && <p className="warn">연결이 만료되었습니다. 다시 연결하면 이어서 동기화합니다.</p>}
      {!APP_KEY && (
        <details open={!appKey}>
          <summary>처음 한 번만: 앱 키 만들기</summary>
          <ol>
            <li><a href="https://www.dropbox.com/developers/apps/create" target="_blank" rel="noopener noreferrer">드롭박스 앱 만들기</a>를 열고 로그인합니다.</li>
            <li><b>Scoped access</b>, <b>Full Dropbox</b>를 고르고 원하는 이름을 적은 뒤 <b>Create app</b>을 누릅니다.</li>
            <li><b>Permissions</b> 탭에서 {SCOPES.map((s, i) => <span key={s}>{i > 0 && ', '}<code>{s}</code></span>)}를 켜고 <b>Submit</b>을 누릅니다.</li>
            <li><b>Settings</b> 탭의 <b>App key</b>를 복사해 아래에 붙여 넣습니다.</li>
            {canLogin && <li>같은 화면의 <b>OAuth 2</b> → <b>Redirect URIs</b>에 <code>{backTo()}</code>를 넣고 <b>Add</b>를 누릅니다. 그러면 코드를 옮겨 적지 않고 로그인할 수 있습니다.</li>}
          </ol>
          <p className="dim">앱 키는 비밀번호가 아니며, PC와 휴대폰에 같은 키를 씁니다. Full Dropbox를 고르는 것은 이미 만들어 둔 <b>업무위키</b> 폴더를 함께 쓰기 위해서입니다. Journal은 드롭박스의 <b>Journal</b>과 <b>업무위키</b> 두 폴더만 읽고 씁니다.</p>
        </details>
      )}
      {APP_KEY && canLogin ? (
        <>
          <div className="field-row"><button type="button" className="btn" onClick={() => void login(APP_KEY)}>Dropbox로 로그인</button></div>
          <p className="dim">아이디와 비밀번호, 2단계 인증 번호는 드롭박스 화면에만 적습니다. Journal에는 전해지지 않습니다.</p>
          <details open={!!verifier || undefined}>
            <summary>로그인이 되지 않을 때</summary>
            <p>드롭박스 화면에 <b>redirect_uri</b> 오류가 나오면 <a href="https://www.dropbox.com/developers/apps" target="_blank" rel="noopener noreferrer">드롭박스 앱 설정</a>의 <b>OAuth 2</b> → <b>Redirect URIs</b>에 <code>{backTo()}</code>를 넣고 <b>Add</b>를 누릅니다. 코드를 받아 연결할 수도 있습니다.</p>
            {byCode}
          </details>
        </>
      ) : (
        <>
          {!APP_KEY && (
            <div className="field-row">
              <input value={appKey} onChange={(e) => { setAppKey(e.target.value); setVerifier(''); }} placeholder="App key" aria-label="App key" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
              {canLogin && <button type="button" className="btn" disabled={!appKey.trim()} onClick={() => void login(appKey.trim())}>Dropbox로 로그인</button>}
            </div>
          )}
          {byCode}
        </>
      )}
      {msg && <p className="error">{msg}</p>}
      {canLogin && !auth && <p className="dim">회사 PC라면 여기서 로그인하지 말고 <a href="#work">회사 PC에서 쓰기</a>로 암호화한 메모만 연결하세요.</p>}
    </section>
  );
}

function NotifyPart() {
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

function WebPart() {
  const via = useGrabber();
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onCapture(tick), []);
  const left = leftOver(useStore((s) => s.notes));
  const web = location.protocol.startsWith('http');
  return (
    <section>
      <h3>웹페이지 저장</h3>
      <p>메모에 적은 주소의 제목과 그림을 본문 아래에 보여 줍니다. 주소만 적은 메모는 페이지 전체를 MHTML로 저장하고, 다른 내용이 있는 메모는 위쪽 지구본 버튼에서 저장합니다.</p>
      {via === 'app' || via === 'extension' ? (
        <p><Check size={16} className="inline-ok" /> {via === 'app' ? '이 앱이 직접 저장합니다' : 'PC 확장 프로그램이 연결되어 있습니다'}</p>
      ) : !web ? (
        <p className="warn">파일로 연 PC판에서는 저장할 수 없습니다. 크롬이나 엣지에서 웹 주소로 열어 주세요.</p>
      ) : (
        <>
          <p className="warn">{via === 'old' ? '확장 프로그램이 옛 판입니다. 새로 받아 바꿔 주세요.' : 'PC에서는 확장 프로그램을 한 번 설치해야 합니다. 설치하지 않으면 휴대폰 앱이 대신 가져옵니다.'}</p>
          <details open={via === 'old'}>
            <summary>PC 확장 프로그램 설치하기</summary>
            <ol>
              <li><a href="./journal-extension.zip" download>journal-extension.zip</a>을 받아 지우지 않을 폴더에 압축을 풉니다.</li>
              <li>주소창에 <code>chrome://extensions</code>(엣지는 <code>edge://extensions</code>)를 입력해 엽니다.</li>
              <li><b>개발자 모드</b>를 켜고 <b>압축해제된 확장 프로그램 로드</b>를 눌러 압축을 푼 <b>journal-extension</b> 폴더를 고릅니다.</li>
              <li>이 화면을 새로 고칩니다.</li>
            </ol>
            <p className="dim">이 확장 프로그램은 Journal 화면에서 부를 때만 움직이고, 읽은 페이지는 Journal에만 넘깁니다. 저장하는 동안 새 탭이 잠깐 열렸다가 닫힙니다.</p>
          </details>
        </>
      )}
      {left > 0 && (via === 'app' || via === 'extension') && (
        <div className="check-row">
          <span className="grow">{capturing() ? `가져오는 중입니다. 남은 주소 ${left}개` : `아직 가져오지 않은 주소 ${left}개`}</span>
          <button type="button" className="btn ghost" disabled={!!capturing()} onClick={captureAll}>예전 메모까지 모두 가져오기</button>
        </div>
      )}
    </section>
  );
}

function KeepPart() {
  // 메모가 바뀔 때마다 다시 센다
  useStore((s) => s.notes);
  const tagged = keepTagged().length;
  const [step, setStep] = useState('');
  const [res, setRes] = useState<ImportResult | null>(null);
  const [err, setErr] = useState('');
  const run = async () => {
    const files = await pickFiles('.zip,.json');
    if (!files.length) return;
    setErr('');
    setRes(null);
    setStep('시작하는 중…');
    try {
      setRes(await importKeep(files, setStep));
    } catch (e) {
      setErr(`가져오지 못했습니다: ${e instanceof Error ? e.message : e}`);
    } finally {
      setStep('');
    }
  };
  return (
    <section>
      <h3>구글 킵 메모 가져오기</h3>
      <ol>
        <li><a href="https://takeout.google.com/" target="_blank" rel="noopener noreferrer">구글 테이크아웃</a>에서 <b>모두 선택 해제</b>를 누른 뒤 <b>Keep</b>만 골라 내보냅니다.</li>
        <li>메일로 온 링크에서 zip 파일을 받아 그대로 고르세요. 여러 개여도 됩니다.</li>
      </ol>
      <p className="dim">글, 체크리스트, 라벨, 색상, 고정, 보관 상태, 사진을 옮깁니다. 라벨은 Notes 안의 같은 이름 폴더가 되고, 라벨이 여럿이면 첫 라벨만 폴더로, 나머지는 태그로 옮깁니다. 다시 가져와도 이미 옮긴 메모는 건너뜁니다. 킵에서 걸어 둔 알림은 옮기지 못하므로 새로 정해 주세요.</p>
      <button type="button" className="btn" disabled={!!step} onClick={() => void run()}>{step || 'zip 파일 고르기'}</button>
      {err && <p className="error">{err}</p>}
      {res && (
        <div className="result">
          <p><b>메모 {res.added}개를 가져왔습니다.</b>{res.filed > 0 && ` 라벨이 있던 ${res.filed}개는 그 이름의 폴더에 있습니다.`}{res.archived > 0 && ` 보관했던 ${res.archived}개는 Archive에 있습니다.`}{res.files > 0 && ` 첨부 ${res.files}개를 함께 옮겼습니다.`}</p>
          {res.skipped > 0 && <p className="dim">이미 있는 메모 {res.skipped}개는 건너뛰었습니다.</p>}
          {res.trashed > 0 && <p className="dim">킵 휴지통에 있던 {res.trashed}개는 옮기지 않았습니다.</p>}
          {res.added + res.skipped + res.trashed === 0 && <p className="warn">킵 메모를 찾지 못했습니다. 테이크아웃에서 받은 zip 파일이 맞는지 확인해 주세요.</p>}
          {res.missing.length > 0 && (
            <details><summary>찾지 못한 첨부 {res.missing.length}개</summary><ul>{res.missing.map((m) => <li key={m}>{m}</li>)}</ul></details>
          )}
        </div>
      )}
      {tagged > 0 && !step && (
        <div className="check-row">
          <span className="grow">예전에 태그로 가져온 킵 메모 {tagged}개가 있습니다</span>
          <button type="button" className="btn ghost" onClick={() => void keepTagsToFolders()}>라벨을 폴더로 옮기기</button>
        </div>
      )}
    </section>
  );
}

function ReadPart() {
  const left = waiting(useStore((s) => s.notes));
  const [st, setSt] = useState<ReaderStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (isNative) Reader.status().then(setSt, () => setErr('이 기기에서는 글자 인식을 쓸 수 없습니다'));
  }, [busy, left.ink]);
  const get = async () => {
    setBusy(true);
    setErr('');
    try {
      await prepareNow();
    } catch {
      setErr('받지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요');
    } finally {
      setBusy(false);
    }
  };
  const [learned, setLearned] = useState(0);
  const count = () => void loadHand().then((r) => setLearned(r.hand.samples.length));
  useEffect(count, []);
  const rest = [left.ink && `필기 ${left.ink}개`, left.text && `사진과 스캔본 ${left.text}개`].filter(Boolean).join(', ');
  return (
    <section>
      <h3>글자 인식</h3>
      <p>손글씨와 사진, 스캔한 PDF 속 글자를 읽어 메모를 찾을 때 함께 찾습니다. 인식은 휴대폰과 태블릿 앱이 기기 안에서 하고, 읽은 글자는 PC에도 동기화됩니다.</p>
      {st && !st.ink && (
        <div className="check-row">
          <span className="grow">{st.metered ? '손글씨 인식 자료를 아직 받지 않았습니다. 와이파이에 연결되면 저절로 받습니다' : '손글씨 인식 자료는 처음 필기할 때 저절로 받습니다'}</span>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void get()}>{busy ? '받는 중…' : '지금 받기'}</button>
        </div>
      )}
      {st?.ink && <div className="check-row"><span className="grow"><Check size={16} className="inline-ok" /> 손글씨 인식 준비됨</span></div>}
      {err && <p className="error">{err}</p>}
      <p className="dim">{rest ? `${rest}가 읽기를 기다립니다.${isNative ? '' : ' 휴대폰이나 태블릿에서 앱을 열면 읽습니다.'}` : '아직 읽지 않은 것이 없습니다.'}</p>
      <h4>내 글씨 배우기</h4>
      <p>필기의 <b>더 보기</b>에서 <b>읽은 글 보기·고치기</b>를 열어 잘못 읽은 글자를 고치면, 그 글씨의 모양을 기억해 두었다가 다음부터 그렇게 읽습니다. 배운 것과 펜의 필압 맞춤은 바뀔 때마다, 적어도 일주일에 한 번 드롭박스로 내 다른 기기와 나눕니다. 이 기기와 내 드롭박스에만 있고, 잠겨진 메모의 글씨는 배우지 않습니다.</p>
      <div className="check-row">
        <span className="grow">{learned ? `글씨 ${learned}개를 배웠습니다` : '아직 배운 글씨가 없습니다'}</span>
        {learned > 0 && <button type="button" className="btn ghost" onClick={() => window.confirm('배운 글씨를 모든 기기에서 지울까요? 고쳐 둔 글은 그대로 남습니다.') && void clearHand().then(count)}>배운 것 지우기</button>}
      </div>
    </section>
  );
}

function SamsungPart() {
  const [step, setStep] = useState('');
  const [res, setRes] = useState<PdfImportResult | null>(null);
  const [err, setErr] = useState('');
  const run = async () => {
    const files = await pickFiles('.pdf,application/pdf');
    if (!files.length) return;
    setErr('');
    setRes(null);
    setStep('시작하는 중…');
    try {
      setRes(await importPdfs(files, setStep));
      void deriveAll();
    } catch (e) {
      setErr(`가져오지 못했습니다: ${e instanceof Error ? e.message : e}`);
    } finally {
      setStep('');
    }
  };
  return (
    <section>
      <h3>삼성 노트 필기 가져오기</h3>
      <ol>
        <li>삼성 노트에서 옮길 메모를 길게 눌러 여러 개 고르고, <b>공유</b>나 <b>파일로 저장</b>에서 <b>PDF 파일</b>을 고릅니다.</li>
        <li>저장된 PDF를 아래에서 한꺼번에 고르세요.</li>
      </ol>
      <p className="dim">PDF 하나가 메모 하나가 되어 ‘{SAMSUNG}’ 폴더로 들어갑니다. 위에 덧쓸 수 있지만 예전 획을 하나씩 고칠 수는 없습니다. 같은 파일을 다시 골라도 겹치지 않습니다.</p>
      <button type="button" className="btn" disabled={!!step} onClick={() => void run()}>{step || 'PDF 파일 고르기'}</button>
      {err && <p className="error">{err}</p>}
      {res && (
        <div className="result">
          <p><b>필기 {res.added}개를 가져왔습니다.</b></p>
          {res.skipped > 0 && <p className="dim">이미 있는 {res.skipped}개는 건너뛰었습니다.</p>}
          {res.bad.length > 0 && <p className="warn">PDF가 아닌 파일은 옮기지 않았습니다: {res.bad.join(', ')}</p>}
        </div>
      )}
    </section>
  );
}

function QuickPart() {
  const [msg, setMsg] = useState('');
  return (
    <section>
      <h3>빠른 메모</h3>
      <p className="dim">쓰던 앱 위에 작은 입력창과 자판이 바로 뜨고, 저장하면 Inbox에 넣은 뒤 쓰던 앱으로 돌아갑니다. 앱 잠금을 켜 두었어도 적기만은 묻지 않고 됩니다. One Hand Operation +에서는 동작에 ‘앱 실행’을 고르고 앱 목록에서 ‘빠른 메모’를 고르세요.</p>
      <div className="check-row">
        <span className="grow"><b>바로가기</b> <span className="dim">Journal 아이콘을 길게 눌러도 나옵니다</span></span>
        <button type="button" className="btn ghost" aria-label="빠른 메모 바로가기 놓기" onClick={() => void Native.pinQuick().then((r) => setMsg(r.ok ? '' : 'Journal 아이콘을 길게 누르고 ‘빠른 메모’를 끌어서 홈 화면에 놓아 주세요'))}>홈 화면에 놓기</button>
      </div>
      {msg && <p>{msg}</p>}
    </section>
  );
}

const WIDGETS = [
  ['all', '한눈에', '오늘 알림과 일정, 앞으로 2주 일정, 고정 메모'],
  ['today', '오늘', '오늘 알림과 일정, 아직 확인하지 않은 알림'],
  ['plan', '일정', '오늘부터 2주 동안의 일정'],
  ['pins', '고정 메모', 'Inbox 맨 위에 고정한 메모']
] as const;
function WidgetPart() {
  const [msg, setMsg] = useState('');
  const pin = async (kind: (typeof WIDGETS)[number][0]) =>
    setMsg((await Native.pinWidget({ kind })).ok ? '' : '홈 화면의 빈 곳을 길게 누르고 위젯에서 Journal을 골라 주세요');
  return (
    <section>
      <h3>홈 화면 위젯</h3>
      <p className="dim">어느 위젯에나 새 메모, 스케치, 사진 단추가 있습니다. 잠겨진 메모는 제목만 보입니다.</p>
      {WIDGETS.map(([kind, name, what]) => (
        <div className="check-row" key={kind}>
          <span className="grow"><b>{name}</b> <span className="dim">{what}</span></span>
          <button type="button" className="btn ghost" aria-label={`${name} 위젯 놓기`} onClick={() => void pin(kind)}>홈 화면에 놓기</button>
        </div>
      ))}
      {msg && <p>{msg}</p>}
    </section>
  );
}

function VaultPart() {
  const vault = useStore((s) => s.meta.vault);
  const unlocked = useStore((s) => s.unlocked);
  const [changing, setChanging] = useState(false);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [msg, setMsg] = useState('');
  const change = async () => {
    if (b.length < 6) return setMsg('새 비밀번호는 6자 이상으로 정해 주세요');
    if (!(await changeVaultPassword(a, b))) return setMsg('지금 비밀번호가 맞지 않습니다');
    setChanging(false);
    setA('');
    setB('');
    setMsg('');
    toast('잠금 비밀번호를 바꿨습니다');
  };
  return (
    <section>
      <h3>메모 잠금</h3>
      <p className="dim">잠겨진 메모는 본문과 첨부가 암호화되어 드롭박스에도 읽을 수 없는 상태로 올라갑니다. 이미 드롭박스에 올라간 메모를 잠그면, 잠그기 전 내용이 드롭박스 버전 기록에 한동안 남을 수 있습니다. 업무위키로 이미 정리된 내용도 문서에 남습니다. 저장한 웹페이지도 함께 암호화합니다.</p>
      {!vault ? (
        <VaultForm quiet />
      ) : changing ? (
        <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void change(); }}>
          <input type="password" value={a} onChange={(e) => setA(e.target.value)} placeholder="지금 비밀번호" aria-label="지금 비밀번호" autoComplete="current-password" />
          <input type="password" value={b} onChange={(e) => setB(e.target.value)} placeholder="새 비밀번호" aria-label="새 비밀번호" autoComplete="new-password" />
          {msg && <p className="error">{msg}</p>}
          <div className="field-row">
            <button type="submit" className="btn">바꾸기</button>
            <button type="button" className="btn ghost" onClick={() => setChanging(false)}>취소</button>
          </div>
        </form>
      ) : (
        <div className="field-row">
          {unlocked && <button type="button" className="btn" onClick={lockNow}>지금 모두 잠그기</button>}
          <button type="button" className="btn ghost" onClick={() => setChanging(true)}>비밀번호 바꾸기</button>
        </div>
      )}
    </section>
  );
}
