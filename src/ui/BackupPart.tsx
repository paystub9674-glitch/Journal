import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Made, Opened, Progress, Restored } from '../core/backup';
import { lastBackup } from '../core/model';
import { applyBackup, backedUp, saveBackup, toast, useStore } from '../core/store';
import { pickFiles } from './files';
import { useBackupLate } from './useBackupLate';
import { VaultForm } from './VaultForm';

const n = (x: number) => x.toLocaleString('ko-KR');
export const size = (b: number) => (b < 1e6 ? `${n(Math.max(1, Math.round(b / 1000)))} KB` : b < 1e9 ? `${n(Math.round(b / 1e6))} MB` : `${(b / 1e9).toFixed(1)} GB`);
const load = () => import('../core/backup');

const Bar = ({ p }: { p: Progress | null }) => (
  <div className="progress" role="status">
    <progress max={p?.total || 1} value={p ? p.done : undefined} />
    <span className="dim">{p ? `${p.what} ${n(p.done)} / ${n(p.total)}` : '준비하는 중…'}</span>
  </div>
);

/** 모든 메모를 암호를 건 zip 하나로 저장하고, 그 파일에서 되살린다 */
export function BackupPart() {
  const last = useStore((s) => lastBackup(s.meta));
  const late = useBackupLate();
  const [mode, setMode] = useState<'make' | 'back' | null>(null);
  return (
    <section>
      <h3>백업</h3>
      <p>메모, 첨부, 필기, 이전 버전, 업무위키 문서를 암호(AES-256)를 건 zip 파일 하나에 담습니다. 드롭박스 밖의 외장 디스크나 USB에 두면 드롭박스 계정에 문제가 생겨도 되살릴 수 있습니다.</p>
      <p className={late ? 'warn' : 'dim'}>{last ? `모든 기기에서 마지막으로 백업한 때: ${new Date(last).toLocaleString('ko-KR')}` : '아직 어느 기기에서도 백업하지 않았습니다.'}</p>
      <p className="dim">한 달이 넘으면 메뉴 단추에 빨간 점이 뜨고 메뉴 맨 위에 백업이 나옵니다. 한 기기에서 백업하면 모든 기기에서 사라집니다.</p>
      {mode === 'make' ? <Make close={() => setMode(null)} /> : mode === 'back' ? <Back close={() => setMode(null)} /> : (
        <div className="field-row">
          <button type="button" className="btn" onClick={() => setMode('make')}>백업 만들기</button>
          <button type="button" className="btn ghost" onClick={() => setMode('back')}>백업에서 되살리기</button>
        </div>
      )}
    </section>
  );
}

