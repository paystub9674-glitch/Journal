/* 메모에 딸린 웹페이지, 키워드, 이어 둔 메모와 일정, 병합 */
import type { JSONContent } from '@tiptap/core';
import { putFile } from '../db';
import { keepFor, uid, type WebPage, type EventLink, type Note } from '../model';
import { isTied, tieOf, tieKey, retie } from '../ties';
import type { FeedEvent, EventFields, EventEdit } from '../ics';
import { whyNotJoin, joinNotes } from '../join';
import { queueDelete } from '../sync';
import { urlsIn, urlsOf } from '../urls';
import { seal, unseal, unsealBlob } from '../vault';
import { state, toast } from './state';
import { complete, findNote, mutate } from './disk';
import { addNote, deleteForever, releaseFiles } from './notes';
import { changeMeta } from './folders';
import { rawFile } from './files';
import { key } from './vault';

/* ---------- 웹페이지 ---------- */
/** 주소에서 가져온 것을 적는다. 사용자가 고친 것이 아니므로 고친 시각은 바꾸지 않는다. */
export async function setWeb(noteId: string, url: string, p: Partial<WebPage>) {
  const n = findNote(noteId);
  if (!n || n.locked) return;
  await mutate(noteId, (x) => (x.locked ? x : { ...x, web: { ...x.web, [url]: { ...x.web?.[url], ...p, at: Date.now() } } }), false);
}
export async function savePage(noteId: string, url: string, page: Blob, p: Partial<WebPage>) {
  const id = `${uid()}.mhtml`;
  await putFile({ id, blob: page, uploaded: false });
  const old = findNote(noteId)?.web?.[url]?.file;
  await setWeb(noteId, url, { ...p, file: { id, size: page.size, at: Date.now() }, want: undefined, error: undefined, tries: undefined });
  // 저장하는 사이 메모가 지워졌거나 잠겼으면 파일만 남지 않게 한다
  await queueDelete(await releaseFiles([id, ...(old ? [old.id] : [])]));
}
/** 저장한 페이지를 지운다. 본문에 주소가 있으면 제목과 그림은 남긴다. */
export async function dropPage(noteId: string, url: string) {
  const n = findNote(noteId);
  const file = n?.web?.[url]?.file;
  if (!n || !file) return;
  await mutate(noteId, (x) => {
    const { [url]: w, ...rest } = x.web ?? {};
    if (!w) return x;
    // 지운 페이지를 저절로 다시 저장하지 않게 한다
    const info: WebPage = { ...w, file: undefined, text: undefined, want: false };
    return { ...x, web: urlsOf(x).includes(url) ? { ...rest, [url]: { ...info, at: Date.now() } } : rest };
  });
  await queueDelete(await releaseFiles([file.id]));
}
/** 썸네일과 저장한 페이지를 지운다. 본문에 주소가 남아 있어도 다시 가져오지 않는다. */
export async function hideWeb(noteId: string, gone: string[]) {
  const files = gone.flatMap((u) => findNote(noteId)?.web?.[u]?.file?.id ?? []);
  await mutate(noteId, (x) => {
    if (x.locked) return x;
    const [here, web, at] = [new Set(urlsOf(x)), { ...x.web }, Date.now()];
    for (const u of gone) if (here.has(u)) web[u] = { hide: true, want: false, at }; else delete web[u];
    return { ...x, web };
  }, false);
  if (files.length) await queueDelete(await releaseFiles(files, noteId));
}
/** 지운 썸네일을 다시 보인다. 제목과 그림은 새로 가져온다. */
export const showWeb = (noteId: string, url: string) =>
  mutate(noteId, (x) => {
    const { [url]: w, ...rest } = x.web ?? {};
    return w?.hide && !x.locked ? { ...x, web: rest } : x;
  }, false);

