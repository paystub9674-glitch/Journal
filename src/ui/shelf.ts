import { useSyncExternalStore } from 'react';
import type { CalItem } from '../core/calendar';
import { morningOf, onceAt } from '../core/bells';
import { nameOf } from '../core/calendar';
import { addDays, daysBetween, sameTime } from '../core/dates';
import { getFile, getRec, kvGet, kvSet } from '../core/db';
import { addDriveFolder, copyDrive, driveKey, fetchDrive, isFixed, listDrive, mimeOf, moveDrive, nameOf as baseName, parentOf, removeDrive, UPLOAD_MAX, uploadDrive, why, type DriveItem } from '../core/drive';
import type { FeedEvent } from '../core/ics';
import { josa } from '../core/josa';
import { keepDays, keepFor, keepText, type EventLink, type Note } from '../core/model';
import { canEdit } from '../core/phonecal';
import { formatWhen } from '../core/reminders';
import { addNote, attach, deleteForever, duplicate, getState, moveBell, moveToFolder, placeIn, putAway, remindNotes, setTrashed, syncNow, tieEvent, toast } from '../core/store';
import { tieKey, tieOf } from '../core/ties';
import { editors } from '../editor/current';
import type { Form } from '../pdf/noteFiles';
import { deriveAll } from '../sheet/derive';
import { findEvent } from '../web/feeds';
import { hands, nodeFor, putNode, toDrive, toNote, whyNot, type Carry } from './carry';
import { dayAt, pressStart, type Source } from './dnd';
import { copyEvent, moveEvent } from './events';
import { quietly } from '../core/errors';
import { isOffline } from '../core/net';

/*
 * 클립보드. 메모, 일정, 첨부, Drive의 파일을 화면 오른쪽 아래에 끌어다 올려 두고, 다른 폴더나 캘린더, Drive를 연 다음 끌어 내려놓는다.
 * 올려 둔 것은 가리키기만 한다. 원래 것은 놓을 때까지 그대로이고, 이 기기에만 있다.
 * 꺼내서 옮기거나 복사하거나 이으면 쓴 것만 클립보드에서 빠지고, 남은 것이 없으면 클립보드도 사라진다. 하지 못한 것은 남는다.
 */
export type Bell = NonNullable<CalItem['bell']>;
export type Item =
  /** bell은 캘린더에서 끌어 온 리마인더의 때 */
  | { k: 'note'; key: string; noteId: string; bell?: Bell }
  /** off는 여러 날에 걸친 일정에서 잡은 날이 첫날부터 며칠째인지 */
  | { k: 'event'; key: string; link: EventLink; off: number }
  | { k: 'att'; key: string; noteId: string; attId: string }
  | { k: 'drive'; key: string; item: DriveItem };

export const noteItem = (noteId: string, bell?: Bell): Item => ({ k: 'note', key: bell ? `bell:${noteId}:${bell.at}` : `note:${noteId}`, noteId, ...(bell ? { bell } : {}) });
export const eventItem = (e: FeedEvent, from = e.date): Item => ({ k: 'event', key: `event:${tieKey(tieOf(e))}`, link: tieOf(e), off: daysBetween(e.date, from) });
export const attItem = (c: Carry): Item => ({ k: 'att', key: `att:${c.a.id}`, noteId: c.noteId, attId: c.a.id });
export const driveItem = (item: DriveItem): Item => ({ k: 'drive', key: `drive:${driveKey(item.path)}`, item });

const findNote = (id: string) => getState().notes.find((n) => n.id === id && !n.trashed);
const attOf = (i: Extract<Item, { k: 'att' }>) => findNote(i.noteId)?.attachments.find((a) => a.id === i.attId);
const cut = (s: string) => (s.length > 24 ? `${s.slice(0, 23)}…` : s);
const day = (key: string) => `${Number(key.slice(5, 7))}월 ${Number(key.slice(8))}일`;

