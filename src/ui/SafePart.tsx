import { Check } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { workAddress } from '../core/address';
import { beginAuth, finishAuth, type Auth } from '../core/dropbox';
import { newSpare, PASS_MIN, readSpare, weak } from '../core/keys';
import { lockWeb } from '../core/lock';
import type { Log } from '../core/log';
import { lacks, SAFE_KEY, SCOPES } from '../core/login';
import { isRoot } from '../core/model';
import { disconnect, getState, prepareSafe, renewSafe, safeDevices, setSettings, startSafe, stopSafe, syncNow, toast, useStore, WORK_HIDE } from '../core/store';
import { flatFolders } from './menus';
import { SafeForm, SAFE_WHY } from './SafeAsk';

const say = (e: unknown) => (e instanceof TypeError ? '인터넷 연결을 확인해 주세요' : e instanceof Error ? e.message : String(e));
/** 드롭박스에 다녀오는 사이 휴대폰이 앱을 닫아도 이어서 하도록 남겨 둔다. 허용한 코드와 짝이 되는 값일 뿐 열쇠가 아니다. */
const GOING = 'journal-safe';
type Going = { key: string; verifier: string };
const going = (): Going | null => JSON.parse(localStorage.getItem(GOING) ?? 'null') as Going | null;

/** 설정의 '잠금과 암호화' 맨 위 */
export function SafePart({ toBackup }: { toBackup: () => void }) {
  const safe = useStore((s) => s.safe);
  const auth = useStore((s) => !!s.auth);
  if (safe.work) return <WorkPart />;
  if (safe.need)
    return (
      <section>
        <h3>메모 암호화</h3>
        <p>{SAFE_WHY}</p>
        <SafeForm />
      </section>
    );
  if (safe.on) return <><SafeOn /><WorkHelp /></>;
  if (safe.next || safe.step) return <MovePart />;
  return <SafeSetup linked={auth} toBackup={toBackup} />;
}

/* ---------- 처음 암호화하기 ---------- */
type Step = 'about' | 'app' | 'pass' | 'spare';
function SafeSetup({ linked, toBackup }: { linked: boolean; toBackup: () => void }) {
  const [step, setStep] = useState<Step>(going() ? 'app' : 'about');
  const [app, setApp] = useState<Auth | null>(null);
  const [pass, setPass] = useState('');
  return (
    <section className="safe-setup">
      <h3>메모 암호화</h3>
      {step === 'about' && (
        <>
          <p>메모, 사진과 파일, 필기, 이전 버전, 일정을 이 기기에서 암호화한 다음 드롭박스에 올립니다. 드롭박스 계정에 로그인한 사람도 암호가 없으면 읽을 수 없습니다. 회사 PC에서는 이렇게 암호화한 폴더만 따로 연결해 쓸 수 있습니다.</p>
          <ul className="plain-list">
            <li><b>암호와 복구 열쇠를 둘 다 잃으면 아무도 메모를 되찾을 수 없습니다.</b> Journal에도 드롭박스에도 저장하지 않습니다.</li>
            <li>Claude가 읽는 글 사본(<b>/Journal/claude</b>)과 업무위키 폴더는 Claude가 읽을 수 있도록 암호화하지 않습니다. 보이고 싶지 않은 메모는 메모 메뉴의 <b>Claude에게 보이지 않기</b>로 뺍니다.</li>
            <li>파일의 이름(무작위 번호나 날짜)과 크기, 올린 때는 가려지지 않습니다.</li>
            <li>암호화를 끄고 원래대로 되돌리는 기능은 없습니다. 시작하기 전에 전체 백업을 하나 만들어 두세요.</li>
          </ul>
          {!linked ? <p className="warn">먼저 ‘동기화’에서 드롭박스에 연결해 주세요.</p> : (
            <div className="field-row">
              <button type="button" className="btn" onClick={() => setStep('app')}>암호화 준비하기</button>
              <button type="button" className="btn ghost" onClick={toBackup}>먼저 백업하기</button>
            </div>
          )}
        </>
      )}
      {step === 'app' && <AppStep back={() => { localStorage.removeItem(GOING); setStep('about'); }} done={(a) => { setApp(a); setStep('pass'); }} />}
      {step === 'pass' && <PassStep label="다음" done={(p) => { setPass(p); setStep('spare'); }} back={() => setStep('about')} />}
      {step === 'spare' && <SpareStep back={() => setStep('pass')} done={async (spare) => { await prepareSafe(app!, pass, spare); localStorage.removeItem(GOING); }} />}
    </section>
  );
}

