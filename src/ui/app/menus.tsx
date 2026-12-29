/* 맨 위 줄의 단추를 눌렀을 때 뜨는 것 */
import { LayoutGrid, Rows3, Columns2, ArrowUpDown, FolderPlus } from 'lucide-react';
import { useState } from 'react';
import type { SortKey } from '../../core/model';
import type { ViewMode } from '../../core/store';
import { SORTS } from './groups';

export const VIEWS: [ViewMode, typeof LayoutGrid, string][] = [
  ['cards', LayoutGrid, '카드형'],
  ['list', Rows3, '목록형'],
  ['split', Columns2, '계층형']
];

/** 휴대폰의 맨 위 줄 오른쪽 끝 단추를 눌렀을 때 */
export function PhoneMenu({ view, setView, sort, setSort: pick, add }: { view: ViewMode; setView: (v: ViewMode) => void; sort: SortKey | null; setSort: (k: SortKey) => void; /** 폴더를 보고 있을 때만 */ add?: (name: string) => void }) {
  const [naming, setNaming] = useState(false);
  if (naming && add) return <NewFolder done={add} />;
  return (
    <div className="menu">
      {VIEWS.map(([v, I, label]) => <button type="button" key={v} className={`menu-item${view === v ? ' on' : ''}`} aria-pressed={view === v} onClick={() => setView(v)}><I size={17} /> {label}</button>)}
      {sort && <hr />}
      {sort && (Object.keys(SORTS) as SortKey[]).map((k) => <button type="button" key={k} className={`menu-item${sort === k ? ' on' : ''}`} aria-pressed={sort === k} onClick={() => pick(k)}><ArrowUpDown size={17} /> {SORTS[k]}</button>)}
      {add && <hr />}
      {add && <button type="button" className="menu-item" onClick={() => setNaming(true)}><FolderPlus size={17} /> 새 폴더</button>}
    </div>
  );
}

/** 새 폴더의 이름. initial이 있으면 그 이름을 고친다 */
export function NewFolder({ done, initial = '' }: { done: (name: string) => void; initial?: string }) {
  const [name, setName] = useState(initial);
  return (
    <form className="menu" onSubmit={(e) => { e.preventDefault(); if (name.trim()) done(name.trim()); }}>
      <div className="field-row"><input data-focus value={name} onFocus={(e) => initial && e.target.select()} onChange={(e) => setName(e.target.value)} placeholder="폴더 이름" aria-label="폴더 이름" enterKeyHint="done" /><button type="submit" className="btn" disabled={!name.trim()}>{initial ? '바꾸기' : '만들기'}</button></div>
    </form>
  );
}
