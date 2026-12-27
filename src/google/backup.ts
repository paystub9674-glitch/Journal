import type { JSONContent } from '@tiptap/core';
import { useSyncExternalStore } from 'react';
import { addressOf } from '../core/address';
import { nameOf } from '../core/calendar';
import { dayKey } from '../core/dates';
import { DbxError, AuthLostError } from '../core/dropbox';
import { BlockedError, isOffline } from '../core/net';
import { allKeywords, COLORS, folderTree, isBlank, type Folder, type Note } from '../core/model';
import { hash } from '../core/records';
import { filler, ledgerTitle } from '../core/diary';
import { repeatLabel } from '../core/reminders';
import { getState, readAttachment, readPage, setSettings, toast, touchVault } from '../core/store';
import { bigPages } from '../sheet/derive';
import { sheetKind } from '../sheet/kind';
import { filesFor, safeName } from '../ui/carry';
import { docx, type Pic, type Shown } from './docx';
import { about, create, discard, DOCX, fileUrl, FOLDER, folderUrl, GDOC, mine, setTime, type GFile, type Stop } from './drive';
import { GoogleError } from './error';
import { forget, giveUp, signIn } from './login';
import { picOf } from './pic';

/*
 * 메모를 구글 드라이브에 구글 문서로 옮겨 둔다. 백업이므로 한 번 옮긴 뒤에는 서로 영향을 주지 않는다: 있는 것을 고치거나 지우지 않고 새로 만들기만 한다.
 * 드라이브의 'Journal 백업' 안에 날짜 이름의 폴더를 만들고, 그 안에 Journal의 폴더를 그대로 따라 만든다.
 * 무엇을 옮겼는지는 이 기기가 아니라 드라이브의 파일마다 적어 두므로(appProperties) 끊긴 뒤에도, 다른 기기에서도 이어서 할 수 있다.
 */
const TOP = 'Journal 백업';
/** 구글은 한 계정이 1초에 세 개쯤까지 만들 수 있게 한다 */
const HANDS = 3;

export interface Run { key: string; id: string; name: string; /** 이 백업에 문서가 있는 메모 */ have: ReadonlySet<string> }
export interface Job {
  step: 'off' | 'login' | 'look' | 'ready' | 'busy' | 'held' | 'done';
  who: string;
  free: number | null;
  runs: Run[];
  /** 시작하지 못했거나 멈춘 까닭 */
  why: string;
  /** 다시 로그인하면 이어서 할 수 있다 */
  again: boolean;
  name: string;
  url: string;
  done: number;
  total: number;
  files: number;
  failed: { id: string; name: string; why: string }[];
  missing: string[];
  /** 구글 문서로 바꾸지 못해 Word 파일로 둔 메모 */
  plain: string[];
  /** 다 옮긴 뒤 드라이브에서 세어 보니 있는 문서의 수. 세지 못했으면 null */
  counted: number | null;
}
const CLEAN: Job = { step: 'off', who: '', free: null, runs: [], why: '', again: false, name: '', url: '', done: 0, total: 0, files: 0, failed: [], missing: [], plain: [], counted: null };
let job = CLEAN;
const ears = new Set<() => void>();
const set = (p: Partial<Job>) => { job = { ...job, ...p }; ears.forEach((f) => f()); };
export const useGoogle = () => useSyncExternalStore((f) => { ears.add(f); return () => ears.delete(f); }, () => job);
export const getJob = () => job;

/* ---------- 무엇을 어디에 ---------- */
/** 메모가 들어갈 폴더의 이름들. 맨 앞이 가장 바깥 폴더 */
export function pathOf(n: Note, tree: Folder[]): string[] {
  if (n.trashed) return ['Deleted'];
  if (n.diary) return ['Diary', '일기'];
  if (n.ledger) return ['Diary', '가계부'];
  const out: string[] = [];
  for (let f = tree.find((x) => x.id === n.folderId); f && out.length < 30; f = tree.find((x) => x.id === f!.parentId)) out.unshift(f.name);
  return out.length ? out : [n.archived ? 'Archive' : 'Inbox'];
}
/** 옮길 메모. 잠겨진 것을 먼저 해서 다시 잠기기 전에 마친다. */
export const chosen = (notes: Note[], o: { trash: boolean; locked: boolean }) =>
  notes.filter((n) => !isBlank(n) && (o.trash || !n.trashed) && (o.locked || !n.locked)).sort((a, b) => Number(b.locked) - Number(a.locked) || a.createdAt - b.createdAt);

