/* 목록에 무엇을 어떤 차례로 보일지. 화면을 그리지 않는다 */
import { allKeywords, derivedText, placeOf, awayAt, folderOrder, type SortKey, type Note, type Meta, type Folder as FolderDef } from '../../core/model';
import { dayKey } from '../../core/dates';
import { filler } from '../../core/diary';
import { passes, withChildren, type Filter } from '../../core/filter';
import { nextDue } from '../../core/reminders';
import { isAway } from '../../core/store';
import { TABS } from '../../core/wikiDocs';
import { compareNotes, type Section } from '../Sidebar';

export const SORTS: Record<SortKey, string> = { created: '최근 작성순', edited: '최근 수정순', title: '제목순', manual: '사용자 지정' };
/** Recent에 보여 줄 메모 수 */
const RECENT = 200;
/** 고친 날에 따라 나눈다 */
function recentGroups(list: Note[]): { title: string; notes: Note[] }[] {
  const ago = (days: number) => { const d = new Date(); d.setDate(d.getDate() - days); return dayKey(d); };
  const steps: [string, string][] = [[ago(0), '오늘'], [ago(1), '어제'], [ago(7), '지난 7일'], [ago(30), '지난 30일'], ['', '그 이전']];
  const out = steps.map(([, title]) => ({ title, notes: [] as Note[] }));
  for (const n of list) out[steps.findIndex(([from]) => dayKey(new Date(n.editedAt)) >= from)].notes.push(n);
  return out.filter((g) => g.notes.length);
}

interface Seen {
  notes: Note[];
  meta: Meta;
  section: Section;
  /** 찾을 말 */
  needle: string;
  /** 찾는 중이면 보고 있던 자리와 상관없이 모두에서 찾는다 */
  searching: boolean;
  filters: Filter[];
  /** 고른 메모 안에서만 찾을 때 그 메모들 */
  within: string[] | null;
  sorted: SortKey;
}
/** 목록에 보일 메모를 고르고 묶음으로 나눈다. 빈 묶음은 내지 않지만 Deleted는 비어 있어도 하나를 낸다. */
export function groupNotes({ notes, meta, section, needle, searching, filters, within, sorted }: Seen): { title: string; notes: Note[] }[] {
  const words = needle.toLowerCase().split(/\s+/).filter(Boolean);
  const pass = passes(filters, meta.folders);
  const folderSet = section.k === 'folder' ? withChildren(meta.folders, section.id) : null;
  const tagNames = new Map(meta.tags.filter((t) => !t.deleted).map((t) => [t.id, `#${t.name.toLowerCase()}`]));
  const live = new Set(meta.folders.filter((f) => !f.deleted).map((f) => f.id));
  const fill = searching ? filler(notes) : null;
  const inSection = (n: Note) => {
    if (searching) {
      if (section.k === 'trash' ? !n.trashed : n.trashed) return false;
      if (!pass(n) || (within && !within.includes(n.id))) return false;
      const paid = n.ledger && fill!(n.ledger);
      const read = `${allKeywords(n).join('\n')}\n${derivedText(n)}\n${paid ? `${paid.shop}\n${paid.item}\n${paid.category}` : ''}`.toLowerCase();
      return words.every(
        (w) => n.title.toLowerCase().includes(w) || n.text.toLowerCase().includes(w) || read.includes(w) || n.tags.some((t) => tagNames.get(t)?.includes(w))
      );
    }
    if (n.trashed) return section.k === 'trash';
    switch (section.k) {
      case 'trash': return false;
      case 'archive': return isAway(n);
      case 'favourite': return !!n.fav;
      case 'reminders': return nextDue(n) !== null || n.firedAt !== null;
      case 'folder': return !!n.folderId && folderSet!.has(n.folderId) && (n.archived || (!n.surfaced && !n.pinned));
      case 'recent': return !n.ledger;
      case 'tag': return n.tags.includes(section.id);
      default: return placeOf(n, live) === 'inbox';
    }
  };
  const list = notes.filter(inSection).sort(compareNotes(sorted));
  if (section.k === 'trash') return [{ title: '', notes: list }];
  if (section.k === 'archive' && !searching) {
    const late = [...list].sort((a, b) => awayAt(b) - awayAt(a));
    const inFolder = (n: Note) => !!n.folderId && live.has(n.folderId);
    return [
      { title: '폴더에 없는 메모', notes: late.filter((n) => !inFolder(n)) },
      { title: '폴더에 있는 메모', notes: late.filter(inFolder) }
    ].filter((g) => g.notes.length);
  }
  if ((section.k === 'folder' || section.k === 'favourite') && !searching) return list.length ? [{ title: '', notes: list }] : [];
  if (section.k === 'reminders' && !searching) {
    const due = list.filter((n) => nextDue(n) !== null && !n.firedAt).sort((a, b) => nextDue(a)! - nextDue(b)!);
    return [
      { title: '확인할 알림', notes: list.filter((n) => n.firedAt).sort((a, b) => b.firedAt! - a.firedAt!) },
      { title: '예정', notes: due }
    ].filter((g) => g.notes.length);
  }
  if (section.k === 'recent' && !searching) return recentGroups(list.sort(compareNotes('edited')).slice(0, RECENT));
  // 가계부 내역은 언제나 보관된 것이지만 고정하거나 알림이 울리면 위에 나온다
  const away = isAway;
  const pinned = list.filter((n) => n.pinned && !away(n));
  const fired = list.filter((n) => n.firedAt && !n.pinned && !away(n)).sort((a, b) => b.firedAt! - a.firedAt!);
  const plain = list.filter((n) => !n.firedAt && !n.pinned && !away(n));
  const rest = plain.filter((n) => !n.ledger);
  const paid = plain.filter((n) => n.ledger);
  const arch = list.filter(away);
  const g = [
    { title: '고정됨', notes: pinned },
    { title: '알림이 온 메모', notes: fired },
    { title: fired.length || pinned.length || arch.length || paid.length ? '메모' : '', notes: rest },
    { title: '가계부', notes: paid },
    { title: 'Archive', notes: arch }
  ];
  return g.filter((x) => x.notes.length);
}

