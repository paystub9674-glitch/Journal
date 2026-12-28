/* 설정: 드롭박스, 이 기기의 이름, 문제 있는 파일, Claude에게 보이는 글 */
import { Check } from 'lucide-react';
import { useState, useEffect } from 'react';
import { isNative } from '../../core/native';
import { nameOf } from '../../core/calendar';
import { deviceName } from '../../core/log';
import { useStore, syncNow, setDeviceName, toast, setSettings, disconnect, connect } from '../../core/store';
import { DropboxLogin } from '../DropboxLogin';
import { QrLogin, canQr } from '../QrLogin';
import { hourOf, RoomQr } from '../Room';
import { askLogout } from '../SignIn';

/** 읽거나 올리지 못해 건너뛴 파일. 나머지는 계속 동기화한다. */
export function BadPart() {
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
export function DevicePart() {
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

/** Claude 앱에서 메모를 읽게 하는 준비 */
export function ClaudePart() {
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

export function DropboxPart() {
  const auth = useStore((s) => s.auth);
  const sync = useStore((s) => s.sync);
  const { on, lite, room } = useStore((s) => s.safe);
  const [qr, setQr] = useState(false);
  const lost = sync.status === 'lost';
  const out = <button type="button" className="btn ghost" onClick={() => void askLogout()}>{room ? '로그아웃' : '이 기기에서 로그아웃'}</button>;

  if (room)
    return (
      <section>
        <h3>고른 폴더만 연 화면</h3>
        {lost ? <p className="warn">연결이 끝났습니다. QR을 다시 찍으면 이어서 씁니다. 여기서 쓴 글은 창을 닫기 전까지 그대로 있습니다.</p>
          : <p><Check size={16} className="inline-ok" /> 연결됨{sync.at && <span className="dim"> · 마지막 동기화 {new Date(sync.at).toLocaleString('ko-KR')}</span>}</p>}
        <p>휴대폰에서 고른 폴더의 메모만 열었습니다. 메모를 이 브라우저에 저장하지 않으며, <b>{hourOf(room.until)}</b>까지 쓸 수 있습니다. 창을 닫거나 새로고침하면 바로 로그아웃됩니다.</p>
        {sync.status === 'error' && <p className="error">{sync.message}</p>}
        <div className="field-row wrap">
          {!lost && <button type="button" className="btn" disabled={sync.status === 'busy'} onClick={() => void syncNow()}>{sync.status === 'busy' ? '동기화하는 중…' : '지금 동기화'}</button>}
          <button type="button" className={lost ? 'btn' : 'btn ghost'} onClick={() => setQr(true)}>QR 다시 찍기</button>
          {out}
        </div>
        {qr && <RoomQr close={() => setQr(false)} />}
      </section>
    );

  if (auth && !lost)
    return (
      <section>
        <h3>드롭박스 동기화</h3>
        <p>
          <Check size={16} className="inline-ok" /> 연결됨
          {sync.at && <span className="dim"> · 마지막 동기화 {new Date(sync.at).toLocaleString('ko-KR')}</span>}
        </p>
        {lite && <p className="dim">암호화한 메모만 연결했습니다. 로그아웃하면 이 기기에 받아 둔 것을 모두 지웁니다.</p>}
        {!isNative && <p className="dim">글은 모두 이 브라우저에 두고, 30일 동안 열지 않은 사진과 파일은 이 브라우저에서만 비웁니다. 드롭박스에는 그대로 있어 다시 열면 받아 옵니다.</p>}
        {sync.status === 'error' && <p className="error">{sync.message}</p>}
        <div className="field-row wrap">
          <button type="button" className="btn" disabled={sync.status === 'busy'} onClick={() => void syncNow()}>{sync.status === 'busy' ? '동기화하는 중…' : '지금 동기화'}</button>
          {on ? out : <button type="button" className="btn ghost" onClick={() => window.confirm('이 기기의 연결을 끊고 드롭박스 접근 권한을 없앨까요? 이 기기와 드롭박스에 있는 메모는 그대로 남습니다.') && void disconnect()}>연결 끊기</button>}
        </div>
      </section>
    );

  // 다른 기기에서 로그아웃시킨 것이다. 드롭박스 전체에 연결하지 않게 QR로만 다시 연다
  if (lite)
    return (
      <section>
        <h3>드롭박스 동기화</h3>
        <p className="warn">이 기기는 로그아웃되었습니다. 휴대폰으로 QR을 다시 찍으면 이어서 동기화합니다.</p>
        <QrLogin done={() => toast('다시 로그인했습니다')} />
        <div className="field-row">{out}</div>
      </section>
    );

  return (
    <section>
      <h3>드롭박스 동기화</h3>
      {lost && <p className="warn">연결이 만료되었습니다. 다시 연결하면 이어서 동기화합니다.</p>}
      {!auth && canQr && <><h4>휴대폰으로 QR 찍기</h4><QrLogin done={() => toast('로그인했습니다')} /><h4>드롭박스에 로그인하기</h4></>}
      <DropboxLogin fresh={!auth} done={async (a) => { await connect(a, !auth); toast('드롭박스에 연결했습니다'); }} />
    </section>
  );
}
