import { ArrowLeft, ChevronRight, Folder } from 'lucide-react';
import { useEffect, useState } from 'react';
import { driveKey, isOurs, listDrive, nameOf, parentOf, sortDrive, why, type DriveItem } from '../core/drive';
import { josa } from '../core/josa';
import { Backdrop } from './Modal';

const NONE: DriveItem[] = [];
/** 옮기거나 저장할 폴더를 고른다. 폴더를 눌러 안으로 들어간다. */
export function MoveBox({ items = NONE, name, what, save, done, close }: { items?: DriveItem[]; /** 메모의 첨부를 올릴 때 그 이름 */ name?: string; /** 메모나 여러 가지를 넣을 때. ‘…’을 */ what?: string; /** 옮기는 것이 아니라 새로 저장한다. 처음 보일 폴더 */ save?: string; done: (dir: string) => void; close: () => void }) {
  const from = items.length ? parentOf(items[0].path) : null;
  const [at, setAt] = useState(from ?? save ?? '');
  const [list, setList] = useState<DriveItem[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    setList(null);
    setErr('');
    listDrive(at).then((l) => live && setList(sortDrive(l.filter((x) => x.folder && !isOurs(x.path) && !items.some((i) => driveKey(x.path) === driveKey(i.path))), 'name')), (e) => live && setErr(why(e)));
    return () => { live = false; };
  }, [at, items]);
  return (
    <Backdrop close={close}>
      <div className="ask-save drive-move" role="dialog" aria-label={`${save === undefined ? '옮길' : '저장할'} 폴더 고르기`}>
        <h2>{what ?? (items.length > 1 ? `${items.length}개를` : `‘${name ?? items[0].name}’${josa(name ?? items[0].name, '을')}`)} {what ? '넣을' : save === undefined ? '옮길' : '저장할'} 폴더</h2>
        <div className="drive-at">
          <button type="button" className="icon" disabled={!at} onClick={() => setAt(parentOf(at))} aria-label="위 폴더로" title="위 폴더로" data-t="cd .."><ArrowLeft size={19} /></button>
          <b>{at ? at.slice(1).replaceAll('/', ' / ') : 'Drive'}</b>
        </div>
        <div className="drive-dirs">
          {err ? <p className="dim">{err}</p> : !list ? <p className="dim">목록을 받는 중…</p> : !list.length ? <p className="dim">안에 다른 폴더가 없습니다</p> : list.map((x) => (
            <button type="button" className="menu-item" key={x.path} onClick={() => setAt(x.path)}><Folder size={18} /><span className="grow">{x.name}</span><ChevronRight size={16} /></button>
          ))}
        </div>
        <button type="button" className="btn" disabled={at === from || !!err} onClick={() => done(at)}>{at === from ? '지금 있는 폴더입니다' : `‘${nameOf(at) || 'Drive'}’${save === undefined ? `${josa(nameOf(at) || 'Drive', '로')} ${what ? '정하기' : '옮기기'}` : '에 저장'}`}</button>
        <button type="button" className="btn ghost" data-close onClick={close}>취소</button>
      </div>
    </Backdrop>
  );
}