/** 고치는 동안 본문에 있던 주소. 잘라 내어 다른 자리에 붙이는 중일 수 있어 바로 지우지 않는다. */
const linked = new Map<string, Set<string>>();
const waiting = new Map<string, ReturnType<typeof setTimeout>>();
const CUT = 20_000;
/** 본문에서 막 빠진 주소인지. 썸네일은 곧바로 감춘다. */
export const unlinked = (noteId: string, url: string) => !!linked.get(noteId)?.has(url);
/** 본문을 바꾸기 직전에 부른다 */
export function noteUrls(id: string, was: JSONContent | null | undefined) {
  const urls = urlsIn(was ?? null);
  if (!urls.length) return;
  const all = linked.get(id) ?? new Set();
  for (const u of urls) all.add(u);
  linked.set(id, all);
  clearTimeout(waiting.get(id));
  waiting.set(id, setTimeout(() => void dropUnlinked(id).catch(() => {}), CUT));
}
/** 고치는 동안 본문에서 빠진 주소의 썸네일과 저장한 페이지를 함께 지운다 */
export async function dropUnlinked(id: string) {
  clearTimeout(waiting.get(id));
  waiting.delete(id);
  const had = linked.get(id);
  const n = findNote(id);
  if (!had) return;
  if (!n || (n.locked && (!key || !n.enc))) return void linked.delete(id);
  const body = n.locked ? await unseal(key!, n.enc!) : null;
  const now = new Set(body ? urlsIn(body.content) : urlsOf(n));
  const web = body ? body.web : n.web;
  const gone = Object.keys(web ?? {}).filter((u) => had.has(u) && !now.has(u));
  linked.delete(id);
  if (!gone.length) return;
  const files = gone.flatMap((u) => web![u].file?.id ?? []);
  const rest = Object.fromEntries(Object.entries(web!).filter(([u]) => !gone.includes(u)));
  const enc = body && (await seal(key!, { ...body, web: rest }));
  let done = false;
  await mutate(id, (x) => {
    // 그 사이 잠갔거나 고쳤으면 다음에 다시 한다
    if (body ? x.enc !== n.enc : x.locked) return x;
    done = true;
    return body ? { ...x, enc, lockedFiles: x.lockedFiles?.filter((f) => !files.includes(f)) } : { ...x, web: Object.fromEntries(Object.entries(x.web ?? {}).filter(([u]) => !gone.includes(u) || urlsOf(x).includes(u))) };
  }, false);
  if (!done) return void linked.set(id, had);
  if (files.length) await queueDelete(await releaseFiles(files, id));
}
export async function readPage(w: WebPage): Promise<Blob> {
  if (!w.file) throw new Error('저장한 페이지가 없습니다');
  const raw = await rawFile(w.file.id);
  if (!w.file.enc) return raw;
  if (!key) throw new Error('잠금을 먼저 풀어 주세요');
  return unsealBlob(key, raw, 'multipart/related');
}

