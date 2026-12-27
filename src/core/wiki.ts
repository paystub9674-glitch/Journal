import { allRecs, allWiki, clearWiki, dropWiki, kvGet, kvSet, putWiki, updateRec, type WikiFile } from './db';
import { DbxError, pool, type Dropbox, type Entry } from './dropbox';
import type { Meta, Note } from './model';
import { bundleText, exportable, hash, kst, recordHash, recordText } from './records';

/*
 * 드롭박스 /업무위키 폴더. Claude 예약 작업이 기록을 읽어 문서를 만들고, 앱은 기록을 넣고 문서를 보여 준다.
 * 폴더 모양과 이름 짓기는 그 안의 00_운영규칙.md가 정한다.
 */
export const WIKI = '/업무위키';
export const RULES = '00_운영규칙.md';
export const INBOX = '01_기록/';
export const DONE = '01_기록/정리완료/';
export const SUGGEST = '06_제안/';
export const HISTORY = '99_이력/';

export const isPending = (path: string) => path.startsWith(INBOX) && !path.slice(INBOX.length).includes('/') && path.endsWith('.md');
const baseName = (path: string) => path.split('/').pop()!.replace(/\.md$/i, '');

/** 문서와 기록을 받아온다. @returns 바뀐 것이 있는지 */
export async function syncWiki(dbx: Dropbox): Promise<boolean> {
  let cursor = (await kvGet<string | null>('wikiCursor')) ?? null;
  let page: { entries: Entry[]; cursor: string };
  try {
    page = await dbx.list(WIKI, cursor).catch((e) => {
      if (!(e instanceof DbxError && e.reset)) throw e;
      cursor = null;
      return dbx.list(WIKI, null);
    });
  } catch (e) {
    if (!(e instanceof DbxError && e.notFound)) throw e;
    const was = await kvGet<boolean | null>('wikiFound');
    await clearWiki();
    await kvSet('wikiCursor', null);
    await kvSet('wikiFound', false);
    return was !== false;
  }

  const have = new Map((await allWiki()).map((f) => [f.key, f]));
  const latest = new Map<string, Entry>();
  for (const e of page.entries) {
    const key = e.path_lower.slice(WIKI.length + 1);
    if (!key) continue;
    latest.delete(key);
    latest.set(key, e);
  }
  let changed = (await kvGet<boolean | null>('wikiFound')) !== true;
  if (!cursor)
    for (const k of have.keys())
      if (!latest.has(k)) {
        await dropWiki(k);
        changed = true;
      }
  // 폴더가 지워졌거나 옮겨졌다는 소식 하나로 그 안의 문서가 모두 사라진다. 순서가 중요해서 먼저 처리한다.
  for (const [key, e] of latest)
    if (e['.tag'] === 'deleted')
      for (const k of have.keys())
        if ((k === key || k.startsWith(`${key}/`)) && latest.get(k)?.['.tag'] !== 'file') {
          await dropWiki(k);
          changed = true;
        }
  await pool([...latest], 6, async ([key, e]) => {
    if (e['.tag'] !== 'file' || !(key.endsWith('.md') || (key.startsWith(SUGGEST) && key.endsWith('.json'))) || have.get(key)?.rev === e.rev) return;
    const path = (e.path_display ?? e.path_lower).slice(WIKI.length + 1);
    try {
      if (path.startsWith(HISTORY)) await putWiki({ key, path, rev: e.rev!, text: null });
      else {
        const d = await dbx.download(e.path_lower);
        await putWiki({ key, path, rev: d.rev, text: await d.blob.text() });
      }
      changed = true;
    } catch (err) {
      // 정리 작업이 막 옮긴 파일이다. 옮긴 자리의 소식이 다음에 온다.
      if (!(err instanceof DbxError && err.notFound)) throw err;
    }
  });
  await kvSet('wikiCursor', page.cursor);
  await kvSet('wikiFound', true);
  return changed;
}

/** 마지막으로 고친 뒤 이만큼 지나야 다 쓴 메모로 본다 */
const SETTLE_MS = 2 * 60_000;
const SINGLE_MAX = 10;
const BUNDLE_MAX = 40;
const BUNDLE_CHARS = 60_000;

/**
 * 메모를 업무 기록으로 내보낸다.
 * 아직 정리되지 않은 기록은 같은 파일을 고쳐 쓰고, 이미 정리된 기록의 메모가 바뀌었으면 새 기록을 만든다.
 */
