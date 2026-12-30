/* 설정: AI가 메모를 읽고 새 메모를 넣는 길 */
import { aiText } from '../../core/claude';
import { toast, useStore } from '../../core/store';

export function AiPart() {
  const linked = useStore((s) => !!s.auth && !s.safe.lite);
  const copy = () => void navigator.clipboard.writeText(aiText()).then(() => toast('부탁하는 글을 복사했습니다'), () => toast('복사하지 못했습니다. 브라우저가 클립보드를 막고 있습니다'));
  return (
    <section>
      <h3>AI가 메모를 읽고 넣기</h3>
      <p>AI에 드롭박스를 연결하면, AI가 메모의 글을 읽고 Inbox에 새 메모를 넣을 수 있습니다. Claude, ChatGPT, Muse, Pickle처럼 드롭박스를 연결할 수 있는 AI면 됩니다.</p>
      {!linked && <p className="warn">먼저 ‘동기화’에서 드롭박스에 연결해 주세요.</p>}
      <ul>
        <li><b>연결한 AI는 모두 같은 것을 봅니다.</b> 숨기지 않은 메모의 글 모두와, 메일로 들어온 메모와 PDF에서 읽은 글자도 들어갑니다. AI마다 다르게 보일 수는 없습니다.</li>
        <li>AI가 읽는 글은 메모를 고친 다음 손을 멈추고 3분쯤 지나 Journal이 동기화할 때 맞춰집니다. 고치고 바로 앱을 닫았으면 다음에 열 때 맞춰집니다.</li>
        <li>감추려면 메모 메뉴의 <b>AI에게 보이지 않기</b>를 누릅니다. 잠겨진 메모와 Deleted의 메모는 언제나 빠집니다.</li>
        <li>새 메모는 바로 들어오고 제목 아래에 만든 AI의 이름이 보입니다. 있던 메모를 바꾸는 일은 모두 <b>Proposal</b>에서 확인해야 바뀝니다.</li>
      </ul>
      <p className="warn">드롭박스 연결은 <b>드롭박스 전체</b>를 엽니다. AI가 메모가 아닌 다른 파일을 옮기거나 지우는 것은 Journal이 막지 못합니다. AI의 설정에서 파일을 바꾸기 전에 물어보게 해 두세요. 잘못 지운 파일은 드롭박스 홈페이지의 ‘삭제된 파일’에서 되살립니다.</p>
      <details>
        <summary>AI마다 연결하는 방법</summary>
        <ul>
          <li><b>Claude와 Claude Duet</b>: Claude의 <b>설정 → 커넥터</b>에서 <b>Dropbox</b>를 연결합니다. Duet은 Claude에 연결한 것을 그대로 씁니다.</li>
          <li><b>ChatGPT</b>: <b>설정</b>의 <b>앱</b>(또는 커넥터)에서 <b>Dropbox</b>를 연결합니다. 전에 연결해 두어 파일을 만들지 못하면 끊었다가 다시 연결합니다.</li>
          <li><b>Muse</b>: <b>설정 → 커넥터</b>에서 <b>Dropbox</b>를 연결합니다.</li>
          <li><b>Pickle</b>: 앱의 연결 목록에서 <b>Dropbox</b>를 연결합니다.</li>
        </ul>
        <p>모두 Journal과 같은 드롭박스 계정이어야 합니다. 연결한 다음 아래의 글을 복사해 처음에 한 번 보냅니다. AI에 늘 기억할 말을 적는 칸이 있으면 거기에 넣어 두면 됩니다.</p>
      </details>
      <div className="field-row"><button type="button" className="btn" onClick={copy}>AI에게 부탁하는 글 복사</button></div>
    </section>
  );
}
