import { MessageCircleQuestion } from 'lucide-react';
import { askText, askUrl } from '../core/claude';
import type { Note } from '../core/model';
import { isNative, Native } from '../core/native';
import { getState, setSettings, syncNow, toast } from '../core/store';

const PASTE = '질문 칸이 비어 있으면 붙여 넣으세요. 복사해 두었습니다';
const openWeb = (text: string) => window.open(askUrl(text, true), '_blank', 'noopener');

/** 질문을 Claude 앱에 넣어 연다. 답은 Claude가 드롭박스에 있는 노트를 읽고 그쪽에서 한다. */
export async function askClaude(q: string, open: Note[]): Promise<void> {
  const { auth, settings } = getState();
  if (!auth) return toast('Claude는 드롭박스에 있는 노트를 읽습니다. Setting에서 드롭박스를 먼저 연결해 주세요');
  const text = askText(q, open);
  if (isNative) {
    toast('노트를 드롭박스에 맞춘 다음 Claude를 엽니다');
    await Promise.race([syncNow(true), new Promise((r) => setTimeout(r, 8000))]);
    const { how } = await Native.openClaude({ text });
    return toast(how === 'app' ? `Claude 앱을 열었습니다. ${PASTE}` : `Claude 앱이 없어 브라우저로 열었습니다. ${PASTE}`);
  }
  void navigator.clipboard?.writeText(text).catch(() => {});
  if (settings.claudeAt === 'web') {
    openWeb(text);
    toast(`브라우저에서 Claude를 열었습니다. ${PASTE}`);
  } else {
    const link = document.createElement('a');
    link.href = askUrl(text, false);
    document.body.append(link);
    link.click();
    link.remove();
    toast(`Claude 앱을 엽니다. ${PASTE}`, { label: '안 열리면 웹으로', run: () => { void setSettings({ claudeAt: 'web' }); openWeb(text); } });
  }
  // 누른 직후가 아니면 브라우저가 새 창을 막으므로 먼저 열고, 사용자가 보내기를 누르는 사이에 노트를 맞춘다
  void syncNow(true);
}

const EXAMPLES = ['이번 달에 쓴 돈을 분류별로 정리해 줘', '이번 주까지 해야 할 일을 모두 찾아 줘', '태그가 없는 노트에 알맞은 태그를 붙여 줘'];

/** 검색창을 Claude 쪽으로 바꿨을 때 그 아래에 나오는 안내 */
export function AskPanel({ q, open, pick, go }: { q: string; open: Note[]; pick: (q: string) => void; go: () => void }) {
  const seen = open.filter((n) => !n.locked && !n.trashed);
  return (
    <div className="finder ask" role="group" aria-label="Claude에게 묻기" onMouseDown={(e) => e.preventDefault()}>
      <p>노트를 바탕으로 묻거나 시킬 말을 적고 Enter를 누르세요. Claude 앱이 열리고, Claude가 드롭박스에 있는 노트를 읽어 답합니다. 잠겨진 노트는 읽지 못합니다.</p>
      {seen.length > 0 && <p className="dim">열어 둔 노트도 함께 알려 줍니다: {seen.map((n) => n.title || '제목 없음').join(', ')}</p>}
      {q.trim() ? <button type="button" className="btn" onClick={go}><MessageCircleQuestion size={18} /> Claude에게 보내기</button> : (
        <div className="finder-chips">{EXAMPLES.map((x) => <button type="button" className="chip pick-chip" key={x} onClick={() => pick(x)}>{x}</button>)}</div>
      )}
    </div>
  );
}