/** 암호화한 폴더를 만들 드롭박스 앱을 허용한다 */
function AppStep({ done, back }: { done: (a: Auth) => void; back: () => void }) {
  const was = going();
  const [key, setKey] = useState(SAFE_KEY || was?.key || '');
  const [verifier, setVerifier] = useState(was?.verifier ?? '');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const open = async () => {
    const a = await beginAuth(key.trim());
    localStorage.setItem(GOING, JSON.stringify({ key: key.trim(), verifier: a.verifier } satisfies Going));
    setVerifier(a.verifier);
    window.open(a.url, '_blank');
  };
  const finish = async () => {
    setBusy(true);
    setMsg('');
    try {
      const a = await finishAuth(key.trim(), verifier, code);
      const no = lacks(a.scope);
      if (no.length) return setMsg(`드롭박스 앱의 Permissions 탭에서 ${no.join(', ')}를 켜고 Submit을 누른 다음, 코드를 다시 받아 주세요`);
      done(a);
    } catch (e) {
      setMsg(e instanceof TypeError ? say(e) : `연결하지 못했습니다. 코드를 다시 받아 주세요 (${say(e)})`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p><b>1단계.</b> 암호화한 메모를 둘 폴더를 만듭니다. 드롭박스가 앱마다 따로 주는 폴더라, 회사 PC에는 이 폴더만 보이게 할 수 있습니다.</p>
      {!SAFE_KEY && (
        <details open={!key}>
          <summary>드롭박스 앱을 하나 더 만들기</summary>
          <ol>
            <li><a href="https://www.dropbox.com/developers/apps/create" target="_blank" rel="noopener noreferrer">드롭박스 앱 만들기</a>를 열고 로그인합니다.</li>
            <li><b>Scoped access</b>, <b>App folder</b>를 고르고 원하는 이름(예: Journal Safe와 숫자 몇 개)을 적은 뒤 <b>Create app</b>을 누릅니다. 이 이름이 폴더의 이름이 됩니다.</li>
            <li><b>Permissions</b> 탭에서 {SCOPES.map((s, i) => <span key={s}>{i > 0 && ', '}<code>{s}</code></span>)}를 켜고 <b>Submit</b>을 누릅니다.</li>
            <li><b>Settings</b> 탭의 <b>App key</b>를 복사해 아래에 붙여 넣습니다. App secret은 쓰지 않습니다.</li>
          </ol>
        </details>
      )}
      {!SAFE_KEY && <div className="field-row"><input value={key} onChange={(e) => { setKey(e.target.value); setVerifier(''); }} placeholder="App key" aria-label="암호화 폴더 App key" autoCapitalize="off" autoCorrect="off" spellCheck={false} /></div>}
      <div className="field-row">
        <button type="button" className={`btn${verifier ? ' ghost' : ''}`} disabled={!/^[a-z0-9]{10,30}$/i.test(key.trim())} onClick={() => void open()}>{verifier ? '코드 다시 받기' : '드롭박스에서 허용하기'}</button>
        <button type="button" className="btn ghost" onClick={back}>그만두기</button>
      </div>
      {verifier && (
        <>
          <p>열린 드롭박스 화면에서 <b>허용</b>을 누르고, 나온 코드를 붙여 넣으세요.</p>
          <form className="field-row" onSubmit={(e) => { e.preventDefault(); void finish(); }}>
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="드롭박스 코드" aria-label="암호화 폴더 코드" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} />
            <button type="submit" className="btn" disabled={!code.trim() || busy}>{busy ? '확인하는 중…' : '다음'}</button>
          </form>
        </>
      )}
      {msg && <p className="error" role="alert">{msg}</p>}
    </>
  );
}

function PassStep({ label, done, back, busy }: { label: string; done: (p: string) => void; back: () => void; busy?: boolean }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [msg, setMsg] = useState('');
  const go = () => {
    const bad = weak(a);
    if (bad) return setMsg(bad);
    if (a !== b) return setMsg('두 암호가 서로 다릅니다');
    setMsg('');
    done(a);
  };
  return (
    <>
      <p><b>암호</b>를 정합니다. {PASS_MIN}자리 이상이고, 다른 곳에서 쓰지 않는 것이 좋습니다. 낱말 서너 개를 이어 쓰면 외우기 쉽고 풀기 어렵습니다. 한글과 영문 자판이 모두 되는 기기에서 넣기 쉬운지도 생각해 주세요.</p>
      <form className="vault-form" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <input type="password" autoFocus value={a} onChange={(e) => setA(e.target.value)} placeholder={`암호 (${PASS_MIN}자리 이상)`} aria-label="암호화 암호" autoComplete="new-password" />
        <input type="password" value={b} onChange={(e) => setB(e.target.value)} placeholder="한 번 더" aria-label="암호화 암호 한 번 더" autoComplete="new-password" />
        {msg && <p className="error" role="alert">{msg}</p>}
        <div className="field-row"><button type="submit" className="btn" disabled={!a || busy}>{busy ? '기다려 주세요…' : label}</button><button type="button" className="btn ghost" onClick={back}>그만두기</button></div>
      </form>
    </>
  );
}

/** 복구 열쇠를 보여 주고, 종이에 적었는지 두 묶음을 다시 적게 해 확인한다 */
function SpareStep({ done, back }: { done: (spare: string) => Promise<void>; back: () => void }) {
  const [spare] = useState(newSpare);
  const parts = spare.split('-');
  const [ask] = useState(() => { const i = Math.floor(Math.random() * 7); return [i, (i + 1 + Math.floor(Math.random() * 6)) % 7].sort(); });
  const [wrote, setWrote] = useState(false);
  const [typed, setTyped] = useState(['', '']);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const clean = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  const go = async () => {
    const bad = ask.find((n, i) => clean(typed[i]) !== parts[n]);
    if (bad !== undefined) return setMsg(`${bad + 1}번째 묶음이 다릅니다. 종이에 적은 것을 확인해 주세요`);
    setBusy(true);
    setMsg('');
    try {
      await done(readSpare(spare)!);
    } catch (e) {
      setMsg(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p><b>복구 열쇠</b>입니다. 암호를 잊었을 때 메모를 여는 단 하나의 방법입니다. <b>종이에 적어</b> 집의 안전한 곳에 두세요. 화면을 찍거나 메모에 적어 두면 안 됩니다. 닫으면 다시 볼 수 없습니다.</p>
      {!wrote ? (
        <>
          <ol className="spare" aria-label="복구 열쇠">{parts.map((p, i) => <li key={i}><small>{i + 1}</small><b>{p}</b></li>)}</ol>
          <p className="dim">동그란 글자는 숫자 0, 막대 모양 글자는 숫자 1입니다. 영문 O, I, L은 쓰지 않습니다. 넣을 때 대문자와 소문자, 띄어쓰기는 구별하지 않습니다.</p>
          <div className="field-row"><button type="button" className="btn" onClick={() => setWrote(true)}>적었습니다</button><button type="button" className="btn ghost" onClick={back}>그만두기</button></div>
        </>
      ) : (
        <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <p>종이를 보고 아래 두 묶음을 적어 주세요.</p>
          {ask.map((n, i) => <input key={n} autoFocus={!i} value={typed[i]} onChange={(e) => setTyped(typed.map((x, k) => (k === i ? e.target.value : x)))} placeholder={`${n + 1}번째 묶음`} aria-label={`복구 열쇠 ${n + 1}번째 묶음`} maxLength={6} autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} />)}
          {msg && <p className="error" role="alert">{msg}</p>}
          <div className="field-row"><button type="submit" className="btn" disabled={busy || typed.some((x) => !x.trim())}>{busy ? '준비하는 중…' : '확인'}</button><button type="button" className="btn ghost" disabled={busy} onClick={() => { setWrote(false); setMsg(''); }}>다시 보기</button></div>
        </form>
      )}
    </>
  );
}

/* ---------- 옮기기 ---------- */
/** 암호화를 읽을 줄 모르는 버전 */
const isOld = (app?: string) => { const [a = 0, b = 0] = (app ?? '').split('.').map(Number); return a < 8 || (a === 8 && b < 1); };
const day = (t: number) => (t ? new Date(t).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' }) : '알 수 없음');

function MovePart() {
  const { step } = useStore((s) => s.safe);
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [skip, setSkip] = useState<string[]>([]);
  const [sure, setSure] = useState(false);
  const [msg, setMsg] = useState('');
  const look = () => void safeDevices().then(setLogs, (e) => setMsg(say(e)));
  useEffect(look, []);
  const wait = logs?.filter((l) => isOld(l.app) && !skip.includes(l.device)) ?? [];
  const go = async () => {
    setMsg('');
    try {
      await startSafe();
      toast(getState().safe.left ? '모두 암호화해 옮겼습니다. 원래 파일은 다음 동기화에서 이어서 지웁니다' : '모두 암호화해 옮기고 원래 파일을 지웠습니다. 다른 기기에서 Journal을 열고 암호를 한 번씩 넣어 주세요');
    } catch (e) {
      setMsg(say(e));
    }
  };
  if (step)
    return (
      <section>
        <h3>메모 암호화</h3>
        <p role="status">{step.what}{step.all > 1 ? ` ${step.done.toLocaleString()} / ${step.all.toLocaleString()}` : ''}</p>
        <progress className="wide-bar" {...(step.all > 1 && { value: step.done, max: step.all })} />
        <p className="dim">이 화면을 켜 두세요. 도중에 닫히거나 인터넷이 끊겨도 원래 파일은 그대로 있고, 다시 열어 이어서 할 수 있습니다.</p>
      </section>
    );
  return (
    <section>
      <h3>메모 암호화</h3>
      <p>암호와 복구 열쇠를 만들었습니다. 이제 드롭박스에 있는 메모를 하나씩 암호화해 옮기고, 다시 받아 풀어서 원래 것과 똑같은지 확인합니다. <b>모두 확인한 다음에 원래 파일을 바로 지웁니다.</b> 지운 파일은 드롭박스의 ‘삭제된 파일’에 요금제에 따라 30일이나 그보다 오래 남습니다.</p>
      <p>옮긴 뒤에는 8.0까지의 Journal로 동기화할 수 없습니다. 쓰는 기기를 모두 8.1로 올렸는지 확인해 주세요.</p>
      {logs && (
        <ul className="bads" aria-label="Journal을 쓴 기기">
          {logs.map((l) => (
            <li key={l.device}>
              <b>{l.name}</b>
              <small className="dim">{l.app ? `Journal ${l.app}` : '8.0이나 그 전'} · 마지막으로 쓴 날 {day(l.seen ?? 0)}</small>
              {isOld(l.app) && <label className="check-row"><input type="checkbox" checked={skip.includes(l.device)} onChange={(e) => setSkip(e.target.checked ? [...skip, l.device] : skip.filter((x) => x !== l.device))} /><span className="grow">이제 쓰지 않는 기기입니다</span></label>}
            </li>
          ))}
        </ul>
      )}
      {wait.length > 0 && <p className="warn">{wait.map((l) => l.name).join(', ')}에서 Journal을 8.1로 올리고 한 번 열어 주세요. 그런 다음 ‘기기 다시 확인’을 누르세요.</p>}
      <label className="check-row"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /><span className="grow">위 목록에 없는 기기에서는 Journal을 쓰지 않습니다</span></label>
      {msg && <p className="error" role="alert">{msg}</p>}
      <div className="field-row wrap">
        <button type="button" className="btn" disabled={!logs || wait.length > 0 || !sure} onClick={() => void go()}>암호화 시작</button>
        <button type="button" className="btn ghost" onClick={look}>기기 다시 확인</button>
        <button type="button" className="btn ghost" onClick={() => { if (window.confirm('암호화를 그만둘까요? 원래 메모는 그대로 있고, 방금 만든 암호와 복구 열쇠는 쓸 수 없게 됩니다.')) void stopSafe().catch((e) => setMsg(say(e))); }}>그만두기</button>
      </div>
    </section>
  );
}

/* ---------- 암호화한 뒤 ---------- */
function SafeOn() {
  const { root, left } = useStore((s) => s.safe);
  const syncing = useStore((s) => s.sync.status === 'busy');
  const [doing, setDoing] = useState<'pass' | 'spare' | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const change = async (password: string) => {
    setBusy(true);
    setMsg('');
    try {
      await renewSafe({ password });
      setDoing(null);
      toast('암호를 바꿨습니다. 회사 PC는 다음에 동기화한 뒤부터 새 암호로 엽니다');
    } catch (e) {
      setMsg(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section>
      <h3>메모 암호화</h3>
      <p><Check size={16} className="inline-ok" /> 메모를 암호화해 드롭박스의 <b>{root}</b> 폴더에 저장합니다.{!left && ' 암호화하기 전의 원래 파일은 남아 있지 않습니다.'}</p>
      {left && (syncing
        ? <p role="status">암호화하기 전의 원래 파일을 드롭박스에서 지우는 중입니다. 끝날 때까지 이 화면을 켜 두세요.</p>
        : (
          <>
            <p className="warn" role="status">암호화하기 전의 원래 파일이 드롭박스에 아직 남아 있습니다. 동기화할 때마다 이어서 지웁니다.</p>
            <div className="field-row wrap"><button type="button" className="btn" onClick={() => void syncNow()}>지금 지우기</button></div>
          </>
        ))}
      {doing === 'pass' ? <PassStep label="바꾸기" busy={busy} back={() => setDoing(null)} done={(p) => void change(p)} />
        : doing === 'spare' ? <SpareStep back={() => setDoing(null)} done={async (spare) => { await renewSafe({ spare }); setDoing(null); toast('복구 열쇠를 새로 만들었습니다. 예전 종이는 버리세요'); }} />
        : (
          <>
            <p className="dim">집에서 쓰는 이 기기에서는 옛 암호를 몰라도 암호와 복구 열쇠를 새로 정할 수 있습니다. 이 기기를 잃어버리지 않게 화면 잠금을 켜 두세요. 드롭박스에 있는 그 폴더의 파일은 지우거나 고치지 마세요.</p>
            <div className="field-row wrap">
              <button type="button" className="btn ghost" onClick={() => { setMsg(''); setDoing('pass'); }}>암호 바꾸기</button>
              <button type="button" className="btn ghost" onClick={() => { setMsg(''); setDoing('spare'); }}>복구 열쇠 다시 만들기</button>
            </div>
          </>
        )}
      {msg && <p className="error" role="alert">{msg}</p>}
    </section>
  );
}

/** 회사 PC를 연결하는 방법 */
function WorkHelp() {
  const key = useStore((s) => s.safe.key);
  const url = workAddress(key === SAFE_KEY ? '' : key);
  return (
    <section>
      <h3>회사 PC에서 쓰기</h3>
      <p>회사 PC에는 암호화한 폴더만 연결합니다. 드롭박스의 다른 파일, 업무위키, Claude용 사본은 보이지 않고, 그 PC에 남는 사본도 암호화되어 있어 열 때마다 암호를 묻습니다.</p>
      <ol>
        <li>회사 PC의 크롬이나 엣지에서 아래 주소를 엽니다. <b>드롭박스 홈페이지에는 로그인하지 마세요.</b></li>
        <li>화면에 나온 QR 그림을 휴대폰 카메라로 찍고, 휴대폰에서 드롭박스에 로그인해 <b>허용</b>을 누릅니다.</li>
        <li>휴대폰에 나온 코드를 회사 PC에 적습니다. 카카오톡의 ‘나와의 채팅’으로 보내도 됩니다. 한 번만 쓸 수 있고 그 화면에서만 통하는 코드입니다.</li>
        <li>암호를 넣으면 메모를 받아 옵니다. 일기와 가계부는 처음부터 숨겨져 있습니다.</li>
      </ol>
      <pre className="copy-line">{url}</pre>
      <div className="field-row"><button type="button" className="btn ghost" onClick={() => void navigator.clipboard.writeText(url).then(() => toast('회사 PC에서 여는 주소를 복사했습니다'), () => toast('복사하지 못했습니다'))}>주소 복사</button></div>
      <details>
        <summary>회사 PC를 잃어버렸거나 더 쓰지 않을 때</summary>
        <p>쓰지 않게 된 PC에서는 그 PC의 Setting → 잠금과 암호화에서 <b>이 PC의 연결 끊기</b>를 누르면 남은 자료까지 모두 지웁니다.</p>
        <p>PC에 손댈 수 없으면 드롭박스 홈페이지의 <b>설정 → 연결된 앱</b>에서 이 폴더의 앱을 해제하고 암호를 바꾸세요. 그 PC는 더 받아 가지 못합니다. 이때 <b>앱 폴더의 파일도 지울지 물으면 지우지 마세요.</b> 메모가 모두 그 안에 있습니다.</p>
      </details>
    </section>
  );
}

/* ---------- 회사 PC ---------- */
function WorkPart() {
  const hide = useStore((s) => s.settings.hide) ?? WORK_HIDE;
  const folders = useStore((s) => s.meta.folders);
  const list = useMemo(() => flatFolders(folders).filter(({ f }) => !isRoot(f.id)), [folders]);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof hide>) => void setSettings({ hide: { ...hide, ...p } });
  return (
    <>
      <section>
        <h3>회사 PC</h3>
        <p>이 PC에는 암호화한 메모만 연결했습니다. 이 브라우저에 남는 사본도 암호화되어 있고, Journal을 열 때마다 암호를 묻습니다. 자리를 비울 때는 창을 닫거나 아래를 누르세요.</p>
        <div className="field-row wrap">
          <button type="button" className="btn" onClick={() => lockWeb()}>지금 잠그기</button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => { if (window.confirm('이 PC의 연결을 끊고, 이 브라우저에 있는 Journal 자료를 모두 지울까요? 드롭박스와 다른 기기의 메모는 그대로 있습니다. 아직 올리지 못한 글이 있으면 사라집니다.')) { setBusy(true); void disconnect(); } }}>{busy ? '지우는 중…' : '이 PC의 연결 끊기'}</button>
        </div>
        <p className="dim">암호와 복구 열쇠는 집에서 쓰는 기기에서만 바꿀 수 있습니다.</p>
      </section>
      <section>
        <h3>이 PC에서 숨길 것</h3>
        <p>고른 것은 목록, 찾기, 캘린더, 알림에 나오지 않습니다. 이 PC의 화면에서만 숨기며 다른 기기에는 그대로 보입니다.</p>
        <label className="check-row"><input type="checkbox" checked={hide.diary} onChange={(e) => set({ diary: e.target.checked })} /><span className="grow">일기와 가계부</span></label>
        {list.map(({ f, depth }) => (
          <label className="check-row" key={f.id} style={{ paddingLeft: Math.min(Math.max(depth - 1, 0), 6) * 16 }}>
            <input type="checkbox" checked={hide.folders.includes(f.id)} onChange={(e) => set({ folders: e.target.checked ? [...hide.folders, f.id] : hide.folders.filter((x) => x !== f.id) })} /><span className="grow">{f.name}</span>
          </label>
        ))}
      </section>
    </>
  );
}