function Make({ close }: { close: () => void }) {
  const auth = useStore((s) => !!s.auth);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [made, setMade] = useState(false);
  const [noted, setNoted] = useState(false);
  const [history, setHistory] = useState(true);
  const [msg, setMsg] = useState('');
  const [p, setP] = useState<Progress | null>(null);
  const [job, setJob] = useState<AbortController | null>(null);
  const [done, setDone] = useState<(Made & { size: number; checked: boolean }) | null>(null);
  const live = useRef<AbortController | null>(null);
  // 저장할 자리를 묻는 창은 누른 바로 그때만 뜰 수 있으므로 미리 받아 둔다
  useEffect(() => {
    void load();
    void import('./saveStream');
    return () => live.current?.abort();
  }, []);

  const start = async () => {
    const { MIN_PASSWORD, plainPassword, backupName } = await load();
    if (!plainPassword(a)) return setMsg('압축 프로그램마다 한글 암호를 다르게 읽으므로 영문, 숫자, 기호로 정해 주세요');
    if (a.length < MIN_PASSWORD) return setMsg(`암호는 ${MIN_PASSWORD}자 이상으로 정해 주세요`);
    if (a !== b) return setMsg('두 번 적은 암호가 서로 다릅니다');
    if (!noted) return setMsg('암호를 적어 두었는지 확인하고 표시해 주세요');
    setMsg('');
    const c = new AbortController();
    try {
      const target = await (await import('./saveStream')).pickTarget(backupName(Date.now()));
      if (!target) return;
      live.current = c;
      setJob(c);
      setP(null);
      const r = await saveBackup({ password: a, sink: target.sink, history, on: setP, signal: c.signal });
      setP({ what: '확인', done: 0, total: 1 });
      const f = await target.finish();
      await backedUp();
      setDone({ ...r, ...f });
      setA('');
      setB('');
    } catch (e) {
      if (!c.signal.aborted) setMsg(e instanceof Error ? e.message : '백업하지 못했습니다');
    } finally {
      live.current = null;
      setJob(null);
    }
  };

  if (done)
    return (
      <div className="result">
        <p><Check size={16} className="inline-ok" /> 메모 {n(done.notes)}개, 첨부 {n(done.files)}개, 이전 버전 {n(done.versions)}개를 담았습니다. {size(done.size)}</p>
        {done.checked && <p className="dim">저장된 파일을 다시 읽어 쓴 것과 같은지 확인했습니다.</p>}
        {done.missing.length > 0 && (
          <details>
            <summary className="warn">받지 못해 빠진 것 {n(done.missing.length)}개</summary>
            <ul>{done.missing.slice(0, 100).map((m, i) => <li key={i}>{m}</li>)}</ul>
          </details>
        )}
        <div className="field-row"><button type="button" className="btn ghost" onClick={close}>닫기</button></div>
      </div>
    );
  if (job)
    return (
      <>
        <Bar p={p} />
        <p className="dim">끝날 때까지 Journal을 열어 두세요.</p>
        <div className="field-row"><button type="button" className="btn ghost" onClick={() => job.abort()}>그만두기</button></div>
      </>
    );
  return (
    <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void start(); }}>
      <p className="warn">암호를 잊으면 아무도 이 백업을 열 수 없습니다. 비밀번호 관리 앱이나 종이에 꼭 적어 두세요.</p>
      <input type={made ? 'text' : 'password'} value={a} onChange={(e) => { setA(e.target.value); setMade(false); }} placeholder="백업 암호 (12자 이상)" autoComplete="new-password" aria-label="백업 암호" spellCheck={false} />
      <input type={made ? 'text' : 'password'} value={b} onChange={(e) => setB(e.target.value)} placeholder="한 번 더" autoComplete="new-password" aria-label="백업 암호 한 번 더" spellCheck={false} />
      <div className="field-row">
        <button type="button" className="btn ghost" onClick={() => void load().then(({ makePassword }) => { const x = makePassword(); setA(x); setB(x); setMade(true); setNoted(false); setMsg(''); })}>암호 만들어 주기</button>
        {made && <button type="button" className="btn ghost" onClick={() => void navigator.clipboard.writeText(a).then(() => toast('암호를 복사했습니다'), () => toast('복사하지 못했습니다. 화면의 암호를 옮겨 적어 주세요'))}><Copy size={16} /> 복사</button>}
      </div>
      <label className="check-row"><input type="checkbox" checked={noted} onChange={(e) => setNoted(e.target.checked)} /><span className="grow">암호를 따로 적어 두었습니다</span></label>
      <label className="check-row"><input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} /><span className="grow">이전 버전도 담기</span></label>
      {auth && <p className="dim">이 기기에 없는 첨부와 이전 버전은 드롭박스에서 받아 담으므로 인터넷에 연결되어 있어야 합니다.</p>}
      {msg && <p className="error">{msg}</p>}
      <div className="field-row">
        <button type="submit" className="btn" disabled={!a || !b}>저장할 곳 고르기</button>
        <button type="button" className="btn ghost" onClick={close}>취소</button>
      </div>
      <details>
        <summary>Journal 없이 여는 방법</summary>
        <p className="dim">7-Zip이나 반디집으로 열고 암호를 넣으면 안에 zip 파일이 하나 더 있습니다. 그것을 풀면 메모는 글 파일로, 첨부는 원래 파일로 볼 수 있습니다. 윈도우 탐색기만으로는 AES-256 암호를 풀 수 없습니다.</p>
      </details>
    </form>
  );
}

