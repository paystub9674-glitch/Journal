import { BlobReader, BlobWriter, TextReader, TextWriter, ZipReader, ZipWriter, type Entry, type FileEntry } from '@zip.js/zip.js/lib/zip-core-native.js';
import { allFeeds, allRecs, allWiki, editFeed, editVersions, getFile, kvGet, kvUpdate, putFile, updateRec, versionsOf, type Version, type VersionBody } from './db';
import { editHand, loadHand, mergeHand } from './hand';
import { loadSymbols, mergeSymbols, updateSymbols } from './symbols';
import { AuthLostError, DbxError, type Dropbox } from './dropbox';
import { unbury } from './gone';
import { bodyOf, snapshot } from './history';
import { docMarkdown } from './markdown';
import { mergeMeta } from './merge';
import { fileIdsOf, folderPath, folderTree, noteFiles, PAPER, type Meta, type Note, type Vault } from './model';
import { categoryOf } from './records';
import { editMeta, filePath, loadMeta, notePath } from './sync';
import { fill } from './thin';
import { unseal } from './vault';
import { fetchWiki } from './wiki';
import { isOffline } from './net';
import { backupKey, openWith, type VaultFile } from './keys';
import { fixBody, fixHand, fixMeta, fixSymbols, fixVaultFile, isObj, readJson, saveNote } from './shape';

/*
 * 전체 백업. 압축 파일 두 겹이다.
 *   바깥: AES-256으로 잠근 zip. 들어 있는 것은 안쪽 zip 하나뿐이라 메모 제목이나 파일 이름이 드러나지 않는다.
 *   안쪽: 사람이 바로 읽을 수 있는 메모(md)와 첨부, 되살릴 때 쓰는 data 폴더
 * 드롭박스와 예약 작업의 토큰은 넣지 않는다. 잠겨진 메모는 잠긴 채로 넣는다.
 */

export const MIN_PASSWORD = 12;
/** 7-Zip과 반디집은 한글 비밀번호를 서로 다르게 읽는다 */
export const plainPassword = (p: string) => /^[\x20-\x7e]*$/.test(p);

/** 헷갈리는 글자(0·O, 1·l·I)를 뺀 다섯 자씩 다섯 묶음. 120비트가 넘는다. */
export function makePassword(): string {
  const set = 'abcdefghjkmnpqrstuvwxyz23456789';
  const out: string[] = [];
  while (out.length < 25) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < set.length * 8 && out.length < 25) out.push(set[b % set.length]);
  return out.join('').replace(/(.{5})(?=.)/g, '$1-');
}

const FORMAT = 1;
const INFO = 'data/backup.json';
/** 상주 기기가 만든 백업에 함께 든 열쇠 파일. 복구 열쇠로 감싼 것이라 잠그지 않고 둔다 */
const KEY = 'key.json';
/** 이보다 작을 것으로 보이면 옛 압축 프로그램도 읽는 형식(zip64가 아닌 것)으로 쓴다 */
const SMALL = 2e9;
const BASIC = { useWebWorkers: false, useCompressionStream: true };

interface Info {
  app: 'Journal';
  format: number;
  at: number;
  notes: number;
  versions: number;
  /** 첨부의 id와 안쪽 zip에서의 경로 */
  files: Record<string, string>;
  /** 받지 못해 빠진 파일의 이름 */
  missing: string[];
}
export interface Progress { what: '미리보기' | '메모' | '이전 버전' | '첨부' | '업무위키' | '확인'; done: number; total: number }
export interface Made { notes: number; files: number; versions: number; wiki: number; missing: string[] }

/** 메모나 이전 버전에 딸린 첨부와 필기 */
const refsOf = (n: Pick<VersionBody, 'attachments' | 'lockedFiles'>) => [...n.attachments.flatMap(fileIdsOf), ...(n.lockedFiles ?? [])];

const clean = (s: string) => s.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80);
/** 같은 이름이 있으면 뒤에 번호를 붙인다. 윈도우는 대소문자를 가리지 않는다. */
function namer() {
  const used = new Set<string>();
  return (dir: string, name: string, ext = '') => {
    for (let i = 1; ; i++) {
      const p = `${dir}/${name}${i > 1 ? ` (${i})` : ''}${ext}`;
      if (used.has(p.toLowerCase())) continue;
      used.add(p.toLowerCase());
      return p;
    }
  };
}
const split = (name: string): [string, string] => {
  const m = /^(.+?)(\.[A-Za-z0-9]{1,8})$/.exec(name);
  return m ? [clean(m[1]) || '파일', m[2]] : [clean(name) || '파일', ''];
};
const day = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const backupName = (at: number) => `Journal-backup-${day(at)}.zip`;