/** 화면에 적을 이름과 어디서 왔는지. 그 사이 없어졌으면 null */
export function faceOf(i: Item): { name: string; from: string } | null {
  if (i.k === 'event') return { name: i.link.title || '일정', from: [day(i.link.date), i.link.time].filter(Boolean).join(' ') };
  if (i.k === 'drive') return { name: i.item.name, from: `Drive / ${parentOf(i.item.path).slice(1).replaceAll('/', ' / ')}`.replace(/ \/ $/, '') };
  const n = findNote(i.noteId);
  if (!n) return null;
  if (i.k === 'note') {
    const folder = getState().meta.folders.find((f) => f.id === n.folderId && !f.deleted);
    return { name: nameOf(n), from: i.bell ? `리마인더 ${formatWhen(i.bell.at)}` : folder?.name ?? (n.archived ? 'Archive' : 'Inbox') };
  }
  const a = attOf(i);
  return a ? { name: a.name || '스케치', from: nameOf(n) } : null;
}

/* ---------- 올려 둔 것 ---------- */
const KEY = 'shelf';
let items: Item[] = [];
const subs = new Set<() => void>();
const watch = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const put = (next: Item[]) => {
  items = next;
  subs.forEach((f) => f());
};
export const useShelf = () => useSyncExternalStore(watch, () => items);
export const shelved = () => items;
const save = (next: Item[]) => {
  put(next);
  void kvSet(KEY, next).catch(quietly('클립보드에 올려 둔 것 적기'));
};
let read = false;
/** 앱을 다시 열어도 올려 둔 것이 남아 있게 한다 */
export async function openShelf() {
  if (read) return;
  read = true;
  const was = (await kvGet<Item[]>(KEY).catch(() => undefined)) ?? [];
  if (was.length) put([...items, ...was.filter((x) => !items.some((y) => y.key === x.key))]);
}
export function shelve(list: Item[]) {
  if (!list.length) return;
  save([...list, ...items.filter((x) => !list.some((y) => y.key === x.key) && faceOf(x))]);
  const name = faceOf(list[0])?.name ?? '';
  toast(`${list.length > 1 ? `${list.length}개를` : `‘${cut(name)}’${josa(name, '을')}`} 클립보드에 올렸습니다`);
}
export const unshelve = (keys: string[]) => {
  const next = items.filter((x) => !keys.includes(x.key));
  if (next.length !== items.length) save(next);
};

/* ---------- 놓을 수 있는 곳 ---------- */
/** 달력에 보이는 일정을 찾아 준다. 캘린더가 떠 있을 때만 있다. */
export const onCalendar: { current: ((key: string) => FeedEvent | undefined) | null } = { current: null };

/** 이것을 그 자리에 놓을 수 있는지 */
export function fits(t: string, i: Item): boolean {
  const at = t.indexOf(':');
  const [kind, id] = at < 0 ? [t, ''] : [t.slice(0, at), t.slice(at + 1)];
  const file = i.k === 'att' || (i.k === 'drive' && !i.item.folder && !i.item.web);
  if (kind === 'event') return i.k === 'note';
  if (kind === 'day') return i.k === 'note' || i.k === 'event';
  if (kind === 'calendar') return i.k === 'note' || i.k === 'event';
  if (kind === 'into') return i.k === 'event' || (file && !(i.k === 'att' && i.noteId === id));
  if (kind === 'body') return i.k === 'note' ? i.noteId !== id : file && !(i.k === 'att' && i.noteId === id);
  if (kind === 'folder' || kind === 'inbox' || kind === 'archive') return i.k === 'note' || file;
  if (kind !== 'drive') return false;
  if (i.k !== 'drive') return i.k !== 'event';
  // 지금 있는 폴더나 자기 안에는 놓을 수 없다
  return at < 0 || (driveKey(parentOf(i.item.path)) !== driveKey(id) && !(i.item.folder && `${driveKey(id)}/`.startsWith(`${driveKey(i.item.path)}/`)));
}

