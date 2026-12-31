import { App as CapApp } from '@capacitor/app';
import { useEffect, useRef, useState } from 'react';
import { isNative, Saver } from '../core/native';
import { useStore } from '../core/store';
import { apkVersion, findUpdate, getUpdate, noFile, NotApk, placed, published, putApk, VERSION, type Update } from '../core/update';
import { fileSize } from './FileMark';
import { pickFiles } from './files';
import { Backdrop } from './Modal';
import { pickTarget } from './saveStream';
import { tell } from '../core/errors';

const why = (e: unknown) => tell(e, '새 버전 받기', '인터넷에 연결되어 있지 않습니다');

/** 새 버전을 받아 안드로이드의 설치 화면을 연다 */
function Install({ u, later }: { u: Update; later?: () => void }) {
  const [at, setAt] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const got = useRef(false);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const run = async () => {
    setMsg('');
    try {
      if (!got.current) {
        setAt(0);
        const c = (stop.current = new AbortController());
        const blob = await getUpdate(u, { signal: c.signal, on: (n) => setAt(Math.min(1, n / (u.size || n || 1))) });
        const to = await pickTarget('journal.apk', 'apk');
        await blob.stream().pipeTo(to!.sink);
        await to!.finish();
        got.current = true;
      }
      const { ok } = await Saver.install();
      if (!ok) setMsg('이 앱에서 설치하는 것을 허용해야 합니다. 다시 눌러 ‘이 출처 허용’을 켜 주세요');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setMsg(why(e));
      got.current = false;
    } finally {
      setAt(null);
    }
  };
  return (
    <>
      {msg && <p className="error" role="alert">{msg}</p>}
      <button type="button" className="btn" disabled={at !== null} onClick={() => void run()}>{at === null ? `${u.version} 설치` : `받는 중 ${Math.floor(at * 100)}%`}</button>
      {later && <button type="button" className="btn ghost" data-close onClick={later}>나중에</button>}
    </>
  );
}

const SKIP = 'updateLater';
/** 앱을 켜거나 다시 볼 때 새 버전이 있는지 본다. 미루면 하루 뒤에 다시 묻는다. */
export function UpdateAsk() {
  const linked = useStore((s) => !!s.auth && s.sync.status !== 'lost');
  const [u, setU] = useState<Update | null>(null);
  useEffect(() => {
    if (!isNative || !linked) return;
    let live = true;
    let last = 0;
    const look = async () => {
      if (Date.now() - last < 3 * 3600_000) return;
      last = Date.now();
      const x = await findUpdate().catch(() => ((last = 0), null));
      const [v, until] = (localStorage.getItem(SKIP) ?? '').split(' ');
      if (live && x && !(x.version === v && Date.now() < Number(until))) setU(x);
    };
    void look();
    const h = CapApp.addListener('resume', () => void look());
    return () => {
      live = false;
      void h.then((x) => x.remove());
    };
  }, [linked]);
  if (!u) return null;
  const later = () => {
    localStorage.setItem(SKIP, `${u.version} ${Date.now() + 86_400_000}`);
    setU(null);
  };
  return (
    <Backdrop close={later}>
      <div className="ask-save" role="dialog" aria-label="새 버전">
        <h2>새 버전 {u.version}이 있습니다</h2>
        <p className="dim">지금 버전은 {VERSION}입니다. {fileSize(u.size)}를 받은 다음 안드로이드의 설치 화면이 열립니다. 메모와 설정은 그대로 남습니다.</p>
        <Install u={u} later={later} />
      </div>
    </Backdrop>
  );
}

/** 웹에서 휴대폰의 설치 파일을 드롭박스에 넣는 칸. 넣으면 휴대폰과 태블릿의 앱이 새 버전을 알아본다. */
function PutApk() {
  const [there, setThere] = useState<Update | null | undefined>();
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ bad?: boolean; text: string } | null>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    let live = true;
    void placed().then((u) => live && setThere(u), () => {});
    return () => { live = false; };
  }, []);
  const take = async (f?: File) => {
    if (!f || busy) return;
    setMsg(null);
    setBusy('파일을 살펴보는 중…');
    try {
      const version = await apkVersion(f);
      setBusy(`${version} (${fileSize(f.size)})을 올리는 중… 창을 닫지 마세요`);
      const how = await putApk(f, version);
      setThere(await placed());
      setMsg({ text: how === 'same' ? `${version}은 이미 들어 있습니다` : `${version}을 넣었습니다. 휴대폰과 태블릿의 앱에서 설정 → 일반 → ‘새 버전 확인’을 누르면 설치할 수 있습니다` });
    } catch (e) {
      setMsg({ bad: true, text: e instanceof NotApk ? e.message : tell(e, '설치 파일 올리기', '인터넷에 연결되어 있지 않습니다') });
    } finally {
      setBusy('');
    }
  };
  return (
    <div className={`apk-drop${over ? ' over' : ''}`} role="group" aria-label="설치 파일 넣기"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); void take(e.dataTransfer.files[0]); }}>
      <b>휴대폰과 태블릿의 설치 파일</b>
      <p className="dim">대화에서 받은 APK 파일을 여기에 끌어다 놓으면 드롭박스의 Journal / app 폴더에 알맞은 이름으로 넣습니다.</p>
      {there !== undefined && <p className="dim">{there ? `지금 들어 있는 것: ${there.version} (${fileSize(there.size)})` : '지금은 설치 파일이 들어 있지 않습니다'}</p>}
      <button type="button" className="btn" disabled={!!busy} onClick={() => void pickFiles('.apk').then((l) => take(l[0]))}>{busy || '파일 고르기'}</button>
      {msg && <p className={msg.bad ? 'error' : 'dim'} role={msg.bad ? 'alert' : 'status'}>{msg.text}</p>}
    </div>
  );
}

export function VersionPart() {
  const linked = useStore((s) => !!s.auth);
  const [u, setU] = useState<Update | null>(null);
  const [msg, setMsg] = useState('');
  const look = async () => {
    setMsg('찾는 중…');
    try {
      const x = await findUpdate();
      setU(x);
      setMsg(x ? '' : noFile(await published()));
    } catch (e) {
      setMsg(why(e));
    }
  };
  return (
    <section>
      <h3>버전</h3>
      <p>Journal {VERSION}</p>
      {!isNative ? <><p className="dim">웹에서는 새 버전이 나오면 저절로 바뀝니다. 화면을 한 번 새로 고치면 됩니다.</p>{linked && <PutApk />}</> : (
        <>
          <p className="dim">드롭박스의 Journal / app 폴더에 새 설치 파일이 들어오면 알리고, 여기서 바로 설치합니다.</p>
          <div className="field-row">
            {u ? <Install u={u} /> : <button type="button" className="btn ghost" disabled={!linked} onClick={() => void look()}>새 버전 확인</button>}
          </div>
          {msg && <p className="dim" role="status">{msg}</p>}
        </>
      )}
    </section>
  );
}
