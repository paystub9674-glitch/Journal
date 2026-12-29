/* 원래 메모와 방의 메모를 맞춘다. 원래 열쇠가 있고 드롭박스 전체를 보는 기기가 동기화할 때마다 한다 */
import { allFeeds, allRecs, editVersions, getFile, getRec, hasFile, kvDrop, kvGet, kvSet, kvUpdate, putFile, updateRec, versionsOf, type Rec } from '../db';
import { DbxError, pool, type Entry } from '../dropbox';
import { plainIcs, type EventEdit } from '../ics';
import { isDead, loadGone, mark, unbury, type GoneMap } from '../gone';
import { heldByVersions, pushVersions, snapshot } from '../history';
import { log } from '../log';
import { mergeNote, sameNote } from '../merge';
import { allowed, emptyMeta, folderTree, inReach, insideOf, isBlank, isRoot, newNote, noteFiles, NOTES, type Folder, type Meta, type Note } from '../model';
import { canEdit, plainFeeds } from '../phonecal';
import { hash } from '../records';
import { RoomLostError as RoomLost, type SafeBox } from '../safe';
import { fixEdit, readJson } from '../shape';
import { apart, markBad, onlyThis, parseNote } from '../sync/bad';
import { landEdit, pushEdits, waitingEdits } from '../sync/events';
import { pushGone } from '../sync/gone';
import { loadMeta, queueDelete } from '../sync/meta';
import { fetchNote, leaveCopy, pushFiles, pushNotes } from '../sync/notes';
import { EDITS, FILES, META, ROOT, feedIdOf, feedPath, filePath, noteIdOf, notePath } from '../sync/paths';
import { isThin } from '../thin';
import { KEEP, PASS, editRooms, loadRooms, readLook, roomBox, rootKey, type Room } from './info';
import { keepPass } from './pass';
import { dropSecond } from './second';
import { TEXT, alike, bare, baseOf, hashes, pick, signer, type Signer } from './stamp';

/*
 * 한 번 도는 차례. 어디서 끊겨도 잃는 글이 없도록 언제나 가져온 다음에 건넨다.
 *   1. 방에서 바뀐 메모와 일정을 받아 원래 것에 합친다. 새로 온 파일이 있으면 그것부터 넣는다
 *   2. 합친 것을 원래 자리에 올린다
 *   3. 올라간 메모만 방에 새로 적는다. Inbox나 허가한 폴더에서 나간 메모는 방에서 지운다
 * 방에서 메모가 없어진 것만으로 원래 메모를 지우는 일은 없다.
 */
/** 이 기기가 그 방에서 본 것. 없어져도 다시 살펴볼 뿐 달라지는 것은 없다 */
interface Seen {
  cursor: string | null;
  /** rev: 방에 있는 메모의 판, m: 그것을 적을 때 원래 메모의 판. 방에서 고쳐 다시 적어야 하면 null, hold: 아직 빈 메모라 두고 본다 */
  notes: Record<string, { rev: string; m: string | null; hold?: true }>;
  /** 방에 있는 파일과 이 기기가 처음 본 때 */
  files: Record<string, number>;
  /** 방에 있는 캘린더의 판과, 그것이 원래 쪽의 어느 판인지(STAMP). 모르면 null */
  feeds?: Record<string, { rev: string; of: string | null }>;
  /** 마지막으로 적은 폴더 목록 */
  meta: string;
  /** 다음에 다시 볼 메모 */
  again: string[];
  /** 닫은 방이면 그 방을 연 화면을 끊은 때 */
  shut?: number;
  /** 드롭박스에서 지운 방 */
  gone?: true;
}
const fresh = (): Seen => ({ cursor: null, notes: {}, files: {}, meta: '', again: [] });
const keyOf = (id: string) => `room:${id}`;

interface Crossing {
  box: SafeBox;
  far: SafeBox;
  room: Room;
  seen: Seen;
  sign: Signer;
  /** 앞서 쓰던 방의 표를 확인한다 */
  signed: (room: string) => Signer;
  /** 허가한 폴더와 그 안의 폴더 */
  inside: Set<string>;
  /** 있는 폴더 전부 */
  live: Set<string>;
  /** 일정을 고칠 수 있는 캘린더 */
  open: Set<string>;
  gone: GoneMap;
  /** 이미 방에 건넨 메모들이 쓰는 파일 */
  known: Set<string>;
}