export async function exportRecords(dbx: Dropbox, meta: Meta, now = false): Promise<boolean> {
  const files = await allWiki();
  if (!files.some((f) => f.path === RULES)) return false;
  const pending = new Map(files.filter((f) => isPending(f.path)).map((f) => [baseName(f.path), f]));
  const notes = (await allRecs()).map((r) => r.note);
  const cutoff = Date.now() - SETTLE_MS;
  const settled = (n: Note) => now || n.editedAt <= cutoff;
  let changed = false;

  const link = (n: Note, file: string, id: string, h: string) =>
    updateRec(n.id, (r) => r && {
      ...r,
      note: { ...r.note, record: { file, hash: h, at: Date.now(), ids: [id, ...(r.note.record?.ids ?? []).filter((x) => x !== id)] } },
      dirty: true
    });

  // 1. 대기 중인 기록을 지금 메모에 맞춘다
  const members = new Map<string, Note[]>();
  for (const n of notes) if (n.record && pending.has(n.record.file)) members.set(n.record.file, [...(members.get(n.record.file) ?? []), n]);
  for (const [file, list] of members) {
    const live = list.filter(exportable);
    const stale = live.filter((n) => recordHash(n) !== n.record!.hash);
    if (live.length === list.length && !stale.length) continue;
    if (!stale.every(settled)) continue;
    const f = pending.get(file)!;
    if (!live.length) {
      // 정리되기 전에 잠그거나 버린 메모는 기록에서도 뺀다
      await dbx.remove(`${WIKI}/${f.path}`);
      await dropWiki(f.key);
      for (const n of list) await updateRec(n.id, (r) => r && { ...r, note: { ...r.note, record: null }, dirty: true });
      changed = true;
      continue;
    }
    const items = live.map((note) => ({ note, id: note.record!.ids[0] }));
    const bundled = !!f.text && !f.text.startsWith('# ');
    const text = bundled ? bundleText(items, meta) : recordText(items[0].note, items[0].id, meta);
    try {
      const rev = await dbx.upload(`${WIKI}/${f.path}`, text, { '.tag': 'update', update: f.rev }, true);
      await putWiki({ ...f, rev, text });
      for (const x of items) await link(x.note, file, x.id, recordHash(x.note));
      for (const n of list.filter((x) => !live.includes(x))) await updateRec(n.id, (r) => r && { ...r, note: { ...r.note, record: null }, dirty: true });
      changed = true;
    } catch (e) {
      // 그 사이 정리되어 옮겨졌다. 다음 동기화에서 새 기록으로 만든다.
      if (!(e instanceof DbxError && e.conflict)) throw e;
    }
  }

  // 2. 아직 내보내지 않은 메모
  const used = new Set(notes.flatMap((n) => n.record?.ids ?? []));
  const fresh = notes
    .filter((n) => exportable(n) && settled(n) && !(n.record && pending.has(n.record.file)) && n.record?.hash !== recordHash(n))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .map((note) => {
      // 같은 메모는 어느 기기에서 내보내도 같은 번호가 나오게 한다
      const h = recordHash(note);
      const at = kst(note.record ? note.editedAt : note.createdAt);
      let id = '';
      for (let k = 0; !id || used.has(id); k++) id = `${at.date} ${hash(`${note.id}:${h}:${k || ''}`).slice(-4).padStart(4, '0')}`;
      used.add(id);
      return { note, id, h, at };
    });
  if (!fresh.length) return changed;

  type Out = { file: string; text: string; items: typeof fresh };
  const outs: Out[] = [];
  if (fresh.length <= SINGLE_MAX)
    for (const x of fresh) outs.push({ file: `${x.at.stamp}_${x.id.split(' ')[1]}`, text: recordText(x.note, x.id, meta), items: [x] });
  else {
    // 킵에서 옮긴 메모처럼 한꺼번에 많으면 묶는다. 한 건씩 옮기면 정리 작업이 오래 걸린다.
    let cur: typeof fresh = [];
    let size = 0;
    const cut = () => {
      if (cur.length) outs.push({ file: `${kst(Date.now()).stamp}_${hash(cur.map((x) => x.id).join()).slice(-4)}`, text: bundleText(cur, meta), items: cur });
      cur = [];
      size = 0;
    };
    for (const x of fresh) {
      const len = recordText(x.note, x.id, meta, true).length;
      if (cur.length === BUNDLE_MAX || (cur.length && size + len > BUNDLE_CHARS)) cut();
      cur.push(x);
      size += len;
    }
    cut();
  }

  const res = await dbx.uploadMany(outs.map((o) => ({ path: `${WIKI}/${INBOX}${o.file}.md`, body: o.text, mode: 'add' as const })));
  for (let i = 0; i < outs.length; i++) {
    const r = res[i];
    const o = outs[i];
    // 이름이 같은 기록이 이미 있으면 다른 기기가 방금 같은 메모를 내보낸 것이다. 파일 소식은 다음 동기화에 온다.
    if (r instanceof DbxError && !r.conflict) {
      if (r.summary.includes('too_many_write_operations')) continue;
      throw r;
    }
    const path = `${INBOX}${o.file}.md`;
    if (typeof r === 'string') await putWiki({ key: path.toLowerCase(), path, rev: r, text: o.text });
    for (const x of o.items) await link(x.note, o.file, x.id, x.h);
    changed = true;
  }
  return changed;
}

/** 이력에 있는 문서처럼 미리 받아 두지 않은 것을 연다 */
export async function fetchWiki(dbx: Dropbox, f: WikiFile): Promise<string> {
  if (f.text !== null) return f.text;
  const d = await dbx.download(`${WIKI}/${f.path}`);
  const text = await d.blob.text();
  await putWiki({ ...f, rev: d.rev, text });
  return text;
}

/** 문서를 고친다. 이전 판은 이력 폴더에 남긴다. */
export async function saveWiki(dbx: Dropbox, f: WikiFile, text: string): Promise<void> {
  try {
    await dbx.copy(`${WIKI}/${f.path}`, `${WIKI}/${HISTORY}${kst(Date.now()).stamp}/${f.path}`);
    const rev = await dbx.upload(`${WIKI}/${f.path}`, text, { '.tag': 'update', update: f.rev }, true);
    await putWiki({ ...f, rev, text });
  } catch (e) {
    if (e instanceof DbxError && (e.conflict || e.notFound)) throw new Error('그 사이 문서가 바뀌었습니다. 고친 글을 복사해 두고, 동기화한 뒤 다시 고쳐 주세요', { cause: e });
    throw e;
  }
}
