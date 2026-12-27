/* 터미널 화면의 명령 */
import type { StartWith } from '../../editor/NoteEditor';
import { folderPath, type Meta, type SortKey } from '../../core/model';
import { dayKey } from '../../core/dates';
import { setSort, setSettings } from '../../core/store';
import { TABS } from '../../core/wikiDocs';
import type { Cmd } from '../keys';
import { flatFolders } from '../menus';
import { sectionKey, type Section } from '../Sidebar';
import type { Command } from '../Terminal';
import { SORTS } from './groups';

interface Doable {
  /** 열어 둔 메모가 있는지 */
  here: boolean;
  /** 두 메모를 나란히 띄웠는지 */
  pair: boolean;
  /** 메모를 둘 넘게 골랐는지 */
  many: boolean;
  /** 암호화한 메모만 연결했다. Drive, 업무위키, Claude용 사본이 없다 */
  lite: boolean;
  /** 이 기기에서 일기와 가계부를 보이는지 */
  diary: boolean;
  dark: ReadonlySet<string>;
  meta: Meta;
  section: Section;
  run: (c: Cmd) => void;
  create: (x: StartWith) => void;
  merge: () => void;
  startAsk: () => void;
  writeDiary: (date: string) => void;
  findBy: () => void;
  goHome: (x: Section) => void;
  menu: () => void;
  settings: (x: true | 'keys') => void;
}
/** 터미널 화면에서 /로 부르는 명령 */
export function commandList({ here, pair, many, lite, diary, dark, meta, section, run, create, merge, startAsk, writeDiary, findBy, goHome, menu, settings }: Doable): Command[] {
  const press = (label: string) => document.querySelector<HTMLElement>(`${pair ? '.edit-pane.on ' : ''}[aria-label="${label}"]`)?.click();
  const own: Command[] = here
    ? [
        { name: '고정', en: 'pin', hint: 'Ctrl+P', run: () => run('pin') },
        { name: '즐겨찾기', en: 'favourite', hint: 'Alt+S', run: () => run('fav') },
        { name: '알림', en: 'remind', run: () => press('리마인더') },
        { name: '읽기', en: 'readonly', hint: 'Alt+R', run: () => run('read') },
        { name: '옮기기', en: 'mv', hint: 'Ctrl+M', run: () => run('move') },
        { name: '보관', en: 'archive', hint: 'Ctrl+E', run: () => run('archive') },
        { name: '삭제', en: 'rm', hint: 'Ctrl+D', run: () => run('trash') },
        { name: '메모에서 찾기', en: 'grep', hint: 'Ctrl+F', run: () => run('find') },
        { name: '날짜 넣기', en: 'date', hint: 'Ctrl+;', run: () => run('date') },
        { name: '시각 넣기', en: 'time', hint: 'Ctrl+Shift+;', run: () => run('time') }
      ]
    : [];
  const place = (name: string, x: Section, hint?: string): Command => ({ name, hint, run: () => goHome(x) });
  return [
    { name: '새 메모', en: 'new', hint: 'Ctrl+N', run: () => create('text') },
    { name: '체크리스트', en: 'check', run: () => create('checklist') },
    { name: '스케치', en: 'draw', run: () => create('draw') },
    { name: '사진', en: 'photo', run: () => create('photo') },
    ...own,
    ...(many ? [{ name: '병합', en: 'merge', run: merge }] : []),
    ...(lite ? [] : [{ name: 'Claude에게 묻기', en: 'claude', hint: 'Alt+C', run: startAsk }]),
    ...(diary ? [{ name: '오늘 일기 쓰기', en: 'diary', run: () => writeDiary(dayKey(new Date())) }] : []),
    { name: '조건으로 찾기', en: 'find', run: findBy },
    { name: '동기화', en: 'sync', hint: 'Ctrl+S', run: () => run('save') },
    place('Inbox', { k: 'inbox' }, 'Alt+1'), place('Reminders', { k: 'reminders' }, 'Alt+2'), { ...place('Favourite', { k: 'favourite' }), en: '별표' }, place('Recent', { k: 'recent' }, 'Alt+3'),
    { ...place('Calendar', { k: 'calendar' }, 'Alt+4'), en: '캘린더' }, ...(lite ? [] : [{ ...place('Proposal', { k: 'suggest' }, 'Alt+5'), en: '제안' }]),
    ...flatFolders(meta.folders).filter(({ f }) => !dark.has(f.id)).map(({ f }) => place(folderPath(meta.folders, f.id), { k: 'folder', id: f.id })),
    ...meta.tags.filter((t) => !t.deleted).map((t) => place(`#${t.name}`, { k: 'tag', id: t.id })),
    ...(diary ? [place('Diary/일기', { k: 'diary' }, 'Alt+6'), { ...place('Diary/가계부', { k: 'ledger' }, 'Alt+7'), en: 'ledger' }] : []),
    ...(lite ? [] : [...TABS.map((t) => place(`Wiki/${t.name}`, { k: 'wiki', id: t.id })), { ...place('Drive', { k: 'drive' }), en: '드롭박스' }]),
    place('Archive', { k: 'archive' }), { ...place('Deleted', { k: 'trash' }), en: 'trash' },
    ...(Object.keys(SORTS) as SortKey[]).map((k): Command => ({ name: `정렬 ${SORTS[k]}`, en: `sort ${k}`, run: () => void setSort(sectionKey(section), k) })),
    { name: '왼쪽 목록', en: 'tree', run: menu },
    { name: '단축키', en: 'keys', hint: 'Ctrl+/', run: () => settings('keys') },
    { name: 'Setting', en: '설정', hint: 'Ctrl+,', run: () => settings(true) },
    { name: '밝게', en: 'light', run: () => void setSettings({ theme: 'light' }) },
    { name: '어둡게', en: 'dark', run: () => void setSettings({ theme: 'dark' }) }
  ];
}
