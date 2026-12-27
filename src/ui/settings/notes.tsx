/* 설정: 웹페이지, 구글 킵과 삼성 노트에서 옮기기, 글자 읽기 */
import { Check } from 'lucide-react';
import { useReducer, useEffect, useState } from 'react';
import { importKeep, type ImportResult } from '../../core/keepImport';
import { importPdfs, SAMSUNG, type PdfImportResult } from '../../core/pdfImport';
import { isNative } from '../../core/native';
import { loadHand } from '../../core/hand';
import { useStore, keepTagged, keepTagsToFolders, clearHand } from '../../core/store';
import { deriveAll } from '../../sheet/derive';
import { onCapture, leftOver, capturing, captureAll } from '../../web/capture';
import { useGrabber } from '../../web/grab';
import { waiting, Reader, prepareNow, type ReaderStatus } from '../../sheet/read';
import { pickFiles } from '../files';

export function WebPart() {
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

export function KeepPart() {
  // 메모가 바뀔 때마다 다시 센다
  useStore((s) => s.notes);
  const tagged = keepTagged().length;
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
      <p className="dim">글, 체크리스트, 라벨, 색상, 고정, 보관 상태, 사진을 옮깁니다. 라벨은 Notes 안의 같은 이름 폴더가 되고, 라벨이 여럿이면 첫 라벨만 폴더로, 나머지는 태그로 옮깁니다. 다시 가져와도 이미 옮긴 메모는 건너뜁니다. 킵에서 걸어 둔 알림은 옮기지 못하므로 새로 정해 주세요.</p>
      <button type="button" className="btn" disabled={!!step} onClick={() => void run()}>{step || 'zip 파일 고르기'}</button>
      {err && <p className="error">{err}</p>}
      {res && (
        <div className="result">
          <p><b>메모 {res.added}개를 가져왔습니다.</b>{res.filed > 0 && ` 라벨이 있던 ${res.filed}개는 그 이름의 폴더에 있습니다.`}{res.archived > 0 && ` 보관했던 ${res.archived}개는 Archive에 있습니다.`}{res.files > 0 && ` 첨부 ${res.files}개를 함께 옮겼습니다.`}</p>
          {res.skipped > 0 && <p className="dim">이미 있는 메모 {res.skipped}개는 건너뛰었습니다.</p>}
          {res.trashed > 0 && <p className="dim">킵 휴지통에 있던 {res.trashed}개는 옮기지 않았습니다.</p>}
          {res.added + res.skipped + res.trashed === 0 && <p className="warn">킵 메모를 찾지 못했습니다. 테이크아웃에서 받은 zip 파일이 맞는지 확인해 주세요.</p>}
          {res.missing.length > 0 && (
            <details><summary>찾지 못한 첨부 {res.missing.length}개</summary><ul>{res.missing.map((m) => <li key={m}>{m}</li>)}</ul></details>
          )}
        </div>
      )}
      {tagged > 0 && !step && (
        <div className="check-row">
          <span className="grow">예전에 태그로 가져온 킵 메모 {tagged}개가 있습니다</span>
          <button type="button" className="btn ghost" onClick={() => void keepTagsToFolders()}>라벨을 폴더로 옮기기</button>
        </div>
      )}
    </section>
  );
}

export function ReadPart() {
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
  const [learned, setLearned] = useState(0);
  const count = () => void loadHand().then((r) => setLearned(r.hand.samples.length));
  useEffect(count, []);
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
      <h4>내 글씨 배우기</h4>
      <p>필기의 <b>더 보기</b>에서 <b>읽은 글 보기·고치기</b>를 열어 잘못 읽은 글자를 고치면, 그 글씨의 모양을 기억해 두었다가 다음부터 그렇게 읽습니다. 배운 것과 펜의 필압 맞춤은 바뀔 때마다, 적어도 일주일에 한 번 드롭박스로 내 다른 기기와 나눕니다. 이 기기와 내 드롭박스에만 있고, 잠겨진 메모의 글씨는 배우지 않습니다.</p>
      <div className="check-row">
        <span className="grow">{learned ? `글씨 ${learned}개를 배웠습니다` : '아직 배운 글씨가 없습니다'}</span>
        {learned > 0 && <button type="button" className="btn ghost" onClick={() => window.confirm('배운 글씨를 모든 기기에서 지울까요? 고쳐 둔 글은 그대로 남습니다.') && void clearHand().then(count)}>배운 것 지우기</button>}
      </div>
    </section>
  );
}

export function SamsungPart() {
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
        <li>삼성 노트에서 옮길 메모를 길게 눌러 여러 개 고르고, <b>공유</b>나 <b>파일로 저장</b>에서 <b>PDF 파일</b>을 고릅니다.</li>
        <li>저장된 PDF를 아래에서 한꺼번에 고르세요.</li>
      </ol>
      <p className="dim">PDF 하나가 메모 하나가 되어 ‘{SAMSUNG}’ 폴더로 들어갑니다. 위에 덧쓸 수 있지만 예전 획을 하나씩 고칠 수는 없습니다. 같은 파일을 다시 골라도 겹치지 않습니다.</p>
      <button type="button" className="btn" disabled={!!step} onClick={() => void run()}>{step || 'PDF 파일 고르기'}</button>
      {err && <p className="error">{err}</p>}
      {res && (
        <div className="result">
          <p><b>필기 {res.added}개를 가져왔습니다.</b></p>
          {res.skipped > 0 && <p className="dim">이미 있는 {res.skipped}개는 건너뛰었습니다.</p>}
          {res.bad.length > 0 && <p className="warn">PDF가 아니거나 읽지 못한 파일은 옮기지 않았습니다: {res.bad.join(', ')}</p>}
        </div>
      )}
    </section>
  );
}
