import { Check } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { beginAuth, finishAuth, type Auth } from '../core/dropbox';
import { newSpare, readSpare } from '../core/keys';
import type { Log } from '../core/log';
import { josa } from '../core/josa';
import { lacks, SAFE_KEY } from '../core/login';
import { isRoot } from '../core/model';
import { isNative, Native } from '../core/native';
import { getState, LITE_HIDE, logoutAll, prepareSafe, renewSafe, safeDevices, setSettings, shutRoom, startSafe, startUndo, stopSafe, stopUndo, syncNow, toast, useStore } from '../core/store';
import { SafeAppHelp, say } from './DropboxLogin';
import { Sending } from './LetIn';
import { flatFolders } from './menus';
import { hourOf } from './Room';
import { SafeOpen } from './SafeAsk';
import { isOffline } from '../core/net';
import { readJson, withTexts } from '../core/shape';

/** 드롭박스에 다녀오는 사이 휴대폰이 앱을 닫아도 이어서 하도록 남겨 둔다. 허용한 코드와 짝이 되는 값일 뿐 열쇠가 아니다. */
const GOING = 'journal-safe';
type Going = { key: string; verifier: string };
const going = (): Going | null => readJson(localStorage.getItem(GOING), withTexts('key', 'verifier'));

/** 설정의 '잠금과 암호화' 맨 위 */
export function SafePart({ toBackup }: { toBackup: () => void }) {
  const safe = useStore((s) => s.safe);
  const auth = useStore((s) => !!s.auth);
  if (safe.lite) return <LitePart />;
  if (safe.step) return <Moving />;
  if (safe.need)
    return (
      <section>
        <h3>메모 암호화</h3>
        <SafeOpen />
      </section>
    );
  if (safe.on) return <><SafeOn /><QrPart /><OffPart /></>;
  if (safe.next) return <MovePart />;
  return <SafeSetup linked={auth} toBackup={toBackup} />;
}

/* ---------- 처음 암호화하기 ---------- */
type Step = 'about' | 'app' | 'spare';
function SafeSetup({ linked, toBackup }: { linked: boolean; toBackup: () => void }) {
  const [step, setStep] = useState<Step>(going() ? 'app' : 'about');
  const [app, setApp] = useState<Auth | null>(null);
  const rest = useStore((s) => s.safe.rest);
  const quit = () => { localStorage.removeItem(GOING); setStep('about'); };
  return (
    <section className="safe-setup">
      <h3>메모 암호화</h3>
      {rest && <RestNote />}
      {step === 'about' && (
        <>
          <p>메모, 사진과 파일, 필기, 이전 버전, 일정을 이 기기에서 암호화한 다음 드롭박스에 올립니다. 드롭박스 계정에 로그인한 사람도 읽을 수 없습니다. 외울 암호는 없습니다. 다른 PC에서는 Journal을 설치한 휴대폰의 카메라로 QR을 찍어 로그인하고, 암호화한 메모만 보게 됩니다.</p>
          <ul className="plain-list">
            <li>휴대폰이 없을 때를 위해 <b>복구 열쇠</b>를 종이에 적어 둡니다. <b>로그인한 기기를 모두 잃고 복구 열쇠도 잃으면 아무도 메모를 되찾을 수 없습니다.</b></li>
            {!isNative && <li>되도록 <b>휴대폰에서 시작하세요.</b> 그러면 PC와 태블릿은 QR만 찍으면 열립니다. 여기서 시작하면 휴대폰에는 복구 열쇠를 한 번 넣어야 합니다.</li>}
            <li>Claude가 읽는 글 사본(<b>/Journal/claude</b>)과 업무위키 폴더는 Claude가 읽을 수 있도록 암호화하지 않습니다. 보이고 싶지 않은 메모는 메모 메뉴의 <b>Claude에게 보이지 않기</b>로 뺍니다.</li>
            <li>파일의 이름(무작위 번호나 날짜)과 크기, 올린 때는 가려지지 않습니다.</li>
            <li>나중에 암호화를 끄고 원래대로 되돌릴 수 있습니다. 그래도 시작하기 전에 전체 백업을 하나 만들어 두세요.</li>
          </ul>
          {!linked ? <p className="warn">먼저 ‘동기화’에서 드롭박스에 연결해 주세요.</p> : (
            <div className="field-row">
              <button type="button" className="btn" onClick={() => setStep('app')}>암호화 준비하기</button>
              <button type="button" className="btn ghost" onClick={toBackup}>먼저 백업하기</button>
            </div>
          )}
        </>
      )}
      {step === 'app' && <AppStep first why="1단계. 암호화한 메모를 둘 폴더를 만듭니다. 드롭박스가 앱마다 따로 주는 폴더라, 로그인한 다른 기기에는 이 폴더만 보이게 할 수 있습니다." back={quit} done={async (a) => { setApp(a); setStep('spare'); }} />}
      {step === 'spare' && <SpareStep back={quit} done={(spare) => prepareSafe(app!, spare)} />}
    </section>
  );
}

