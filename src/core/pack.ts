import { addRecs, editRecs, kvGet, kvUpdate, type Rec } from './db';
import { DbxError, pool, type Dropbox, type Entry } from './dropbox';
import { loadGraves } from './gone';
import type { Note } from './model';
import { addWords, isUnread, slim, wordsOf, type Words } from './thin';
import { quietly } from './errors';
import { Broken, fixNote, isObj } from './shape';

/*
 * 글 묶음(/Journal/pack). 새 기기가 메모를 하나씩 받지 않고 한꺼번에 받아, 바로 찾고 열고 고칠 수 있게 한다.
 *   {때}-1.json.gz  그때부터 다음 묶음의 때까지 만든 메모의 글과 서식
 *   {때}-2.json.gz  그 메모의 사진, 도면, 웹페이지에서 읽은 글자
 * 사진과 파일은 물론 미리보기 그림도 넣지 않으므로, 첨부가 아무리 쌓여도 글이 늘어난 만큼만 커진다.
 * 메모마다 그 내용이 드롭박스의 어느 판(rev)인지 적어 두어, 묶음이 조금 옛것이어도 받는 쪽이 알아보고 그 메모만 다시 받는다.
 * 그래서 조금 늦게 만들어도 된다. 다만 잠갔거나 완전히 지운 메모의 글은 바로 다음 동기화에서 뺀다.
 */
export const PACKS = '/journal/pack';
/** 7.1이 쓰던 찾기용 글자 모음 */
export const OLD = '/journal/index.json.gz';
/** 메모가 이보다 적으면 하나씩 받아도 빠르다 */
const FEW = 30;
/** 묶음 하나에 담는 메모의 수. 두 배가 넘으면 나눈다 */
const SIZE = 1000;
/** 바뀐 메모가 이만큼 쌓이거나, 바뀐 채로 이만큼 지나면 다시 만든다 */
const MANY = 30;
const LONG = 12 * 3_600_000;

interface State {
  /** 드롭박스에 있는 묶음. at은 올라온 때 */
  files: Record<string, { rev: string; at: number }>;
  /** 드롭박스에 무엇이 있는지 확인했다 */
  known: boolean;
  /** 묶음에 담긴 뒤로 바뀐 메모. made는 만든 때, at은 바뀐 때 */
  changed: Record<string, { made: number; at: number }>;
  /** 빼야 할 글이 들어 있다 */
  redo: boolean;
  /** 7.1이 만든 찾기용 글자 모음에 글이 들어 있다 */
  old: boolean;
}
const none: State = { files: {}, known: false, changed: {}, redo: false, old: false };
const load = async () => (await kvGet<State>('packs')) ?? none;
const edit = (fn: (s: State) => Partial<State>) => kvUpdate<State>('packs', none, (s) => ({ ...s, ...fn(s) }));

const nameOf = (from: number, part: 1 | 2) => `${PACKS}/${from}-${part}.json.gz`;
const read = (path: string) => /^\/journal\/pack\/(\d+)-([12])\.json\.gz$/.exec(path);
const fromsOf = (files: Iterable<string>) => [...files].flatMap((p) => (read(p)?.[2] === '1' ? [Number(read(p)![1])] : [])).sort((a, b) => a - b);
const madeAt = (n: Note) => Math.max(0, Math.floor(n.createdAt) || 0);
/** 만든 때가 at인 메모는 몇 번째 묶음에 드는지 */
const placeOf = (froms: number[], at: number) => Math.max(0, froms.findLastIndex((f) => f <= at));

const through = (b: Blob, t: CompressionStream | DecompressionStream) => new Response(b.stream().pipeThrough(t)).blob();
const zip = (v: unknown) => through(new Blob([JSON.stringify(v)]), new CompressionStream('gzip'));
const unzip = async (b: Blob): Promise<{ notes: { rev: string; note: Note }[]; words: Words[] } | null> => {
  const x: unknown = JSON.parse(await (await through(b, new DecompressionStream('gzip'))).text());
  if (!isObj(x) || x.v !== 1) return null;
  const rows = (v: unknown) => (Array.isArray(v) ? v.filter(isObj).filter((r) => typeof r.rev === 'string') : []);
  // 묶음에 든 것 하나가 깨졌으면 그 메모만 빼고, 뒤에서 따로 받는다
  const notes = rows(x.notes).flatMap((r) => {
    try {
      return [{ rev: r.rev as string, note: fixNote(r.note) }];
    } catch (e) {
      if (e instanceof Broken) return [];
      throw e;
    }
  });
  return { notes, words: rows(x.words).filter((r) => typeof r.id === 'string') as unknown as Words[] };
};