/** 메모와 파일을 건네는 동안 화면에 알린다. 다 건넸으면 null */
export interface Carry { what: 'notes' | 'files'; done: number; all: number }
let onCarry: (c: Carry | null) => void = () => {};
export const setCarry = (f: typeof onCarry) => (onCarry = f);

/* ---------- 볼 수 있는 것 ---------- */
const treeIds = (all: Folder[]) => new Set(folderTree(all).map((f) => f.id));
/** 방에 넣을 메모인지. @param had 이미 방에 있으면 글을 모두 지워도 둔다 */
const fits = (c: Pick<Crossing, 'inside' | 'live'>, n: Note, had: boolean) => inReach(n, c.inside, c.live) && (had || !isBlank(n));

/** 방에 적을 폴더와 캘린더의 목록. 허가하지 않은 폴더는 이름도 넣지 않는다 */
export function roomMeta(meta: Meta, inside: Set<string>, tags: Set<string>): Meta {
  const tree = folderTree(meta.folders);
  const top = (f: Folder): string => {
    for (let p: Folder | undefined = f; p; p = tree.find((x) => x.id === p!.parentId)) if (isRoot(p.id)) return p.id;
    return NOTES;
  };
  const feeds = plainFeeds(meta.feeds);
  const presets = meta.presets?.map((p) => ({ ...p, has: p.has.filter((id) => feeds.some((f) => f.id === id)) })).filter((p) => !p.deleted && p.has.length);
  return {
    ...emptyMeta(),
    feeds,
    ...(presets?.length ? { presets } : {}),
    allow: (meta.allow ?? []).filter((a) => a.on && inside.has(a.id)),
    folders: tree.filter((f) => inside.has(f.id) && !isRoot(f.id)).map(({ id, name, parentId, rank, updatedAt }) => ({ id, name, parentId: parentId && (inside.has(parentId) || isRoot(parentId)) ? parentId : top({ id, name, parentId, updatedAt }), ...(rank === undefined ? {} : { rank }), updatedAt })),
    tags: meta.tags.filter((t) => !t.deleted && tags.has(t.id)),
    sorts: (meta.sorts ?? []).filter((s) => s.id === '*' || s.id === 'inbox' || inside.has(s.id.replace(/^folder:/, '')))
  };
}

/* ---------- 가져오기 ---------- */
const equal = async (a: Blob, b: Blob) => {
  if (a.size !== b.size) return false;
  const [x, y] = [new Uint8Array(await a.arrayBuffer()), new Uint8Array(await b.arrayBuffer())];
  return x.every((v, i) => v === y[i]);
};
const orNull = <T>(p: Promise<T>) => p.catch((e) => { if (e instanceof DbxError && e.notFound) return null; throw e; });
const here = async (c: Crossing, f: string) => (await hasFile(f)) || !!(await orNull(c.box.meta(filePath(f))));

/**
 * 방에서 새로 붙은 파일을 가져온다. 원래 쪽에 같은 이름의 다른 파일이 있으면 떼어 낸다.
 * 다른 메모의 파일 이름을 적어 보내면 다음에 그 파일을 방에 넣어 주게 되기 때문이다.
 * @returns 떼어 낼 파일
 */
async function takeFiles(c: Crossing, ids: string[]): Promise<Set<string>> {
  const no = new Set<string>();
  for (const f of ids) {
    if (c.known.has(f)) continue;
    const got = f in c.seen.files ? await orNull(c.far.download(filePath(f))) : null;
    const mine = (await getFile(f))?.blob ?? (await orNull(c.box.download(filePath(f))))?.blob;
    if (mine) {
      if (!got || !(await equal(mine, got.blob))) no.add(f);
    } else if (got) await putFile({ id: f, blob: got.blob, uploaded: false });
  }
  return no;
}
function without(n: Note, no: Set<string>): Note {
  if (!no.size) return n;
  const { web, ...rest } = n;
  return {
    ...rest,
    attachments: n.attachments.filter((a) => !no.has(a.id)).map((a) => { if (!a.ink || !no.has(a.ink)) return a; const { ink: _, ...b } = a; return b; }),
    ...(web && { web: Object.fromEntries(Object.entries(web).map(([u, w]) => { if (!w.file || !no.has(w.file.id)) return [u, w]; const { file: _, ...p } = w; return [u, p]; })) })
  };
}