function noteText(n: Note, meta: Meta, attached: string[]): string {
  const at = (t: number) => new Date(t).toLocaleString('ko-KR');
  const head = [`만든 때: ${at(n.createdAt)}`, `고친 때: ${at(n.editedAt)}`, categoryOf(n, meta) && `분류: ${categoryOf(n, meta)}`, n.keywords?.length && `키워드: ${n.keywords.join(', ')}`, n.reminder && `알림: ${at(n.reminder.at)}`, n.ledger && `가계부: ${n.ledger.date} ${n.ledger.item ?? ''}`];
  const body = n.locked ? '잠겨진 메모입니다. Journal에서 되살린 다음 잠금 비밀번호로 여세요.' : docMarkdown(n.content);
  return [`# ${n.title || '제목 없음'}`, head.filter(Boolean).join('\n'), body, attached.length ? `첨부\n${attached.map((p) => `- ${p}`).join('\n')}` : ''].filter(Boolean).join('\n\n').replace(/\n/g, '\r\n');
}

const README = (at: number) => `Journal 백업 (${new Date(at).toLocaleString('ko-KR')})

메모      메모를 폴더별로 나눈 글 파일입니다. 메모장으로 열 수 있습니다.
첨부      사진, 도면, 문서의 원본입니다.
업무위키  드롭박스 업무위키 폴더의 문서입니다.
data      Journal에서 되살릴 때 쓰는 자료입니다. 고치지 마세요.

되살리려면 Journal의 Setting > 백업에서 '백업에서 되살리기'를 누르고, 암호가 걸린 처음 파일을 고르세요.
`.replace(/\n/g, '\r\n');

const KEY_README = (at: number) => `Journal 상주 기기가 만든 백업 (${new Date(at).toLocaleString('ko-KR')})

되살리려면 Journal의 Setting > 백업과 가져오기에서 '백업에서 되살리기'를 누르고, 이 파일을 고른 다음 종이에 적어 둔 복구 열쇠를 넣으세요.
드롭박스에 연결되어 있지 않아도 열 수 있습니다. 압축 프로그램으로는 열 수 없습니다.
`.replace(/\n/g, '\r\n');

/** 되살아날 수 있는 실패면 몇 번 더 해 본다. 없어진 파일이면 null */
async function fetchOr<T>(f: () => Promise<T>): Promise<T | null> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      if (e instanceof AuthLostError || (e instanceof DOMException && e.name === 'AbortError')) throw e;
      if (e instanceof DbxError && e.notFound) return null;
      if (i >= 2) {
        if (isOffline(e)) throw new Error('인터넷이 끊겨 백업을 멈췄습니다. 이 기기에 없는 파일은 드롭박스에서 받아야 합니다', { cause: e });
        return null;
      }
      await new Promise((r) => setTimeout(r, 700 * 3 ** i));
    }
  }
}

/** 순서를 지키면서 몇 개 앞까지 미리 받아 둔다 */
async function* ahead<T, R>(items: T[], n: number, get: (t: T) => Promise<R>): AsyncGenerator<[T, R]> {
  const jobs: Promise<R>[] = [];
  for (let i = 0; i < items.length; i++) {
    while (jobs.length < n && i + jobs.length < items.length) {
      const j = get(items[i + jobs.length]);
      j.catch(() => {});
      jobs.push(j);
    }
    yield [items[i], await jobs.shift()!];
  }
}

