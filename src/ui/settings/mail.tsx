/* 설정: 메일의 PDF 받기 */
import { Check } from 'lucide-react';
import { useState } from 'react';
import code from '../../../tools/mail/journal-mail.gs?raw';
import manifest from '../../../tools/mail/appsscript.json?raw';
import { beginAuth, finishAuth, type Auth } from '../../core/dropbox';
import { tell } from '../../core/errors';
import { fillScript } from '../../core/mail';
import { isOffline } from '../../core/net';
import { isNative } from '../../core/native';
import { fetchMail, holdMail, linkMail, toast, useStore } from '../../core/store';

const copy = (text: string, what: string) => void navigator.clipboard.writeText(text).then(() => toast(`${what}을 복사했습니다`), () => toast('복사하지 못했습니다. 브라우저가 클립보드를 막고 있습니다'));

export function MailPart() {
  const auth = useStore((s) => s.auth);
  const lite = useStore((s) => s.safe.lite);
  const mail = useStore((s) => s.meta.mail);
  const busy = useStore((s) => s.sync.status === 'busy');
  const [again, setAgain] = useState(false);
  const on = !!mail && !mail.off;
  return (
    <section>
      <h3>메일의 PDF 받기</h3>
      <p>회사 메일에서 Gmail로 자동 전달된 메일에 PDF가 있으면 Inbox에 새 메모로 넣습니다. 메일 하나가 메모 하나이고, 제목은 PDF의 이름입니다.</p>
      <p className="dim">구글이 평일 8~18시, 토·일·공휴일 8~15시에 5분마다 확인해 드롭박스에 놓고, Journal을 열면 가져온 다음 지웁니다. 그 사이에는 PDF가 드롭박스에 암호화되지 않은 채 있습니다. 확인하지 않는 시간에 온 메일은 다음 날 아침 첫 확인 때 들어옵니다.</p>
      {!auth || lite ? <p className="warn">먼저 ‘동기화’에서 드롭박스에 연결해 주세요.</p> : (
        <>
          {on && <p><Check size={16} className="inline-ok" /> 드롭박스의 <b>{mail.root}</b> 폴더에서 가져옵니다</p>}
          {mail?.off && <p className="warn">그만 받고 있습니다. 구글의 스크립트도 멈추려면 그 화면에서 <code>stop</code>을 실행하세요.</p>}
          {mail && (
            <div className="field-row">
              {on && <button type="button" className="btn" disabled={busy} onClick={() => void fetchMail()}>{busy ? '확인하는 중…' : '지금 가져오기'}</button>}
              <button type="button" className="btn ghost" onClick={() => void holdMail(on)}>{on ? '그만 받기' : '다시 받기'}</button>
              {!again && <button type="button" className="btn ghost" onClick={() => setAgain(true)}>스크립트 다시 만들기</button>}
            </div>
          )}
          {(!mail || again) && (isNative ? <p className="warn">준비는 PC에서 해 주세요. PC에서 Journal을 열고 이 화면으로 오면 됩니다. 한 번 해 두면 이 기기에서도 메일을 가져옵니다.</p> : <Ready begin={() => setAgain(true)} />)}
        </>
      )}
    </section>
  );
}