/** 허가한 폴더가 아니면 Inbox에 둔다 */
const housed = (c: Crossing, n: Note): Note => (!n.folderId || c.inside.has(n.folderId) ? n : { ...n, folderId: null, archived: false, archivedAt: null, surfaced: null });
/** 이어서 쓰는 동안에는 이만큼에 한 번만 이전 버전을 남긴다 */
const REST = 10 * 60_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PLACE = ['folderId', 'archived', 'archivedAt', 'surfaced', 'filedAt', 'pinned'] as const;

/** 방에서 고친 메모 하나를 원래 메모에 합친다. @returns 아직 할 수 없으면 false */
async function takeNote(c: Crossing, id: string): Promise<boolean> {
  const d = await orNull(c.far.download(notePath(id)));
  if (!d) return delete c.seen.notes[id];
  const got = await parseNote(d.blob).catch((e) => { if (onlyThis(e)) return null; throw e; });
  const redo = () => { c.seen.notes[id] = { rev: d.rev, m: null }; return true; };
  // 읽을 수 없으면 원래 메모로 다시 적는다
  if (!got || got.id.toLowerCase() !== id) return redo();
  const now = hashes(got);
  // 앞서 쓰던 방에서 고치고 올리지 못한 글을 들고 왔다
  const late = c.room.was?.find((r) => r === got.room?.of);
  const h = got.room?.h && got.room.s === (late ? c.signed(late) : c.sign)(id, got.room.h) ? got.room.h : null;
  // 다리가 적은 그대로다
  if (h && alike(now, h)) {
    if (late) return redo();
    c.seen.notes[id] = { rev: d.rev, m: got.room!.rev ?? null };
    return true;
  }
  const wrote = !h || !alike(now, h, TEXT);
  let rec = await getRec(id);
  if (rec && isThin(rec.note)) {
    await fetchNote(c.box, id);
    rec = await getRec(id);
    if (rec && isThin(rec.note)) return false;
  }
  const g = c.gone[id];
  const copy = async (n: Note, key: Note, why: string) => {
    const at = `copy-${hash(`${c.room.id}\n${id}\n${mark(key)}`)}`;
    if (!isBlank(n) && !isDead(c.gone[at])) await leaveCopy(housed(c, { ...n, id, born: c.room.id }), n.web, at, why);
  };
  const plain = async (from: Note | null) => {
    const had = new Set(from ? noteFiles(from) : []);
    const n = { ...pick(got) } as Note;
    return without(n, await takeFiles(c, noteFiles(n).filter((f) => !had.has(f))));
  };

  if (!rec) {
    // 원래 쪽에서 지운 글 그대로거나, 색처럼 작은 것만 바꿨다
    if ((h && !wrote) || (isDead(g) && g.h.includes(mark(got)))) return redo();
    if (isBlank(got)) {
      c.seen.notes[id] = { rev: d.rev, m: null, ...(got.trashed ? {} : { hold: true }) };
      return true;
    }
    const n = newNote(await plain(null));
    // 되살린 것이 아닌데 지운 메모의 이름을 쓰거나, 앱이 붙이는 이름이 아니면 새 이름을 준다
    if (!h && (isDead(g) || !UUID.test(id))) await copy(n, got, '1차 로그인한 화면에서 온 메모입니다');
    else {
      const note: Note = housed(c, { ...n, id, born: c.room.id });
      await unbury([id]);
      await updateRec(id, (r) => r ?? { id, note, base: null, rev: null, dirty: true, lent: { m: mark(note), room: c.room.id } });
      await log(h ? 'kept' : 'new', [note], h ? '이 메모를 지우는 사이 1차 로그인한 화면에서 고친 글이 있어 남겼습니다' : '1차 로그인한 화면에서 썼습니다');
    }
    return redo();
  }

  // 이 방에 건넨 적도 없고 이 방에서 만든 것도 아니다. 원래 메모는 건드리지 않는다
  if (!h && !(rec.note.born && [c.room.id, ...(c.room.was ?? [])].includes(rec.note.born))) {
    await copy(newNote(await plain(null)), got, '1차 로그인한 화면에서 온 메모입니다');
    return redo();
  }
  // 이 기기가 아직 받지 못한 판이 있으면 받은 다음에 한다. 옛것과 합치면 새로 고친 글이 되돌아간다
  if (rec.rev && got.room?.rev !== rec.rev && (await orNull(c.box.meta(notePath(id))))?.rev !== rec.rev) return false;
  if (rec.note.locked) {
    // 잠겨진 메모에 풀린 글을 적지 않는다
    if (wrote) await copy(newNote(await plain(null)), got, '메모를 잠그는 사이 1차 로그인한 화면에서 고친 글입니다');
    return redo();
  }

  const theirs = await plain(rec.note);
  let [lost, was, left]: [Note | null, Note | null, string[]] = [null, null, []];
  await updateRec(id, (r) => {
    [lost, was, left] = [null, null, []];
    if (!r || r.note.locked) return undefined;
    const them: Note = { ...bare(r.note), ...theirs };
    // 볼 수 없는 폴더로 옮길 수는 없다. 지운 폴더에 들어 있어 Inbox에 보이던 메모는 그대로 둔다
    if (them.folderId && them.folderId !== r.note.folderId && !c.inside.has(them.folderId)) for (const k of PLACE) (them as unknown as Record<string, unknown>)[k] = r.note[k];
    const m = mergeNote(baseOf(r.note, them, h, got.room?.past ?? []), r.note, them);
    lost = m.loser;
    if (sameNote(m.note, r.note)) return undefined;
    if (mark(m.note) !== mark(r.note) && !isBlank(r.note)) was = r.note;
    const kept = new Set(noteFiles(m.note));
    left = noteFiles(r.note).filter((f) => !kept.has(f));
    // 이 기기에서 쓰고 아직 올리지 않은 글이 섞였는지
    const own = r.dirty && r.lent?.m !== mark(r.note) && (!r.base || mark(r.base) !== mark(r.note));
    return { ...r, note: m.note, dirty: true, lent: own ? undefined : { m: mark(m.note), room: c.room.id } };
  });
  if (was) {
    const last = Math.max(0, ...(await versionsOf(id)).map((v) => v.saved));
    if (got.updatedAt - last > REST || !got.room?.past?.includes(mark(was))) {
      // 어느 기기가 해도 같은 이름이 되게 때를 정한다
      await editVersions([snapshot(was, got.updatedAt)]);
      await log('edit', [was], '1차 로그인한 화면에서 고쳤습니다');
    }
  }
  if (lost) await copy(lost, lost, '1차 로그인한 화면과 다른 기기에서 같은 메모를 함께 고쳐 밀려난 글을 따로 남겼습니다');
  if (left.length) {
    const used = new Set((await allRecs()).flatMap((r) => noteFiles(r.note)));
    const free = left.filter((f) => !used.has(f));
    if (free.length && !(await heldByVersions(id, free))) await queueDelete(free.map(filePath));
  }
  return redo();
}