const two = (n: number) => String(n).padStart(2, '0');
const stamp = (t: number) => { const d = new Date(t); return `${dayKey(d)} ${two(d.getHours())}:${two(d.getMinutes())}`; };
/** 제목 아래에 적는 줄들 */
export function factsOf(n: Note, path: string[], notes: Note[]): string[] {
  const words = allKeywords(n);
  const near = (n.related ?? []).flatMap((id) => { const x = notes.find((y) => y.id === id); return x ? [nameOf(x)] : []; });
  const color = n.color !== 'default' && COLORS.find((c) => c.id === n.color)?.name;
  const again = n.reminder && repeatLabel(n.reminder, true);
  return [
    `${path.join(' / ')} · ${stamp(n.createdAt)} 작성 · ${stamp(n.editedAt)} 수정`,
    words.length > 0 && `키워드: ${words.join(', ')}`,
    n.reminder && `리마인더: ${stamp(n.reminder.at)}${again && ` (${again})`}`,
    near.length > 0 && `이어 둔 메모: ${near.join(', ')}`,
    !!n.events?.length && `이어 둔 일정: ${n.events.map((e) => [e.date, e.time, e.title].filter(Boolean).join(' ')).join(', ')}`,
    color && `색: ${color}`
  ].filter((x): x is string => !!x);
}
const idsIn = (n: JSONContent | null | undefined): string[] => (n ? [...(typeof n.attrs?.attId === 'string' ? [n.attrs.attId] : []), ...(n.content ?? []).flatMap(idsIn)] : []);
/** 본문에 자리가 없는 첨부와 저장한 웹페이지는 끝에 이름을 적는다 */
export function withRest(n: Note): JSONContent {
  const shown = new Set(idsIn(n.content));
  const rest = [...n.attachments.filter((a) => !shown.has(a.id)).map((a) => a.id), ...Object.entries(n.web ?? {}).filter(([, w]) => w.file).map(([url]) => `web:${url}`)];
  return { type: 'doc', content: [...(n.content?.content ?? []), ...rest.map((attId) => ({ type: 'fileChip', attrs: { attId, name: '' } }))] };
}

/** 문서의 이름. 가계부는 제목이 없으므로 쓴 날과 거래처, 금액을 적는다. */
export function titleOf(n: Note): string {
  if (!n.ledger || n.title.trim() || n.locked) return nameOf(n);
  const l = n.ledger;
  return `${l.date} ${ledgerTitle({ ...l, shop: filler(getState().notes)(l).shop })}`;
}

/* ---------- 로그인하고 지난 백업 보기 ---------- */
let soft = new AbortController();
let hard = new AbortController();
const fresh = (): Stop => {
  soft = new AbortController();
  hard = new AbortController();
  return { soft: soft.signal, hard: hard.signal };
};

/** 누른 바로 그때 부른다 */
export async function enter(pick = false) {
  const from = job.step;
  set({ step: 'login', why: '' });
  try {
    await signIn(pick);
    if (from === 'held') return void resume();
    await look();
  } catch (e) {
    const quiet = e instanceof GoogleError && e.kind === 'cancel';
    set({ step: from === 'held' ? 'held' : 'off', why: quiet ? '' : (e as Error).message });
  }
}
export const cancelLogin = () => giveUp();

async function look() {
  set({ step: 'look', why: '' });
  const stop = fresh();
  const [me, all] = await Promise.all([about(stop), mine({ journal: '1' }, stop)]);
  made = all;
  set({ ...CLEAN, step: 'ready', ...me, runs: runsOf(all) });
}
/** 드라이브에 만들어 둔 것 전부 */
let made: GFile[] = [];
export const runsOf = (all: GFile[]): Run[] =>
  all.filter((f) => f.appProperties?.kind === 'run').sort((a, b) => (b.createdTime ?? '').localeCompare(a.createdTime ?? '') || b.name.localeCompare(a.name))
    .map((f) => ({ key: f.appProperties!.run, id: f.id, name: f.name, have: new Set(all.filter((x) => x.appProperties?.kind === 'note' && x.appProperties.run === f.appProperties!.run).map((x) => x.appProperties!.of)) }));

/* ---------- 옮기기 ---------- */
interface Work {
  run: Run;
  queue: Note[];
  /** 폴더마다 만들어 둔(만들고 있는) 것 */
  dirs: Map<string, Promise<string>>;
  /** 메모와 첨부마다 만들어 둔 것 */
  has: Map<string, GFile>;
  made: Set<string>;
  /** 시작할 때 이미 있던 것 */
  old: Set<string>;
}
let work: Work | null = null;
let awake: { release: () => Promise<void> } | null = null;

