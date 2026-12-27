import { Check, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { useStore } from '../core/store';
import { isNative } from '../core/native';
import { GOOGLE_ID } from '../google/app';
import { anew, begin, cancelLogin, chosen, enter, leave, pause, resume, useGoogle, type Run } from '../google/backup';
import { canGoogle } from '../google/login';
import { size } from './BackupPart';
import { VaultForm } from './VaultForm';

const n = (x: number) => x.toLocaleString('ko-KR');
const Link = ({ url, children }: { url: string; children: React.ReactNode }) => <a className="btn ghost" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} /> {children}</a>;
const Names = ({ title, list }: { title: string; list: string[] }) =>
  list.length > 0 && (
    <details>
      <summary className="warn">{title} {n(list.length)}개</summary>
      <ul>{list.slice(0, 300).map((m, i) => <li key={i}>{m}</li>)}</ul>
    </details>
  );

/** 모든 메모를 내 구글 드라이브에 구글 문서로 옮겨 둔다 */
export function GooglePart() {
  const j = useGoogle();
  const last = useStore((s) => s.settings.googleAt);
  return (
    <section>
      <h3>구글 드라이브로 백업</h3>
      <p>모든 메모를 내 구글 드라이브의 ‘Journal 백업’ 폴더에 구글 문서로 옮겨 둡니다. 폴더 구조, 작성일과 수정일, 서식, 표, 사진을 그대로 옮기고 첨부 파일의 원본은 옆의 ‘첨부’ 폴더에 넣습니다. 옮긴 뒤에는 어느 쪽을 고치거나 지워도 다른 쪽이 바뀌지 않습니다.</p>
      {last && <p className="dim">이 기기에서 마지막으로 옮긴 때: {new Date(last).toLocaleString('ko-KR')}</p>}
      {!GOOGLE_ID ? <p className="warn">구글 쪽 준비가 아직 끝나지 않았습니다. 구글 클라우드에서 만든 클라이언트 ID를 프로그램에 넣으면 쓸 수 있습니다.</p>
        : !canGoogle ? <p className="warn">파일로 연 PC판에서는 구글에 로그인할 수 없습니다. Journal의 웹 주소나 휴대폰 앱에서 해 주세요.</p>
        : j.step === 'off' || j.step === 'login' || j.step === 'look' ? (
          <>
            {j.why && <p className="error" role="alert">{j.why}</p>}
            {j.step === 'login' ? (
              <>
                <p role="status">{isNative ? '구글 계정을 확인하는 중…' : '새로 열린 구글 창에서 로그인하고 허용을 눌러 주세요.'}</p>
                {!isNative && <div className="field-row"><button type="button" className="btn ghost" onClick={cancelLogin}>그만두기</button></div>}
              </>
            ) : j.step === 'look' ? <p role="status">지난 백업을 찾는 중…</p> : (
              <>
                <p className="dim">Journal은 자기가 만든 폴더와 문서만 볼 수 있고, 드라이브의 다른 파일은 볼 수 없습니다.</p>
                <div className="field-row"><button type="button" className="btn" onClick={() => void enter()}>구글로 로그인</button></div>
              </>
            )}
          </>
        ) : j.step === 'ready' ? <Choose /> : j.step === 'done' ? <Done /> : <Going />}
    </section>
  );
}