/** sink에 백업을 쓴다. 끝나면 sink도 닫는다. */
export async function makeBackup(o: { password: string; vault?: VaultFile; sink: WritableStream<Uint8Array>; dbx: Dropbox | null; history: boolean; on: (p: Progress) => void; signal: AbortSignal; at?: number }): Promise<Made> {
  const { dbx, on, signal, at = Date.now() } = o;
  const [{ hand }, symbols, recs, { meta }, feeds, versions, wiki, settings] = await Promise.all([loadHand(), loadSymbols(), allRecs(), loadMeta(), allFeeds(), o.history ? versionsOf() : [], allWiki(), kvGet('settings')]);
  // 덜 받은 표시는 이 기기에서만 쓴다
  const notes = recs.map((r) => fill(r.note, null));
  const tree: Meta = { ...meta, folders: folderTree(meta.folders) };

  // 바깥 zip에 안쪽 zip을 흘려 넣는다. 안쪽 zip은 어디에도 풀린 채로 남지 않는다.
  const pipe = new TransformStream<Uint8Array, Uint8Array>();
  const outer = new ZipWriter(o.sink, BASIC);
  if (o.vault) {
    await outer.add(KEY, new TextReader(JSON.stringify(o.vault)));
    await outer.add('읽어 주세요.txt', new TextReader(KEY_README(at)));
  }
  const guess = notes.flatMap((n) => n.attachments).reduce((n, a) => n + (a.size || 0), 0);
  const packing = outer.add(backupName(at).replace('backup', 'data'), { readable: pipe.readable }, { password: o.password, encryptionStrength: 3, level: 0, signal, ...(guess < SMALL ? { uncompressedSize: guess } : {}) });
  packing.catch(() => {});
  const zip = new ZipWriter(pipe.writable, { ...BASIC, signal });
  const step = () => signal.throwIfAborted();
  const text = (path: string, s: string) => zip.add(path, new TextReader(s));
  const json = (path: string, v: unknown) => text(path, JSON.stringify(v));

  const info: Info = { app: 'Journal', format: FORMAT, at, notes: notes.length, versions: 0, files: {}, missing: [] };
  const free = namer();
  /** 아직 넣지 않은 첨부의 이름 */
  const wanted = new Map<string, { path: string; name: string; packed: boolean }>();
  const want = (id: string, dir: string, name: string) => {
    if (!wanted.has(id)) wanted.set(id, { path: free(`첨부/${dir}`, ...split(name)), name, packed: /\.(jpe?g|png|webp|gif|heic|pdf|zip|docx|xlsx|pptx|mp4|mp3|m4a)$/i.test(name) });
    return wanted.get(id)!.path;
  };
  const wantAll = (n: Pick<Note, 'title' | 'locked' | 'attachments' | 'web' | 'lockedFiles'>, dir: string): string[] => {
    // 잠겨진 메모의 첨부는 암호화되어 있어 원래 이름으로 두어도 열리지 않는다
    if (n.locked) {
      for (const id of refsOf(n)) want(id, '잠겨진 메모', id);
      return [];
    }
    const out: string[] = [];
    for (const a of n.attachments) {
      if (a.mime !== PAPER) out.push(want(a.id, dir, a.name || a.id));
      if (a.ink) want(a.ink, dir, `${split(a.name || '필기')[0]}_필기.json`);
    }
    for (const [url, w] of Object.entries(n.web ?? {})) if (w.file) out.push(want(w.file.id, dir, `${clean(w.title || url).slice(0, 60)}.mhtml`));
    return out;
  };

  try {
    await text('읽어 주세요.txt', README(at));
    await json('data/notes.json', notes);
    await json('data/meta.json', meta);
    // 숨긴 것은 그 PC의 화면에만 해당한다
    await json('data/settings.json', settings);
    if (hand.samples.length || hand.tunes) await json('data/hand.json', hand);
    if (symbols.list.length) await json('data/symbols.json', symbols.list);
    for (const f of feeds) if (f.text) await text(`data/calendar/${f.id}.ics`, f.text);
    let done = 0;
    for (const n of notes) {
      step();
      const title = clean(n.title || n.text.split('\n')[0].slice(0, 40)) || '제목 없음';
      const place = n.trashed ? 'Deleted' : n.diary ? 'Diary/일기' : n.ledger ? 'Diary/가계부' : folderPath(tree.folders, n.folderId).split('/').map(clean).filter(Boolean).join('/') || (n.archived ? 'Archive' : 'Inbox');
      const attached = wantAll(n, title);
      const path = free(`메모/${place}`, title, '.md');
      await zip.add(path, new TextReader(noteText(n, tree, attached)), { lastModDate: new Date(n.editedAt) });
      if (++done % 20 === 0 || done === notes.length) on({ what: '메모', done, total: notes.length });
    }

    // 이전 버전은 수가 많고 작아서 200개씩 한 파일에 담는다
    const titles = new Map(notes.map((n) => [n.id, clean(n.title) || '제목 없음']));
    let part: { note: string; saved: number; edited: number; body: VersionBody }[] = [];
    let k = 0;
    done = 0;
    const flush = async () => {
      if (part.length) await json(`data/versions/${String(++k).padStart(4, '0')}.json`, part);
      part = [];
    };
    for await (const [v, body] of ahead(versions, 8, (v: Version) => (v.body ? Promise.resolve(v.body) : dbx ? fetchOr(() => bodyOf(v, dbx)) : Promise.resolve(null)))) {
      step();
      done++;
      if (done % 20 === 0 || done === versions.length) on({ what: '이전 버전', done, total: versions.length });
      if (!body) {
        info.missing.push(`${titles.get(v.note) ?? '지운 메모'}의 ${day(v.edited)} 버전`);
        continue;
      }
      wantAll({ ...body, web: undefined }, `이전 버전/${titles.get(v.note) ?? '지운 메모'}`);
      part.push({ note: v.note, saved: v.saved, edited: v.edited, body });
      info.versions++;
      if (part.length >= 200) await flush();
    }
    await flush();

    done = 0;
    for await (const [f, body] of ahead(wiki, 4, (f) => (f.text !== null ? Promise.resolve(f.text) : dbx ? fetchOr(() => fetchWiki(dbx, f)) : Promise.resolve(null)))) {
      step();
      on({ what: '업무위키', done: ++done, total: wiki.length });
      if (body === null) info.missing.push(f.path);
      else await text(free('업무위키', f.path.split('/').map(clean).join('/')), body);
    }

    done = 0;
    const files = [...wanted];
    for await (const [[id, f], blob] of ahead(files, 3, async ([id]) => (await getFile(id))?.blob ?? (dbx ? fetchOr(async () => (await dbx.download(filePath(id))).blob) : null))) {
      step();
      on({ what: '첨부', done: ++done, total: files.length });
      if (!blob) {
        info.missing.push(f.name);
        continue;
      }
      info.files[id] = f.path;
      await zip.add(f.path, new BlobReader(blob), { level: f.packed || blob.size > 60e6 ? 0 : 6 });
    }
    await json(INFO, info);
    await zip.close();
    await packing;
    await outer.close();
    return { notes: notes.length, files: Object.keys(info.files).length, versions: info.versions, wiki: wiki.length, missing: info.missing };
  } catch (e) {
    await pipe.writable.abort(e).catch(() => {});
    await packing.catch(() => {});
    await o.sink.abort(e).catch(() => {});
    throw signal.aborted ? new DOMException('stopped', 'AbortError') : e;
  }
}