/** 손가락이나 커서가 가리킨 자리와 테두리를 그릴 것 */
export function spotAt(x: number, y: number, list: Item[]): [string, Element | null] | null {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  const ok = (t: string | undefined | null, box: Element | null): [string, Element | null] | null => (t && list.some((i) => fits(t, i)) ? [t, box] : null);
  const near = (sel: string) => el.closest<HTMLElement>(sel);
  const ev = near('[data-drop^="event:"]');
  const date = !near('.modal, .side') && !!near('.main.cal') && dayAt(x, y)?.dataset.day;
  const got = ok(ev?.dataset.drop, ev) ?? ok(date ? `day:${date}` : null, null);
  if (got || ev || date) return got;
  const row = near('.list-pane article[data-id]');
  const ed = near('.editor[data-note]');
  const body = near('[data-drop^="body:"]');
  const dir = near('[data-dir]');
  const side = near('.side [data-drop], .folder-row[data-drop]');
  const here = near('.list-pane') && !near('.edit-pane') ? hands.here() : null;
  return ok(row && `into:${row.dataset.id}`, row)
    ?? ok(ed && `into:${ed.dataset.note}`, list.every((i) => i.k === 'event') ? ed : null)
    ?? ok(body?.dataset.drop, null)
    ?? ok(dir && `drive:${dir.dataset.dir}`, dir)
    ?? ok(side?.dataset.drop, null)
    ?? ok(here, near('.list-pane'));
}
const spotFor = (x: number, y: number, list: Item[]) => {
  const got = spotAt(x, y, list);
  // 본문에 파일을 놓으면 놓은 자리에 들어간다
  const id = got?.[0].startsWith('into:') ? got[0].slice(5) : null;
  if (id && !list.every((i) => i.k === 'event') && document.elementFromPoint(x, y)?.closest(`[data-drop="body:${CSS.escape(id)}"]`)) return [`body:${id}`, null] as [string, null];
  return got;
};

/** 클립보드에 있는 것이나 Drive의 줄을 끈다 */
export function carryItems(e: React.PointerEvent, kind: 'shelf' | 'drive', list: () => Item[], o: Pick<Source, 'onHold' | 'onStart'> & { onEnd?: () => void } = {}) {
  pressStart(e, {
    kind, ids: () => list().map((i) => i.key), label: () => { const l = list(); return l.length > 1 ? `${l.length}개` : cut(faceOf(l[0])?.name ?? ''); },
    onHold: o.onHold, onStart: o.onStart,
    where: (x, y) => (kind === 'drive' && document.elementFromPoint(x, y)?.closest('[data-drop="shelf"]') ? 'shelf' : spotFor(x, y, list())),
    accepts: () => true,
    onDwell: (t) => { if (t === 'calendar' || t === 'drive') hands.visit(t); },
    onDrop: (t, ids, at) => {
      const now = list().filter((i) => ids.includes(i.key));
      if (t === 'shelf') shelve(now);
      else void land(t, now, at);
      o.onEnd?.();
    }
  });
}

/* ---------- 묻기 ---------- */
export interface Ask {
  title: string;
  text: string[];
  /** 메모를 어떤 파일로 만들지 고르게 한다 */
  form: boolean;
  go: { label: string; run: (form: Form) => unknown }[];
}
let ask: Ask | null = null;
const askSubs = new Set<() => void>();
const setAsk = (a: Ask | null) => {
  ask = a;
  askSubs.forEach((f) => f());
};
export const useAsk = () => useSyncExternalStore((f) => (askSubs.add(f), () => void askSubs.delete(f)), () => ask);
export const closeAsk = () => setAsk(null);

const countOf = (list: Item[]) => {
  if (list.length === 1) { const { name } = faceOf(list[0]) ?? { name: '' }; return `‘${cut(name)}’${josa(name, '을')}`; }
  const n = (k: (i: Item) => boolean) => list.filter(k).length;
  const [notes, events, files] = [n((i) => i.k === 'note'), n((i) => i.k === 'event'), n((i) => i.k === 'att' || i.k === 'drive')];
  return `${[notes && `메모 ${notes}개`, events && `일정 ${events}개`, files && `파일 ${files}개`].filter(Boolean).join(', ')}를`;
};
const said = (e: unknown, no: string) => toast(isOffline(e) ? '인터넷에 연결되어 있지 않아 하지 못했습니다' : e instanceof Error && e.message ? why(e) : no);