function Choose() {
  const j = useGoogle();
  const notes = useStore((s) => s.notes);
  const open = useStore((s) => s.unlocked);
  const [trash, setTrash] = useState(false);
  const [skip, setSkip] = useState(false);
  const [all, setAll] = useState(false);
  const o = { trash, locked: !skip };
  const list = chosen(notes, o);
  const locked = list.filter((x) => x.locked).length;
  const lockedAll = notes.filter((x) => x.locked && !x.trashed).length;
  const last: Run | undefined = j.runs[0];
  const more = last ? list.filter((x) => !last.have.has(x.id)) : list;
  // 첨부는 문서 안에 한 번, 원본으로 한 번 들어간다
  const bytes = (last && !all ? more : list).reduce((s, x) => s + x.attachments.reduce((k, a) => k + a.size, 0), 0);
  const tight = j.free !== null && bytes * 1.3 > j.free;
  const shut = locked > 0 && !open;
  const go = (run: Run | null) => void begin(run, o);
  return (
    <>
      <p>{j.who && <><b>{j.who}</b> · </>}{j.free === null ? '저장 공간의 끝이 없습니다' : `남은 공간 ${size(j.free)}`}</p>
      {last && <p>마지막 백업 <b>{last.name}</b>에 메모 {n(last.have.size)}개가 있습니다.{more.length ? ` 거기에 없는 메모가 ${n(more.length)}개 있습니다.` : ' 새로 쓴 메모가 없습니다.'}</p>}
      <label className="check-row"><input type="checkbox" checked={trash} onChange={(e) => setTrash(e.target.checked)} /><span className="grow">Deleted에 있는 메모도 옮기기</span></label>
      {lockedAll > 0 && (
        <>
          <label className="check-row"><input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} /><span className="grow">잠겨진 메모 {n(lockedAll)}개는 빼기</span></label>
          {!skip && <p className="warn">구글 문서에는 잠금이 없습니다. 잠겨진 메모도 구글 계정에 들어갈 수 있는 사람은 읽을 수 있습니다.</p>}
        </>
      )}
      {last && more.length > 0 && <label className="check-row"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /><span className="grow">날짜 이름의 새 폴더에 {n(list.length)}개를 전부 다시 옮기기</span></label>}
      {tight && <p className="warn">첨부가 약 {size(bytes)}입니다. 구글 드라이브의 남은 공간이 모자랄 수 있습니다.</p>}
      {j.why && <p className="error" role="alert">{j.why}</p>}
      {shut ? <><p>잠겨진 메모 {n(locked)}개를 함께 옮기려면 먼저 잠금을 풀어 주세요.</p><VaultForm quiet /></> : (
        <div className="field-row wrap">
          {last && !all && more.length > 0 ? <button type="button" className="btn" onClick={() => go(last)}>새 메모 {n(more.length)}개만 더하기</button>
            : <button type="button" className={last && !more.length ? 'btn ghost' : 'btn'} disabled={!list.length} onClick={() => go(null)}>{last ? '새 폴더에 전부 옮기기' : `메모 ${n(list.length)}개 옮기기`}</button>}
          <button type="button" className="btn ghost" onClick={() => void enter(true)}>다른 계정</button>
          <button type="button" className="btn ghost" onClick={leave}>취소</button>
        </div>
      )}
    </>
  );
}

function Going() {
  const j = useGoogle();
  const held = j.step === 'held';
  const [asked, setAsked] = useState(false);
  return (
    <>
      <div className="progress" role="status">
        <progress max={j.total || 1} value={j.total ? j.done : undefined} />
        <span className="dim">{j.total ? `메모 ${n(j.done)} / ${n(j.total)}${j.files ? ` · 첨부 ${n(j.files)}개` : ''}` : '준비하는 중…'}</span>
      </div>
      {held ? (
        <>
          {j.why ? <p className="error" role="alert">{j.why}</p> : <p>멈췄습니다. 옮긴 것은 드라이브에 그대로 있습니다.</p>}
          <div className="field-row wrap">
            {j.again ? <button type="button" className="btn" onClick={() => void enter()}>구글로 다시 로그인</button> : <button type="button" className="btn" onClick={() => { setAsked(false); void resume(); }}>이어서 하기</button>}
            {j.url && <Link url={j.url}>드라이브에서 보기</Link>}
            <button type="button" className="btn ghost" onClick={leave}>여기까지만 하기</button>
          </div>
        </>
      ) : (
        <>
          <p className="dim">끝날 때까지 Journal을 열어 두세요. 이 창은 닫아도 되고, 옮기는 동안 메모를 써도 됩니다.</p>
          <div className="field-row"><button type="button" className="btn ghost" disabled={asked} onClick={() => { setAsked(true); pause(); }}>{asked ? '올리던 것을 마치는 중…' : '멈추기'}</button></div>
        </>
      )}
    </>
  );
}

function Done() {
  const j = useGoogle();
  const made = j.total - j.failed.length;
  return (
    <div className="result">
      <p><Check size={16} className="inline-ok" /> 메모 {n(made)}개와 첨부 {n(j.files)}개를 ‘{j.name}’에 옮겼습니다.</p>
      {j.counted === made ? <p className="dim">드라이브를 다시 열어 문서 {n(made)}개가 모두 있는 것을 확인했습니다.</p>
        : j.counted !== null && <p className="warn">드라이브에서 문서 {n(j.counted)}개만 보입니다. 조금 뒤에 ‘더 옮기기’를 눌러 빠진 것이 있는지 보아 주세요.</p>}
      <Names title="옮기지 못한 메모" list={j.failed.map((f) => `${f.name}: ${f.why}`)} />
      <Names title="받지 못해 빠진 첨부" list={j.missing} />
      <Names title="구글 문서로 바뀌지 않아 Word 파일로 둔 메모" list={j.plain} />
      <div className="field-row wrap">
        <Link url={j.url}>드라이브에서 보기</Link>
        <button type="button" className="btn ghost" onClick={anew}>더 옮기기</button>
        <button type="button" className="btn ghost" onClick={leave}>닫기</button>
      </div>
    </div>
  );
}