/** 방에서 고친 일정을 가져온다. 다리를 놓는 기기가 여럿이면 방에서 지운 기기가 맡는다. 지우고 옮기기 전에 앱이 꺼질 수 있어 먼저 적어 둔다 */
async function takeEvents(c: Crossing, entries: Iterable<Entry>) {
  const land = async (e: EventEdit) => {
    await landEdit(e);
    // 고친 대로든, 고칠 수 없어 원래대로든 방의 캘린더를 다시 적는다
    const had = c.seen.feeds?.[e.feed];
    if (had) had.of = '';
    await kvUpdate<EventEdit[]>('roomEdits', [], (l) => l.filter((x) => x.id !== e.id));
  };
  for (const e of (await kvGet<EventEdit[]>('roomEdits')) ?? []) await land(e);
  for (const e of entries) {
    if (e['.tag'] !== 'file' || !e.path_lower.startsWith(EDITS)) continue;
    const d = await orNull(c.far.download(e.path_lower));
    const edit = d && readJson(await d.blob.text(), fixEdit);
    const ok = !!edit && c.open.has(edit.feed);
    if (ok) await kvUpdate<EventEdit[]>('roomEdits', [], (l) => [...l, edit]);
    const mine = !!d && (await c.far.removeAt(e.path_lower, d.rev)) === 'done';
    if (ok && mine) await land(edit);
    else if (ok) await kvUpdate<EventEdit[]>('roomEdits', [], (l) => l.filter((x) => x.id !== edit.id));
  }
}