/** 놓았다. 옮길지 복사할지 물어야 하면 묻는다. */
export async function land(t: string, all: Item[], at: { x: number; y: number }): Promise<void> {
  const list = all.filter((i) => fits(t, i) && faceOf(i));
  if (!list.length) return;
  const [kind, id] = t.includes(':') ? [t.slice(0, t.indexOf(':')), t.slice(t.indexOf(':') + 1)] : [t, ''];
  const what = countOf(list);
  if (kind === 'calendar') return toast('Calendar 위에서 잠시 멈추면 달력이 열립니다. 옮길 날짜에 놓으세요');
  if (kind === 'event') return tieAll(list, onCalendar.current?.(id));
  if (kind === 'day') return onDay(id, list);
  if (kind === 'drive' && !t.includes(':')) return hands.pickDir({ what }, (dir) => void land(`drive:${dir}`, list, at));
  if (kind === 'drive') return onDrive(id, list, what);
  if (kind === 'into' || kind === 'body') return onNote(id, list, kind === 'body' ? at : undefined);
  // 폴더, Inbox, Archive
  const to = kind === 'folder' ? id : kind === 'archive' ? 'archive' : null;
  const name = kind === 'folder' ? (getState().meta.folders.find((f) => f.id === id)?.name ?? '폴더') : kind === 'archive' ? 'Archive' : 'Inbox';
  const notes = list.flatMap((i) => (i.k === 'note' ? [i] : []));
  const files = list.flatMap((i) => (i.k === 'att' || i.k === 'drive' ? [i] : []));
  const there = (n: Note | undefined) => !!n && (to === 'archive' ? n.archived && !n.folderId : n.folderId === to && (to !== null || !n.archived));
  const stay = !files.length && notes.every((i) => there(findNote(i.noteId)));
  const go = (copy: boolean) => async () => {
    try {
      if (notes.length && copy) {
        let last = '';
        for (const i of notes) {
          last = await duplicate(i.noteId, placeIn(to));
          unshelve([i.key]);
        }
        toast(`${notes.length > 1 ? `메모 ${notes.length}개를` : what} ‘${name}’에 복사했습니다`, { label: '열기', run: () => hands.open(last) });
      } else if (notes.length) {
        await (to === 'archive' ? putAway(notes.map((i) => i.noteId), true) : moveToFolder(notes.map((i) => i.noteId), to));
        unshelve(notes.map((i) => i.key));
      }
      if (files.length) await asNote(files, to, name, copy);
    } catch (e) { said(e, '하지 못했습니다'); }
  };
  setAsk({
    title: `${what} ‘${name}’${josa(name, '로')}`,
    text: [
      stay ? '이미 그곳에 있어 복사만 할 수 있습니다' : '',
      files.length ? `파일은 ‘${name}’의 새 메모에 넣습니다${files.some((i) => i.k === 'drive') ? '. 이동하면 메모에 잘 올라간 것을 확인한 뒤 Drive에서 지웁니다' : ''}` : ''
    ].filter(Boolean),
    form: false,
    go: [...(stay ? [] : [{ label: '이동', run: go(false) }]), { label: '복사', run: go(true) }]
  });
}

/* ---------- 메모와 일정 잇기 ---------- */
async function tieAll(notes: Item[], e: FeedEvent | null | undefined, one?: string) {
  if (!e) return toast('그 일정을 찾지 못했습니다. 지워졌거나 이 기기에 없는 캘린더의 일정입니다');
  const ids = one ? [one] : notes.flatMap((i) => (i.k === 'note' ? [i.noteId] : []));
  const tied = (id: string) => !!findNote(id)?.events?.some((x) => tieKey(x) === tieKey(tieOf(e)));
  for (const id of ids) await tieEvent(id, e);
  unshelve(notes.filter((i) => tied(one ?? (i.k === 'note' ? i.noteId : ''))).map((i) => i.key));
  // 잠겨진 메모처럼 이을 수 없는 것은 tieEvent가 까닭을 알린다
  if (ids.every(tied)) toast(`${ids.length > 1 ? `메모 ${ids.length}개` : `‘${cut(nameOf(findNote(ids[0])!))}’ 메모`}와 일정 ‘${cut(e.title)}’${josa(e.title, '을')} 이었습니다`);
}

/* ---------- 달력의 날짜 ---------- */
/** 옮길 리마인더. 올려 둔 뒤에 다른 때로 바뀌었으면 지금 것을 따른다. 리마인더가 없어졌으면 null */
function bellOf(i: Extract<Item, { k: 'note' }>): Bell | null {
  const r = findNote(i.noteId)?.reminder;
  if (!i.bell) return null;
  return i.bell.kind !== 'next' ? i.bell : !r ? null : r.repeat === 'none' ? { ...i.bell, at: r.at } : i.bell;
}