/* ---------- 만들기 ---------- */
/** 받은 목록에서 다른 기기가 새로 만든 묶음을 알아차린다. whole: entries가 드롭박스에 있는 것 전부다 */
export async function seePacks(entries: Iterable<Entry>, whole: boolean): Promise<void> {
  const list = [...entries].filter((e) => read(e.path_lower) || e.path_lower === OLD);
  if (!list.length && !whole) return;
  await edit((s) => {
    const files = whole ? {} : { ...s.files };
    let { old, changed } = s;
    const fresh: string[] = [];
    for (const e of list) {
      const file = e['.tag'] === 'file';
      // 비워 둔 것은 100바이트가 되지 않는다
      if (e.path_lower === OLD) old = file && (e.size ?? 0) > 200;
      else if (!file) delete files[e.path_lower];
      else {
        files[e.path_lower] = { rev: e.rev!, at: Date.parse(e.server_modified ?? '') || 0 };
        if (s.files[e.path_lower]?.rev !== e.rev) fresh.push(e.path_lower);
      }
    }
    const froms = fromsOf(Object.keys(files));
    if (fresh.length) changed = Object.fromEntries(Object.entries(changed).filter(([, c]) => {
      const name = nameOf(froms[placeOf(froms, c.made)] ?? 0, 1);
      return !fresh.includes(name) || c.at > files[name].at;
    }));
    return { files, old, changed, ...(whole ? { known: true } : {}) };
  });
}
/** 메모가 바뀌었다. at은 드롭박스에 올라간 때이고, 방금 올렸으면 null이다. 묶음이 그보다 나중 것이면 이미 담겨 있다. */
export const noteChanged = (list: { note: Note; at: number | null }[]) =>
  edit((s) => {
    const froms = fromsOf(Object.keys(s.files));
    const changed = { ...s.changed };
    for (const { note, at } of list) {
      const made = madeAt(note);
      const had = s.files[nameOf(froms[placeOf(froms, made)] ?? 0, 1)]?.at ?? 0;
      // 이 기기의 시계가 조금 늦어도 방금 올린 것을 옛것으로 보지 않게 한다
      if (at === null || at > had) changed[note.id] = { made, at: at ?? Math.max(Date.now(), had + 1) };
    }
    return { changed };
  });
/** 잠갔거나 완전히 지운 메모가 있다. 올리기 전에 적어 두어 도중에 꺼져도 잊지 않는다. */
export const mustRedo = () => edit(() => ({ redo: true }));

