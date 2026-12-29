/* 폴더에 하는 일의 메뉴. 왼쪽 메뉴의 ⋮와 우클릭, 단축키가 함께 쓴다. */
import { ChevronLeft, Combine, FolderInput, MonitorOff, MonitorSmartphone, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { allowed, folderOrder, folderPath, insideOf, isRoot } from '../../core/model';
import { allowFolders, getState, mergeFolders, nestFolders, orderFolder, renameFolder, useStore } from '../../core/store';
import { flatFolders, FolderMenu } from '../menus';
import { openSpot, type At } from '../spot';
import { RemoveFolders } from './FolderBar';
import { NewFolder } from './menus';

/** 커서가 있는 폴더 */
export const focusedFolder = () => {
  const el = document.activeElement?.closest<HTMLElement>('[data-folder]');
  return el ? { id: el.dataset.folder!, el } : null;
};

/** 폴더의 이름을 고치는 작은 창을 연다 */
export function askFolderName(id: string, at: At) {
  const name = getState().meta.folders.find((f) => f.id === id)?.name;
  if (name === undefined || isRoot(id) || getState().safe.room) return;
  openSpot(at, '폴더 이름 바꾸기', (close) => <NewFolder initial={name} done={(v) => { close(); void renameFolder(id, v); }} />, true);
}
/** 폴더를 지울 때 안에 든 것을 어떻게 할지 묻는다 */
export function askRemoveFolders(ids: string[], at: At, done?: () => void) {
  const list = ids.filter((id) => !isRoot(id));
  if (list.length && !getState().safe.room) openSpot(at, '폴더 지우기', (close) => <RemoveFolders ids={list} done={() => { close(); done?.(); }} />, true);
}

/** 폴더 하나 */
export function FolderItems({ id, rename, close }: { id: string; rename: () => void; close: () => void }) {
  const all = useStore((s) => s.meta.folders);
  const [dropping, setDropping] = useState(false);
  const ids = useMemo(() => [id], [id]);
  if (dropping) return <RemoveFolders ids={ids} done={close} />;
  const folders = flatFolders(all);
  const row = folders.filter((x) => x.f.parentId === all.find((f) => f.id === id)?.parentId).map((x) => x.f).sort(folderOrder);
  /** 같은 자리에서 바로 위(-1)나 아래(1)에 있는 폴더 */
  const beside = (d: number) => row[row.findIndex((f) => f.id === id) + d]?.id;
  return (
    <div className="menu">
      <button type="button" className="menu-item" onClick={() => { close(); rename(); }}>이름 바꾸기</button>
      {([[-1, '한 칸 위로'], [1, '한 칸 아래로']] as const).map(([d, label]) => {
        const to = beside(d);
        return <button type="button" key={label} className="menu-item" disabled={!to} onClick={() => { close(); if (to) void orderFolder(id, to, d > 0); }}>{label}</button>;
      })}
      <button type="button" className="menu-item" onClick={() => setDropping(true)}>폴더 지우기</button>
    </div>
  );
}

/** 고른 폴더 여럿. 고른 폴더의 줄과 같은 일을 한다. */
export function PickedFolders({ ids, clear, close }: { ids: string[]; clear: () => void; close: () => void }) {
  const meta = useStore((s) => s.meta);
  const [page, setPage] = useState<'move' | 'merge' | 'drop' | null>(null);
  const seen = useMemo(() => insideOf(meta.folders, allowed(meta)), [meta]);
  const on = ids.every((id) => seen.has(id));
  const direct = new Set(allowed(meta));
  const end = (f: () => unknown) => { close(); clear(); void f(); };
  const back = (title: string) => <button type="button" className="menu-back" onClick={() => setPage(null)}><ChevronLeft size={17} /> {title}</button>;
  if (page === 'drop') return <RemoveFolders ids={ids} done={() => { close(); clear(); }} />;
  if (page === 'move') return <>{back('다른 폴더로 옮기기')}<FolderMenu value="" folder={ids} onPick={(f) => end(() => f && nestFolders(ids, f))} /></>;
  if (page === 'merge')
    return (
      <>
        {back('하나로 합치기')}
        <div className="menu ask-folder">
          <p><b>어느 폴더로 모을까요?</b><br />고른 폴더의 메모를 한 폴더로 모으고 나머지 폴더는 없앱니다.</p>
          {ids.map((id) => <button type="button" key={id} className="menu-item" onClick={() => end(() => mergeFolders(id, ids))}><Combine size={17} /><span className="grow">{folderPath(meta.folders, id).replaceAll('/', ' / ')}</span></button>)}
        </div>
      </>
    );
  return (
    <div className="menu">
      <p className="menu-title">폴더 {ids.length}개</p>
      <button type="button" className="menu-item" onClick={() => setPage('move')}><FolderInput size={17} /> 다른 폴더로 옮기기</button>
      {ids.length > 1 && <button type="button" className="menu-item" onClick={() => setPage('merge')}><Combine size={17} /> 하나로 합치기</button>}
      <button type="button" className="menu-item" disabled={on && ids.some((id) => !direct.has(id))} onClick={() => end(() => allowFolders(ids, !on))}>{on ? <><MonitorOff size={17} /> 1차 로그인에 보이지 않게 하기</> : <><MonitorSmartphone size={17} /> 1차 로그인에 보이기</>}</button>
      <button type="button" className="menu-item danger" onClick={() => setPage('drop')}><Trash2 size={17} /> 폴더 지우기</button>
    </div>
  );
}

/** 폴더를 우클릭했을 때. 고른 폴더 가운데 하나면 고른 것 모두의 메뉴를 연다 */
export function folderSpot(id: string, picks: { ids: ReadonlySet<string>; set: (ids: Set<string>) => void } | undefined, at: At, keyboard: boolean, rename = () => askFolderName(id, at)) {
  if (isRoot(id) || getState().safe.room) return;
  if (picks && picks.ids.size > 1 && picks.ids.has(id)) {
    const ids = [...picks.ids];
    return openSpot(at, '고른 폴더 메뉴', (close) => <PickedFolders ids={ids} clear={() => picks.set(new Set())} close={close} />, keyboard);
  }
  openSpot(at, '폴더 메뉴', (close) => <FolderItems id={id} rename={rename} close={close} />, keyboard);
}