/* ---------- 되살리기 ---------- */
export class WrongPassword extends Error {}
/** 잠겨진 메모를 견주려면 먼저 잠금을 풀어야 한다 */
export class NeedUnlock extends Error {}

export interface Opened {
  info: Info;
  notes: Note[];
  meta: Meta;
  settings: Record<string, unknown>;
  read(path: string): Promise<Blob | null>;
  paths: string[];
  /** 깨져 있어 읽지 못한 메모 */
  broken: number;
  close(): Promise<void>;
}
const isFile = (e: Entry): e is FileEntry => !e.directory;

/**
 * 백업을 열어 무엇이 들어 있는지 읽는다. 바깥을 이미 풀어 둔 안쪽 zip도 받는다.
 * @param password 백업 암호. 상주 기기가 만든 것이면 복구 열쇠
 */
export async function openBackup(file: Blob, password: string): Promise<Opened> {
  const bad = (e?: unknown) => new Error('Journal 백업이 아니거나 손상된 파일입니다', { cause: e });
  let zip = new ZipReader(new BlobReader(file), BASIC);
  try {
    return await open();
  } catch (e) {
    // 열다가 그만두면 닫는다. 큰 파일을 붙들고 있지 않게 한다.
    await zip.close().catch(() => {});
    throw e;
  }
  async function open(): Promise<Opened> {
    let list = await zip.getEntries().catch((e) => { throw bad(e); });
    const locked = list.find((e) => isFile(e) && e.encrypted);
    const box = list.find((e) => e.filename === KEY);
    if ((list.length === 1 || box) && locked && isFile(locked)) {
      let inner: Blob;
      if (box && isFile(box)) {
        const vault = readJson(await box.getData(new TextWriter(), BASIC).catch((e) => { throw bad(e); }), fixVaultFile);
        if (!vault) throw bad();
        const raw = await openWith(vault, password);
        if (!raw) throw new WrongPassword('복구 열쇠가 맞지 않습니다. 이 백업을 만들 때 쓰던 복구 열쇠를 넣어 주세요');
        password = backupKey(raw);
      }
      try {
        inner = await locked.getData(new BlobWriter('application/zip'), { password, checkSignature: true, ...BASIC });
      } catch (e) {
        if (!password || /password/i.test((e as Error).message)) throw new WrongPassword('비밀번호가 맞지 않습니다');
        throw bad(e);
      }
      await zip.close();
      zip = new ZipReader(new BlobReader(inner), BASIC);
      list = await zip.getEntries().catch((e) => { throw bad(e); });
    }
    const at = new Map(list.map((e) => [e.filename, e]));
    const read = async (path: string) => {
      const e = at.get(path);
      return e && isFile(e) ? e.getData(new BlobWriter(), { checkSignature: true, ...BASIC }) : null;
    };
    const json = async <T>(path: string, fix: (v: unknown) => T | null): Promise<T> => {
      const e = at.get(path);
      if (!e || !isFile(e)) throw bad();
      const v = readJson(await e.getData(new TextWriter(), { checkSignature: true, ...BASIC }).catch((x) => { throw bad(x); }), fix);
      if (!v) throw bad();
      return v;
    };
    const info = await json(INFO, fixInfo);
    if (info.format > FORMAT) throw new Error('더 새로운 Journal에서 만든 백업입니다. 앱을 새 버전으로 바꾼 다음 되살려 주세요');
    const rows = await json('data/notes.json', (v) => (Array.isArray(v) ? (v as unknown[]) : null));
    // 메모 하나가 깨져 있어도 나머지는 되살린다
    const notes = rows.flatMap((n) => saveNote(n) ?? []);
    return {
      info,
      notes,
      broken: rows.length - notes.length,
      meta: await json('data/meta.json', fixMeta),
      // 화면 설정이 깨졌다고 메모를 되살리지 못하면 안 된다
      settings: await json('data/settings.json', (v) => (isObj(v) ? v : {})).catch(() => ({})),
      read,
      paths: [...at.keys()],
      close: () => zip.close()
    };
  }
}
/** Journal이 만든 백업이 아니면 null */
const fixInfo = (v: unknown): Info | null =>
  isObj(v) && v.app === 'Journal' && typeof v.format === 'number' ? ({ ...v, at: typeof v.at === 'number' ? v.at : 0, files: isObj(v.files) ? v.files : {}, missing: Array.isArray(v.missing) ? v.missing : [] } as unknown as Info) : null;

