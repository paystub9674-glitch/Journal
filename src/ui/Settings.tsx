import { Check, X } from 'lucide-react';
import { useEffect, useReducer, useState } from 'react';
import { loadRoutine, routinePage, storeRoutine, type Routine } from '../core/routine';
import { beginAuth, finishAuth } from '../core/dropbox';
import { importKeep, type ImportResult } from '../core/keepImport';
import { importPdfs, SAMSUNG, type PdfImportResult } from '../core/pdfImport';
import { isNative, Native, type NativeStatus } from '../core/native';
import { changeVaultPassword, connect, disconnect, lockNow, setSettings, syncNow, toast, useStore, type Theme } from '../core/store';
import { deriveAll } from '../sheet/derive';
import { capturing, captureAll, leftOver, onCapture } from '../web/capture';
import { useGrabber } from '../web/grab';
import { prepareNow, Reader, waiting, type ReaderStatus } from '../sheet/read';
import { pickFiles } from './files';
import { ensureNotifications } from './notify';
import { VaultForm } from './VaultForm';

export function Settings({ close }: { close: () => void }) {
  const theme = useStore((s) => s.settings.theme);
  return (
    <div className="modal" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="settings" role="dialog" aria-label="설정">
        <div className="editor-top">
          <h2 className="grow">설정</h2>
          <button type="button" className="icon" onClick={close} aria-label="닫기"><X size={20} /></button>
        </div>
        <div className="settings-scroll">
          <DropboxPart />
          <WikiPart />
          <NotifyPart />
          <WebPart />
          <ReadPart />
          <KeepPart />
          <SamsungPart />
          <VaultPart />
          <section>
            <h3>화면</h3>
            <div className="seg" role="group" aria-label="화면 밝기">
              {([['system', '기기 설정대로'], ['light', '밝게'], ['dark', '어둡게']] as [Theme, string][]).map(([t, l]) => (
                <button type="button" key={t} className={theme === t ? 'on' : ''} aria-pressed={theme === t} onClick={() => void setSettings({ theme: t })}>{l}</button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

const SCOPES = ['files.metadata.read', 'files.content.read', 'files.content.write'];
const PENDING = 'rememo-auth';

function DropboxPart() {
  const auth = useStore((s) => s.auth);
  const sync = useStore((s) => s.sync);
  // 휴대폰에서는 브라우저로 나갔다 오는 사이 앱이 다시 시작될 수 있어 진행 상태를 남겨 둔다
  const saved = JSON.parse(localStorage.getItem(PENDING) ?? 'null') as { appKey: string; verifier: string } | null;
  const [appKey, setAppKey] = useState(saved?.appKey ?? auth?.appKey ?? '');
  const [verifier, setVerifier] = useState(saved?.verifier ?? '');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const relink = sync.status === 'lost';

  if (auth && !relink)
    return (
      <section>
        <h3>드롭박스 동기화</h3>
        <p>
          <Check size={16} className="inline-ok" /> 연결됨
          {sync.at && <span className="dim"> · 마지막 동기화 {new Date(sync.at).toLocaleString('ko-KR')}</span>}
        </p>
        {sync.status === 'error' && <p className="error">{sync.message}</p>}
        <div className="field-row">
          <button type="button" className="btn" disabled={sync.status === 'busy'} onClick={() => void syncNow()}>{sync.status === 'busy' ? '동기화하는 중…' : '지금 동기화'}</button>
          <button type="button" className="btn ghost" onClick={() => window.confirm('이 기기의 연결을 끊고 드롭박스 접근 권한을 없앨까요? 이 기기와 드롭박스에 있는 메모는 그대로 남습니다.') && void disconnect()}>연결 끊기</button>
        </div>
      </section>
    );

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

  return (
    <section>
      <h3>드롭박스 동기화</h3>
      {relink && <p className="warn">연결이 만료되었습니다. 다시 연결하면 이어서 동기화합니다.</p>}
      <details open={!appKey}>
        <summary>처음 한 번만: 앱 키 만들기</summary>
        <ol>
          <li><a href="https://www.dropbox.com/developers/apps/create" target="_blank" rel="noopener noreferrer">드롭박스 앱 만들기</a>를 열고 로그인합니다.</li>
          <li><b>Scoped access</b>, <b>Full Dropbox</b>를 고르고 원하는 이름을 적은 뒤 <b>Create app</b>을 누릅니다.</li>
          <li><b>Permissions</b> 탭에서 {SCOPES.map((s, i) => <span key={s}>{i > 0 && ', '}<code>{s}</code></span>)}를 켜고 <b>Submit</b>을 누릅니다.</li>
          <li><b>Settings</b> 탭의 <b>App key</b>를 복사해 아래에 붙여 넣습니다.</li>
        </ol>
        <p className="dim">앱 키는 비밀번호가 아니며, PC와 휴대폰에 같은 키를 씁니다. Full Dropbox를 고르는 것은 이미 만들어 둔 <b>업무위키</b> 폴더를 함께 쓰기 위해서입니다. Journal은 드롭박스의 <b>Journal</b>과 <b>업무위키</b> 두 폴더만 읽고 씁니다.</p>
      </details>
      <div className="field-row">
        <input value={appKey} onChange={(e) => { setAppKey(e.target.value); setVerifier(''); }} placeholder="App key" aria-label="App key" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        <button type="button" className="btn" disabled={!appKey.trim()} onClick={() => void start()}>코드 받기</button>
      </div>
      {verifier && (
        <>
          <p>열린 드롭박스 화면에서 <b>허용</b>을 누르고, 나온 코드를 붙여 넣으세요.</p>
          <div className="field-row">
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="드롭박스 코드" aria-label="드롭박스 코드" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <button type="button" className="btn" disabled={!code.trim() || busy} onClick={() => void finish()}>{busy ? '연결하는 중…' : '연결'}</button>
          </div>
        </>
      )}
      {msg && <p className="error">{msg}</p>}
    </section>
  );
}

function WikiPart() {
  const found = useStore((s) => s.wiki.found);
  const [r, setR] = useState<Routine>({ url: '', token: '' });
  const [saved, setSaved] = useState(true);
  useEffect(() => void loadRoutine().then(setR), []);
  const edit = (p: Partial<Routine>) => { setR({ ...r, ...p }); setSaved(false); };
  const save = async () => {
    await storeRoutine({ url: r.url.trim(), token: r.token.trim() });
    setSaved(true);
    toast('저장했습니다');
  };
  return (
    <section>
      <h3>업무위키 정리</h3>
      <p>잠근 메모를 뺀 모든 메모가 업무 기록으로 모이고, Claude 예약 작업이 사흘에 한 번 업무 내용을 골라 위키, 매뉴얼, 체크리스트, 인수인계서로 정리합니다.</p>
      {found === false && <p className="warn">드롭박스에서 업무위키 폴더를 찾지 못했습니다. 앱 키를 Full Dropbox로 만들었는지 확인해 주세요.</p>}
      {isNative ? (
        <>
          <details>
            <summary>‘지금 정리’를 이 기기에서 바로 시작하려면</summary>
            <ol>
              <li><a href={routinePage(r)} target="_blank" rel="noopener noreferrer">Claude 예약 작업</a>에서 <b>업무위키 사흘 정리</b>를 엽니다.</li>
              <li>이름 옆 메뉴의 <b>Edit</b>에서 Trigger 줄의 <b>+</b>를 누르고 <b>API</b>를 고릅니다.</li>
              <li>나온 주소를 복사해 아래에 넣고, <b>Generate token</b>으로 만든 토큰도 넣습니다. 토큰은 한 번만 보입니다.</li>
            </ol>
            <p className="dim">토큰은 이 기기에만 저장하며 드롭박스로 보내지 않습니다.</p>
          </details>
          <div className="field-row"><input value={r.url} onChange={(e) => edit({ url: e.target.value })} placeholder="예약 작업 주소" aria-label="예약 작업 주소" autoCapitalize="off" autoCorrect="off" spellCheck={false} /></div>
          <div className="field-row">
            <input type="password" value={r.token} onChange={(e) => edit({ token: e.target.value })} placeholder="토큰" aria-label="예약 작업 토큰" autoComplete="off" />
            <button type="button" className="btn" disabled={saved} onClick={() => void save()}>저장</button>
          </div>
        </>
      ) : (
        <p className="dim">PC에서 ‘지금 정리’를 누르면 기록을 모두 보낸 뒤 예약 작업 화면을 엽니다. 휴대폰과 태블릿 앱에서는 토큰을 넣어 버튼 한 번으로 시작할 수 있습니다.</p>
      )}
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
      <p>알림이 울리면 폴더나 보관함에 있던 메모도 Inbox 맨 위로 나옵니다. 확인한 뒤 <b>보관</b>을 누르면 원래 있던 곳으로 돌아갑니다.</p>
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
      <p className="dim">글, 체크리스트, 라벨, 색상, 고정, 보관 상태, 사진을 옮깁니다. 다시 가져와도 이미 옮긴 메모는 건너뜁니다. 킵에서 걸어 둔 알림은 옮기지 못하므로 새로 정해 주세요.</p>
      <button type="button" className="btn" disabled={!!step} onClick={() => void run()}>{step || 'zip 파일 고르기'}</button>
      {err && <p className="error">{err}</p>}
      {res && (
        <div className="result">
          <p><b>메모 {res.added}개를 가져왔습니다.</b>{res.archived > 0 && ` 그중 ${res.archived}개는 보관함에 있습니다.`}{res.files > 0 && ` 첨부 ${res.files}개를 함께 옮겼습니다.`}</p>
          {res.skipped > 0 && <p className="dim">이미 있는 메모 {res.skipped}개는 건너뛰었습니다.</p>}
          {res.trashed > 0 && <p className="dim">킵 휴지통에 있던 {res.trashed}개는 옮기지 않았습니다.</p>}
          {res.added + res.skipped + res.trashed === 0 && <p className="warn">킵 메모를 찾지 못했습니다. 테이크아웃에서 받은 zip 파일이 맞는지 확인해 주세요.</p>}
          {res.missing.length > 0 && (
            <details><summary>찾지 못한 첨부 {res.missing.length}개</summary><ul>{res.missing.map((m) => <li key={m}>{m}</li>)}</ul></details>
          )}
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
        <li>삼성 노트에서 옮길 노트를 길게 눌러 여러 개 고르고, <b>공유</b>나 <b>파일로 저장</b>에서 <b>PDF 파일</b>을 고릅니다.</li>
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
      <p className="dim">잠근 메모는 본문과 첨부가 암호화되어 드롭박스에도 읽을 수 없는 상태로 올라갑니다. 이미 드롭박스에 올라간 메모를 잠그면, 잠그기 전 내용이 드롭박스 버전 기록에 한동안 남을 수 있습니다. 업무위키로 이미 정리된 내용도 문서에 남습니다. 저장한 웹페이지도 함께 암호화하며, 할 일 날짜는 캘린더에 남습니다.</p>
      {!vault ? (
        <VaultForm />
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
