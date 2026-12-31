/* 메모 목록 */
import { Bell, Folder } from 'lucide-react';
import { useRef, useState, useLayoutEffect, useEffect } from 'react';
import { Fence } from '../Fence';
import type { Note, SortKey } from '../../core/model';
import type { ViewMode } from '../../core/store';
import { useDrag, installTouchGuard, clickSuppressed } from '../dnd';
import { pickFolder, pressFolder, type FolderPicks } from '../folderPick';
import { rise, still, spots, glide, type Spots } from '../motion';
import { PickBadge, HoverTools } from '../HoverTools';
import { NoteCard, NoteRow } from '../NoteView';
import { ScrollThumb } from '../ScrollThumb';
import { useClip } from '../clip';
import { rightClick, type At } from '../spot';
import { folderSpot } from './FolderItems';
import type { Section } from '../Sidebar';

export function Empty({ section, q, none }: { section: Section; q: boolean; none: boolean }) {
  const text =
    q ? '조건에 맞는 메모가 없습니다'
    : section.k === 'archive' ? '보관한 메모가 없습니다. 알림이 있는 메모는 보관해도 시간이 되면 다시 나타납니다'
    : section.k === 'trash' ? 'Deleted가 비어 있습니다'
    : section.k === 'favourite' ? '메모를 열고 오른쪽 위의 별을 누르면 여기에 모입니다'
    : section.k === 'recent' ? '최근에 쓰거나 고친 메모가 여기에 차례로 나옵니다'
    : section.k === 'reminders' ? '예정된 알림이 없습니다. 메모를 열고 종 모양 버튼을 눌러 만드세요'
    : section.k === 'folder' ? '비어 있는 폴더입니다. 메모를 끌어다 놓거나 여기서 새로 만드세요'
    : section.k === 'inbox' && !none ? '분류할 메모가 없습니다. 새로 쓴 메모와 알림이 울린 메모가 여기로 들어옵니다'
    : none ? '첫 메모를 적어 보세요'
    : '메모가 없습니다';
  return <p className="empty">{text}</p>;
}

interface ListProps {
  groups: { title: string; notes: Note[] }[];
  view: ViewMode;
  picked: Set<string>;
  active?: string;
  click: (e: React.MouseEvent, id: string) => void;
  press: (e: React.PointerEvent, n: Note) => void;
  showFolder: boolean;
  /** 보고 있는 폴더. 그 아래 폴더에 든 메모에는 폴더 이름을 붙인다. */
  home?: string;
  /** 끌어서 순서를 바꿀 수 있는지 */
  movable: boolean;
  /** 굴림 막대를 잡고 있는 동안 옆에 보여 줄 때를 정한다 */
  sort: SortKey;
  resetKey: string;
  /** 계층형이면 고정한 메모와 그 밖의 메모에 제목을 붙이지 않고 조금만 띄운다 */
  plain?: boolean;
  /** 메모 위에 먼저 보여 줄 것 */
  extra?: React.ReactNode;
  openNote: (id: string) => void;
  /** 우클릭하거나 메뉴 글쇠를 누른 자리에 그 메모의 메뉴를 연다 */
  menu: (id: string, at: At, keyboard: boolean) => void;
}