const markOf = (p: Record<string, string>) => `${p.of}/${p.att ?? ''}`;
/**
 * 구글이 받아 놓고 답하기 전에 끊기면 브라우저가 스스로 한 번 더 보내 같은 것이 두 개 생기기도 한다.
 * 이번에 만든 것 가운데 겹친 것만 고른다. 폴더는 비어 있을 때만.
 */
export function twice(all: GFile[], kept: { old: ReadonlySet<string>; run: string }, ids: (p: Record<string, string>) => string | undefined): GFile[] {
  const used = new Set(all.flatMap((f) => f.parents ?? []));
  return all.filter((f) => {
    const p = f.appProperties;
    if (!p || p.run !== kept.run || kept.old.has(f.id) || used.has(f.id)) return false;
    const one = ids(p);
    return !!one && one !== f.id && all.find((x) => x.id === one)?.name === f.name;
  });
}
const dirKey = (path: string[]) => hash(path.join('\n'));
/** 드라이브에 있는 것을 만들어 둔 것으로 친다 */
function learn(w: Work, all: GFile[]) {
  for (const f of all) {
    const p = f.appProperties;
    if (!p || p.run !== w.run.key) continue;
    if (p.kind === 'dir') w.dirs.set(p.dir, Promise.resolve(f.id));
    else if (p.of) w.has.set(markOf(p), f);
  }
}

async function folder(w: Work, path: string[], stop: Stop): Promise<string> {
  if (!path.length) return w.run.id;
  const key = dirKey(path);
  let p = w.dirs.get(key);
  if (!p) {
    p = folder(w, path.slice(0, -1), stop).then(async (up) => (await create({ name: path.at(-1)!, mimeType: FOLDER, parents: [up], appProperties: { journal: '1', kind: 'dir', run: w.run.key, dir: key } }, null, stop)).id);
    w.dirs.set(key, p);
    p.catch(() => w.dirs.delete(key));
  }
  return p;
}

/** 첨부를 받지 못했을 때, 기다리면 될 일이면 여기서 멈춘다 */
function lost(e: unknown) {
  if (e instanceof GoogleError || (e as Error)?.name === 'AbortError') throw e;
  if (e instanceof AuthLostError || (e instanceof DbxError && (e.status >= 500 || e.status === 429)) || !navigator.onLine || e instanceof BlockedError || isOffline(e))
    throw new GoogleError('net', '드롭박스에서 첨부를 받지 못했습니다. 연결을 확인한 다음 이어서 해 주세요');
}

