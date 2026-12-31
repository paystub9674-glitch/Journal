/* 읽거나 올리지 못해 건너뛴 파일. 나머지는 계속 동기화한다. */
import { nameOf } from '../core/calendar';
import { syncNow, useStore } from '../core/store';

export function BadList() {
  const bad = useStore((s) => s.bad);
  const notes = useStore((s) => s.shown);
  const busy = useStore((s) => s.sync.status === 'busy');
  if (!bad.length) return null;
  const nameIt = (path: string) => { const id = /\/notes\/([^/]+)\.json$/.exec(path)?.[1]; const x = id && notes.find((y) => y.id === id); return x ? `메모 ‘${nameOf(x)}’` : id ? '읽을 수 없는 메모 파일' : path.replace(/^\/journal\//, ''); };
  return (
    <div className="bad-list">
      <h3>건너뛴 파일 {bad.length}개</h3>
      <p className="warn">아래 파일만 동기화하지 못했고 나머지는 모두 동기화했습니다. 동기화할 때마다 다시 해 보고, 되면 이 목록에서 사라집니다.</p>
      <ul className="bads">{bad.map((b) => <li key={b.path}><b>{nameIt(b.path)}</b><small className="dim">{b.path}</small><span>{b.why}</span></li>)}</ul>
      <p className="dim">파일이 깨졌으면 드롭박스 웹사이트에서 그 파일의 <b>버전 기록</b>을 열어 이전 것으로 되돌릴 수 있습니다.</p>
      <div className="field-row"><button type="button" className="btn ghost" disabled={busy} onClick={() => void syncNow()}>다시 해 보기</button></div>
    </div>
  );
}
