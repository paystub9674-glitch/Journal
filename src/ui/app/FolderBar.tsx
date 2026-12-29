/* 폴더를 골랐을 때의 줄과, 폴더를 지울 때 묻는 것 */
import { useMemo } from 'react';
import { Combine, FolderInput, MonitorOff, MonitorSmartphone, Trash2, X } from 'lucide-react';
import { insideOf } from '../../core/room/bridge';
import { allowed, folderPath } from '../../core/model';
import { allowFolders, keptIn, mergeFolders, nestFolders, removeFolders, useNotes, useStore } from '../../core/store';
import { FolderMenu } from '../menus';
import { PopButton } from '../Popover';

/** 폴더를 지울 때마다 안에 든 것을 어떻게 할지 묻는다 */
export function RemoveFolders({ ids, done }: { ids: string[]; done: () => void }) {
  const folders = useStore((s) => s.meta.folders);
  // 그새 메모가 바뀌면 다시 센다
  useNotes();
  const [kept, inner] = [keptIn(ids).length, insideOf(folders, ids).size - ids.length];
  const run = (withNotes: boolean) => { done(); void removeFolders(ids, withNotes); };
  const name = ids.length === 1 ? `‘${folders.find((f) => f.id === ids[0])?.name ?? ''}’ 폴더를 지울까요?` : `폴더 ${ids.length}개를 지울까요?`;
  const what = [kept > 0 && `메모 ${kept}개`, inner > 0 && `하위 폴더 ${inner}개`].filter(Boolean).join('와 ');
  return (
    <div className="menu ask-folder">
      <p><b>{name}</b>{what ? <><br />안에 {what}가 있습니다.</> : <><br />안에 든 것이 없습니다.</>}</p>
      {what ? (
        <>
          <button type="button" className="menu-item" onClick={() => run(false)}><FolderInput size={17} /> 안에 든 것은 위 폴더로 옮기기</button>
          <button type="button" className="menu-item danger" onClick={() => run(true)}><Trash2 size={17} /> {kept ? '메모도 함께 Deleted로' : '하위 폴더도 함께 지우기'}</button>
        </>
      ) : <button type="button" className="menu-item danger" onClick={() => run(false)}><Trash2 size={17} /> 폴더 지우기</button>}
    </div>
  );
}

/** @param side 왼쪽 메뉴 안에 놓는 좁은 줄 */
export function FolderBar({ ids, clear, side }: { ids: string[]; clear: () => void; side?: boolean }) {
  const meta = useStore((s) => s.meta);
  const open = useMemo(() => insideOf(meta.folders, allowed(meta)), [meta]);
  const direct = new Set(allowed(meta));
  /** 모두 이미 보이고 있는지. 위 폴더를 허가해 함께 보이는 폴더는 여기서 뺄 수 없다 */
  const on = ids.every((id) => open.has(id));
  const by = on && ids.find((id) => !direct.has(id));
  const z = side ? 18 : 19;
  return (
    <div className={`head select${side ? ' side-select' : ''}`} role="toolbar" aria-label="고른 폴더">
      <button type="button" className="icon" onClick={clear} aria-label="선택 끝내기"><X size={20} /></button>
      <b>{side ? '' : '폴더 '}{ids.length}개</b>
      <span className="grow" />
      <PopButton label="다른 폴더로 옮기기" icon={<FolderInput size={z} />}>{(close) => <FolderMenu value="" folder={ids} onPick={(f) => { close(); clear(); if (f) void nestFolders(ids, f); }} />}</PopButton>
      {ids.length > 1 && (
        <PopButton label="하나로 합치기" icon={<Combine size={z} />}>
          {(close) => (
            <div className="menu ask-folder">
              <p><b>어느 폴더로 모을까요?</b><br />고른 폴더의 메모를 한 폴더로 모으고 나머지 폴더는 없앱니다.</p>
              {ids.map((id) => <button type="button" key={id} className="menu-item" onClick={() => { close(); clear(); void mergeFolders(id, ids); }}><Combine size={17} /><span className="grow">{folderPath(meta.folders, id).replaceAll('/', ' / ')}</span></button>)}
            </div>
          )}
        </PopButton>
      )}
      <button type="button" className={`icon${on ? ' on' : ''}`} aria-pressed={on} disabled={!!by}
        title={by ? '위 폴더를 허가해 함께 보이는 폴더입니다' : on ? '1차 로그인에 보이지 않게 하기' : '1차 로그인에 보이기'} aria-label={on ? '1차 로그인에 보이지 않게 하기' : '1차 로그인에 보이기'}
        onClick={() => { void allowFolders(ids, !on); clear(); }}>{on ? <MonitorOff size={z} /> : <MonitorSmartphone size={z} />}</button>
      <PopButton label="폴더 지우기" icon={<Trash2 size={z} />}>{(close) => <RemoveFolders ids={ids} done={() => { close(); clear(); }} />}</PopButton>
    </div>
  );
}