async function one(w: Work, id: string, stop: Stop) {
  const { fullNote } = await import('../pdf/noteFiles');
  const n = await fullNote(id);
  if (n.locked) touchVault();
  const { meta, notes } = getState();
  const path = pathOf(n, folderTree(meta.folders));
  const own = { journal: '1', run: w.run.key, of: n.id };
  const name = titleOf(n).replace(/\s+/g, ' ').slice(0, 200);
  const when = { createdTime: new Date(Math.min(n.createdAt, Date.now())).toISOString(), modifiedTime: new Date(Math.max(Math.min(n.createdAt, Date.now()), Math.min(n.editedAt, Date.now()))).toISOString() };
  const had = w.has.get(markOf(own));
  // 문서를 만들고 날짜를 고치기 전에 끊겼을 수 있다
  if (had) return setTime(had, when.modifiedTime, stop);

  const keep = async (att: string, files: File[]): Promise<string> => {
    let first = '';
    for (const [i, f] of files.entries()) {
      const props = { ...own, kind: 'file', att: i ? `${att}#${i}` : att };
      let g = w.has.get(markOf(props));
      if (!g) {
        g = await create({ name: `${safeName(name.slice(0, 60))} - ${f.name}`, mimeType: f.type || 'application/octet-stream', parents: [await folder(w, [...path, '첨부'], stop)], ...when, appProperties: props }, f, stop);
        w.has.set(markOf(props), g);
        set({ files: job.files + 1 });
      }
      first ||= fileUrl(g);
    }
    return first;
  };
  const shown = new Map<string, Shown>();
  const missing: string[] = [];
  const absent = (what: string) => { missing.push(`${name}: ${what}`); return { name: `${what} (받지 못했습니다)`, pics: [] }; };
  for (const a of n.attachments) {
    const what = a.name || '스케치';
    let files: File[];
    try {
      files = (await filesFor({ noteId: n.id, a })).files;
    } catch (e) {
      lost(e);
      shown.set(a.id, absent(what));
      continue;
    }
    const href = await keep(a.id, files);
    const kind = sheetKind(a);
    let pics: Pic[] = [];
    try {
      const blobs = !kind ? [] : kind === 'image' && !a.ink ? [await readAttachment(a)] : await bigPages(a);
      for (const b of blobs) { const p = await picOf(b); if (p) pics.push(p); }
    } catch (e) {
      lost(e);
      pics = [];
    }
    shown.set(a.id, { ...((kind !== 'image' && kind !== 'paper') || !pics.length ? { name: what, href } : {}), pics });
  }
  for (const [url, p] of Object.entries(n.web ?? {})) {
    if (!p.file) continue;
    const what = `${(p.title || new URL(url).hostname).slice(0, 80)}.mhtml`;
    try {
      shown.set(`web:${url}`, { name: what, pics: [], href: await keep(`web:${p.file.id}`, [new File([await readPage(p)], safeName(what), { type: 'multipart/related' })]) });
    } catch (e) {
      lost(e);
      shown.set(`web:${url}`, absent(what));
    }
  }

  const file = new Blob([docx({ title: n.title.trim() || (n.ledger && !n.locked ? name : ''), facts: factsOf(n, path, notes), body: withRest(n), shown: (x) => shown.get(x) ?? null, created: n.createdAt, edited: n.editedAt }) as Uint8Array<ArrayBuffer>], { type: DOCX });
  const words = allKeywords(n);
  const to = { name, parents: [await folder(w, path, stop)], ...when, ...(n.fav ? { starred: true } : {}), description: [words.length && `키워드: ${words.join(', ')}`, `Journal의 메모: ${addressOf(n.id)}`].filter(Boolean).join('\n'), appProperties: { ...own, kind: 'note' } };
  let doc: GFile;
  try {
    doc = await create({ ...to, mimeType: GDOC }, file, stop);
  } catch (e) {
    // 너무 길거나 구글이 바꾸지 못하는 메모는 Word 파일 그대로 둔다
    if (!(e instanceof GoogleError) || e.kind !== 'bad' || ![400, 413].includes(e.status)) throw e;
    doc = await create({ ...to, name: `${name}.docx`, mimeType: DOCX }, file, stop);
    set({ plain: [...job.plain, name] });
  }
  w.has.set(markOf(own), doc);
  if (missing.length) set({ missing: [...job.missing, ...missing] });
  await setTime(doc, when.modifiedTime, stop);
}

/** @param run 이미 있는 백업에 더하면 그것, 새 폴더에 전부 하면 null */
export async function begin(run: Run | null, o: { trash: boolean; locked: boolean }) {
  const stop = fresh();
  set({ step: 'busy', why: '', again: false, done: 0, total: 0, files: 0, failed: [], missing: [], plain: [], counted: null });
  try {
    if (!run) {
      let top = made.find((f) => f.appProperties?.kind === 'top');
      if (!top) made.push(top = await create({ name: TOP, mimeType: FOLDER, appProperties: { journal: '1', kind: 'top', run: '-' } }, null, stop));
      const [day, key] = [dayKey(new Date()), crypto.randomUUID()];
      let name = day;
      for (let i = 2; job.runs.some((r) => r.name === name); i++) name = `${day} (${i})`;
      const f = await create({ name, mimeType: FOLDER, parents: [top.id], appProperties: { journal: '1', kind: 'run', run: key } }, null, stop);
      made.push(f);
      run = { key, id: f.id, name, have: new Set() };
      set({ runs: [run, ...job.runs] });
    }
  } catch (e) {
    return set({ step: 'ready', why: stop.soft.aborted ? '' : (e as Error).message });
  }
  const { have } = run;
  work = { run, queue: chosen(getState().notes, o).filter((n) => !have.has(n.id)), dirs: new Map(), has: new Map(), made: new Set(), old: new Set(made.map((f) => f.id)) };
  learn(work, made);
  set({ name: `${TOP} / ${run.name}`, url: folderUrl(run.id), total: work.queue.length });
  await go(work, stop);
}

const stay = (e: BeforeUnloadEvent) => e.preventDefault();
/** 화면이 꺼지면 휴대폰이 일을 멈추므로 켜 둔다. 다른 앱에 다녀오면 다시 부탁한다. */
const wake = () => {
  if (job.step === 'busy' && document.visibilityState === 'visible') void navigator.wakeLock?.request('screen').then((l) => { if (job.step === 'busy') awake = l; else void l.release(); }, () => {});
};
/** 끊긴 연결이 돌아왔거나 화면을 다시 열면 저절로 이어서 한다 */
const back = () => { if (job.step === 'held' && document.visibilityState === 'visible') void resume(); };
const watchBack = (on: boolean) => {
  for (const [t, ev] of [[window, 'online'], [document, 'visibilitychange']] as const) t[on ? 'addEventListener' : 'removeEventListener'](ev, back);
};
const hold = (e?: unknown) => {
  const kind = e instanceof GoogleError ? e.kind : 'cancel';
  watchBack(kind === 'net');
  set({ step: 'held', why: kind === 'cancel' ? '' : (e as Error).message, again: kind === 'login' });
  if (kind !== 'cancel') toast('구글 드라이브로 옮기다가 멈췄습니다. Setting의 ‘백업과 가져오기’에서 이어서 할 수 있습니다');
};

