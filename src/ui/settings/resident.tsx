/* 설정: 24시간 켜 둔 안드로이드 기기를 상주 기기로 정하고, 백업과 이상 감시를 맡긴다 */
import { Check } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { tell } from '../../core/errors';
import { deviceId } from '../../core/hand';
import { isNative, Native, Resident, type NativeStatus, type ResidentState, type Thaws } from '../../core/native';
import { CYCLES, cycleName, editOwn, KEEP, OFTEN, readOwn, SILENT, type Beacon, type Own } from '../../core/resident';
import { forgetResident, residentNow, setResident, toast, useStore } from '../../core/store';
import { size } from '../BackupPart';
import { ensureNotifications } from '../notify';

const when = (t: number) => new Date(t).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
const POLL = 2000;

const Line = ({ ok, good, bad, fix }: { ok: boolean; good: string; bad: string; fix?: () => void }) => (
  <div className="check-row">
    <span className="grow">{ok ? <><Check size={16} className="inline-ok" /> {good}</> : bad}</span>
    {!ok && fix && <button type="button" className="btn ghost" onClick={fix}>켜기</button>}
  </div>
);

export function ResidentPart() {
  const auth = useStore((s) => !!s.auth);
  const [st, setSt] = useState<ResidentState | null>(null);
  const [own, setOwn] = useState<Own | null>(null);
  const [there, setThere] = useState<Beacon | null | undefined>();
  const [me, setMe] = useState('');
  const [msg, setMsg] = useState('');

  const look = useCallback(async () => {
    if (!isNative) return;
    const [s, o] = await Promise.all([Resident.state(), readOwn()]);
    setSt(s);
    setOwn(o);
  }, []);
  const seek = useCallback(() => residentNow().then(setThere, () => setThere(undefined)), []);
  useEffect(() => {
    void deviceId().then(setMe);
    void look();
    // 백업과 감시는 화면 없는 페이지가 하므로 결과를 때마다 다시 읽는다
    const t = setInterval(() => document.visibilityState === 'visible' && void look(), POLL);
    return () => clearInterval(t);
  }, [look]);
  useEffect(() => { if (auth) void seek(); }, [auth, seek]);

  const other = there && there.device !== me ? there : null;
  const turn = async (on: boolean) => {
    if (on && other && Date.now() - other.at < SILENT && !window.confirm(`지금은 ${other.name}이(가) 상주 기기입니다. 이 기기로 바꿀까요? 바꾸면 그 기기는 스스로 그만둡니다.`)) return;
    if (!on && !window.confirm('이 기기가 상주 기기로 일하는 것을 그만둘까요? 만들어 둔 백업 파일은 그대로 남습니다.')) return;
    setMsg('');
    try {
      // 일하는 동안 떠 있는 알림이 있어야 기기가 이 앱을 멈추지 않는다
      if (on) await ensureNotifications();
      await setResident(on);
      await Promise.all([look(), seek()]);
      toast(on ? '이 기기를 상주 기기로 정했습니다' : '상주 기기를 그만두었습니다');
    } catch (e) {
      setMsg(tell(e, '상주 기기 켜고 끄기'));
    }
  };
  return (
    <>
      <section>
        <h3>상주 기기</h3>
        <p>24시간 켜 둔 안드로이드 기기 한 대를 정해 두면, Journal을 닫아 두어도 <b>Wi-Fi에 연결된 동안</b> 동기화, 암호화 백업, 웹 썸네일 받기, 이상 감시를 맡습니다.</p>
        {isNative && (
          <label className="check-row">
            <input type="checkbox" checked={!!st?.on} disabled={!st || (!auth && !st.on)} onChange={(e) => void turn(e.target.checked)} />
            <span className="grow">이 기기를 상주 기기로</span>
          </label>
        )}
        {isNative && !auth && <p className="warn">먼저 ‘동기화’에서 드롭박스에 연결해 주세요.</p>}
        {msg && <p className="error">{msg}</p>}
        {own?.other && !st?.on && <p className="dim">{own.other}을(를) 상주 기기로 정해 이 기기는 그만두었습니다.</p>}
        {st?.on && <Ready st={st} />}
        {!st?.on && auth && there === null && <p className="dim">{isNative ? '아직 정한 상주 기기가 없습니다.' : '아직 정한 상주 기기가 없습니다. 상주 기기로 쓸 안드로이드 기기에서 Journal 앱을 열고 이 화면에서 켜 주세요.'}</p>}
        {!st?.on && other && <There b={other} drop={async () => { await forgetResident(); await seek(); }} />}
      </section>
      {st?.on && own && <Backup st={st} own={own} again={look} />}
      {st?.on && own && <Watch st={st} own={own} />}
    </>
  );
}