async function collect(c: Crossing): Promise<void> {
  const { seen } = c;
  let page: { entries: Entry[]; cursor: string };
  try {
    page = await c.far.list(ROOT, seen.cursor);
  } catch (e) {
    if (!(e instanceof DbxError && e.reset)) throw e;
    seen.cursor = null;
    page = await c.far.list(ROOT, null);
  }
  const latest = new Map(page.entries.map((e) => [e.path_lower, e]));
  if (!seen.cursor) {
    // 전체 목록에 없는 것은 방에 없다
    for (const id of Object.keys(seen.notes)) if (!latest.has(notePath(id))) delete seen.notes[id];
    for (const f of Object.keys(seen.files)) if (!latest.has(filePath(f))) delete seen.files[f];
    for (const f of Object.keys(seen.feeds ?? {})) if (!latest.has(feedPath(f))) delete seen.feeds![f];
    if (!latest.has(META)) seen.meta = '';
  }
  const more = await askedAgain(c);
  const todo = new Set([...seen.again, ...more.filter((id) => seen.notes[id])]);
  const files: string[] = [];
  for (const e of latest.values()) {
    const [id, live, feed] = [noteIdOf(e.path_lower), e['.tag'] === 'file', feedIdOf(e.path_lower)];
    if (feed) {
      if (!live) delete seen.feeds?.[feed];
      else if (seen.feeds?.[feed]?.rev !== e.rev) (seen.feeds ??= {})[feed] = { rev: e.rev!, of: null };
    } else if (id && !live) (delete seen.notes[id], todo.delete(id));
    else if (id && seen.notes[id]?.rev !== e.rev) todo.add(id);
    else if (e.path_lower.startsWith(FILES)) {
      const f = e.path_lower.slice(FILES.length);
      if (!live) delete seen.files[f];
      else if (!(f in seen.files)) (files.push(f), (seen.files[f] = Date.now()));
    } else if (e.path_lower === META && !live) seen.meta = '';
    else if (e.path_lower === PASS) await kvDrop(`pass:${c.room.id}`);
  }
  const again: string[] = [];
  if (todo.size) c.known = new Set((await allRecs()).filter((r) => seen.notes[r.id] && fits(c, r.note, true)).flatMap((r) => noteFiles(r.note)));
  for (const id of todo)
    try {
      if (!(await takeNote(c, id))) again.push(id);
      else await apart(where(id), async () => {});
    } catch (e) {
      if (!onlyThis(e)) throw e;
      again.push(id);
      await markBad(where(id), e);
    }
  // 메모보다 늦게 올라온 파일
  const late = new Set((await allRecs()).filter((r) => seen.notes[r.id]).flatMap((r) => noteFiles(r.note)));
  for (const f of files) if (late.has(f) && !(await here(c, f))) await takeFiles(c, [f]);
  await takeEvents(c, latest.values());
  seen.again = again;
  seen.cursor = page.cursor;
  await save(c);
  if (more.length) await kvUpdate<Record<string, string[]>>('roomAgain', {}, ({ [c.room.id]: was = [], ...l }) => {
    const rest = was.filter((id) => !more.includes(id));
    return rest.length ? { ...l, [c.room.id]: rest } : l;
  });
}
const askedAgain = async (c: Crossing) => (await kvGet<Record<string, string[]>>('roomAgain'))?.[c.room.id] ?? [];
/** 아직 가져오지 못한 것이 있는 메모. 방에 있는 글을 덮어쓰거나 지우면 안 된다 */
const owed = async (c: Crossing) => new Set([...c.seen.again, ...(await askedAgain(c)).filter((id) => c.seen.notes[id])]);
const where = (id: string) => `1차 로그인에 보일 메모 ${id}`;
const save = (c: Crossing) => kvSet(keyOf(c.room.id), c.seen);
/** 가져온 것을 원래 자리에 올린다 */
async function settle(box: SafeBox) {
  await pushEdits(box);
  await pushFiles(box);
  await pushVersions(box);
  await pushGone(box);
  await pushNotes(box);
  await pushGone(box);
}