function Back({ close }: { close: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Opened | null>(null);
  const [p, setP] = useState<Progress | null>(null);
  const [unlock, setUnlock] = useState(false);
  const [done, setDone] = useState<Restored | null>(null);
  useEffect(() => () => void open?.close().catch(() => {}), [open]);

  const read = async () => {
    setBusy(true);
    setMsg('');
    try {
      setOpen(await (await load()).openBackup(file!, pw));
      setPw('');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : '열지 못했습니다');
    } finally {
      setBusy(false);
    }
  };
  const run = async () => {
    setBusy(true);
    setMsg('');
    setP(null);
    try {
      setDone(await applyBackup(open!, setP));
    } catch (e) {
      if (e instanceof (await load()).NeedUnlock) setUnlock(true);
      setMsg(e instanceof Error ? e.message : '되살리지 못했습니다');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    const rows: [number, string][] = [
      [done.added, '없던 메모를 되살렸습니다'], [done.newer, '백업의 것이 더 새것이라 바꾸고, 있던 내용은 이전 버전에 두었습니다'],
      [done.older, '지금 것이 더 새것이라 그대로 두고, 백업의 내용은 이전 버전에 두었습니다'], [done.same, '이미 같은 내용입니다'], [done.skipped, '잠금 비밀번호가 다른 때 만든 메모라 건너뛰었습니다'], [done.broken, '백업 파일에서 깨져 있어 되살리지 못했습니다']
    ];
    return (
      <div className="result">
        <ul>{rows.filter(([k]) => k).map(([k, t]) => <li key={t}><b>{n(k)}개</b> {t}</li>)}</ul>
        <p className="dim">첨부 {n(done.files)}개, 이전 버전 {n(done.versions)}개를 함께 되살렸습니다. 업무위키 문서는 바꾸지 않았습니다.</p>
        <div className="field-row"><button type="button" className="btn ghost" onClick={close}>닫기</button></div>
      </div>
    );
  }
  if (open)
    return (
      <>
        <p>{new Date(open.info.at).toLocaleString('ko-KR')}에 만든 백업입니다. 메모 {n(open.info.notes)}개, 첨부 {n(Object.keys(open.info.files).length)}개, 이전 버전 {n(open.info.versions)}개가 들어 있습니다.</p>
        <p className="dim">지금 있는 메모는 지우지 않습니다. 없는 메모는 되살리고, 내용이 다르면 새것을 남기고 다른 쪽은 그 메모의 이전 버전에 둡니다.</p>
        {msg && <p className="error">{msg}</p>}
        {unlock && <VaultForm onDone={() => { setUnlock(false); void run(); }} />}
        {busy ? <Bar p={p} /> : (
          <div className="field-row">
            <button type="button" className="btn" onClick={() => void run()}>되살리기</button>
            <button type="button" className="btn ghost" onClick={close}>취소</button>
          </div>
        )}
      </>
    );
  return (
    <form className="vault-form" onSubmit={(e) => { e.preventDefault(); void read(); }}>
      <div className="field-row">
        <button type="button" className="btn ghost" onClick={() => void pickFiles('.zip,application/zip').then(([f]) => f && setFile(f))}>{file ? '다른 파일 고르기' : '백업 파일 고르기'}</button>
        {file && <span className="dim">{file.name}</span>}
      </div>
      {file && <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="백업 암호 또는 복구 열쇠" autoComplete="off" aria-label="백업 암호 또는 복구 열쇠" autoFocus />}
      {file && <p className="dim">9.2까지 상주 기기가 만든 백업(Journal-auto-…)은 종이에 적어 둔 복구 열쇠로 엽니다.</p>}
      {msg && <p className="error">{msg}</p>}
      <div className="field-row">
        <button type="submit" className="btn" disabled={!file || busy}>{busy ? '여는 중…' : '열기'}</button>
        <button type="button" className="btn ghost" onClick={close}>취소</button>
      </div>
    </form>
  );
}