async function onDay(date: string, list: Item[]) {
  // 리마인더가 없는 메모는 그날 08시로 건다. 목록에서 바로 끌어 놓을 때와 같다.
  const plain = list.filter((i) => i.k === 'note' && !bellOf(i));
  const bells = list.flatMap((i) => { const b = i.k === 'note' && bellOf(i); return b ? [{ i: i as Extract<Item, { k: 'note' }>, b }] : []; });
  if (plain.length) {
    const at = morningOf(date);
    if (at === null) return toast('이미 지난 날에는 리마인더를 걸 수 없습니다');
    hands.bells();
    await remindNotes(plain.map((i) => (i as Extract<Item, { k: 'note' }>).noteId), at);
    unshelve(plain.map((i) => i.key));
  }
  const events: { i: Item; e: FeedEvent; days: number }[] = [];
  for (const i of list) {
    if (i.k !== 'event') continue;
    const e = await findEvent(i.link);
    if (!e) { toast('그 일정을 찾지 못했습니다. 지워졌거나 이 기기에 없는 캘린더의 일정입니다'); continue; }
    events.push({ i, e, days: daysBetween(addDays(e.date, i.off), date) });
  }
  if (!events.length && !bells.length) return;
  const late = bells.filter(({ b }) => sameTime(b.at, date) <= Date.now());
  if (late.length) return toast(`${formatWhen(sameTime(late[0].b.at, date))}은 이미 지난 때라 리마인더를 걸 수 없습니다`);
  const same = events.every((x) => !x.days) && bells.every(({ b }) => sameTime(b.at, date) === b.at);
  const fixed = events.some(({ e }) => !canEdit(e.feed));
  const again = events.some(({ e }) => e.begin !== undefined) || bells.some(({ i, b }) => b.kind === 'next' && findNote(i.noteId)?.reminder?.repeat !== 'none');
  const move = (scope: 'one' | 'rest' | 'all') => async () => {
    try {
      const gone: string[] = [];
      for (const { i, e, days } of events) if (!days || (await moveEvent(e, days, e.begin === undefined ? 'all' : scope))) gone.push(i.key);
      for (const { i, b } of bells) { await moveBell(i.noteId, b, sameTime(b.at, date), scope !== 'one'); gone.push(i.key); }
      unshelve(gone);
    } catch (e) { said(e, '옮기지 못했습니다'); }
  };
  const copy = async () => {
    try {
      let n = 0;
      for (const { i, e, days } of events) if (await copyEvent(e, days)) { unshelve([i.key]); n++; }
      for (const { i, b } of bells) { hands.bells(); await duplicate(i.noteId, { reminder: onceAt(sameTime(b.at, date)) }); unshelve([i.key]); n++; }
      if (n) toast(`${countOf(list)} ${day(date)}에 복사했습니다`);
    } catch (e) { said(e, '복사하지 못했습니다'); }
  };
  const left = [...events.map((x) => x.i), ...bells.map((x) => x.i)];
  setAsk({
    title: `${countOf(left)} ${day(date)}로`,
    text: [
      same ? '원래 있던 날이라 복사만 할 수 있습니다' : fixed ? '이 캘린더의 일정은 고칠 수 없어 복사만 할 수 있습니다. 복사한 일정은 새 일정을 넣는 캘린더에 만듭니다' : '',
      again ? '되풀이되는 것을 복사하면 이번 것 하나만 만듭니다' : '',
      bells.length ? '리마인더를 복사하면 메모의 사본을 만들어 그날 울리게 합니다' : ''
    ].filter(Boolean),
    form: false,
    go: [
      ...(same || fixed ? [] : again ? [{ label: '이번 것만 이동', run: move('one') }, { label: '이후 모두 이동', run: move('rest') }, ...(events.length ? [{ label: '전체 이동', run: move('all') }] : [])] : [{ label: '이동', run: move('all') }]),
      { label: '복사', run: () => void copy() }
    ]
  });
}