/* ---------- 건네기 ---------- */
async function send(c: Crossing, open: boolean) {
  const { seen, far, box } = c;
  const recs = new Map((await allRecs()).map((r) => [r.id, r]));
  const again = await owed(c);
  const want: Rec[] = [];
  const drop: string[] = [];
  for (const r of recs.values()) {
    const s = seen.notes[r.id];
    if (again.has(r.id) || (s?.hold && isBlank(r.note)) || !fits(c, r.note, !!s)) continue;
    if (open && !r.dirty && r.rev && !isThin(r.note) && s?.m !== r.rev) want.push(r);
  }
  for (const [id, s] of Object.entries(seen.notes)) {
    const r = recs.get(id);
    if (!again.has(id) && !(s.hold && !r) && !(r && fits(c, r.note, true))) drop.push(id);
  }
  await pool(drop, 4, async (id) => {
    // 그 사이 방에서 고쳤으면 다음에 가져온 다음 지운다
    if ((await far.removeAt(notePath(id), seen.notes[id].rev)) !== 'changed') delete seen.notes[id];
  });
  if (drop.length) await save(c);

  // 최근에 고친 것부터 보인다
  want.sort((a, b) => b.note.editedAt - a.note.editedAt);
  let done = 0;
  const all = want.length;
  for (let i = 0; i < want.length; i += 100) {
    if (all > 4) onCarry({ what: 'notes', done, all });
    // 이미 방에 있는 메모는 이 기기의 것이 가장 새것일 때만 고쳐 적는다
    const part = (await pool(want.slice(i, i + 100), 8, async (r) => (!seen.notes[r.id] || (await orNull(box.meta(notePath(r.id))))?.rev === r.rev ? r : null))).filter((r) => !!r);
    const items = part.map(({ id, note, rev }) => {
      const s = seen.notes[id];
      const n = newNote(pick(note));
      const h = hashes(n);
      const body: Note = { ...n, id, room: { h, rev: rev!, s: c.sign(id, h) } };
      return { path: notePath(id), body: JSON.stringify(body), mode: s ? ({ '.tag': 'update', update: s.rev } as const) : ('add' as const), strict: !!s };
    });
    const res = items.length > 4 ? await far.uploadMany(items) : await pool(items, 4, (x) => far.upload(x.path, x.body, x.mode, x.strict).catch((e) => { if (e instanceof DbxError) return e; throw e; }));
    for (const [k, x] of res.entries()) {
      if (typeof x === 'string') seen.notes[part[k].id] = { rev: x, m: part[k].rev };
      else if (!x.conflict && !onlyThis(x) && !x.summary.includes('too_many_write_operations')) throw x;
    }
    done += 100;
    await save(c);
  }
}

async function sendFolders(c: Crossing, meta: Meta) {
  const recs = (await allRecs()).filter((r) => c.seen.notes[r.id]);
  const text = JSON.stringify(roomMeta(meta, c.inside, new Set(recs.flatMap((r) => r.note.tags))));
  if (c.seen.meta === hash(text)) return;
  await c.far.put(META, text, { mode: 'overwrite' });
  c.seen.meta = hash(text);
  await save(c);
}