/** 암호화한 폴더만 보는 드롭박스 앱을 허용한다 */
export function AppStep({ why, first, done, back }: { why: string; first?: boolean; done: (a: Auth) => Promise<void>; back: () => void }) {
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
      await done(a);
      localStorage.removeItem(GOING);
    } catch (e) {
      setMsg(isOffline(e) ? say(e) : `연결하지 못했습니다. 코드를 다시 받아 주세요 (${say(e)})`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p>{why}</p>
      {first && <SafeAppHelp open={!key} />}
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

/** 복구 열쇠를 보여 주고, 종이에 적었는지 두 묶음을 다시 적게 해 확인한다 */
function SpareStep({ done, back }: { done: (spare: string) => Promise<void>; back: () => void }) {
  const [spare] = useState(newSpare);
  const parts = spare.split('-');
  const [ask] = useState(() => { const i = Math.floor(Math.random() * 7); return [i, (i + 1 + Math.floor(Math.random() * 6)) % 7].sort((a, b) => a - b); });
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
      <p><b>복구 열쇠</b>입니다. 휴대폰이 없거나 잃어버렸을 때 메모를 여는 단 하나의 방법입니다. <b>종이에 적어</b> 집의 안전한 곳에 두세요. 화면을 찍거나 메모에 적어 두면 안 됩니다. 닫으면 다시 볼 수 없습니다.</p>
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
/** 암호화한 것을 읽거나, 암호화를 껐다는 표시를 알아보지 못하는 버전 */
const isOld = (app?: string) => { const [a = 0, b = 0] = (app ?? '').split('.').map(Number); return a < 8 || (a === 8 && b < 3); };
const day = (t: number) => (t ? new Date(t).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' }) : '알 수 없음');

/** 옮기거나 되돌리는 동안 */
function Moving() {
  const { step } = useStore((s) => s.safe);
  if (!step) return null;
  return (
    <section>
      <h3>메모 암호화</h3>
      <p role="status">{step.what}{step.all > 1 ? ` ${step.done.toLocaleString()} / ${step.all.toLocaleString()}` : ''}</p>
      <progress className="wide-bar" {...(step.all > 1 && { value: step.done, max: step.all })} />
      <p className="dim">이 화면을 켜 두세요. 도중에 닫히거나 인터넷이 끊겨도 메모는 그대로 있고, 다시 열어 이어서 할 수 있습니다.</p>
    </section>
  );
}

/** 쓰는 기기가 모두 새 버전인지 확인한다. 시작하기 전에 두 곳에서 쓴다 */
function useDevices(setMsg: (s: string) => void) {
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [skip, setSkip] = useState<string[]>([]);
  const [sure, setSure] = useState(false);
  const look = () => void safeDevices().then(setLogs, (e) => setMsg(say(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 화면을 열 때 한 번만 본다
  useEffect(look, []);
  const wait = logs?.filter((l) => isOld(l.app) && !skip.includes(l.device)) ?? [];
  const list = (
    <>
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
      {wait.length > 0 && <p className="warn">{wait.map((l) => l.name).join(', ')}에서 Journal을 8.3으로 올리고 한 번 열어 주세요. 그런 다음 ‘기기 다시 확인’을 누르세요.</p>}
      <label className="check-row"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /><span className="grow">위 목록에 없는 기기에서는 Journal을 쓰지 않습니다</span></label>
    </>
  );
  return { list, look, ready: !!logs && !wait.length && sure };
}

function MovePart() {
  const [msg, setMsg] = useState('');
  const { list, look, ready } = useDevices(setMsg);
  const go = async () => {
    setMsg('');
    try {
      await startSafe();
      toast(getState().safe.left ? '모두 암호화해 옮겼습니다. 원래 파일은 다음 동기화에서 이어서 지웁니다' : '모두 암호화해 옮기고 원래 파일을 지웠습니다. 다른 기기는 Journal을 열면 나오는 QR을 이 휴대폰으로 찍거나 복구 열쇠를 넣어 열어 주세요');
    } catch (e) {
      setMsg(say(e));
    }
  };
  return (
    <section>
      <h3>메모 암호화</h3>
      <p>복구 열쇠를 만들었습니다. 이제 드롭박스에 있는 메모를 하나씩 암호화해 옮기고, 다시 받아 풀어서 원래 것과 똑같은지 확인합니다. <b>모두 확인한 다음에 원래 파일을 바로 지웁니다.</b> 지운 파일은 드롭박스의 ‘삭제된 파일’에 요금제에 따라 30일이나 그보다 오래 남습니다.</p>
      <p>옮긴 뒤에는 8.1까지의 Journal로 동기화할 수 없습니다. 쓰는 기기를 모두 8.3으로 올렸는지 확인해 주세요.</p>
      {list}
      {msg && <p className="error" role="alert">{msg}</p>}
      <div className="field-row wrap">
        <button type="button" className="btn" disabled={!ready} onClick={() => void go()}>암호화 시작</button>
        <button type="button" className="btn ghost" onClick={look}>기기 다시 확인</button>
        <button type="button" className="btn ghost" onClick={() => { if (window.confirm('암호화를 그만둘까요? 원래 메모는 그대로 있고, 방금 적은 복구 열쇠는 쓸 수 없게 됩니다.')) void stopSafe().catch((e) => setMsg(say(e))); }}>그만두기</button>
      </div>
    </section>
  );
}

/* ---------- 암호화 끄기 ---------- */
/** 껐지만 암호화했던 폴더가 남아 있다 */
function RestNote() {
  const busy = useStore((s) => s.sync.status === 'busy');
  return (
    <>
      <p className="warn" role="status">암호화를 끄고 메모를 원래 자리로 되돌렸습니다. 암호화했던 폴더에 지울 것이 아직 남아 있어 동기화할 때마다 이어서 비웁니다.</p>
      <div className="field-row wrap"><button type="button" className="btn" disabled={busy} onClick={() => void syncNow()}>{busy ? '비우는 중…' : '지금 비우기'}</button></div>
    </>
  );
}

function OffPart() {
  const undo = useStore((s) => s.safe.undo);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const run = async () => {
    setMsg('');
    try {
      await startUndo();
      toast(getState().safe.rest ? '암호화를 껐습니다. 암호화했던 폴더는 다음 동기화에서 이어서 비웁니다' : '암호화를 끄고 메모를 원래 자리로 되돌렸습니다');
    } catch (e) {
      setMsg(say(e));
    }
  };
  const stop = async () => {
    setMsg('');
    await stopUndo().then(() => toast('전처럼 암호화한 채로 씁니다'), (e) => setMsg(say(e)));
  };
  return (
    <section>
      <h3>암호화 끄기</h3>
      {undo === 'mine' ? (
        <>
          <p className="warn" role="status">암호화를 끄다가 멈췄습니다. 메모는 암호화한 채로 그대로 있습니다. 끝내거나 그만둘 때까지 다른 기기는 동기화를 기다립니다.</p>
          <div className="field-row wrap">
            <button type="button" className="btn" onClick={() => void run()}>이어서 끄기</button>
            <button type="button" className="btn ghost" onClick={() => void stop()}>그만두고 암호화한 채로 쓰기</button>
          </div>
        </>
      ) : undo === 'other' ? (
        <>
          <p className="warn" role="status">다른 기기에서 암호화를 끄고 있습니다. 끝나면 이 기기는 묻지 않고 이어집니다. 그 기기를 쓸 수 없게 되었으면 30분 뒤부터 여기서 이어서 끌 수 있습니다.</p>
          <div className="field-row wrap"><button type="button" className="btn ghost" onClick={() => void run()}>이 기기에서 끄기</button></div>
        </>
      ) : open ? <OffStart run={run} back={() => setOpen(false)} setMsg={setMsg} /> : (
        <>
          <p>모두 풀어 암호화하기 전의 자리(<b>/Journal</b>)로 되돌립니다. 끈 다음에는 드롭박스 계정에 로그인한 사람이 메모를 읽을 수 있습니다. 나중에 다시 암호화할 수 있습니다.</p>
          <div className="field-row wrap"><button type="button" className="btn ghost" onClick={() => setOpen(true)}>암호화 끄기</button></div>
        </>
      )}
      {msg && <p className="error" role="alert">{msg}</p>}
    </section>
  );
}

function OffStart({ run, back, setMsg }: { run: () => Promise<void>; back: () => void; setMsg: (s: string) => void }) {
  const { list, look, ready } = useDevices(setMsg);
  return (
    <>
      <p>메모를 하나씩 풀어 올리고, 다시 받아 암호화한 것과 똑같은지 확인합니다. <b>모두 확인한 다음에 암호화했던 폴더를 비웁니다.</b></p>
      <ul className="plain-list">
        <li>드롭박스로 로그인한 기기는 아무것도 묻지 않고 이어집니다.</li>
        <li>QR이나 복구 열쇠로 로그인한 기기는 로그아웃됩니다. 그 기기에서만 쓰고 올리지 못한 글은 남아 있고, 드롭박스로 로그인하면 합쳐집니다.</li>
        <li>복구 열쇠를 적은 종이는 더 쓰이지 않습니다. 다시 암호화하면 새로 만듭니다.</li>
      </ul>
      {list}
      <div className="field-row wrap">
        <button type="button" className="btn" disabled={!ready} onClick={() => void run()}>암호화 끄기 시작</button>
        <button type="button" className="btn ghost" onClick={look}>기기 다시 확인</button>
        <button type="button" className="btn ghost" onClick={back}>그만두기</button>
      </div>
    </>
  );
}

/* ---------- 암호화한 뒤 ---------- */
function SafeOn() {
  const { root, left } = useStore((s) => s.safe);
  const syncing = useStore((s) => s.sync.status === 'busy');
  const [renew, setRenew] = useState(false);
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
      {renew ? <SpareStep back={() => setRenew(false)} done={async (spare) => { await renewSafe(spare); setRenew(false); toast('복구 열쇠를 새로 만들었습니다. 예전 종이는 버리세요'); }} />
        : (
          <>
            <p className="dim">복구 열쇠를 적은 종이를 잃어버렸으면 새로 만드세요. 예전 것은 쓸 수 없게 됩니다. 이 기기를 잃어버렸을 때를 위해 화면 잠금을 켜 두고, 드롭박스에 있는 그 폴더의 파일은 지우거나 고치지 마세요.</p>
            <div className="field-row wrap"><button type="button" className="btn ghost" onClick={() => setRenew(true)}>복구 열쇠 다시 만들기</button></div>
          </>
        )}
    </section>
  );
}

/** QR로 로그인시키는 방법과 로그인한 기기를 끊는 일 */
/** 지금 고른 폴더로 열어 준 화면 */
function LentPart() {
  const lent = useStore((s) => s.safe.lent);
  const folders = useStore((s) => s.meta.folders);
  const [busy, setBusy] = useState(false);
  if (!lent) return null;
  const names = lent.folders.map((id) => folders.find((f) => f.id === id && !f.deleted)?.name).filter(Boolean).join(', ');
  const shut = async () => {
    if (!window.confirm('열어 준 화면을 로그아웃시킬까요? 거기서 고쳐 드롭박스에 올린 것은 원래 메모에 넣습니다.')) return;
    setBusy(true);
    try {
      await shutRoom();
      toast('로그아웃시켰습니다. 그 화면은 다음에 동기화할 때 끊깁니다');
    } catch (e) {
      toast(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lent">
      <p><Check size={16} className="inline-ok" /> <b>{names || '고른 폴더'}</b>{josa(names || '고른 폴더', '을')} 열어 주었습니다. {hourOf(lent.until)}까지 쓸 수 있습니다.</p>
      <Sending />
      <div className="field-row"><button type="button" className="btn ghost" disabled={busy} onClick={() => void shut()}>{busy ? '끊는 중…' : '지금 로그아웃시키기'}</button></div>
    </div>
  );
}

function QrPart() {
  const [link, setLink] = useState<{ on: boolean; can: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const look = () => { if (isNative) void Native.linkState().then(setLink, () => {}); };
  useEffect(() => {
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  const all = async () => {
    if (!window.confirm('QR로 로그인한 기기를 모두 로그아웃시킬까요? 그 기기는 더 받아 가거나 올리지 못합니다. 이미 받아 둔 메모는 그 기기에 남아 있습니다.')) return;
    setBusy(true);
    try {
      await logoutAll();
      toast('모두 로그아웃시켰습니다. 다음에 QR을 찍을 때 드롭박스에서 한 번 허용해 주세요');
    } catch (e) {
      toast(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section>
      <h3>다른 기기에서 로그인하기</h3>
      <p>다른 PC에서 Journal의 웹 주소를 열면 QR과 두 자리 숫자가 나옵니다. {isNative ? '이 휴대폰' : 'Journal이 설치된 휴대폰'}의 기본 카메라로 찍고, 무엇을 열지 고른 다음 지문을 대면 그 PC가 열립니다.</p>
      <ul className="plain-list">
        <li><b>고른 폴더만</b>: 고른 폴더의 메모만 보이고 나머지는 제목도 볼 수 없습니다. 그 PC에 저장하지 않고, 창을 닫거나 8시간이 지나면 로그아웃됩니다. 거기서 고친 글은 휴대폰에서 Journal을 열 때 원래 메모에 들어갑니다.</li>
        <li><b>모든 메모</b>: 나만 쓰는 PC에서 고릅니다. 암호화한 메모가 모두 보이고 로그아웃할 때까지 그대로 있습니다. 드롭박스의 다른 파일과 업무위키는 보이지 않습니다.</li>
      </ul>
      <LentPart />
      {link?.can && (
        <>
          <p>{link.on ? <><Check size={16} className="inline-ok" /> 카메라로 찍은 QR을 Journal로 바로 엽니다.</> : <>카메라로 찍은 QR은 브라우저에서 한 번 열린 다음 <b>Journal로 열기</b>를 눌러야 합니다. 바로 열리게 하려면 아래를 눌러 <b>링크 추가</b>에서 <b>paystub9674-glitch.github.io</b>를 켜세요.</>}</p>
          {!link.on && <div className="field-row"><button type="button" className="btn ghost" onClick={() => void Native.openLinkSettings()}>QR을 Journal로 바로 열기</button></div>}
        </>
      )}
      <details>
        <summary>로그인한 PC를 잃어버렸거나 로그아웃하지 않고 왔을 때</summary>
        <p>아래를 누르면 QR로 로그인한 기기가 모두 로그아웃되어 새 메모를 받아 가지 못합니다. 클로드를 연결한 기기는 그대로입니다. 그 기기에 이미 받아 둔 메모까지 지우지는 못하므로, 그 PC에 손댈 수 있으면 거기서 로그아웃하는 것이 가장 확실합니다.</p>
        <div className="field-row"><button type="button" className="btn ghost" disabled={busy} onClick={() => void all()}>{busy ? '끊는 중…' : 'QR로 로그인한 기기 모두 로그아웃'}</button></div>
      </details>
    </section>
  );
}

/* ---------- 암호화한 메모만 연결한 기기 ---------- */
function LitePart() {
  const hide = useStore((s) => s.settings.hide) ?? LITE_HIDE;
  const folders = useStore((s) => s.meta.folders);
  const list = useMemo(() => flatFolders(folders).filter(({ f }) => !isRoot(f.id)), [folders]);
  const set = (p: Partial<typeof hide>) => void setSettings({ hide: { ...hide, ...p } });
  return (
    <>
      <section>
        <h3>메모 암호화</h3>
        <p><Check size={16} className="inline-ok" /> 이 기기에는 암호화한 메모만 연결했습니다. 드롭박스의 다른 파일, 업무위키, Claude용 사본은 보이지 않습니다. 모두 쓰려면 왼쪽 메뉴 맨 아래의 <b>클로드 연결</b>을 누르세요.</p>
        <p className="dim">로그아웃할 때까지 묻지 않고 열립니다. {isNative ? '' : '이 PC의 윈도우 계정을 쓰는 사람은 이 브라우저로 메모를 볼 수 있으니, 여럿이 쓰는 PC라면 다 쓴 다음 ‘동기화’에서 로그아웃하거나 아래의 브라우저 잠금을 켜세요. '}복구 열쇠는 클로드를 연결한 기기에서만 새로 만들 수 있습니다.</p>
      </section>
      <section>
        <h3>이 기기에서 숨길 것</h3>
        <p>고른 것은 목록, 찾기, 캘린더, 알림에 나오지 않습니다. 이 기기의 화면에서만 숨기며 다른 기기에는 그대로 보입니다.</p>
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