export interface Restored {
  /** 없어서 되살린 메모 */
  added: number;
  same: number;
  /** 지금 것이 더 새것이라 백업의 내용은 이전 버전에 둔 메모 */
  older: number;
  /** 백업의 것이 더 새것이라 바꾼 메모 */
  newer: number;
  versions: number;
  files: number;
  /** 잠금이 달라 열 수 없는 메모 */
  skipped: number;
  /** 백업 파일이 깨져 있어 되살리지 못한 것 */
  broken: number;
}

interface Past { note: string; saved: number; edited: number; body: VersionBody }
const fixPast = (v: unknown): Past[] | null =>
  Array.isArray(v) ? v.filter(isObj).flatMap((x) => (typeof x.note === 'string' && typeof x.saved === 'number' && isObj(x.body) ? [{ note: x.note, saved: x.saved, edited: typeof x.edited === 'number' ? x.edited : x.saved, body: fixBody(x.body) }] : [])) : null;

const sameVault = (a: Vault, b: Vault) => a.wrapped === b.wrapped && a.salt === b.salt;
const written = (n: Note) => JSON.stringify([n.title, n.locked ? n.enc : n.content, n.attachments.map((a) => [a.id, a.ink ?? null]), n.ledger ?? null]);

/**
 * 백업을 지금 메모에 합친다. 지금 있는 것은 지우지 않는다.
 * @param key 잠금을 풀어 둔 열쇠
 */
