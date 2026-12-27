import { Globe, Image as ImageIcon, ListChecks, MessageCircleQuestion, Plus, X } from 'lucide-react';
import { sameFilter, type Filter } from '../core/filter';
import { COLORS, folderPath, isRoot, NOTES, TODO, type Meta } from '../core/model';
import { flatFolders } from './menus';

const KINDS: { f: Filter; name: string; icon: typeof Globe }[] = [
  { f: { k: 'list' }, name: 'Lists', icon: ListChecks },
  { f: { k: 'image' }, name: 'Images', icon: ImageIcon },
  { f: { k: 'url' }, name: 'URLs', icon: Globe }
];

export function filterName(f: Filter, meta: Meta): string {
  if (f.k === 'color') return `${COLORS.find((c) => c.id === f.id)?.name ?? ''}`;
  if (f.k === 'folder') return folderPath(meta.folders, f.id).replaceAll('/', ' / ') || '지운 폴더';
  if (f.k === 'tag') return `#${meta.tags.find((t) => t.id === f.id && !t.deleted)?.name ?? '지운 태그'}`;
  return KINDS.find((x) => x.f.k === f.k)!.name;
}

/** 검색창을 누르고 아직 아무것도 적지 않았을 때 나오는 창. 고른 조건에 모두 맞는 메모를 보여 준다. */
export function Finder({ meta, filters, pick, ask }: { meta: Meta; filters: Filter[]; pick: (f: Filter) => void; /** 클로드를 연결하지 않았으면 없다 */ ask?: () => void }) {
  const on = (f: Filter) => filters.some((x) => sameFilter(x, f));
  const folders = flatFolders(meta.folders);
  const tags = meta.tags.filter((t) => !t.deleted).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const chip = (f: Filter, label: string, strong = false) => (
    <button type="button" key={label} className={`chip pick-chip${on(f) ? ' on' : ''}${strong ? ' strong' : ''}`} aria-pressed={on(f)} onClick={() => pick(f)}>{label}</button>
  );
  const root = (id: string) => {
    const at = folders.findIndex((x) => x.f.id === id);
    const end = folders.findIndex((x, i) => i > at && isRoot(x.f.id));
    return (
      <div className="finder-chips" key={id}>
        {folders.slice(at, end < 0 ? undefined : end).map(({ f }) => chip({ k: 'folder', id: f.id }, f.id === id ? f.name : folderPath(meta.folders, f.id).split('/').slice(1).join(' / '), f.id === id))}
      </div>
    );
  };
  return (
    // 누를 때 검색창이 커서를 잃지 않아야 바로 이어서 칠 수 있다
    <div className="finder" role="group" aria-label="찾을 조건" onMouseDown={(e) => e.preventDefault()}>
      {ask && <button type="button" className="ask-row" data-t="claude&gt;" onClick={ask}><MessageCircleQuestion size={20} /><span className="grow">Claude에게 묻거나 시키기</span></button>}
      <div className="finder-kinds">
        {KINDS.map(({ f, name, icon: I }) => (
          <button type="button" key={name} className={on(f) ? 'on' : ''} aria-pressed={on(f)} onClick={() => pick(f)}><I size={22} />{name}</button>
        ))}
      </div>
      <h3>색상</h3>
      <div className="finder-colors">
        {COLORS.map((c) => (
          <button type="button" key={c.id} className={`swatch${on({ k: 'color', id: c.id }) ? ' on' : ''}`} data-color={c.id} aria-pressed={on({ k: 'color', id: c.id })} aria-label={c.name} title={c.name} onClick={() => pick({ k: 'color', id: c.id })} />
        ))}
      </div>
      <h3>폴더</h3>
      {root(TODO)}
      {root(NOTES)}
      <h3>태그</h3>
      <div className="finder-chips">{tags.length ? tags.map((t) => chip({ k: 'tag', id: t.id }, `#${t.name}`)) : <span className="dim">아직 태그가 없습니다</span>}</div>
    </div>
  );
}

/** 고른 조건을 목록 위에 보여 주고 하나씩 뺄 수 있게 한다 */
export function FilterChips({ meta, filters, remove, more }: { meta: Meta; filters: Filter[]; remove: (f: Filter) => void; more: () => void }) {
  return (
    <div className="filter-row" role="group" aria-label="고른 조건">
      {filters.map((f) => {
        const name = filterName(f, meta);
        return (
          <span className="chip word" key={`${f.k}${'id' in f ? f.id : ''}`}>
            {f.k === 'color' && <i className="swatch dot" data-color={f.id} />}{name}
            <button type="button" onClick={() => remove(f)} aria-label={`${name} 조건 빼기`} title="조건 빼기"><X size={14} /></button>
          </span>
        );
      })}
      <button type="button" className="chip" onClick={more}><Plus size={14} /> 조건 더하기</button>
    </div>
  );
}