/* ---------- 메모 위 ---------- */
/** Drive의 파일을 받아 메모에 붙인다 */
async function bring(item: DriveItem, noteId: string, at?: { x: number; y: number }) {
  if (item.size > UPLOAD_MAX) throw new Error(`‘${item.name}’${josa(item.name, '은')} 150MB보다 커서 메모에 넣을 수 없습니다`);
  const { blob, rev } = await fetchDrive(item);
  const a = await attach(noteId, new Blob([blob], { type: mimeOf(item.name) }), item.name);
  await putNode(noteId, nodeFor(a), at);
  return { item, rev, noteId, attId: a.id };
}
/** 메모와 첨부가 드롭박스에 다 올라간 것을 보고 나서 Drive의 원본을 지운다. 확인하지 못하면 그대로 둔다. */
async function dropSource(got: Awaited<ReturnType<typeof bring>>[]): Promise<string> {
  const up = async () => { for (const g of got) if (!(await getFile(g.attId))?.uploaded || (await getRec(g.noteId))?.dirty !== false) return false; return true; };
  for (let i = 0; i < 3 && !(await up()); i++) await syncNow();
  if (!(await up())) return '. 메모가 드롭박스에 올라간 것을 확인하지 못해 Drive의 원본은 그대로 두었습니다';
  let left = 0;
  for (const g of got) {
    try {
      const now = (await listDrive(parentOf(g.item.path))).find((x) => driveKey(x.path) === driveKey(g.item.path));
      if (now && now.rev !== g.rev) { left++; continue; }
      if (now) await removeDrive(now);
    } catch { left++; }
  }
  return left ? `. Drive의 원본 ${left}개는 지우지 못해 그대로 두었습니다` : '';
}

type FileItem = Extract<Item, { k: 'att' | 'drive' }>;
/** @returns 덧붙일 말 */
async function fill(noteId: string, files: FileItem[], copy: boolean, at?: { x: number; y: number }): Promise<string> {
  const got: Awaited<ReturnType<typeof bring>>[] = [];
  for (const i of files) {
    if (i.k === 'drive') got.push(await bring(i.item, noteId, at));
    else {
      const a = attOf(i);
      if (!a) throw new Error('그 사이에 지워진 파일입니다');
      await toNote({ noteId: i.noteId, a }, noteId, at, copy);
    }
    unshelve([i.key]);
  }
  void deriveAll();
  if (!got.length) return '';
  // 앱이 쓰는 폴더의 파일은 지울 수 없다
  const free = got.filter((g) => !isFixed(g.item.path));
  const more = !copy && free.length ? await dropSource(free) : '';
  hands.drive();
  return more;
}

async function asNote(files: FileItem[], to: string | null, name: string, copy: boolean) {
  toast('새 메모에 넣는 중입니다');
  const n = await addNote(placeIn(to));
  try {
    const more = await fill(n.id, files, copy);
    toast(`${files.length > 1 ? `파일 ${files.length}개를` : countOfFile(files[0])} ‘${name}’의 새 메모에 넣었습니다${more}`, { label: '열기', run: () => hands.open(n.id) });
  } catch (e) {
    if (!findNote(n.id)?.attachments.length) await deleteForever([n.id]);
    throw e;
  }
}
const countOfFile = (i: FileItem) => { const name = i.k === 'drive' ? i.item.name : (attOf(i)?.name ?? '파일'); return `‘${cut(name)}’${josa(name, '을')}`; };

async function onNote(id: string, list: Item[], at?: { x: number; y: number }) {
  const to = findNote(id);
  if (!to) return;
  const notes = list.flatMap((i) => (i.k === 'note' ? [i.noteId] : []));
  const editor = at && editors.get(id);
  if (notes.length && editor) {
    editor.link(notes.map((x) => ({ id: x, name: nameOf(findNote(x)!) })), at.x, at.y);
    unshelve(list.flatMap((i) => (i.k === 'note' ? [i.key] : [])));
  }
  for (const i of list) if (i.k === 'event') await tieAll([i], await findEvent(i.link), id);
  const files = list.flatMap((i) => (i.k === 'att' || i.k === 'drive' ? [i] : []));
  if (!files.length) return;
  const no = whyNot(to);
  if (no) return toast(no);
  const go = (copy: boolean) => async () => {
    try {
      toast('메모에 넣는 중입니다');
      const names = files.length > 1 ? `파일 ${files.length}개를` : countOfFile(files[0]);
      const more = await fill(id, files, copy, at);
      toast(`${names} ‘${cut(nameOf(findNote(id)!))}’ 메모${copy ? '에 복사했습니다' : '로 옮겼습니다'}${more}`, { label: '열기', run: () => hands.open(id) });
    } catch (e) { said(e, '넣지 못했습니다'); }
  };
  const drive = files.some((i) => i.k === 'drive');
  setAsk({
    title: `${countOf(files)} ‘${cut(nameOf(to))}’ 메모로`,
    text: drive ? ['이동하면 메모에 잘 올라간 것을 확인한 뒤 Drive에서 지웁니다'] : [],
    form: false,
    go: [{ label: '이동', run: go(false) }, { label: '복사', run: go(true) }]
  });
}