/** 방에 적은 캘린더의 첫머리에 다는 표. 원래 쪽의 판과, 아직 휴대폰이 옮기지 않은 고친 일정 */
const STAMP = 'X-JOURNAL-OF:';
const stampIn = (text: string) => (text.startsWith(STAMP, text.indexOf('\r\n') + 2) ? text.slice(text.indexOf('\r\n') + 2 + STAMP.length).split('\r\n', 1)[0] : '');
/** 바뀐 캘린더를 방에 적는다. 다른 기기가 같은 판이나 더 고친 것을 적어 두었으면 둔다 */
async function sendFeeds(c: Crossing, meta: Meta) {
  const seen = (c.seen.feeds ??= {});
  const [recs, waiting, list] = [new Map((await allFeeds()).map((r) => [r.id, r])), await waitingEdits(), plainFeeds(meta.feeds)];
  for (const { id } of list) {
    const r = recs.get(id);
    if (!r?.text) continue;
    const ids = waiting.filter((w) => w.edit.feed === id).map((w) => w.edit.id);
    if (seen[id] && seen[id].of === null) {
      const d = await orNull(c.far.download(feedPath(id)));
      if (d) seen[id] = { rev: d.rev, of: stampIn(await d.blob.text()) };
      else delete seen[id];
    }
    const [rev, more = ''] = (seen[id]?.of ?? '').split('|');
    if (seen[id]?.of && rev === (r.rev ?? '') && ids.every((x) => more.split(',').includes(x))) continue;
    const of = `${r.rev ?? ''}|${ids.join()}`;
    const e = await c.far.put(feedPath(id), plainIcs(r.text).replace('\r\n', () => `\r\n${STAMP}${of}\r\n`), { mode: 'overwrite' });
    seen[id] = { rev: e.rev!, of };
    await save(c);
  }
  const old = Object.keys(seen).filter((id) => !list.some((f) => f.id === id));
  for (const id of old) {
    await c.far.remove(feedPath(id));
    delete seen[id];
  }
  if (old.length) await save(c);
}

async function sendFiles(c: Crossing, open: boolean) {
  const { seen } = c;
  const recs = await allRecs();
  const mine = recs.filter((r) => seen.notes[r.id]).map((r) => r.note);
  const used = new Set(mine.flatMap(noteFiles));
  if (!(await owed(c)).size) {
    // 방에서 나간 메모의 파일은 바로 치운다. 아직 어느 메모의 것인지 모르는 파일은 방금 올라온 것일 수 있어 두고 본다
    const known = new Set(recs.filter((r) => !seen.notes[r.id]).flatMap((r) => noteFiles(r.note)));
    const old = Object.entries(seen.files).filter(([f, at]) => !used.has(f) && (known.has(f) || Date.now() - at > 3_600_000));
    await pool(old, 4, async ([f]) => { await c.far.remove(filePath(f)); delete seen.files[f]; });
    if (old.length) await save(c);
  }
  if (!open) return;
  const sizes = new Map(mine.flatMap((n) => n.attachments.map((a) => [a.id, a.size] as const)));
  const want = [...used].filter((f) => !(f in seen.files)).sort((a, b) => (sizes.get(a) ?? 0) - (sizes.get(b) ?? 0));
  let done = 0;
  const say = () => onCarry({ what: 'files', done, all: want.length });
  if (want.length) say();
  await pool(want, 3, (f) => apart(`1차 로그인에 보일 파일 ${f}`, async () => {
    const blob = (await getFile(f))?.blob ?? (await orNull(c.box.download(filePath(f))))?.blob;
    if (blob) {
      await c.far.put(filePath(f), blob, { mode: 'add' }).catch((e) => { if (!(e instanceof DbxError && e.conflict)) throw e; });
      seen.files[f] = Date.now();
    }
    done++;
    say();
  }));
  if (want.length) await save(c);
}

/* ---------- 한 바퀴 ---------- */
async function crossing(box: SafeBox, room: Room, meta: Meta): Promise<Crossing> {
  const [seen, root] = [(await kvGet<Seen>(keyOf(room.id))) ?? fresh(), await rootKey()];
  return {
    box, far: roomBox(box, room, seen.gone), room, seen, sign: signer(root, room.id), signed: (r) => signer(root, r),
    inside: insideOf(meta.folders, room.folders ?? allowed(meta)), live: treeIds(meta.folders), open: new Set(meta.feeds.filter((f) => !f.deleted && canEdit(f)).map((f) => f.id)),
    gone: (await loadGone()).gone, known: new Set()
  };
}

