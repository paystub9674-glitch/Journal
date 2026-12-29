import type { Editor } from '@tiptap/core';
import type { WebPage } from '../core/model';
import { hideWeb, toast } from '../core/store';
import { dropUrl, spotsOf } from '../editor/links';
import { Backdrop } from '../ui/Modal';

/** 썸네일을 지우면서 본문의 주소도 지울지 묻는다 */
export function DropCard({ note, url, web, name, editor, flush, close }: { note: string; url: string; web: WebPage | undefined; name: string; editor: Editor; flush: () => Promise<void>; close: () => void }) {
  const spots = editor.isEditable ? spotsOf(editor, url) : [];
  const links = spots.filter((s) => !s.text).length;
  const words = spots.length - links;
  const go = async (both: boolean) => {
    close();
    if (both) dropUrl(editor, url);
    // 본문을 먼저 적어 두어야 주소가 빠진 것을 안다
    await flush();
    await hideWeb(note, url);
  };
  const run = (both: boolean) => void go(both).catch((e: Error) => toast(e.message));
  return (
    <Backdrop close={close}>
      <div className="ask-save" role="dialog" aria-label="썸네일 지우기">
        <h2>썸네일을 지울까요?</h2>
        <p className="dim">{name}</p>
        {spots.length > 0 && <p>본문에 이 주소가 {spots.length > 1 ? `${spots.length}곳 ` : ''}있습니다.{links > 0 && (words > 0 ? ` 그중 ${links}곳은 글자에 걸린 링크라 글자는 남고 링크만 풀립니다.` : ' 글자에 걸린 링크라 글자는 남고 링크만 풀립니다.')}</p>}
        {web?.file && <p className="error">저장해 둔 페이지도 함께 지워집니다.</p>}
        {spots.length > 0 && <button type="button" className="btn" autoFocus onClick={() => run(true)}>본문의 주소도 지우기{spots.length > 1 ? ` (${spots.length}곳)` : ''}</button>}
        <button type="button" className={spots.length ? 'btn ghost' : 'btn'} autoFocus={!spots.length} onClick={() => run(false)}>{spots.length ? '썸네일만 지우기' : '지우기'}</button>
        <button type="button" className="btn ghost" data-close onClick={close}>취소</button>
      </div>
    </Backdrop>
  );
}