export function NoteList({ groups, view, picked, active, click, press, openNote, menu, showFolder: always, home, movable, sort, resetKey, plain, extra }: ListProps) {
  /** 목록형은 카드를 한 줄에 하나씩, 계층형은 납작한 줄로 늘어놓는다 */
  const cards = view === 'cards' || view === 'list';
  const box = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(2);
  const [limit, setLimit] = useState(60);
  const dragged = useDrag((d) => (d?.kind === 'note' ? d.ids.join() : ''));
  /** Ctrl+X로 잘라 두고 아직 붙여 넣지 않은 메모 */
  const clip = useClip();
  /** 끌어 온 첨부를 받을 메모 */
  const into = useDrag((d) => (d?.over?.startsWith('into:') ? d.over.slice(5) : ''));
  const [, over, half] = useDrag((d) => (d?.over?.startsWith('place:') ? d.over : ''))?.split(':') ?? [];

  useLayoutEffect(() => {
    const el = box.current!;
    const f = () => {
      const w = el.clientWidth;
      setCols(w < 560 ? Math.max(1, Math.floor(w / 158)) : Math.floor(w / 236));
    };
    f();
    const ro = new ResizeObserver(f);
    ro.observe(el);
    const off = installTouchGuard(el);
    return () => { ro.disconnect(); off(); };
  }, []);
  const first = useRef(true);
  useLayoutEffect(() => {
    setLimit(60);
    box.current!.scrollTo(0, 0);
    // 처음 뜰 때는 화면(.main)이 통째로 나타난다
    if (first.current) first.current = false;
    else rise(box.current!);
  }, [resetKey]);
  // 메모가 빠지거나 차례가 바뀌면 남은 메모가 미끄러져 간다. 옛 자리는 화면을 고치기 바로 전에 재어 둔다.
  const order = groups.map((g) => g.notes.map((n) => n.id).join()).join('|');
  const was = useRef({ order, resetKey, view, cols });
  const before = useRef<Spots | null>(null);
  const same = was.current.resetKey === resetKey && was.current.view === view && was.current.cols === cols;
  if (box.current && same && was.current.order !== order && !before.current && !still()) before.current = spots(box.current);
  useLayoutEffect(() => {
    if (before.current && same) glide(box.current!, before.current);
    before.current = null;
    was.current = { order, resetKey, view, cols };
  }, [same, order, resetKey, view, cols]);
  const total = groups.reduce((n, g) => n + g.notes.length, 0);
  useEffect(() => {
    if (!more.current) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setLimit((n) => n + 60), { root: box.current, rootMargin: '1600px' });
    io.observe(more.current);
    return () => io.disconnect();
  }, [limit, total]);

  /** 막대를 잡고 있는 동안 맨 위에 보이는 메모가 언제 것인지 */
  const say = () => {
    const el = box.current!;
    const top = el.getBoundingClientRect().top;
    const at = [...el.querySelectorAll<HTMLElement>('article[data-id]')].find((a) => a.getBoundingClientRect().bottom > top + 24)?.dataset.id;
    const n = at && groups.flatMap((g) => g.notes).find((x) => x.id === at);
    if (!n) return '';
    if (sort === 'title') return (n.title || n.text).trim().slice(0, 8);
    const d = new Date(sort === 'edited' ? n.editedAt : n.createdAt);
    return `${d.getFullYear()}년 ${d.getMonth() + 1}월${sort === 'manual' ? '' : ` ${d.getDate()}일`}`;
  };

  let left = limit;
  const render = (n: Note) => {
    const showFolder = always || (!!home && n.folderId !== home);
    const on = picked.has(n.id);
    const cls = `${cards ? 'card' : 'row'}${on ? ' picked' : ''}${active === n.id ? ' active' : ''}${dragged.split(',').includes(n.id) ? ' dragged' : ''}${over === n.id ? ` drop-${half}` : ''}${into === n.id ? ' into' : ''}${clip?.cut && clip.ids.includes(n.id) ? ' cut' : ''}`;
    return (
      <article key={n.id} className={cls} data-color={n.color} data-id={n.id} data-drop={movable ? `place:${n.id}` : undefined} tabIndex={0} aria-label={n.title || n.text.slice(0, 40) || '메모'}
        onClick={(e) => click(e, n.id)}
        onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) click(e as unknown as React.MouseEvent, n.id); }}
        onPointerDown={(e) => press(e, n)}
        onContextMenu={(e) => { const m = rightClick(e); if (m) menu(n.id, m.at, m.keyboard); }}>
        <Fence small where="메모 카드" of={n}>{cards ? <NoteCard note={n} showFolder={showFolder} /> : <NoteRow note={n} showFolder={showFolder} dense />}</Fence>
        {cards && <PickBadge note={n} on={on} pick={(e) => click({ shiftKey: e.shiftKey, ctrlKey: true, metaKey: false, currentTarget: e.currentTarget } as unknown as React.MouseEvent, n.id)} />}
        <HoverTools note={n} picking={picked.size > 0} openNote={openNote} />
      </article>
    );
  };

  return (
    <>
    <div className={`notes ${view}${view === 'list' ? ' one' : ''}`} ref={box} data-drag-scroll={movable || undefined}>
      {extra}
      {groups.map((g) => {
        if (left <= 0) return null;
        const part = g.notes.slice(0, left);
        left -= part.length;
        const columns: Note[][] = Array.from({ length: cols }, () => []);
        // 카드는 크기가 모두 같으므로 왼쪽부터 차례로 놓으면 줄이 맞는다
        if (view === 'cards') part.forEach((n, i) => columns[i % cols].push(n));
        return (
          <section key={g.title} className={plain && (g.title === '고정됨' || g.title === '메모') ? 'untitled' : undefined}>
            {g.title && !(plain && (g.title === '고정됨' || g.title === '메모')) && <h2>{g.title === '알림이 온 메모' && <Bell size={14} />}{g.title}</h2>}
            {view === 'cards' ? (
              <div className="masonry">{columns.map((c, i) => <div className="col" key={i}>{c.map(render)}</div>)}</div>
            ) : cards ? (
              <div className="col">{part.map(render)}</div>
            ) : (
              <div className="rows">{part.map(render)}</div>
            )}
          </section>
        );
      })}
      {total > limit && <div ref={more} className="more" />}
    </div>
    <ScrollThumb of={box} part={() => (total ? Math.min(1, limit / total) : 1)} need={(f) => setLimit((n) => Math.max(n, Math.ceil(f * total)))} say={say} />
    </>
  );
}

/** 열어 둔 폴더 안의 폴더. 메모를 끌어다 놓을 수도 있다. */
export function FolderRows({ list, go, picks, start }: { list: { f: { id: string; name: string }; n: number }[]; go: (id: string) => void; /** 없으면 고르거나 끌 수 없다 */ picks?: FolderPicks; start: () => void }) {
  const over = useDrag((d) => d?.over ?? null);
  const order = list.map(({ f }) => f.id);
  return (
    <section className="folder-rows" aria-label="하위 폴더">
      {list.map(({ f, n }) => (
        <button type="button" key={f.id} className={`folder-row${over === `folder:${f.id}` ? ' over' : ''}${picks?.ids.has(f.id) ? ' picked' : ''}`} data-drop={`folder:${f.id}`} data-folder={f.id} data-drag-ok aria-pressed={picks?.ids.size ? picks.ids.has(f.id) : undefined}
          onClick={(e) => !clickSuppressed() && !(picks && pickFolder(e, f.id, order, picks)) && go(f.id)}
          onContextMenu={(e) => { const m = rightClick(e); if (m) folderSpot(f.id, picks, m.at, m.keyboard); }}
          onPointerDown={(e) => picks && pressFolder(e, f.id, f.name, picks, start)}>
          <Folder size={19} /><span className="grow">{f.name}</span>{n > 0 && <span className="count">{n}</span>}
        </button>
      ))}
    </section>
  );
}