/** 처음 한 번. 연결 값은 이 화면이 열려 있는 동안만 가지고 있고, 복사하는 스크립트에만 들어간다 */
function Ready({ begin }: { /** 연결이 되어도 남은 순서를 이어서 보여 준다 */ begin: () => void }) {
  const [key, setKey] = useState('');
  const [verifier, setVerifier] = useState('');
  const [typed, setTyped] = useState('');
  const [app, setApp] = useState<Auth | null>(null);
  const [company, setCompany] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setMsg('');
    begin();
    const a = await beginAuth(key.trim(), undefined, 'files.content.write');
    setVerifier(a.verifier);
    window.open(a.url, '_blank');
  };
  const finish = async () => {
    setBusy(true);
    setMsg('');
    try {
      const a = await finishAuth(key.trim(), verifier, typed);
      if (a.scope && !a.scope.includes('files.content.write')) return setMsg('드롭박스 앱의 Permissions 탭에서 files.content.write를 켜고 Submit을 누른 다음, 코드를 다시 받아 주세요');
      await linkMail(a);
      setApp(a);
      setVerifier('');
      setTyped('');
    } catch (e) {
      setMsg(isOffline(e) ? '인터넷 연결을 확인해 주세요' : `연결하지 못했습니다. 코드를 다시 받아 주세요 (${tell(e, '메일 받기 연결')})`);
    } finally {
      setBusy(false);
    }
  };
  const good = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(company.trim());
  return (
    <div className="mail-ready">
      <h4>1. 드롭박스에 메일 전용 폴더 만들기</h4>
      <p className="dim">구글에게는 이 폴더 하나만 열어 줍니다. 메모와 다른 파일은 볼 수도 고칠 수도 없습니다.</p>
      {app ? <p><Check size={16} className="inline-ok" /> 만들었습니다</p> : (
        <>
          <ol>
            <li><a href="https://www.dropbox.com/developers/apps/create" target="_blank" rel="noopener noreferrer">드롭박스 앱 만들기</a>를 열고, Journal에 연결한 것과 같은 드롭박스로 로그인합니다.</li>
            <li><b>Scoped access</b>, <b>App folder</b>를 고르고 이름(예: Journal Mail과 숫자 몇 개)을 적은 뒤 <b>Create app</b>을 누릅니다.</li>
            <li><b>Permissions</b> 탭에서 <code>files.content.write</code>만 켜고 아래의 <b>Submit</b>을 누릅니다.</li>
            <li><b>Settings</b> 탭의 <b>App key</b>를 복사해 아래에 붙여 넣고 <b>드롭박스에서 허용하기</b>를 누릅니다.</li>
          </ol>
          <div className="field-row">
            <input value={key} onChange={(e) => { setKey(e.target.value); setVerifier(''); }} placeholder="App key" aria-label="메일 폴더 App key" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <button type="button" className={`btn${verifier ? ' ghost' : ''}`} disabled={!/^[a-z0-9]{10,30}$/i.test(key.trim())} onClick={() => void open()}>{verifier ? '코드 다시 받기' : '드롭박스에서 허용하기'}</button>
          </div>
          {verifier && (
            <form className="field-row" onSubmit={(e) => { e.preventDefault(); void finish(); }}>
              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="드롭박스 화면에 나온 코드" aria-label="메일 폴더 코드" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} />
              <button type="submit" className="btn" disabled={!typed.trim() || busy}>{busy ? '확인하는 중…' : '확인'}</button>
            </form>
          )}
        </>
      )}
      {msg && <p className="error" role="alert">{msg}</p>}
      {app && (
        <>
          <h4>2. 회사 메일 주소 적기</h4>
          <p className="dim">전달된 메일인지 가리는 데만 씁니다. 아래에서 복사하는 스크립트에만 들어가고 Journal에는 저장하지 않습니다.</p>
          <div className="field-row"><input type="email" value={company} onChange={(e) => setCompany(e.target.value)} placeholder="회사 메일 주소" aria-label="회사 메일 주소" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} /></div>
          <h4>3. 구글에 스크립트 넣기</h4>
          <p className="dim">Apps Script는 구글이 대신 돌려 주는 작은 프로그램입니다. 내 구글 계정 안에 있고 돈이 들지 않습니다.</p>
          <ol>
            <li>전달된 메일을 받는 Gmail 계정으로 <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer">새 프로젝트</a>를 엽니다.</li>
            <li>가운데에 있는 글을 <kbd>Ctrl+A</kbd>로 모두 고르고, <b>스크립트 복사</b>로 복사한 것을 붙여 넣습니다.</li>
            <li>왼쪽의 톱니바퀴(<b>프로젝트 설정</b>)에서 <b>편집기에서 ‘appsscript.json’ 매니페스트 파일 표시</b>를 켭니다.</li>
            <li>왼쪽의 <b>&lt; &gt;</b>(편집기)로 돌아가 <b>appsscript.json</b>을 누르고, 글을 모두 고른 다음 <b>설정 파일 복사</b>로 복사한 것을 붙여 넣습니다.</li>
            <li><kbd>Ctrl+S</kbd>로 저장하고, 왼쪽에서 <b>Code.gs</b>를 누릅니다.</li>
            <li>위쪽의 함수 이름 칸에서 <code>preview</code>를 고르고 <b>실행</b>을 누릅니다. 권한을 물으면 <b>권한 검토</b> → 내 계정 → <b>고급</b> → <b>(안전하지 않음)으로 이동</b>을 누르고, 권한을 고르는 칸이 나오면 <b>모두 선택</b>한 다음 <b>계속</b>이나 <b>허용</b>을 누릅니다. 구글이 심사하지 않은 프로그램이라 나오는 말이고, 만든 사람은 본인입니다.</li>
            <li>아래 실행 로그에서 회사에서 온 메일에 <b>O</b>가 붙었는지 봅니다. 맞으면 함수를 <code>install</code>로 바꿔 한 번 더 실행합니다.</li>
          </ol>
          <div className="field-row">
            <button type="button" className="btn" disabled={!good} onClick={() => copy(fillScript(code, company, app), '스크립트')}>스크립트 복사</button>
            <button type="button" className="btn ghost" onClick={() => copy(manifest, '설정 파일')}>설정 파일 복사</button>
          </div>
          <p className="dim">스크립트에는 드롭박스의 그 폴더에 쓰는 연결 값이 들어 있으니 다른 사람에게 보내지 마세요. 이 화면을 닫으면 다시 복사할 수 없고, 그때는 연결을 새로 만들면 됩니다.</p>
        </>
      )}
    </div>
  );
}