export async function restoreBackup(b: Opened, key: CryptoKey | null, on: (p: Progress) => void): Promise<Restored> {
  const out: Restored = { added: 0, same: 0, older: 0, newer: 0, versions: 0, files: 0, skipped: 0, broken: b.broken };
  const have = new Map((await allRecs()).map((r) => [r.id, r.note]));
  const now = (await loadMeta()).meta;
  let notes = b.notes;
  let theirs = b.meta;
  let opens: (n: { enc: Note['enc'] }) => Promise<boolean> = async () => true;
  if (now.vault && theirs.vault && !sameVault(now.vault, theirs.vault)) {
    // 비밀번호를 바꿨어도 열쇠는 그대로다. 실제로 열리는지 풀어 봐야 안다.
    if (notes.some((n) => n.locked)) {
      if (!key) throw new NeedUnlock('잠겨진 메모가 들어 있습니다. 지금 쓰는 잠금 비밀번호로 먼저 잠금을 풀어 주세요');
      opens = async (n) => !!n.enc && unseal(key, n.enc).then(() => true, () => false);
      const ok = await Promise.all(notes.map(async (n) => !n.locked || opens(n)));
      out.skipped = ok.filter((x) => !x).length;
      notes = notes.filter((_, i) => ok[i]);
    }
    theirs = { ...theirs, vault: now.vault };
  }

  /** 압축 안의 파일 하나가 깨졌으면 그것만 건너뛴다. 백업 파일 자체를 읽지 못하게 된 것(USB를 뺐다)이면 멈춘다. */
  const part = (path: string) => b.read(path).catch((e: unknown) => {
    if (e instanceof DOMException && ['NotReadableError', 'NotFoundError', 'AbortError'].includes(e.name)) throw new Error('백업 파일을 더 읽을 수 없습니다. 파일이 있는 곳을 확인하고 다시 해 주세요', { cause: e });
    out.broken++;
    return null;
  });
  const needed = new Set<string>();
  const folders = new Set<string>();
  const tags = new Set<string>();
  const put: Version[] = [];
  // 지웠던 메모를 되살리는 것이므로 삭제 기록에서 뺀다
  await unbury(notes.filter((n) => !have.has(n.id)).map((n) => n.id));
  let done = 0;
  for (const n of notes) {
    const cur = have.get(n.id);
    if (!cur) {
      // Deleted에 있던 메모가 오래되었다고 되살리자마자 지워지지 않게 한다
      const back: Note = n.trashed ? { ...n, trashedAt: Date.now() } : n;
      await updateRec(n.id, (r) => r ?? { id: n.id, note: back, base: null, rev: null, dirty: true });
      if (n.folderId) folders.add(n.folderId);
      n.tags.forEach((t) => tags.add(t));
      noteFiles(n).forEach((f) => needed.add(f));
      out.added++;
    } else if (written(cur) === written(n)) out.same++;
    else {
      const known = (await versionsOf(n.id)).some((v) => v.edited === n.editedAt);
      if (n.editedAt > cur.editedAt) {
        put.push(snapshot(cur, Date.now()));
        await updateRec(n.id, (r) => r && { ...r, note: { ...r.note, title: n.title, content: n.content, text: n.text, locked: n.locked, enc: n.enc, attachments: n.attachments, lockedFiles: n.lockedFiles, web: n.web, ledger: n.ledger, derived: n.derived, editedAt: n.editedAt, updatedAt: Date.now() }, dirty: true });
        noteFiles(n).forEach((f) => needed.add(f));
        out.newer++;
      } else {
        if (!known) {
          const v = snapshot(n, b.info.at);
          put.push(v);
          refsOf(v.body!).forEach((f) => needed.add(f));
        }
        out.older++;
      }
    }
    if (++done % 20 === 0 || done === notes.length) on({ what: '메모', done, total: notes.length });
  }

  // 되살린 메모가 들어 있던 폴더와 태그는 지운 것이라도 다시 만든다
  await editMeta((m) => {
    const x = mergeMeta(m, theirs);
    const time = Date.now();
    const up = new Map(theirs.folders.map((f) => [f.id, f.parentId]));
    for (const id of [...folders]) for (let p = up.get(id) ?? null; p && !folders.has(p); p = up.get(p) ?? null) folders.add(p);
    const revive = <T extends { id: string; deleted?: boolean; updatedAt: number }>(list: T[], ids: Set<string>) => list.map((f) => (f.deleted && ids.has(f.id) ? { ...f, deleted: undefined, updatedAt: time } : f));
    return { ...x, folders: revive(x.folders, folders), tags: revive(x.tags, tags) };
  });
  for (const f of theirs.feeds ?? []) {
    const text = f.deleted ? null : await part(`data/calendar/${f.id}.ics`);
    if (text) {
      const s = await text.text();
      await editFeed(f.id, (r) => (r.text ? r : { ...r, text: s, dirty: !f.phone }));
    }
  }
  /** 이것이 깨졌다고 메모까지 되살리지 못하면 안 된다 */
  const side = async <T>(path: string, fix: (v: unknown) => T | null): Promise<T | null> => {
    const f = await part(path);
    const v = f && readJson(await f.text(), fix);
    if (f && !v) out.broken++;
    return v;
  };
  const hand = await side('data/hand.json', fixHand);
  // 배운 것을 지운 뒤라도 백업을 되살리면 다시 배운 것으로 한다
  if (hand) {
    const { samples, tunes } = hand;
    await editHand((h) => mergeHand(h, { samples: samples.map((s) => (s.at > h.cleared ? s : { ...s, at: h.cleared + 1 })), cleared: 0, tunes }));
  }
  const symbols = await side('data/symbols.json', fixSymbols);
  // 백업에 있던 블록은 그 뒤에 뺐더라도 되살린다
  if (symbols) {
    const list = symbols.filter((s) => !('gone' in s));
    await updateSymbols((r) => {
      const out = new Map(r.list.filter((s) => 'gone' in s).map((s) => [s.id, s.at]));
      return { ...r, list: mergeSymbols(r.list, list.map((s) => (out.has(s.id) ? { ...s, at: Math.max(s.at, out.get(s.id)! + 1) } : s))), dirty: true };
    });
  }
  if (!have.size) await kvUpdate<object>('settings', {}, (s) => ({ ...s, ...b.settings }));

  const live = new Set((await allRecs()).map((r) => r.id));
  const old = new Set((await versionsOf()).map((v) => v.key));
  const parts = b.paths.filter((p) => p.startsWith('data/versions/')).sort();
  for (const [i, p] of parts.entries()) {
    const list = (await side(p, fixPast)) ?? [];
    for (const v of list) {
      const one: Version = { key: `${v.note}/${String(v.saved).padStart(15, '0')}`, note: v.note, saved: v.saved, edited: v.edited, files: false, uploaded: false, body: v.body };
      if (!live.has(v.note) || old.has(one.key) || (v.body.locked && !(await opens(v.body)))) continue;
      const refs = refsOf(v.body);
      refs.forEach((f) => needed.add(f));
      put.push({ ...one, files: refs.length > 0 });
      out.versions++;
    }
    on({ what: '이전 버전', done: i + 1, total: parts.length });
  }
  await editVersions(put.filter((v) => !old.has(v.key)));

  // 지우고 아직 드롭박스에 알리지 않은 것을 되살렸으면 지우지 않게 한다
  const back = new Set([...notes.map((n) => notePath(n.id)), ...[...needed].map(filePath)]);
  await kvUpdate<string[]>('deletes', [], (d) => d.filter((p) => !back.has(p)));

  done = 0;
  for (const id of needed) {
    const path = b.info.files[id];
    if (path && !(await getFile(id))) {
      const blob = await part(path);
      if (blob) {
        await putFile({ id, blob, uploaded: false });
        out.files++;
      }
    }
    on({ what: '첨부', done: ++done, total: needed.size });
  }
  return out;
}

/* ---------- 쓴 파일 확인 ---------- */
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
/** 쓴 것과 저장된 것이 같은지 견주는 값 */
export class Tally {
  size = 0;
  private c = 0xffffffff;
  add(u: Uint8Array) {
    let c = this.c;
    for (let i = 0; i < u.length; i++) c = TABLE[(c ^ u[i]) & 255] ^ (c >>> 8);
    this.c = c >>> 0;
    this.size += u.length;
  }
  get crc() {
    return (this.c ^ 0xffffffff) >>> 0;
  }
}
export async function tallyOf(b: Blob): Promise<Tally> {
  const t = new Tally();
  const r = b.stream().getReader();
  for (let x = await r.read(); !x.done; x = await r.read()) t.add(x.value);
  return t;
}