/** 메모를 모두 받고 올린 뒤에 부른다 */
export async function keepPacks(dbx: Dropbox, recs: Rec[]): Promise<void> {
  if (!(await load()).known) {
    await seePacks(await childrenOf(dbx), true);
    if ((await kvGet<{ rev: string | null }>('digest'))?.rev) await edit(() => ({ old: true }));
  }
  const s = await load();
  if (s.old) {
    // 7.1을 쓰는 기기가 있을 수 있어 지우지 않고 비운다. 지우면 그 기기가 곧바로 다시 만든다.
    await dbx.put(OLD, await zip({ v: 2, notes: [] }), { mode: 'overwrite' });
    await edit(() => ({ old: false }));
  }
  // 아직 올리지 못한 것이 있으면 드롭박스에 있는 내용으로 담는다
  const list = recs.flatMap((r) => (r.rev && r.base && !isUnread(r.base) ? [{ rev: r.rev, note: r.base, made: madeAt(r.base) }] : [])).sort((a, b) => a.made - b.made);
  const froms = fromsOf(Object.keys(s.files));
  if (!froms.length) {
    if (list.length < FEW) return;
    froms.push(0);
  }
  let ok = true;
  /** @returns 다른 기기가 먼저 올렸으면 false */
  const put = async (path: string, body: unknown): Promise<boolean> => {
    const rev = s.files[path]?.rev;
    try {
      const e = await dbx.put(path, await zip(body), { mode: rev ? { '.tag': 'update', update: rev } : 'add' });
      await edit((x) => ({ files: { ...x.files, [path]: { rev: e.rev!, at: Date.parse(e.server_modified ?? '') || Date.now() } } }));
      return true;
    } catch (e) {
      if (!(e instanceof DbxError && e.conflict)) throw e;
      // 다음에 무엇이 있는지 다시 보고 올린다
      await edit(() => ({ known: false }));
      return (ok = false);
    }
  };
  for (const [i, from] of froms.entries()) {
    const mine = list.filter((x) => placeOf(froms, x.made) === i);
    const changed = Object.entries(s.changed).filter(([, c]) => placeOf(froms, c.made) === i);
    const have = s.files[nameOf(from, 1)];
    if (have && !s.redo && changed.length < MANY && !(changed.length && Date.now() - have.at > LONG)) continue;
    const cuts = [from];
    if (mine.length > 2 * SIZE) for (let k = SIZE; k <= mine.length - SIZE; k += SIZE) if (mine[k].made > cuts.at(-1)!) cuts.push(mine[k].made);
    // 새로 나눈 것부터 올린다. 도중에 끊겨도 메모가 두 곳에 들어 있을 뿐 빠지지는 않는다.
    for (let k = cuts.length - 1; k >= 0; k--) {
      const part = mine.filter((x) => placeOf(cuts, x.made) === k);
      const words = part.flatMap((x) => wordsOf(x.note, x.rev) ?? []);
      const second = nameOf(cuts[k], 2);
      if ((words.length || s.files[second]) && !(await put(second, { v: 1, words }))) continue;
      await put(nameOf(cuts[k], 1), { v: 1, notes: part.map((x) => ({ rev: x.rev, note: slim(x.note) })) });
    }
    if (ok) await edit((x) => ({ changed: Object.fromEntries(Object.entries(x.changed).filter(([id, c]) => s.changed[id]?.at !== c.at || !changed.some(([k]) => k === id))) }));
  }
  if (ok && s.redo) await edit(() => ({ redo: false }));
}

/* ---------- 받기 ---------- */
async function childrenOf(dbx: Dropbox): Promise<Entry[]> {
  try {
    return await dbx.children(PACKS);
  } catch (e) {
    if (!(e instanceof DbxError && e.notFound)) throw e;
    return [];
  }
}

/**
 * 묶음을 모두 받아 이 기기에 저장한다. 최근에 만든 메모가 든 것부터 받는다. 받지 못한 것은 뒤에서 하나씩 받으므로 넘어간다.
 * got: 새로 생긴 메모, read: 읽은 글자를 넣었다
 * @returns notes: 글을 다 받은 때, words: 읽은 글자까지 다 받은 때
 */
export function takePacks(dbx: Dropbox, on: { got: (recs: Rec[]) => void | Promise<void>; read: () => void }): { notes: Promise<void>; words: Promise<void> } {
  const skip = quietly('글 묶음 받기');
  const found = childrenOf(dbx).then((l) => l.filter((e) => e['.tag'] === 'file' && read(e.path_lower)).map((e) => e.path_lower).sort((a, b) => Number(read(b)![1]) - Number(read(a)![1])), (e) => (skip(e), []));
  const get = (part: string, n: number, each: (x: { notes: { rev: string; note: Note }[]; words: Words[] }) => Promise<void>) =>
    found.then((l) => pool(l.filter((p) => read(p)![2] === part), n, async (p) => {
      try {
        const x = await unzip((await dbx.download(p)).blob);
        if (x) await each(x);
      } catch (e) {
        skip(e);
      }
    })).then(() => {});
  const notes = get('1', 4, async (x) => {
    // 이 기기에서 완전히 지운 메모를 되살리지 않는다
    const gone = new Set([...((await kvGet<string[]>('deletes')) ?? []), ...Object.keys(await loadGraves()).map((id) => `/journal/notes/${id}.json`)]);
    const recs = x.notes.flatMap(({ rev, note }) => (gone.has(`/journal/notes/${note.id}.json`) ? [] : [{ id: note.id, note, base: note, rev, dirty: false }]));
    const added = await addRecs(recs);
    if (added.length) await on.got(added);
  });
  const words = notes.then(() => get('2', 3, async (x) => {
    const by = new Map(x.words.map((w) => [w.id, w]));
    await editRecs([...by.keys()], (r) => (r.rev !== by.get(r.id)!.rev || !isUnread(r.note) ? undefined : { ...r, note: addWords(r.note, by.get(r.id)!), base: r.base && addWords(r.base, by.get(r.id)!) }));
    on.read();
  }));
  return { notes, words };
}