async function go(w: Work, stop: Stop) {
  addEventListener('beforeunload', stay);
  document.addEventListener('visibilitychange', wake);
  watchBack(false);
  wake();
  let broke: unknown;
  const hand = async () => {
    for (let n = w.queue.shift(); n; n = w.queue.shift()) {
      if (stop.soft.aborted) return void w.queue.unshift(n);
      try {
        await one(w, n.id, stop);
        w.made.add(n.id);
        set({ done: job.done + 1 });
      } catch (e) {
        if (stop.soft.aborted || (e instanceof GoogleError && e.kind !== 'bad')) {
          // 하나가 멈추면 함께 하던 것도 멈춘다. 이 메모는 이어서 할 때 드라이브를 확인하고 마저 한다.
          w.queue.unshift(n);
          if (!stop.soft.aborted) { broke = e; pause(); }
          return;
        }
        set({ done: job.done + 1, failed: [...job.failed, { id: n.id, name: nameOf(n), why: e instanceof Error ? e.message : '옮기지 못했습니다' }] });
      }
    }
  };
  await Promise.all(Array.from({ length: HANDS }, hand));
  clearTimeout(late);
  removeEventListener('beforeunload', stay);
  document.removeEventListener('visibilitychange', wake);
  void awake?.release().catch(() => {});
  awake = null;
  if (work !== w) return;
  if (w.queue.length) return hold(broke);
  await finish(w);
}

/** 다 옮긴 다음 드라이브에 정말 있는지 세어 본다 */
async function finish(w: Work) {
  let counted: number | null = null;
  const stop = fresh();
  try {
    // 방금 만든 것은 목록에 조금 늦게 나타난다
    for (let i = 0; i < 4; i++) {
      made = await mine({ journal: '1' }, stop);
      const have = runsOf(made).find((r) => r.key === w.run.key)?.have;
      counted = [...w.made].filter((id) => have?.has(id)).length;
      if (counted === w.made.size) break;
      await new Promise((r) => setTimeout(r, 1500));
    }
    const dirs = new Map(await Promise.all([...w.dirs].map(async ([k, p]) => [k, await p] as const)));
    for (const f of twice(made, { old: w.old, run: w.run.key }, (p) => (p.kind === 'dir' ? dirs.get(p.dir) : p.of ? w.has.get(markOf(p))?.id : undefined))) {
      await discard(f, stop);
      made = made.filter((x) => x !== f);
    }
  } catch { /* 세지 못해도 옮긴 것은 그대로 있다 */ }
  work = null;
  await setSettings({ googleAt: Date.now() });
  set({ step: 'done', counted, runs: runsOf(made) });
  toast(job.failed.length ? `구글 드라이브로 옮기지 못한 메모가 ${job.failed.length}개 있습니다` : `메모 ${w.made.size.toLocaleString('ko-KR')}개를 구글 드라이브로 옮겼습니다`);
}

export async function resume() {
  const w = work;
  if (!w || job.step === 'busy') return;
  const stop = fresh();
  set({ step: 'busy', why: '', again: false });
  try {
    // 끊길 때 구글이 이미 받아 둔 것이 있을 수 있다
    learn(w, await mine({ journal: '1', run: w.run.key }, stop));
  } catch (e) {
    return hold(e);
  }
  await go(w, stop);
}
let late: ReturnType<typeof setTimeout> | undefined;
/** 잠깐 멈춘다. 이어서 할 수 있다. 올리던 것은 마치기를 기다리고, 오래 걸리면 끊는다. */
export function pause() {
  soft.abort();
  clearTimeout(late);
  const h = hard;
  late = setTimeout(() => h.abort(), 15_000);
}
/** 처음 화면으로. 옮긴 것은 드라이브에 그대로 있고, 다음에 다시 열면 이어서 더할 수 있다. */
export function leave() {
  watchBack(false);
  work = null;
  made = [];
  forget();
  set(CLEAN);
}
/** 다 마친 뒤에 다시 고르는 화면으로 */
export const anew = () => void look().catch((e: Error) => set({ step: 'off', why: e.message }));