/* ---------- 키워드, 이어 둔 메모 ---------- */
export const addKeywords = (id: string, words: string[]) =>
  mutate(id, (n) => {
    const add = words.map((w) => w.trim().replace(/^#/, '')).filter(Boolean);
    return { ...n, keywords: [...new Set([...(n.keywords ?? []), ...add])], hiddenKeywords: n.hiddenKeywords?.filter((w) => !add.includes(w)) };
  });
export const removeKeyword = (id: string, word: string) =>
  mutate(id, (n) => ({
    ...n,
    keywords: n.keywords?.filter((w) => w !== word),
    ...(n.autoKeywords?.includes(word)
      ? { autoKeywords: n.autoKeywords.filter((w) => w !== word), hiddenKeywords: [...new Set([...(n.hiddenKeywords ?? []), word])] }
      : {})
  }));
/** 정리할 때 Claude가 고른 말을 붙인다. 이미 있거나 지운 적이 있는 말은 건너뛴다. */
export async function addAutoKeywords(id: string, words: string[]) {
  const n = findNote(id);
  if (!n || n.locked) return;
  const have = new Set([...(n.keywords ?? []), ...(n.autoKeywords ?? []), ...(n.hiddenKeywords ?? [])].map((w) => w.toLowerCase()));
  const add = words.filter((w) => !have.has(w.toLowerCase()));
  if (add.length) await mutate(id, (x) => (x.locked ? x : { ...x, autoKeywords: [...new Set([...(x.autoKeywords ?? []), ...add])] }), false);
}

/** 고른 메모끼리 서로 잇는다 */
export const linkNotes = (ids: string[]) =>
  Promise.all(ids.map((id) => mutate(id, (n) => ({ ...n, related: [...new Set([...(n.related ?? []), ...ids.filter((x) => x !== id)])] }))));
export const unlinkNotes = (a: string, b: string) =>
  Promise.all([[a, b], [b, a]].map(([x, y]) => mutate(x, (n) => ({ ...n, related: n.related?.filter((r) => r !== y) }))));

/** 메모에 캘린더 일정을 잇고 끊는다. 캘린더의 원본은 건드리지 않는다. */
export const tieEvent = async (id: string, e: FeedEvent) => {
  // 휴대폰이 캘린더에 옮기면 일정의 번호가 바뀐다. 잠겨진 메모에는 이름을 적지 않으므로 그 뒤에는 알아볼 수 없다.
  if (e.wait && findNote(id)?.locked) return toast('휴대폰이 이 일정을 캘린더에 옮긴 뒤에 잠겨진 메모와 이을 수 있습니다');
  await mutate(id, (n) => (n.events?.some((l) => isTied(e, l)) ? n : { ...n, events: [...(n.events ?? []), tieOf(e, n.locked)] }));
};
export const untieEvent = (id: string, which: (l: EventLink) => boolean) => mutate(id, (n) => ({ ...n, events: n.events?.filter((l) => !which(l)) }));
/** 일정의 번호가 바뀌었으면 새 번호로 잇는다. 사용자가 고친 것이 아니므로 고친 때는 그대로 둔다. */
export const healTie = (id: string, l: EventLink, e: FeedEvent) =>
  mutate(id, (n) => ({ ...n, events: n.events?.map((x) => (tieKey(x) === tieKey(l) ? tieOf(e, n.locked) : x)) }), false);
/** 일정을 고친 뒤 이어 둔 메모에 적은 이름과 때를 맞춘다 */
export async function moveTies(e: FeedEvent, set: EventFields, scope: EventEdit['scope']) {
  for (const n of state.notes) if (n.events && retie(n.events, e, set, scope) !== n.events) await mutate(n.id, (x) => ({ ...x, events: x.events && retie(x.events, e, set, scope, x.locked) }), false);
}

export const answer = (id: string) => changeMeta((m) => ({ ...m, answered: [...(m.answered ?? []).filter((x) => x.id !== id), { id, updatedAt: Date.now() }] }));

/** 메모를 차례대로 이어 하나로 만들고 원래 메모는 Deleted로 옮긴다. @returns 새 메모의 id */
export const mergeNotes = async (ids: string[]): Promise<string | null> => {
  const chosen = () => ids.map(findNote).filter((n) => !!n && !n.trashed) as Note[];
  const why = whyNotJoin(chosen());
  if (why) return toast(why), null;
  try {
    await complete(ids);
  } catch (e) {
    return toast((e as Error).message), null;
  }
  const list = chosen();
  const { note, left } = joinNotes(list);
  const made = await addNote(note);
  const now = Date.now();
  await Promise.all(list.map((n) => mutate(n.id, (x) => ({ ...x, trashed: true, trashedAt: now, firedAt: null }))));
  toast(`메모 ${list.length}개를 하나로 병합했습니다. 원래 메모는 Deleted에 ${keepFor(state.meta)}있습니다${left ? `. 알림은 가장 이른 것 하나만 남겼습니다` : ''}`, {
    label: '되돌리기',
    run: () => void (async () => {
      await Promise.all(list.map((n) => mutate(n.id, (x) => ({ ...x, trashed: false, trashedAt: null, firedAt: n.firedAt }))));
      const cur = findNote(made.id);
      // 병합한 뒤에 고친 것이 있으면 버리지 않고 Deleted에 남긴다
      if (cur && JSON.stringify(cur.content) === JSON.stringify(made.content) && cur.title === made.title) await deleteForever([made.id]);
      else if (cur) await mutate(made.id, (x) => ({ ...x, trashed: true, trashedAt: Date.now() }));
    })()
  });
  return made.id;
};
