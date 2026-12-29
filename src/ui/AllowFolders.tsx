/* 1차 로그인에 보일 폴더를 고르는 목록 */
import { useMemo } from 'react';
import { allowed, insideOf, isRoot } from '../core/model';
import { allowFolders, useStore } from '../core/store';
import { flatFolders } from './menus';

export function AllowFolders() {
  const meta = useStore((s) => s.meta);
  const list = useMemo(() => flatFolders(meta.folders), [meta.folders]);
  const mine = useMemo(() => allowed(meta), [meta]);
  const inside = useMemo(() => insideOf(meta.folders, mine), [meta.folders, mine]);
  const turn = (id: string, on: boolean) => {
    if (!on) return void allowFolders([id], false);
    // 바깥 폴더를 고르면 그 안에서 따로 고른 것은 뺀다
    const under = insideOf(meta.folders, [id]);
    const drop = mine.filter((x) => x !== id && under.has(x));
    void allowFolders([id], true).then(() => (drop.length ? allowFolders(drop, false) : undefined));
  };
  return (
    <div className="pick-list" role="group" aria-label="1차 로그인에 보일 폴더">
      <label className="check-row root"><input type="checkbox" checked disabled readOnly /><span className="grow">Inbox, Calendar</span></label>
      {list.map(({ f, depth }) => (
        <label className={`check-row${isRoot(f.id) ? ' root' : ''}`} key={f.id} style={{ paddingLeft: Math.min(depth, 6) * 16 }}>
          <input type="checkbox" checked={inside.has(f.id)} disabled={inside.has(f.id) && !mine.includes(f.id)} onChange={(e) => turn(f.id, e.target.checked)} /><span className="grow">{f.name}</span>
        </label>
      ))}
    </div>
  );
}