/** 방과 원래 메모를 한 번 맞춘다. 쓰는 방이 없으면 아무것도 하지 않는다 */
export async function bridge(box: SafeBox): Promise<void> {
  const { now: room, old } = await loadRooms();
  if (!room && !old.length) return;
  const news = !!(await kvGet('roomNews'));
  if (news) await kvSet('roomNews', false);
  try {
    const { meta } = await loadMeta();
    for (const r of old) await retire(box, r, meta, news);
    if (room) await keep(box, room, meta, news);
  } catch (e) {
    await kvSet('roomNews', true);
    throw e;
  } finally {
    onCarry(null);
  }
}
async function keep(box: SafeBox, room: Room, meta: Meta, news: boolean) {
  const open = Date.now() < room.until;
  if (!open && Date.now() > room.until + KEEP) return void (await closeRoom(box));
  if (!open) await spent(box, room);
  // 쓰는 시간이 끝난 방은 새 소식이 있을 때만 본다
  if (!open && !news) return;
  const c = await crossing(box, room, meta);
  try {
    await collect(c);
  } catch (e) {
    if (!(e instanceof RoomLost)) throw e;
    // 드롭박스에서 방을 직접 지웠다. 다시 쓰려면 QR을 새로 찍는다
    await kvDrop(keyOf(room.id));
    await editRooms(box, (r) => (r.now?.id === room.id ? { ...r, now: null } : r));
    return;
  }
  await settle(box);
  if (open) await keepPass(box, c.far, room);
  if (open) await sendFolders(c, meta);
  await send(c, open);
  // 태그의 이름은 메모를 건넨 다음에야 무엇이 필요한지 안다
  if (open) await sendFolders(c, meta);
  if (open) await sendFeeds(c, meta);
  await sendFiles(c, open);
}
/** 쓰는 시간이 끝나면 2차 로그인에 쓰는 열쇠를 한 번 치운다 */
async function spent(box: SafeBox, room: Room) {
  const key = `second:${room.id}`;
  if ((await kvGet<number>(key)) === room.until) return;
  await dropSecond(box, room.id);
  await kvSet(key, room.until);
}
/** 끊긴 줄 모르는 화면이 하던 동기화를 마칠 때까지 */
const GRACE = 2 * 60_000;
const DAY = 86_400_000;
/**
 * 닫은 방에서 고친 것을 마저 가져온 다음 지운다.
 * 이어 쓸 연결(pass.json)부터 지우면 그 화면은 다음에 동기화할 때 끊긴다. 그때 막 올리던 글이 폴더와 함께 지워지지 않게 조금 기다렸다가 지운다.
 * 그보다도 늦게 올라온 것은 폴더가 다시 생겨 알 수 있으므로, 하루 동안은 열쇠를 버리지 않고 지켜본다.
 */
async function retire(box: SafeBox, room: Room, meta: Meta, news: boolean) {
  const key = keyOf(room.id);
  if (!news && (await kvGet<Seen>(key))?.gone) {
    if (Date.now() < room.until + DAY) return;
    await kvDrop(key);
    return void (await editRooms(box, (r) => ({ ...r, old: r.old.filter((x) => x.id !== room.id) })));
  }
  const c = await crossing(box, room, meta);
  if (!c.seen.shut) {
    await c.far.remove(PASS);
    await dropSecond(box, room.id);
    c.seen.shut = Date.now();
    await save(c);
  }
  const got = await collect(c).then(() => true, (e) => { if (e instanceof RoomLost) return false; throw e; });
  if (got) {
    await settle(box);
    // 가져오지 못한 것이 있으면 다음에 다시 한다. 읽을 수 없는 것은 사흘만 기다린다
    if ((await owed(c)).size && Date.now() < room.until + 3 * DAY) return;
    if (Date.now() < c.seen.shut + GRACE) return;
    await c.far.bare.remove(c.far.place.root);
  }
  await kvSet(key, { ...fresh(), shut: c.seen.shut, gone: true } satisfies Seen);
}
/** 방을 닫는다. 이미 연 화면은 다음에 동기화할 때 끊긴다. 지우는 일은 다리가 이어서 한다 */
export async function closeRoom(box: SafeBox): Promise<void> {
  const { now } = await loadRooms();
  if (!now) return;
  // 다음에 여는 방에 넣어 줄 보기 설정. 읽지 못해도 닫는 일이 먼저다
  const look = await readLook(roomBox(box, now)).catch(() => null);
  await editRooms(box, (r) => (r.now ? { ...r, now: null, old: [...r.old, r.now], ...(look && { look }) } : r));
}
