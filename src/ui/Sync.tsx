import { CloudOff, RefreshCw, TriangleAlert } from 'lucide-react';
import { APP_KEY, canLogin, login } from '../core/login';
import { syncNow, useStore } from '../core/store';

const hm = (t: number) => new Date(t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });

/** 손을 써야 하는 문제가 있는지. 인터넷이 잠시 끊긴 것은 저절로 풀리므로 세지 않는다. */
export const useSyncTrouble = () => useStore((s) => s.sync.status === 'error' || s.sync.status === 'lost' || s.sync.status === 'locked' || (s.bad.length > 0 && s.sync.status === 'idle'));

/** 아직 드롭박스를 연결하지 않았을 때만 위에 보이는 단추 */
export function LoginButton({ term, openSettings }: { term: boolean; openSettings: () => void }) {
  const off = useStore((s) => s.sync.status === 'off');
  if (!off) return null;
  // 앱 키가 프로그램에 들어 있으면 설정을 거치지 않고 바로 로그인한다
  const direct = canLogin && !!APP_KEY;
  const link = direct ? 'Dropbox로 로그인' : '드롭박스 연결';
  const open = () => (direct ? void login(APP_KEY, true) : openSettings());
  if (term) return <button type="button" className="icon link-sync" data-t={link} onClick={open} aria-label={link} title={link} />;
  return <button type="button" className="btn ghost link-sync" onClick={open} aria-label={link} title={link}><CloudOff size={17} /> <span className="wide">{link}</span></button>;
}

/** 왼쪽 메뉴의 Deleted 아래에 놓이는 동기화 */
export function SyncItem({ openSettings }: { openSettings: (part?: 'sync' | 'safe') => void }) {
  const { status, at, message } = useStore((s) => s.sync);
  /** 이 파일들만 건너뛰고 나머지는 동기화했다 */
  const skipped = useStore((s) => s.bad.length);
  if (status === 'off') return null;
  const some = skipped > 0 && status === 'idle';
  const bad = status === 'error' || status === 'lost' || status === 'locked' || some;
  const now = { busy: '동기화 중', offline: '오프라인', lost: '연결 끊김', locked: '열어 주세요', wait: '기다리는 중', error: '실패', idle: at ? hm(at) : '' }[status];
  const label = {
    busy: '동기화하는 중', offline: '인터넷에 연결되면 동기화합니다', lost: '다시 로그인해 주세요', locked: '이 기기를 열어 주면 이어서 동기화합니다', wait: '다른 기기에서 하고 있는 암호화 작업이 끝나면 동기화합니다', error: `동기화하지 못했습니다: ${message}`, idle: some ? `파일 ${skipped}개를 동기화하지 못했습니다. 눌러서 확인해 주세요` : `동기화됨${at ? ` · ${hm(at)}` : ''}`
  }[status];
  return (
    <div className="side-item" data-depth={0}>
      <button type="button" className={`side-link sync ${status}${bad ? ' bad' : ''}`} onClick={() => (status === 'lost' || status === 'locked' || some ? openSettings(status === 'locked' ? 'safe' : 'sync') : void syncNow())} aria-label={label} title={label}>
        {bad ? <TriangleAlert size={19} /> : status === 'offline' ? <CloudOff size={19} /> : <RefreshCw size={19} />}
        <span className="grow">Sync{bad && <small className="sync-why">{some ? `건너뛴 파일 ${skipped}개` : label}</small>}</span>
        <span className="count">{now}</span>
      </button>
    </div>
  );
}
