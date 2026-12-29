import type { Editor } from '@tiptap/core';
import type { Note } from '../core/model';
import { hideWeb, toast } from '../core/store';
import { dropUrls, spotsOf } from '../editor/links';
import { Backdrop } from '../ui/Modal';
import { hostOf } from './WebCards';

/** 썸네일을 지우면서 본문의 주소도 지울지 묻는다. 여러 개를 지울 때도 한 번만 묻는다 */
export function DropCard({ note, urls, web, editor, flush, close }: { note: string; urls: string[]; web: Note['web']; editor: Editor; flush: () => Promise<void>; close: () => void }) {
  const spots = editor.isEditable ? urls.flatMap((u) => spotsOf(editor, u)) : [];
  const links = spots.filter((s) => !s.text).length;
  const words = spots.length - links;
  const many = urls.length > 1;
  const saved = urls.filter((u) => web?.[u]?.file).length;
  const go = async (both: boolean) => {
    close();
    if (both) dropUrls(editor, urls);
    // 본문을 먼저 적어 두어야 주소가 빠진 것을 안다
    await flush();
    await hideWeb(note, urls);
  };
  const run = (both: boolean) => void go(both).catch((e: Error) => toast(e.message));
  return (
    <Backdrop close={close}>
      <div className="ask-save" role="dialog" aria-label="썸네일 지우기">
        <h2>{many ? `썸네일 ${urls.length}개를 모두 지울까요?` : '썸네일을 지울까요?'}</h2>
        <p className="dim drop-names">{urls.slice(0, 3).map((u) => web?.[u]?.title ?? hostOf(u)).join('\n')}{urls.length > 3 && `\n외 ${urls.length - 3}개`}</p>
        {spots.length > 0 && <p>본문에 {many ? '이 주소들이' : '이 주소가'} {spots.length > 1 ? `${spots.length}곳 ` : ''}있습니다.{links > 0 && (words > 0 ? ` 그중 ${links}곳은 글자에 걸린 링크라 글자는 남고 링크만 풀립니다.` : ' 글자에 걸린 링크라 글자는 남고 링크만 풀립니다.')}</p>}
        {saved > 0 && <p className="error">저장해 둔 페이지{many ? ` ${saved}개` : ''}도 함께 지워집니다.</p>}
        {spots.length > 0 && <button type="button" className="btn" autoFocus onClick={() => run(true)}>본문의 주소도 지우기{spots.length > 1 ? ` (${spots.length}곳)` : ''}</button>}
        <button type="button" className={spots.length ? 'btn ghost' : 'btn'} autoFocus={!spots.length} onClick={() => run(false)}>{spots.length ? '썸네일만 지우기' : '지우기'}</button>
        <button type="button" className="btn ghost" data-close onClick={close}>취소</button>
      </div>
    </Backdrop>
  );
}