/* ---------- Drive ---------- */
/** 같은 이름의 폴더가 있으면 번호를 붙인다 */
async function freshDir(dir: string, name: string): Promise<string> {
  const taken = new Set((await listDrive(dir)).map((x) => driveKey(x.name)));
  let [now, n] = [name, 1];
  while (taken.has(driveKey(now))) now = `${name} (${++n})`;
  await addDriveFolder(dir, now);
  return `${dir}/${now}`;
}

async function onDrive(dir: string, list: Item[], what: string) {
  const where = baseName(dir) || 'Drive';
  const notes = list.flatMap((i) => (i.k === 'note' ? [i] : []));
  const shut = notes.filter((i) => findNote(i.noteId)?.locked);
  if (shut.length && !getState().unlocked) return toast('잠겨진 메모입니다. 먼저 잠금을 풀어 주세요');
  const go = (copy: boolean) => async (form: Form) => {
    const bad: string[] = [];
    let done = 0;
    for (const i of list) {
      try {
        if (i.k === 'drive') {
          await (copy ? copyDrive : moveDrive)(i.item, dir);
        } else if (i.k === 'att') {
          const a = attOf(i);
          if (!a) throw new Error('그 사이에 지워진 파일입니다');
          // 옮기지 못한 까닭은 toDrive가 알린다
          if (!(await toDrive({ noteId: i.noteId, a }, dir, copy))) continue;
        } else if (i.k === 'note') {
          toast(`${countOf([i])} 파일로 만들어 올리는 중입니다`);
          const { noteToFiles } = await import('../pdf/noteFiles');
          const made = await noteToFiles(i.noteId, form, true);
          const at = made.files.length > 1 ? await freshDir(dir, made.name) : dir;
          for (const f of made.files) await uploadDrive(at, f);
          if (!copy) await setTrashed([i.noteId], true);
        }
        unshelve([i.key]);
        done++;
      } catch (e) { bad.push(e instanceof Error ? why(e) : '하지 못했습니다'); }
    }
    hands.drive();
    if (bad.length) toast(`${done ? `${done}개는 ${copy ? '복사' : '이동'}했고 ` : ''}${bad.length}개는 하지 못했습니다(${bad[0]})`);
    else if (done && !(list.length === 1 && list[0].k === 'att')) toast(`${what} Drive의 ‘${where}’ 폴더${copy ? '에 복사했습니다' : `로 옮겼습니다${notes.length ? `. 메모는 Deleted에 ${keepFor(getState().meta)}남습니다` : ''}`}`);
  };
  const tied = list.some((i) => i.k === 'drive' && isFixed(i.item.path));
  setAsk({
    title: `${what} Drive의 ‘${where}’ 폴더로`,
    text: [
      notes.some((i) => { const n = findNote(i.noteId)!; return n.attachments.length || n.locked || Object.values(n.web ?? {}).some((w) => w.file); }) ? '첨부가 있는 메모는 제목과 같은 이름의 폴더를 만들어 첨부와 함께 넣습니다' : '',
      shut.length ? '잠겨진 메모는 풀린 글로 저장되어 Drive에서는 잠기지 않습니다' : '',
      notes.length ? `이동하면 메모는 Deleted로 가고 ${keepDays(getState().meta) ? `${keepText(keepDays(getState().meta))} 뒤에 완전히 지워집니다` : '직접 비울 때까지 남습니다'}` : '',
      tied ? '앱이 쓰는 폴더의 파일은 복사만 할 수 있습니다' : ''
    ].filter(Boolean),
    form: notes.length > 0,
    go: [...(tied ? [] : [{ label: '이동', run: go(false) }]), { label: '복사', run: go(true) }]
  });
}