const thawed = (t: Thaws) => `화면 뒤에서 멈춰 스스로 다시 시작함: 지난 하루 ${t.count}번, 마지막 ${when(t.last)}`;

/** 멈추지 않고 일할 수 있는지 */
function Ready({ st }: { st: ResidentState }) {
  const [n, setN] = useState<NativeStatus | null>(null);
  useEffect(() => {
    const f = () => void Native.status().then(setN);
    f();
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  if (!n) return null;
  return (
    <>
      <Line ok={st.live} good="일하고 있음" bad="멈춰 있습니다. 이 스위치를 껐다가 다시 켜 주세요" />
      <Line ok={st.wifi} good="Wi-Fi 연결됨" bad="Wi-Fi에 연결되어 있지 않아 쉬고 있습니다" />
      {st.saver && <Line ok={false} good="" bad="절전 모드라 쉬고 있습니다. 상주 기기로 쓰는 동안에는 절전 모드를 꺼 두세요" />}
      <Line ok={st.plugged} good="충전기 연결됨" bad="충전기를 연결해 두세요. 배터리만으로는 5분에 한 번 일합니다" />
      <Line ok={n.batteryFree} good="배터리 제한 없음" bad="배터리 절약 때문에 멈출 수 있습니다" fix={() => void Native.askBattery()} />
      {!!st.thaws?.count && <Line ok={st.thaws.count <= OFTEN} good={thawed(st.thaws)} bad={`${thawed(st.thaws)}. 기기의 설정 앱 위쪽의 돋보기에서 ‘절전 예외 앱’을 찾아 Journal을 넣어 주세요`} />}
      <Line ok={n.notifications} good="알림 표시 허용됨" bad="알림 표시가 꺼져 있습니다" fix={() => void Native.askNotifications().then(setN)} />
    </>
  );
}

function Backup({ st, own, again }: { st: ResidentState; own: Own; again: () => Promise<void> }) {
  const safe = useStore((s) => s.safe.on && !s.safe.need);
  const { folder } = st;
  /** '지금 백업'을 누른 때 */
  const [asked, setAsked] = useState(0);
  const [msg, setMsg] = useState('');
  const doing = asked > 0 && (own.tried ?? 0) < asked;
  const pick = async () => {
    setMsg('');
    try {
      if (!(await Resident.pick()).ok) return;
      await editOwn((o) => ({ ...o, fails: undefined, why: undefined }));
      // 처음 고른 폴더에는 바로 백업해 본다. 정말 저장되는지 그 자리에서 알 수 있다
      if (safe && st.wifi) void start();
      await again();
    } catch (e) {
      setMsg(tell(e, '백업할 폴더 고르기'));
    }
  };
  const start = async () => {
    setMsg('');
    const at = Date.now();
    if ((await Resident.now({ what: 'backup' })).ok) setAsked(at);
    else setMsg('상주 기기가 멈춰 있습니다. 위의 스위치를 껐다가 다시 켜 주세요');
  };
  return (
    <section>
      <h3>암호화 백업</h3>
      <p>메모, 첨부, 필기, 이전 버전, 업무위키 문서를 모두 담아 잠근 파일 하나로 저장합니다. 최근 {KEEP}개를 두고, 새 백업을 다시 읽어 확인한 다음에 오래된 것을 지웁니다.</p>
      {!safe ? <p className="warn">백업은 복구 열쇠로 잠급니다. 먼저 ‘잠금과 암호화’에서 드롭박스 암호화를 켜 주세요.</p> : (
        <>
          <div className="check-row">
            <span className="grow"><b>저장할 곳</b> <span className="dim">{folder.path ? `${folder.card ? 'SD카드' : '기기 안'} · ${folder.path}` : '고르지 않음'}</span></span>
            <button type="button" className="btn ghost" onClick={() => void pick()}>폴더 고르기</button>
          </div>
          {folder.path && !folder.ok && <p className="error">폴더를 열 수 없습니다. SD카드가 끼워져 있는지 확인하거나 폴더를 다시 골라 주세요.</p>}
          {!folder.path && <p className="dim">SD카드에 두려면 고르기 화면의 왼쪽 메뉴에서 SD카드를 누르고, ‘새 폴더 만들기’로 폴더를 만들어 그 폴더를 고릅니다. SD카드의 맨 위는 고를 수 없는 기기가 많습니다.</p>}
          <div className="check-row">
            <span className="grow">백업 주기</span>
            <select value={own.days} aria-label="백업 주기" onChange={(e) => void editOwn((o) => ({ ...o, days: Number(e.target.value) })).then(again)}>
              {(CYCLES.some(([d]) => d === own.days) ? CYCLES : [...CYCLES, [own.days, cycleName(own.days)] as [number, string]]).map(([d, t]) => <option key={d} value={d}>{t}</option>)}
            </select>
          </div>
          <div className="check-row">
            <span className="grow">{doing ? '백업하고 있습니다. 이 화면을 닫아도 계속합니다' : own.backup ? <>마지막 백업 {when(own.backup.at)} <span className="dim">{size(own.backup.size)}{own.backup.missing > 0 && ` · 받지 못한 파일 ${own.backup.missing}개`}</span></> : '아직 백업하지 않았습니다'}</span>
            <button type="button" className="btn ghost" disabled={!folder.ok || !st.wifi || doing} onClick={() => void start()}>지금 백업</button>
          </div>
          {!!own.fails && !doing && <p className="error">마지막 백업에 실패했습니다. {own.why}</p>}
          {msg && <p className="error">{msg}</p>}
          {folder.files.length > 0 && (
            <details>
              <summary>저장해 둔 백업 {folder.files.length}개</summary>
              <ul className="bads">{folder.files.map((f) => <li key={f.name}><b>{f.name}</b><small className="dim">{size(f.size)}</small></li>)}</ul>
            </details>
          )}
          <p className="dim">되살릴 때는 이 파일을 기기나 PC로 옮긴 다음 ‘백업과 가져오기’에서 고르고, 종이에 적어 둔 복구 열쇠를 넣습니다.</p>
        </>
      )}
    </section>
  );
}

function Watch({ st, own }: { st: ResidentState; own: Own }) {
  const [asked, setAsked] = useState(0);
  const doing = asked > 0 && (own.watched ?? 0) < asked;
  const start = async () => {
    const at = Date.now();
    if ((await Resident.now({ what: 'watch' })).ok) setAsked(at);
  };
  return (
    <section>
      <h3>이상 감시</h3>
      <p>한 시간에 한 번, 백업과 동기화가 멈추지 않았는지, 읽지 못하는 파일이나 드롭박스에서 없어진 첨부가 없는지, 메모가 한꺼번에 지워지지 않았는지 살핍니다. 문제가 있으면 Inbox 맨 위에 메모로 적습니다.</p>
      <div className="check-row">
        <span className="grow">{doing ? '살피고 있습니다' : own.watched ? `마지막으로 살핀 때 ${when(own.watched)}` : '아직 살피지 않았습니다'}</span>
        <button type="button" className="btn ghost" disabled={!st.live || !st.wifi || doing} onClick={() => void start()}>지금 살피기</button>
      </div>
    </section>
  );
}

/** 다른 기기가 상주 기기일 때 */
function There({ b, drop }: { b: Beacon; drop: () => Promise<void> }) {
  const [msg, setMsg] = useState('');
  const quiet = Date.now() - b.at > SILENT;
  const out = () => window.confirm(`${b.name}을(를) 상주 기기에서 뺄까요? 그 기기가 아직 켜져 있으면 다시 나타납니다.`) && void drop().catch((e) => setMsg(tell(e, '상주 기기 빼기')));
  return (
    <>
      <div className="check-row">
        <span className="grow"><b>{b.name}</b> <span className={quiet ? 'warn' : 'dim'}>{quiet ? `${when(b.at)} 뒤로 소식이 없습니다` : `마지막 소식 ${when(b.at)}`}</span></span>
        {quiet && <button type="button" className="btn ghost" onClick={out}>빼기</button>}
      </div>
      <p className="dim">백업 {b.days ? cycleName(b.days) : '하지 않음'}{b.backup ? ` · 마지막 백업 ${when(b.backup.at)}, ${size(b.backup.size)}, ${b.backup.card ? 'SD카드' : '기기 안'}` : ' · 아직 백업하지 않음'}{b.fails ? ` · 백업 ${b.fails}번 실패` : ''}</p>
      {msg && <p className="error">{msg}</p>}
    </>
  );
}