/** 열어 둔 폴더의 바로 아래 폴더와, 그 안에 바로 든 메모의 수 */
export function foldersIn(folders: FolderDef[], notes: Note[], section: Section): { f: FolderDef; n: number }[] {
  if (section.k !== 'folder') return [];
  return folders
    .filter((f) => !f.deleted && f.parentId === section.id)
    .sort(folderOrder)
    .map((f) => ({ f, n: notes.filter((x) => x.folderId === f.id && placeOf(x, new Set([f.id])) === 'folder').length }));
}

/** 목록의 제목. page: 업무위키의 쪽 이름까지 적는다 */
export function titleOf({ meta, section, needle, filters, within }: Pick<Seen, 'meta' | 'section' | 'needle' | 'filters' | 'within'>, page: boolean): string {
  return within ? `고른 메모 ${within.length}개에서 ${needle ? `‘${needle}’ ` : ''}찾기`
    : needle ? `‘${needle}’ 찾기`
    : filters.length ? '찾은 메모'
    : section.k === 'folder' ? (meta.folders.find((f) => f.id === section.id)?.name ?? '폴더')
    : section.k === 'tag' ? `#${meta.tags.find((t) => t.id === section.id)?.name ?? ''}`
    : page && section.k === 'wiki' ? (TABS.find((t) => t.id === section.id)?.name ?? 'Wiki')
    : { inbox: 'Inbox', reminders: 'Reminders', favourite: 'Favourite', recent: 'Recent', calendar: 'Calendar', suggest: 'Proposal', diary: '일기', ledger: '가계부', archive: 'Archive', trash: 'Deleted', wiki: 'Wiki', drive: 'Drive' }[section.k];
}
