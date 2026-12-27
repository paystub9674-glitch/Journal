import { Capacitor } from '@capacitor/core';
import type { JSONContent } from '@tiptap/core';
import { useSyncExternalStore } from 'react';
import { file as fileAlert, sendAlert, type Alert } from './alerts';
import { markOrder, type Order, type OrderFile } from './claude';
import {
  allFeeds, allRecs, allWiki, clearDrive, clearWiki, dropFeed, dropFile, editFeed, editRecs, editVersions, getFile, getRec, idleFiles, kvGet, kvSet, kvSetAll, markFilesPending, putFile, putRecs, touchFile, updateRec, versionsOf,
  type FeedRec, type Rec, type Version, type VersionBody, type WikiFile
} from './db';
import { whenTorn } from './atrest';
import { addDays, dayKey } from './dates';
import { diaryOf, ledgerTitle, newDiary } from './diary';
import { allDrafts, dropDraft } from './draft';
import { AuthLostError, DbxError, Dropbox, pool, type Auth } from './dropbox';
import type { Made, Opened, Progress, Restored } from './backup';
import { extend, markdownDoc, rewrite } from './fromMarkdown';
import { about, flush, quietly, receive, report, startFiling, tell } from './errors';
import { bury, dropLost, mark, unbury } from './gone';
import { darkFolders, isHidden, NO_FOLDERS, visible, type Hide } from './hide';
import { heldByVersions, loadBody, snapshot, sweep, versionPath } from './history';
import { loadSafe, openWith, parseVault, respare, saveSafe, type Safe, type VaultFile, type Where } from './keys';
import { forget, shelter } from './lock';
import { findLost, undelete, type Found } from './lost';
import { log, readLogs, setDeviceName as nameDevice } from './log';
import {
  barePath, docAttachmentIds, folderOrder, docText, emptyMeta, fileIdsOf, folderPath, folderTree, inDiary, isRoot, NOTES, TODO, isBlank, newNote, noteFiles, PAPER, TRASH_DAYS, trashExpired, uid, webFiles,
  type Asked, type Attachment, type ColorId, type Derived, type Feed, type Ledger, type Meta, type Note, type Reminder, type Repeat, type Rule, type Tidy, type WebPage,
  type Preset, type SortKey, type EventLink
} from './model';
import { adopt, boxOf, cutLink, giveUp, loadNext, moveAll, prepare, readLink, readMoved, takeHand, vaultIn, writeLink, type Step } from './move';
import { sealFor, type Ask, type Bundle } from './pair';
import { drop, leave, look } from './relay';
import { OffError, readWhere, SafeBox, VAULT } from './safe';
import { comeBack, keepSealed, sealedLeft, undoAll, undoing } from './back';
import { isOffline } from './net';
import { fromTodos, longWhen, onceAt } from './bells';
import { nameOf } from './calendar';
import { isTied, retie, tieKey, tieOf } from './ties';
import { editIcs, feedEvents, type EventEdit, type EventFields, type FeedEvent } from './ics';
import { canEdit, liveFeeds, presetsOf, shownBy } from './phonecal';
import { indexItems, isNative, Lock, Native, nativeAlerts, nativeAuth, nativeItems, nativeLearned, widgetData, type Go } from './native';
import { ranksFor } from './rank';
import { joinNotes, whyNotJoin } from './join';
import { formatWhen, makeReminder, moveOnce, moveRest, nextDue, settle } from './reminders';
import type { SymItem } from '../sheet/symbols';
import type { Tune } from '../sheet/tune';
import { editHand, setTune, type Sample } from './hand';
import { dropSymbols, putSymbols } from './symbols';
import { editMeta, feedPath, fetchNote, filePath, forgetRemote, letGo, loadBad, loadMeta, markSent, moveIn, MovedError, MovingError, notePath, onEdits, queueDelete, queueEdit, ROOT, syncOnce, type Bad, type Follow } from './sync';
import { changePassword, createVault, keyFrom, openVault, rawKey, seal, sealBlob, unseal, unsealBlob, type SecretBody } from './vault';
import { fixMeta, fixSettings, fixVault, saveNote } from './shape';
import { isThin } from './thin';
import { urlsOf } from './urls';
import { fetchWiki, saveWiki } from './wiki';

export type ViewMode = 'cards' | 'list' | 'split';
export type CalView = 'month' | 'year';
export type Theme = 'system' | 'light' | 'dark' | 'terminal';

export interface Settings {
  /** 휴대폰과 태블릿에서는 세워서 볼 때의 보기 방식. 눕히면 언제나 계층 보기로 시작한다. */
  view: ViewMode;
  /** 7.2까지 이 기기에서 쓰던 정렬. 지금은 자리마다 골라 모든 기기가 나눈다(Meta.sorts). */
  sort?: SortKey;
  theme: Theme;
  /** 왼쪽에서 접어 둔 묶음 */
  closedGroups: string[];
  calView: CalView;
  /** 캘린더에서 꺼 둔 것. phonecal.ts의 BELLS, OWN이나 달력의 id */
  calOff: string[];
  /** 이 기기에서 꺼 둔 캘린더 프리셋 */
  presetOff: string[];
  /** 새 일정에 마지막으로 고른 캘린더와 알림 */
  calNew?: { feed?: string; time?: number[]; day?: number[] };
  /** 휴대폰의 캘린더를 연결할지 묻는 것을 미뤘다 */
  calLater?: boolean;
  /** 페이지의 이미지를 고를 때 가로와 세로가 이만큼은 되는 것만 보인다 */
  picMin?: number;
  /** 캘린더 옆에 고른 날의 일정을 보여 줄지 */
  calSide: boolean;
  /** 왼쪽 메뉴의 너비(px). 끌어서 바꾸지 않았으면 비어 있다. */
  sideW?: number;
  /** 계층형의 메모 목록, 메모 본문, 목록형의 너비(px). 끌어서 바꾸지 않았으면 비어 있다. */
  listW?: number;
  noteW?: number;
  oneW?: number;
  /** 삼성 Finder가 이 기기의 메모를 찾을 수 있게 할지 */
  finder: boolean;
  /** 이 시각 뒤에 쓴 메모의 웹페이지는 묻지 않고 가져온다 */
  webFrom: number;
  /** PC에서 Claude에게 물을 때 여는 곳 */
  claudeAt: 'app' | 'web';
  /** 이 기기의 화면에서 숨길 것. 메모는 그대로 있고 보이지 않을 뿐이다 */
  hide?: Hide;
  /** 이 기기에서 마지막으로 백업한 때 */
  backupAt?: number;
  /** 이 기기에서 마지막으로 구글 드라이브에 옮긴 때 */
  googleAt?: number;
  /** 메모의 서식 도구 막대를 펼쳐 둘지. 정하지 않았으면 웹에서는 펼치고 앱에서는 접어 둔다. */
  tools?: boolean;
}
const DEFAULTS: Settings = { view: 'cards', theme: 'system', closedGroups: [], calView: 'month', calOff: [], presetOff: [], calSide: true, finder: true, webFrom: 0, claudeAt: 'app' };

export interface SyncState {
  /** locked: 암호화한 메모의 열쇠를 받아야 한다, wait: 다른 기기가 암호화하는 중이다 */
  status: 'off' | 'idle' | 'busy' | 'offline' | 'error' | 'lost' | 'locked' | 'wait';
  at: number | null;
  message: string;
}

export interface SafeState {
  /** 드롭박스에 암호화해서 두고 있다 */
  on: boolean;
  /** 암호화한 메모만 연결했다. 로그인하면 이렇게 시작하고, 클로드를 연결하면 드롭박스 전체를 본다 */
  lite: boolean;
  /** 이 기기를 새로 쓰려고 드롭박스에 로그인했다. 열쇠를 받으면 lite가 된다 */
  guest: boolean;
  /** 다른 기기가 암호화해 둔 곳. 이 기기는 아직 열쇠를 받지 못했다 */
  need: Where | null;
  /** 열쇠를 만들었지만 아직 다 옮기지 않았다 */
  next: boolean;
  /** 옮기는 중이면 어디까지 했는지 */
  step: Step | null;
  /** 드롭박스 안의 자리 */
  root: string;
  /** 암호화하기 전의 원래 파일이 드롭박스에 아직 남아 있다. 동기화할 때마다 이어서 지운다 */
  left: boolean;
  /** 암호화를 끄다가 말았다. 이 기기가 했는지 다른 기기가 했는지 */
  undo: 'mine' | 'other' | null;
  /** 암호화를 껐지만 암호화했던 폴더를 아직 다 비우지 못했다. 동기화할 때마다 이어서 비운다 */
  rest: boolean;
}

export interface State {
  safe: SafeState;
  ready: boolean;
  /** 이 기기의 저장소를 열지 못해 메모를 보일 수 없다 */
  broken: { error: unknown; text: string } | null;
  /** 모든 메모 */
  notes: Note[];
  /** 화면에 보일 메모. 이 기기에서 숨긴 것이 빠진다 */
  shown: Note[];
  /** 암호화한 메모만 연결한 기기에서 숨길 것과 숨긴 폴더 */
  hide: Hide | null;
  dark: ReadonlySet<string>;
  /** 처음 연결해 메모를 받는 중이면 받은 수와 받을 수. 받을 수를 아직 모르면 all은 0 */
  first: { done: number; all: number } | null;
  meta: Meta;
  settings: Settings;
  auth: Auth | null;
  sync: SyncState;
  /** 읽거나 올리지 못해 건너뛴 것 */
  bad: Bad[];
  unlocked: boolean;
  /** 구독하는 달력에서 받아 둔 일정 */
  feeds: Record<string, FeedRec>;
  wiki: {
    /** null: 아직 확인하지 못함, false: 드롭박스에 업무위키 폴더가 없음 */
    found: boolean | null;
    files: WikiFile[];
  };
}

/** 저장된 폴더 목록을 To do와 Notes 아래로 맞춰 보여 준다 */
const shape = (m: Meta): Meta => ({ ...m, feeds: m.feeds ?? [], tidy: m.tidy ?? null, folders: folderTree(m.folders) });

/** 암호화한 메모만 연결한 기기에서 처음에 숨기는 것 */
export const LITE_HIDE: Hide = { diary: true, folders: [] };
const noSafe: SafeState = { on: false, lite: false, guest: false, need: null, next: false, step: null, root: '', left: false, undo: null, rest: false };
let state: State = {
  safe: noSafe,
  ready: false,
  broken: null,
  notes: [],
  shown: [],
  hide: null,
  dark: NO_FOLDERS,
  first: null,
  meta: shape(emptyMeta()),
  settings: DEFAULTS,
  auth: null,
  sync: { status: 'off', at: null, message: '' },
  bad: [],
  unlocked: false,
  feeds: {},
  wiki: { found: null, files: [] }
};
const subs = new Set<() => void>();
const set = (p: Partial<State>) => {
  const was = state;
  state = { ...was, ...p };
  if (p.notes || p.meta || p.settings || p.safe) {
    const hide = state.safe.lite ? (state.settings.hide ?? LITE_HIDE) : null;
    if (hide !== was.hide || state.meta !== was.meta || state.notes !== was.notes) {
      const dark = hide === was.hide && state.meta === was.meta ? was.dark : darkFolders(state.meta.folders, hide);
      state = { ...state, hide, dark, shown: visible(state.notes, hide, dark) };
    }
  }
  subs.forEach((f) => f());
};
export const getState = () => state;
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => sel(state)
  );
}

/** 화면에 보일 메모 */
export const useNotes = () => useStore((s) => s.shown);

/* ---------- 알림 메시지 ---------- */
export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}
let toastFn: (t: Omit<Toast, 'id'>) => void = () => {};
export const onToast = (f: typeof toastFn) => (toastFn = f);
/** 되돌릴 수 있는 일. 알림 메시지가 사라진 뒤에도 Ctrl+Z로 최근 것부터 되돌린다. */
const undos: { text: string; run: () => void }[] = [];
export const toast = (text: string, action?: Toast['action']) => {
  if (action?.label !== '되돌리기') return toastFn({ text, action });
  const did = {
    text,
    run: () => {
      const i = undos.indexOf(did);
      if (i < 0) return;
      undos.splice(i, 1);
      action.run();
    }
  };
  undos.push(did);
  if (undos.length > 20) undos.shift();
  toastFn({ text, action: { label: action.label, run: did.run } });
};
export function undoLast() {
  const did = undos.at(-1);
  if (!did) return toast('되돌릴 것이 없습니다');
  did.run();
  toast(`되돌렸습니다: ${did.text.split('. ')[0]}`);
}

/* ---------- 탭 사이 공유 ---------- */
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('journal');
/** 암호를 묻는 화면에서는 아직 시작하지 않았다. 이때 다른 탭의 소식에 저장소를 읽으면 열쇠가 없어 화면이 새로 열리고, 치던 암호가 지워진다. */
let begun = false;
channel?.addEventListener('message', (e) => void (!begun ? 0 : e.data === 'safe' ? resafe() : e.data === 'wiki' ? loadWiki() : e.data === 'feeds' ? loadFeeds() : reload()));
const announce = () => channel?.postMessage(1);

async function loadWiki() {
  const [files, found] = await Promise.all([allWiki(), kvGet<boolean | null>('wikiFound')]);
  set({ wiki: { found: found ?? null, files } });
}

async function loadFeeds() {
  const next = Object.fromEntries((await allFeeds()).map((f) => [f.id, f]));
  // 바뀐 것이 없으면 달력을 다시 계산하지 않게 그대로 둔다
  const [a, b] = [Object.values(next), Object.values(state.feeds)];
  if (a.length !== b.length || a.some((f, i) => !sameFeed(f, b[i]))) set({ feeds: next });
}
const sameFeed = (a: FeedRec, b: FeedRec) => a.id === b.id && a.at === b.at && a.rev === b.rev && a.error === b.error && a.text === b.text;

/** 진행 중인 쓰기의 수와, 쓰기가 시작되거나 끝날 때마다 올라가는 번호 */
let writes = 0;
let version = 0;
async function writing<T>(fn: () => Promise<T>): Promise<T> {
  writes++;
  version++;
  try {
    return await fn();
  } finally {
    writes--;
    version++;
  }
}

/**
 * 저장소에서 화면 상태를 다시 읽는다. 읽는 사이에 쓰기가 끼어들었으면 읽은 값이 이미 옛것이므로
 * 버리고 다시 읽는다. 그러지 않으면 방금 입력한 글이 화면에서 되돌아간다.
 */
let seenMeta: { text: string; meta: Meta | null } = { text: '', meta: null };
async function reload() {
  for (;;) {
    const v = version;
    const [recs, meta] = await Promise.all([allRecs(), loadMeta()]);
    if (v === version && !writes) {
      for (const r of recs) revs.set(r.id, r.rev);
      // 바뀐 것이 없으면 있던 것을 그대로 두어 화면을 다시 그리지 않게 한다
      const notes = recs.map((r) => r.note);
      const text = JSON.stringify(meta.meta);
      const p: Partial<State> = {};
      if (notes.length !== state.notes.length || notes.some((n, i) => n !== state.notes[i])) p.notes = notes;
      if (text !== seenMeta.text || state.meta !== seenMeta.meta) seenMeta = { text, meta: (p.meta = shape(meta.meta)) };
      if (p.notes || p.meta) set(p);
      return armTimer();
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

/* ---------- 창을 닫을 때 ---------- */
/** 드롭박스에 있는 메모의 판 */
const revs = new Map<string, string | null>();
/** 아직 드롭박스에 올리지 못한 메모 */
const unsent = new Set<string>();
/** 창을 닫으면서 보내, 올라갔는지 모르는 메모 */
const parted = new Set<string>();
/** 창이 닫히면 하던 동기화가 끊긴다. 방금 고친 메모만이라도 기다리지 않고 보내 다른 기기에서 보이게 한다. */
function rescue() {
  if (!dbx || isNative) return;
  let room = 60_000;
  for (const id of [...unsent].slice(0, 5)) {
    const n = findNote(id);
    const body = n && !isThin(n) && JSON.stringify(n);
    // 브라우저가 이렇게 보내 주는 양은 모두 합쳐 64KB까지다
    if (!body || (room -= new Blob([body]).size) < 0) continue;
    const rev = revs.get(id);
    dbx.parting(notePath(id), body, rev ? { '.tag': 'update', update: rev } : 'add');
    parted.add(id);
    // 화면이 바로 꺼지면 적히지 않을 수 있다. 그때는 다음에 켤 때 init이 적는다.
    void markSent([n]).catch(() => {});
    unsent.delete(id);
  }
}

/* ---------- 메모 고치기 ---------- */
const findNote = (id: string) => state.notes.find((n) => n.id === id);

/** 저장소에서 메모 하나를 다시 읽는다. reload처럼 읽는 사이에 쓰기가 끼어들었으면 다시 읽는다. */
async function refresh(id: string) {
  for (;;) {
    const v = version;
    const rec = await getRec(id);
    if (v === version && !writes) {
      if (rec) revs.set(id, rec.rev);
      return set({ notes: state.notes.flatMap((n) => (n.id !== id ? [n] : rec ? [rec.note] : [])) });
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}
const bringing = new Map<string, Promise<void>>();
/** 덜 받은 메모의 미리보기 그림과 읽은 글자를 받아 채운다 */
export function bring(id: string): Promise<void> {
  const n = findNote(id);
  if (!n || !isThin(n)) return Promise.resolve();
  let p = bringing.get(id);
  if (!p) {
    p = (async () => {
      await fetchNote(online(), id);
      await refresh(id);
    })();
    bringing.set(id, p);
    void p.catch(() => {}).finally(() => bringing.delete(id));
  }
  return p;
}
/** 메모를 베끼거나 다시 쓰기 전에 부른다. 덜 받은 채로 베끼면 빠진 것을 채울 데가 없다. */
export const complete = (ids: string[]) =>
  pool(ids, 6, bring).catch(() => {
    throw new Error('아직 다 받지 못한 메모입니다. 인터넷에 연결되면 다시 해 주세요');
  });

/** 다른 기기가 지운 메모에 이어서 쓴 글을 살렸다 */
async function saved(n: Note) {
  await unbury([n.id]);
  await dropLost(n.id);
  await log('kept', [n], '다른 기기에서 지운 메모에 이어서 쓴 글이 있어 남겼습니다');
}

const WHOLE = ['title', 'content', 'enc'] as const;
/**
 * 동기화가 다른 기기의 글을 저장소에 넣은 뒤 화면을 새로 그리기 전에, 예전 글을 보며 고친 것이 들어왔는지 본다.
 * @param was 화면에 있던 메모, now 저장소에 있는 메모
 * @returns 덮어써서 없어질 글. 잠금이 바뀐 메모면 합칠 수 없으므로 방금 쓴 글이다.
 */
function slipped(was: Note, now: Note, apply: (n: Note) => Note): Note | null {
  if (mark(was) === mark(now)) return null;
  const mine = apply(was);
  if (was.locked !== now.locked) return mark(mine) !== mark(was) ? mine : null;
  const next = apply(now);
  const s = (n: Note, k: (typeof WHOLE)[number]) => JSON.stringify(n[k] ?? null);
  return WHOLE.some((k) => s(now, k) !== s(was, k) && s(mine, k) === s(next, k) && s(next, k) !== s(now, k)) ? now : null;
}

/** 화면에는 바로 반영하고, 저장은 데이터베이스의 최신 값 위에 덧씌운다 */
async function mutate(id: string, fn: (n: Note) => Note, stamp = true): Promise<void> {
  const now = Date.now();
  const apply = (n: Note) => {
    const x = fn(n);
    return stamp ? { ...x, updatedAt: now } : x;
  };
  let [gone, lost] = [false, false];
  let over = null as Note | null;
  await writing(async () => {
    unsent.add(id);
    const was = findNote(id);
    set({ notes: state.notes.map((n) => (n.id === id ? apply(n) : n)) });
    // 화면에는 있는데 저장소에 없으면 방금 다른 기기가 지운 메모다. 글을 고친 것이면 그 글을 살린다.
    gone = false;
    const rec = await updateRec(id, (r) => {
      if (r) {
        over = (stamp && was && slipped(was, r.note, apply)) || null;
        return over && over !== r.note ? r : { ...r, note: apply(r.note), dirty: true };
      }
      const next = stamp && was && apply(was);
      gone = !!next && mark(next) !== mark(was);
      return next && gone ? { id, note: next, base: null, rev: null, dirty: true } : undefined;
    });
    if (gone && rec) await saved(rec.note);
    lost = !rec;
    // 뒤이어 시작된 쓰기가 있으면 화면은 이미 더 새로운 상태다. 마지막 쓰기가 최종 값을 반영한다.
    if (rec && writes === 1) set({ notes: state.notes.map((n) => (n.id === id ? rec.note : n)) });
  });
  if (lost) await reload();
  if (over && !isBlank(over)) {
    await forkCopy(over);
    await log('copy', [over], '다른 기기에서 고친 글이 막 들어온 메모를 함께 고쳐 밀려난 글을 따로 남겼습니다');
  }
  announce();
  armTimer();
  pushNativeSoon();
  syncSoon();
}

/* ---------- 이전 버전 ---------- */
/** 이만큼 쉬었다가 고치거나, 이만큼 이어서 고치면 버전을 새로 남긴다 */
const REST = 5 * 60_000;
const LONG = 15 * 60_000;
/** 이번에 고치기 시작하면서 마지막으로 버전을 남긴 때 */
const sessions = new Map<string, number>();
/** 메모를 새로 열었다. 다음에 고칠 때 그 직전의 내용을 남긴다. */
export const beginEditing = (id: string) => void sessions.delete(id);
let keeping: Promise<unknown> = Promise.resolve();
const bulk = (n: Pick<Note, 'text' | 'enc'>) => n.enc?.ct.length ?? n.text.length;

/** 고치기 직전에 부른다. next는 고친 뒤의 분량으로, 글이 크게 줄 때는 쉬지 않았어도 남긴다. */
function remember(id: string, next?: number) {
  const n = findNote(id);
  if (!n) return;
  const now = Date.now();
  const last = sessions.get(id);
  const shrunk = next !== undefined && bulk(n) - next > 200 && next < bulk(n) / 2;
  if (last !== undefined && now - n.editedAt < REST && now - last < LONG && !shrunk) return;
  sessions.set(id, now);
  void log('edit', [n]).catch(() => {});
  const v = snapshot(n, now);
  // 막 만든 메모에 첨부를 넣는 중이면 아직 남길 내용이 없다
  if (isBlank({ ...n, attachments: v.body!.attachments })) return;
  keeping = keeping.then(() => editVersions([v])).catch(() => {});
}

/** 고쳤다가 그대로 되돌려 놓았으면 같은 내용의 버전을 남기지 않는다 */
async function dropSame(n: Note) {
  await keeping;
  const v = (await versionsOf(n.id)).at(-1);
  if (!v?.body || v.saved !== sessions.get(n.id) || n.locked) return;
  if (v.body.title !== n.title || JSON.stringify(v.body.content) !== JSON.stringify(n.content) || JSON.stringify(v.body.attachments) !== JSON.stringify(snapshot(n, 0).body!.attachments)) return;
  await editVersions([], [v.key]);
  if (v.uploaded) await queueDelete([versionPath(v)]);
}

/** 새것부터 */
export async function listVersions(id: string): Promise<Version[]> {
  await keeping;
  return (await versionsOf(id)).reverse();
}
/** 잠겨진 버전이면 잠금을 풀어 둔 동안에만 내용을 볼 수 있다 */
export async function readVersion(v: Version): Promise<VersionBody> {
  const b = await loadBody(v, dbx);
  if (!b.locked) return b;
  if (!key) throw new Error('잠금을 먼저 풀어 주세요');
  const { content, text } = await unseal(key, b.enc!);
  return { ...b, content, text };
}

/** 이전 버전의 제목과 본문으로 되돌린다. 지금 내용도 버전으로 남으므로 다시 돌아올 수 있다. */
export async function restoreVersion(v: Version): Promise<void> {
  const b = await loadBody(v, dbx);
  const was = findNote(v.note);
  if (!was) throw new Error('메모를 찾지 못했습니다');
  if (was.locked !== b.locked && !key) throw new Error('잠금을 먼저 풀어 주세요');
  beginEditing(v.note);
  remember(v.note);
  await log('edit', [was], '이전 버전으로 되돌렸습니다');
  await mutate(v.note, (n) => ({
    ...n,
    title: b.title,
    content: b.content,
    text: b.text,
    locked: b.locked,
    enc: b.enc,
    attachments: b.attachments,
    lockedFiles: b.lockedFiles,
    ...(b.locked ? { web: undefined, derived: undefined } : {}),
    editedAt: Date.now()
  }));
  // 그 사이 메모를 잠갔거나 풀었으면 지금 상태에 맞춘다
  if (was.locked !== b.locked) await setLocked(v.note, was.locked);
  if (was.web && !was.locked) await mutate(v.note, (n) => ({ ...n, web: { ...n.web, ...was.web } }), false);
  await queueDelete(await releaseFiles(noteFiles(was), v.note));
}

let swept = 0;
/** 기간이 지난 버전과 아무 데서도 쓰지 않는 파일을 지운다 */
async function sweepVersions() {
  if (Date.now() - swept < 6 * 3_600_000 && !(await kvGet<unknown[]>('loose'))?.length) return;
  await keeping;
  let some = false;
  await sweep(dbx, new Set(state.notes.flatMap(noteFiles)), async (files, versions) => {
    if (!files.length && !versions.length) return;
    some = true;
    await queueDelete([...files.map(filePath), ...versions]);
    for (const f of files) await dropFile(f);
  });
  swept = Date.now();
  if (some) syncSoon();
}

/** 폴더에 바로 만드는 메모도 보관한 것으로 둔다 */
const placed = (n: Note): Note => (liveFolder(n.folderId) && !n.pinned && !n.archived && !n.surfaced && !n.trashed ? { ...n, archived: true, archivedAt: Date.now() } : n);
export async function addNote(init: Partial<Note> = {}): Promise<Note> {
  const note = placed(newNote(init));
  await writing(async () => {
    unsent.add(note.id);
    set({ notes: [note, ...state.notes] });
    // 일기처럼 같은 id를 다시 쓰는 메모는 전에 지운 적이 있을 수 있다
    await unbury([note.id]);
    await updateRec(note.id, () => ({ id: note.id, note, base: null, rev: null, dirty: true }));
  });
  if (!isBlank(note)) await log('new', [note]);
  announce();
  return note;
}

export async function addNotes(notes: Note[]) {
  await unbury(notes.map((n) => n.id));
  await log('new', notes, notes.length > 1 ? `메모 ${notes.length}개를 함께 가져왔습니다` : undefined);
  await putRecs(notes.map(placed).map((note): Rec => ({ id: note.id, note, base: null, rev: null, dirty: true })));
  await reload();
  announce();
  syncSoon();
}

/** 5.3까지 킵에서 가져온 메모에는 라벨이 태그로 붙어 있다. 폴더에 넣지 않은 메모의 첫 태그를 폴더로 바꾼다. */
export const keepTagged = () => state.notes.filter((n) => n.id.startsWith('keep-') && !n.trashed && !liveFolder(n.folderId) && n.tags.some((t) => state.meta.tags.some((x) => x.id === t && !x.deleted)));
export async function keepTagsToFolders(): Promise<number> {
  const list = keepTagged();
  const before = new Map(list.map((n) => [n.id, { tags: n.tags, ...Object.fromEntries(PLACE.map((k) => [k, n[k] ?? null])) } as Partial<Note>]));
  for (const n of list) {
    const tag = state.meta.tags.find((t) => !t.deleted && n.tags.includes(t.id))!;
    const folderId = await labelFolder(tag.name);
    await mutate(n.id, (x) => ({ ...x, folderId, tags: x.tags.filter((t) => t !== tag.id), ...(x.pinned || x.surfaced ? {} : { archived: true, archivedAt: x.archivedAt ?? Date.now(), filedAt: Date.now() }) }));
  }
  toast(`메모 ${list.length}개를 라벨 이름의 폴더로 옮겼습니다`, { label: '되돌리기', run: () => before.forEach((p, id) => void patchNotes([id], p)) });
  return list.length;
}

export const patchNotes = (ids: string[], p: Partial<Note>) => Promise.all(ids.map((id) => mutate(id, (n) => ({ ...n, ...p }))));

export function setTitle(id: string, title: string) {
  remember(id);
  return mutate(id, (n) => ({ ...n, title, ...unbin(n), editedAt: Date.now() }));
}
/** 고치는 사이 다른 기기가 버린 메모면 되살린다 */
function unbin(n: Note): Partial<Note> {
  if (!n.trashed || binnedHere.has(n.id)) return {};
  void log('kept', [n], '다른 기기에서 버렸지만 이 기기에서 고치고 있어 되살렸습니다').catch(() => {});
  return { trashed: false, trashedAt: null };
}

export async function setContent(id: string, content: JSONContent) {
  const text = docText(content);
  const n = findNote(id);
  if (!n) return;
  const live = unbin(n);
  if (n.locked) {
    if (!key) return;
    // 함께 감춰 둔 웹페이지는 그대로 둔다
    const enc = await seal(key, { ...(n.enc && (await unseal(key, n.enc))), content, text });
    remember(id, enc.ct.length);
    return mutate(id, (x) => ({ ...x, ...live, enc, content: null, text: '', editedAt: Date.now() }));
  }
  remember(id, text.length);
  return mutate(id, (x) => ({ ...x, ...live, content, text, editedAt: Date.now() }));
}

/** 읽기 모드. 제목과 본문을 고칠 수 없게 한다. 분류나 알림은 바꿀 수 있다. */
export const setReadOnly = (id: string, readOnly: boolean) => mutate(id, (n) => ({ ...n, readOnly }));

/** 입력을 저장하기 직전에 다른 기기의 수정이 들어와 있으면, 덮어쓰기 전에 사본으로 남긴다 */
export const forkCopy = (n: Note) =>
  addNote({ ...n, id: uid(), title: `${n.title || '제목 없음'} (겹친 수정본)`, reminder: null, snoozeAt: null, firedAt: null, record: null, alert: undefined, ledger: undefined, asked: undefined });

/** 직접 정한 순서에서 anchor 메모의 바로 위나 아래로 옮긴다. order는 지금 보이는 차례 */
export const placeNotes = async (ids: string[], anchor: string, after: boolean, order: string[]) => {
  const next = ranksFor(ids, anchor, after, order.map(findNote).filter((n) => !!n), Date.now());
  await Promise.all([...next].map(([id, rank]) => mutate(id, (n) => ({ ...n, rank }))));
};

export const setColor = (ids: string[], color: ColorId) => patchNotes(ids, { color });

/** 메모가 놓인 자리를 이루는 값. 옮기기를 되돌릴 때 한꺼번에 되돌린다. */
const PLACE = ['folderId', 'archived', 'archivedAt', 'surfaced', 'filedAt', 'pinned', 'firedAt'] as const;
async function relocate(ids: string[], to: (n: Note) => Partial<Note>, text: string | ((n: Note[]) => string)) {
  const before = ids.flatMap((id) => {
    const n = findNote(id);
    return n ? [[id, Object.fromEntries(PLACE.map((k) => [k, n[k] ?? null])) as Partial<Note>] as const] : [];
  });
  await Promise.all(before.map(([id]) => mutate(id, (n) => ({ ...n, ...to(n) }))));
  const now = ids.map(findNote).filter((n) => !!n);
  const what = typeof text === 'string' ? text : text(now);
  await log('move', now, what);
  toast(what, {
    label: '되돌리기',
    run: () => before.forEach(([id, p]) => void patchNotes([id], p))
  });
}
const liveFolder = (id: string | null) => state.meta.folders.find((f) => f.id === id && !f.deleted);
const inFolder = (id: string | null) => (isRoot(id) ? liveFolder(id)!.name : liveFolder(id) ? `‘${liveFolder(id)!.name}’ 폴더` : 'Inbox');

/** 고정한 메모는 폴더나 Archive에 있던 것도 Inbox 맨 위에 나온다. 고정을 풀거나 보관하면 있던 곳으로 돌아간다. */
export const setPinned = (ids: string[], pinned: boolean): Promise<unknown> => {
  const far = ids.some((id) => {
    const n = findNote(id);
    return !!n && (n.archived || (!n.surfaced && !!liveFolder(n.folderId)));
  });
  if (!far) return patchNotes(ids, { pinned });
  return relocate(
    ids,
    (n) =>
      liveFolder(n.folderId) && !n.surfaced ? { pinned, archived: !pinned, archivedAt: pinned ? null : Date.now() }
      : pinned && n.archived ? { pinned, archived: false, archivedAt: null, surfaced: 'archive' }
      : { pinned },
    (now) => (pinned ? 'Inbox 맨 위에 고정했습니다' : now.length === 1 ? `고정을 풀어 ${inFolder(now[0].folderId)}로 돌려놓았습니다` : '고정을 풀었습니다')
  );
};

/** 일기와 가계부는 폴더나 Archive로 옮기지 않는다. 뺀 나머지를 돌려준다. */
function notDiary(ids: string[]): string[] {
  const rest = ids.filter((id) => !inDiary(findNote(id)!));
  if (!rest.length && ids.length) toast('일기와 가계부는 언제나 Diary에 있습니다');
  return rest;
}

/** 폴더에 넣은 메모는 보관한 것이다 */
const filed = (folderId: string | null): Partial<Note> => ({ folderId, archived: true, archivedAt: Date.now(), surfaced: null, pinned: false, filedAt: Date.now(), firedAt: null });
/** 새로 만드는 메모를 둘 자리. 폴더의 id, null은 Inbox, 'archive'는 Archive */
export const placeIn = (to: string | null): Partial<Note> =>
  to === 'archive' ? { folderId: null, archived: true, archivedAt: Date.now() } : liveFolder(to) ? filed(to) : { folderId: to, archived: false, archivedAt: null };
/** 폴더로 옮긴다. 폴더에 넣으면 보관한 것이 되고, null이면 폴더에서 빼서 Inbox에 둔다. */
export const moveToFolder = (list: string[], folderId: string | null): Promise<void> => {
  const ids = notDiary(list);
  return ids.length ? relocate(
    ids,
    () => (liveFolder(folderId) ? filed(folderId) : { folderId, archived: false, archivedAt: null, surfaced: null, filedAt: Date.now(), firedAt: null }),
    (now) => `${inFolder(folderId)}로 옮겼습니다${liveFolder(folderId) && now.some((n) => nextDue(n) !== null) ? '. 알림이 울리면 Inbox에 다시 나타납니다' : ''}`
  ) : Promise.resolve();
};

/** 폴더나 Archive에 있어 Inbox에 보이지 않는 메모인지 */
export const isAway = (n: Note) => !inDiary(n) && (n.archived || (!!liveFolder(n.folderId) && !n.surfaced && !n.pinned));
/** 보관을 누르면 돌아갈 폴더. 없으면 Archive로 간다. */
export const awayFolder = (n: Note) => (!n.archived && (n.surfaced || n.pinned) ? liveFolder(n.folderId) : undefined);

/**
 * 보관. 고정했거나 알림이 울려 폴더에서 나온 메모는 그 폴더로 돌아가고, 그 밖의 메모는 Archive로 간다.
 * @param archive Archive에 직접 끌어다 놓았을 때. 폴더에서 빼서 보관한다.
 */
export const putAway = (list: string[], archive: boolean | void = false): Promise<void> => {
  // 고정했거나 알림이 울려 Inbox에 나온 일기는 Diary로 돌려놓는다
  const out = list.filter((id) => { const n = findNote(id); return n && inDiary(n) && (n.pinned || n.firedAt); });
  const ids = out.length ? list.filter((id) => out.includes(id) || !inDiary(findNote(id)!)) : notDiary(list);
  return ids.length ? relocate(
    ids,
    (n) =>
      inDiary(n) ? { pinned: false, firedAt: null } : filed(!archive && liveFolder(n.folderId) ? n.folderId : null),
    (now) => {
      if (now.every(inDiary)) return 'Diary로 돌려놓았습니다';
      const back = now.filter((n) => n.folderId);
      const where =
        back.length === now.length && new Set(back.map((n) => n.folderId)).size === 1 ? `${inFolder(back[0].folderId)}로 돌려놓았습니다`
        : back.length ? '원래 있던 곳으로 돌려놓았습니다'
        : '보관했습니다';
      return now.some((n) => nextDue(n) !== null) ? `${where}. 알림이 울리면 Inbox에 다시 나타납니다` : where;
    }
  ) : Promise.resolve();
};
/** Inbox로 꺼낸다. 폴더에 있던 메모는 그 폴더를 기억해 두어 다시 보관하면 돌아간다. */
export const takeOut = (ids: string[]) =>
  relocate(ids, (n) => ({ archived: false, archivedAt: null, surfaced: liveFolder(n.folderId) ? 'folder' : null, filedAt: Date.now() }), () => 'Inbox로 꺼냈습니다');
export const setFav = (ids: string[], fav: boolean) => patchNotes(ids, { fav });
/** Claude에게 보이지 않게 하거나 다시 보이게 한다 */
export async function setUnseen(ids: string[], unseen: boolean) {
  await patchNotes(ids, { unseen });
  toast(unseen ? 'Claude에게 보이지 않게 했습니다. 드롭박스의 Claude용 사본에서도 뺍니다' : '이제 Claude가 읽을 수 있습니다');
}

/** 이 기기에서 버린 메모. 버린 뒤에 남은 글자를 마저 적어도 되살리지 않는다. */
const binnedHere = new Set<string>();
const binned = (ids: string[], trashed: boolean, why?: string) => (ids.forEach((id) => (trashed ? binnedHere.add(id) : binnedHere.delete(id))), log(trashed ? 'trash' : 'back', ids.map(findNote).filter((n) => !!n), why));
/** @param why 직접 누른 것이 아니면 그 까닭 */
export async function setTrashed(ids: string[], trashed: boolean, why?: string) {
  if (trashed) {
    const blank = ids.filter((id) => { const n = findNote(id); return !!n && isBlank(n); });
    const kept = blank.length ? await clearBlanks(blank, why) : 0;
    ids = ids.filter((id) => !blank.includes(id));
    if (!ids.length) return void (blank.length && toast(kept ? 'Deleted로 옮겼습니다' : '빈 메모를 지웠습니다'));
  }
  await binned(ids, trashed, why);
  await patchNotes(ids, { trashed, trashedAt: trashed ? Date.now() : null, ...(trashed ? { firedAt: null } : {}) });
  toast(trashed ? 'Deleted로 옮겼습니다' : '메모를 되살렸습니다', {
    label: '되돌리기',
    run: () => { void binned(ids, !trashed); void patchNotes(ids, { trashed: !trashed, trashedAt: trashed ? null : Date.now() }); }
  });
}

/**
 * 완전히 지운다. 드롭박스에서도 지웠는지 확인한 뒤에 첨부와 이전 버전을 치운다.
 * @param why 직접 누른 것이 아니면 그 까닭. 빈 메모를 치우는 것은 기록하지 않는다.
 */
export const deleteForever = async (ids: string[], why?: string) => {
  const gone = state.notes.filter((n) => ids.includes(n.id));
  await log('erase', gone.filter((n) => !isBlank(n)), why);
  let kept = false;
  await writing(async () => {
    set({ notes: state.notes.filter((n) => !ids.includes(n.id)) });
    await keeping;
    const free: Note[] = [];
    for (const n of gone) {
      const r = await bury(n.id, n, parted.has(n.id));
      kept ||= !r;
      // 드롭박스에 올린 적이 없는 메모는 바로 치운다
      if (r && !r.sent) free.push(r.gone);
    }
    // 아직 받지 못한 메모가 같은 첨부를 쓰고 있을 수 있다. 남은 파일은 나중에 sweepVersions가 치운다.
    if (!unfinished) await letGo(free);
  });
  // 지우려는 순간 다른 기기의 글이 들어온 메모는 지우지 않았다
  if (kept) await reload();
  announce();
  pushNativeSoon();
  syncSoon();
};

/** Deleted에서 30일이 지난 메모를 완전히 지운다 */
async function emptyOldTrash() {
  const old = state.notes.filter((n) => trashExpired(n)).map((n) => n.id);
  if (old.length) await deleteForever(old, `Deleted에서 ${TRASH_DAYS}일이 지났습니다`);
  await sweepBlanks();
}

/* ---------- 빈 메모 ---------- */
/** 지금 열려 있는 편집기의 수. 화면을 나누거나 돌리면 같은 메모의 편집기가 새로 만들어진다. */
export const openHere = new Map<string, number>();
/** 비어 있어도 알림을 걸어 둔 메모는 남긴다 */
const rings = (n: Note) => !!n.reminder || !!n.snoozeAt || !!n.firedAt;
/**
 * 빈 메모를 치운다. 처음부터 비어 있던 것은 흔적 없이 지우고, 쓰던 글을 모두 지운 것은 지우기 전의 글을 되돌려 담아 Deleted에 둔다.
 * @returns 글을 되돌려 Deleted에 둔 메모의 수
 */
async function clearBlanks(ids: string[], why?: string): Promise<number> {
  await keeping;
  const [never, once] = [[] as string[], [] as [string, VersionBody | null][]];
  for (const id of ids) {
    const n = findNote(id);
    if (!n) continue;
    const old = (await versionsOf(id)).reverse();
    if (!old.length) never.push(id);
    else if (!n.trashed) {
      let was: VersionBody | null = null;
      for (const v of old) {
        const b = await loadBody(v, dbx).catch(() => null);
        if (b && !b.locked && !isBlank({ ...n, ...b })) { was = b; break; }
      }
      once.push([id, was]);
    }
  }
  if (never.length) await deleteForever(never);
  for (const [id, was] of once)
    await mutate(id, (n) => ({ ...n, ...(was && isBlank({ ...n, attachments: [] }) ? { title: was.title, content: was.content, text: was.text, attachments: was.attachments } : {}), trashed: true, trashedAt: Date.now(), firedAt: null }));
  if (once.length) await binned(once.map(([id]) => id), true, why);
  return once.length;
}
/** 열어 두지 않은 빈 메모가 남아 있으면 치운다. 다른 기기에서 막 만들어 쓰려는 것일 수 있으므로 한 시간은 둔다. */
async function sweepBlanks() {
  const old = Date.now() - 3_600_000;
  const list = state.notes.filter((n) => isBlank(n) && !n.pinned && !rings(n) && n.updatedAt < old && !openHere.get(n.id)).map((n) => n.id);
  if (list.length) await clearBlanks(list, '글이 없는 메모입니다');
}

/** 다른 메모(겹친 수정본 등)나 이전 버전이 아직 쓰는 첨부는 남긴다. note는 첨부가 있던 메모 */
async function releaseFiles(ids: string[], note?: string): Promise<string[]> {
  // 아직 받지 못한 메모가 쓰고 있을 수 있다. 남은 파일은 나중에 sweepVersions가 치운다.
  if (unfinished) return [];
  const used = new Set(state.notes.flatMap(noteFiles));
  const free = ids.filter((id) => !used.has(id));
  await keeping;
  if (note && (await heldByVersions(note, free))) return [];
  for (const id of free) await dropFile(id);
  return free.map(filePath);
}

/** 편집을 마칠 때: 빈 메모는 지우고, 본문에서 빠진 첨부를 정리한다 */
export async function finishEditing(id: string, isNew: boolean) {
  const n = findNote(id);
  if (!n) return;
  const doc = n.locked ? (key && n.enc ? (await unseal(key, n.enc)).content : undefined) : n.content;
  if (doc === undefined) return;
  const used = docAttachmentIds(doc);
  // 넣었다가 뺀 첨부만 남은 메모도 빈 메모다. 새로 만들면서 저절로 걸린 알림은 보지 않는다.
  if (!n.trashed && !n.readOnly && isBlank({ ...n, attachments: n.attachments.filter((a) => used.has(a.id)) }) && !(isNew ? belled.has(id) : rings(n))) {
    if (await clearBlanks([id], '글을 모두 지웠습니다')) toast('글을 모두 지운 메모를 Deleted로 옮겼습니다', { label: '되돌리기', run: () => void setTrashed([id], false) });
    return;
  }
  // 본문에서 빠진 주소는 카드도 치운다. 통째로 저장해 둔 페이지는 직접 지울 때까지 남긴다.
  if (!n.locked && n.web) {
    const urls = new Set(urlsOf(n));
    const web = Object.fromEntries(Object.entries(n.web).filter(([u, w]) => urls.has(u) || w.file));
    if (Object.keys(web).length < Object.keys(n.web).length) await mutate(id, (x) => ({ ...x, web }), false);
  }
  await dropSame(n);
  const extra = n.attachments.filter((a) => !used.has(a.id));
  if (!extra.length) return;
  await mutate(id, (x) => ({ ...x, attachments: x.attachments.filter((a) => used.has(a.id)) }));
  await queueDelete(await releaseFiles(extra.flatMap(fileIdsOf), id));
}

/* ---------- 알림 ---------- */
/** 이 기기를 켠 뒤 사람이 알림을 건 메모 */
const belled = new Set<string>();
export const setReminder = (id: string, reminder: Reminder) => (belled.add(id), mutate(id, (n) => ({ ...n, reminder, snoozeAt: null, firedAt: null })));
/** Claude가 시킨 알림. 시각이 지났거나 규칙에 맞는 때가 더 없으면 적힌 시각에 울린 것으로 본다. */
const bellFor = (o: { at?: number | null; repeat: Repeat; rule?: Rule }): Reminder | null =>
  o.at ? (makeReminder(o.at, o.repeat, o.rule, Date.now()) ?? { start: o.at, at: o.at, repeat: 'none' }) : null;
/** 메모를 달력의 날짜에 놓았다. 걸어 둔 리마인더가 있으면 바꾼다. */
export async function remindNotes(ids: string[], at: number) {
  const before = ids.flatMap((id) => { const n = findNote(id); return n && !n.trashed ? [{ id, was: keep(n, 'reminder', 'snoozeAt', 'firedAt') }] : []; });
  if (!before.length) return;
  await Promise.all(before.map(({ id }) => setReminder(id, onceAt(at))));
  toast(`${before.length > 1 ? `메모 ${before.length}개의` : `‘${nameOf(findNote(before[0].id)!)}’의`} 리마인더를 ${longWhen(at)}으로 정했습니다`, {
    label: '되돌리기',
    run: () => before.forEach(({ id, was }) => void patchNotes([id], was))
  });
}
export const clearReminder = (id: string) => mutate(id, (n) => ({ ...n, reminder: null, snoozeAt: null, firedAt: null }));
export const acknowledge = (id: string) => mutate(id, (n) => ({ ...n, firedAt: null }));
export const snooze = (id: string, at: number) => mutate(id, (n) => ({ ...n, firedAt: null, snoozeAt: at }));

/** 달력에서 알림을 다른 날로 옮긴다. 반복 알림이면 rest에 따라 이번 것만, 또는 이후 것을 모두 옮긴다. */
export async function moveBell(id: string, bell: { at: number; kind: 'fired' | 'snooze' | 'next' }, to: number, rest = false) {
  const n = findNote(id);
  if (!n) return;
  const once: Reminder = { start: to, at: to, repeat: 'none' };
  const r = n.reminder;
  const p: Partial<Note> =
    bell.kind === 'next' && r ? { reminder: r.repeat === 'none' ? once : (rest ? moveRest : moveOnce)(r, bell.at, to, Date.now()) }
    : bell.kind === 'fired' && !r ? { reminder: once, firedAt: null }
    : { snoozeAt: to, ...(bell.kind === 'fired' ? { firedAt: null } : {}) };
  const was = keep(n, 'reminder', 'snoozeAt', 'firedAt');
  await mutate(id, (x) => ({ ...x, ...p }));
  toast(`알림을 ${formatWhen(to)}으로 옮겼습니다`, { label: '되돌리기', run: () => void patchNotes([id], was) });
}

let timer: ReturnType<typeof setTimeout> | undefined;
function armTimer() {
  clearTimeout(timer);
  const due = Math.min(...ringable().map((n) => nextDue(n) ?? Infinity));
  if (due === Infinity) return;
  // 절전에서 깨어났을 때 늦지 않도록 최대 30초마다 다시 확인한다
  timer = setTimeout(() => void settleAll(), Math.min(Math.max(due - Date.now(), 0), 30_000));
}

let onFired: (notes: Note[]) => void = () => {};
export const setFiredHandler = (f: typeof onFired) => (onFired = f);

/** 묶음에서 받은 메모는 조금 옛것일 수 있다. 다른 기기에서 이미 확인한 알림을 다시 울리지 않게, 다 받을 때까지는 이 기기에서 쓴 메모만 울린다. */
const ringable = () => (unfinished ? state.notes.filter((n) => !revs.get(n.id)) : state.notes);
/** 7.2까지 있던 할 일 날짜를 리마인더로 바꾼다. 메모를 끝까지 받은 뒤에만 한다. */
async function dropTodos() {
  if (unfinished) return;
  for (const n of state.notes) if (fromTodos(n)) await mutate(n.id, (x) => fromTodos(x) ?? x, false);
}
async function settleAll() {
  await dropTodos();
  const now = Date.now();
  const due = ringable().filter((n) => settle(n, now));
  for (const n of due) await mutate(n.id, (x) => settle(x, now) ?? x, false);
  armTimer();
  const loud = due.map((n) => findNote(n.id)).filter((n) => !!n && !isHidden(n, state.hide, state.dark)) as Note[];
  if (loud.length) onFired(loud);
}

let nativeTimer: ReturnType<typeof setTimeout> | undefined;
function pushNativeSoon() {
  if (!isNative) return;
  clearTimeout(nativeTimer);
  // 넘기지 못하면 휴대폰의 알림이 옛것으로 남으므로 실패를 적어 둔다
  nativeTimer = setTimeout(() => void pushNative().catch((e) => report(e, '휴대폰에 알림 넘기기')), 200);
  clearTimeout(finderTimer);
  finderTimer = setTimeout(() => {
    for (const [push, what] of [[pushFinder, '휴대폰 검색에 넣기'], [pushLearned, '배운 결제 넘기기'], [pushWidget, '위젯 고치기']] as const) indexing = indexing.then(push).catch(quietly(what));
  }, 2500);
}
async function pushNative() {
  const [recs, cursor] = await Promise.all([allRecs(), kvGet<string | null>('cursor')]);
  const shown = visible(recs.map((r) => r.note), state.hide, state.dark);
  await Native.setAll({
    items: nativeItems(shown),
    alerts: nativeAlerts(shown),
    dirty: recs.filter((r) => r.dirty).map((r) => r.id),
    cursor: cursor ?? null
  });
}

let finderTimer: ReturnType<typeof setTimeout>;
let indexing: Promise<unknown> = Promise.resolve();
/** 휴대폰의 검색이 찾아볼 메모를 바뀐 것만 넘긴다. 한꺼번에 너무 많이 넘기지 않게 나눈다. */
async function pushFinder() {
  const on = state.settings.finder;
  const { marks } = await Native.finderState();
  const items = on ? indexItems(state.shown) : [];
  const keep = new Set(items.map((x) => x.id));
  const put = items.filter((x) => marks[x.id] !== x.mark);
  await Native.setFinder({ on, put: put.slice(0, 50), drop: Object.keys(marks).filter((id) => !keep.has(id)) });
  for (let i = 50; i < put.length; i += 50) await Native.setFinder({ on, put: put.slice(i, i + 50), drop: [] });
}
let learned = '';
/** 가계부에서 배운 것이 바뀌었을 때만 휴대폰에 넘긴다 */
async function pushLearned() {
  const list = nativeLearned(state.shown);
  const now = JSON.stringify(list);
  if (now === learned) return;
  await Native.setLearned({ list });
  learned = now;
}
let widgeted = '';
let parsed: { of: unknown[]; day: string; events: FeedEvent[] } | null = null;
/** 홈 화면 위젯에 보일 것이 바뀌었을 때만 넘긴다. 구독한 달력은 바뀌었거나 날이 바뀌었을 때만 다시 읽는다. */
async function pushWidget() {
  const day = dayKey(new Date());
  const shown = shownBy(state.meta, state.settings);
  const live = liveFeeds(state.meta.feeds).filter((f) => state.feeds[f.id]?.text && shown(f.id));
  const of = live.flatMap((f) => [f.name, state.feeds[f.id].text]);
  if (parsed?.day !== day || parsed.of.length !== of.length || parsed.of.some((x, i) => x !== of[i])) {
    const all = await Promise.all(live.map((f) => feedEvents(f, state.feeds[f.id].text, day, addDays(day, 45)).catch(() => [])));
    parsed = { of, day, events: all.flat() };
  }
  const data = widgetData(state.shown, parsed.events);
  const now = JSON.stringify(data);
  if (now === widgeted) return;
  await Native.setWidget(data);
  widgeted = now;
}
/** 로그아웃할 때 휴대폰에 넘겨 둔 것(알림, 위젯, 검색, 지문으로 여는 열쇠)을 모두 거둔다 */
async function clearNative() {
  clearTimeout(nativeTimer);
  clearTimeout(finderTimer);
  await nativeAuth(null, null);
  await indexing;
  await Native.setAll({ items: [], alerts: [], dirty: [], cursor: null });
  await Native.setFinder({ on: false, put: [], drop: [] });
  await Native.setLearned({ list: [] });
  await Native.setWidget({ items: [], pins: [] });
  await Native.clearTidy();
  await Lock.forgetVault();
}
/** 휴대폰의 검색에 메모를 보여 줄지 */
export async function setFinder(on: boolean) {
  await setSettings({ finder: on });
  await (indexing = indexing.then(pushFinder));
}

let openHandler: (id: string) => void = () => {};
export const setOpenHandler = (f: typeof openHandler) => (openHandler = f);
/** 휴대폰의 검색에서 'Journal에서 더 보기'를 눌렀을 때 */
let searchHandler: (q: string) => void = () => {};
export const setSearchHandler = (f: typeof searchHandler) => (searchHandler = f);

/** 위젯에서 새 메모나 화면을 고르면 부른다 */
let goHandler: (to: Go) => void = () => {};
export const setGoHandler = (f: typeof goHandler) => (goHandler = f);

/** 카메라로 찍은 QR로 이 앱을 열었을 때 */
let pairHandler: (ask: string) => void = () => {};
export const setPairHandler = (f: typeof pairHandler) => (pairHandler = f);

let sharing: Promise<unknown> = Promise.resolve();
/** 다른 앱에서 공유한 것과 위젯에서 찍은 사진을 새 메모로 넣는다 */
const takeShared = () => (sharing = sharing.then(async () => {
  const { list } = await Native.takeShared();
  for (const { note, dir } of list) {
    let ok = true;
    try {
      for (const a of note.attachments) {
        const r = await fetch(Capacitor.convertFileSrc(`${dir}/${a.id}`));
        if (!r.ok) throw new Error('공유로 받은 파일을 읽지 못했습니다');
        await putFile({ id: a.id, blob: new Blob([await r.blob()], { type: a.mime }), uploaded: false });
      }
      // 이름이 정해져 있어, 넣고 나서 끊겼던 것이면 이미 있다
      if (!findNote(note.id)) await addNote(note);
    } catch {
      ok = false;
    }
    await Native.doneShared({ id: note.id, ok });
  }
  if (!list.length) return;
  await settleAll();
  pushNativeSoon();
  syncSoon();
}).catch(() => {}));

/** 화면 뒤에서 난 오류를 가져와 적는다. 적은 다음에 지우게 한다. */
async function takeNativeFaults() {
  const { list } = await Native.takeFaults();
  if (!list.length) return;
  receive(list);
  // 앞서 시작한 것이 있으면 그것이 끝난 다음에 이번 것을 적는다. 적기 전에 지우게 하면 잃는다
  await flush();
  await flush();
  await Native.doneFaults({ ids: list.map((x) => x.id) });
}

/** 알림창에서 누른 '확인', '1시간 뒤'와 알림을 눌러 연 메모를 가져온다 */
async function takeNativeActions() {
  if (!isNative) return;
  const { actions, openId, query, go, pair } = await Native.takeActions();
  if (pair) pairHandler(pair);
  // 화면이 보이지 않을 때는 휴대폰이 드롭박스에 바로 올린다. 방금 찍은 사진을 열려는 것이면 기다리지 않고 가져온다.
  if (document.visibilityState === 'visible' || (openId && !findNote(openId))) await takeShared();
  await settleAll();
  for (const a of actions) {
    if (!findNote(a.id)) continue;
    if (a.type === 'done') await mutate(a.id, (n) => ((n.firedAt ?? 0) <= a.at ? { ...n, firedAt: null } : n));
    else await snooze(a.id, a.at);
  }
  if (actions.length) await settleAll();
  // 방금 휴대폰이 드롭박스에 올린 가계부 내역이면 아직 이 화면에 없다
  if (openId && !findNote(openId)) await Promise.race([syncNow(true), new Promise((r) => setTimeout(r, 8000))]);
  if (openId) openHandler(openId);
  else if (query) searchHandler(query);
  else if (go) goHandler(go);
}

/* ---------- 폴더와 태그 ---------- */
async function changeMeta(fn: (m: Meta) => Meta) {
  await writing(async () => {
    const r = await editMeta(fn);
    set({ meta: shape(r.meta) });
  });
  announce();
  syncSoon();
}

/** 한 자리의 정렬을 바꾼다 */
export const setSort = (place: string, by: SortKey) =>
  changeMeta((m) => ({ ...m, sorts: [...(m.sorts ?? []).filter((x) => x.id !== place), { id: place, by, updatedAt: Date.now() }] }));

export async function addFolder(name: string, parentId: string | null): Promise<string> {
  parentId ??= NOTES;
  const id = uid();
  await changeMeta((m) => ({ ...m, folders: [...m.folders, { id, name: name.trim(), parentId, updatedAt: Date.now() }] }));
  return id;
}
/** '공사/2층'이나 'To do/2층 공사' 꼴로 적은 폴더를 찾고, 없으면 만든다. 묶음을 적지 않았으면 Notes, To do 차례로 찾는다. */
export async function ensureFolder(path: string): Promise<string> {
  // 4.2까지는 'To Do'라고 적었으므로 대소문자를 가리지 않는다
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const names = barePath(path).split('/').filter(Boolean);
  const full = (root: string) => state.meta.folders.find((f) => same(folderPath(state.meta.folders, f.id), [root, ...names].join('/')))?.id;
  const todo = same(names[0] ?? '', 'To do');
  const have = todo ? undefined : (full('Notes') ?? full('To do'));
  if (have) return have;
  let parent = todo ? (names.shift(), TODO) : NOTES;
  for (const name of names) parent = state.meta.folders.find((f) => same(f.name, name) && f.parentId === parent)?.id ?? (await addFolder(name, parent));
  return parent;
}
/** 킵의 라벨과 이름이 같은 폴더. 라벨에 든 빗금은 폴더의 층으로 보지 않는다. */
export const labelFolder = (name: string): Promise<string> => ensureFolder(name.replaceAll('/', '·'));
const editFolder = (id: string, p: Partial<Meta['folders'][number]>) =>
  changeMeta((m) => ({ ...m, folders: m.folders.map((f) => (f.id === id ? { ...f, ...p, updatedAt: Date.now() } : f)) }));
export const renameFolder = (id: string, name: string) => editFolder(id, { name: name.trim() });

/** 자기 자신이나 하위 폴더 안으로는 옮길 수 없다 */
export function canNest(folders: Meta['folders'], id: string, into: string | null): boolean {
  // 두 기기가 서로의 폴더 안으로 옮겼으면 폴더가 물려 있을 수 있다. 본 곳을 또 만나면 멈춘다.
  const seen = new Set<string>();
  for (let p = into; p && !seen.has(p); p = folders.find((f) => f.id === p)?.parentId ?? null) {
    if (p === id) return false;
    seen.add(p);
  }
  return true;
}
export async function nestFolder(id: string, parentId: string) {
  if (canNest(state.meta.folders, id, parentId)) await editFolder(id, { parentId });
}
/** 폴더를 anchor 폴더의 바로 위나 아래로 옮긴다. 다른 폴더 안에 있었으면 그 자리로 꺼내 온다. */
export async function orderFolder(id: string, anchor: string, after: boolean) {
  const all = state.meta.folders;
  const parentId = all.find((f) => f.id === anchor)?.parentId;
  if (id === anchor || !parentId || !canNest(all, id, parentId)) return;
  const row = all.filter((f) => !f.deleted && f.parentId === parentId && f.id !== id).sort(folderOrder);
  const at = row.findIndex((f) => f.id === anchor) + (after ? 1 : 0);
  const [up, down] = [row[at - 1]?.rank, row[at]?.rank];
  const mid = row.some((f) => f.rank === undefined) ? undefined : up === undefined ? down! - 1 : down === undefined ? up + 1 : (up + down) / 2;
  if (mid !== undefined && mid !== up && mid !== down) return editFolder(id, { parentId, rank: mid });
  // 아직 순서를 정한 적이 없거나 사이가 다 찼으면 이 자리의 폴더에 모두 새로 매긴다
  const ids = row.map((f) => f.id);
  ids.splice(at, 0, id);
  await changeMeta((m) => ({ ...m, folders: m.folders.map((f) => (ids.includes(f.id) ? { ...f, rank: ids.indexOf(f.id) + 1, ...(f.id === id ? { parentId } : {}), updatedAt: Date.now() } : f)) }));
}
/** 폴더를 지워도 메모는 지우지 않는다. 안의 메모와 하위 폴더는 한 단계 위로 올라간다. */
export async function removeFolder(id: string) {
  const parent = state.meta.folders.find((f) => f.id === id)?.parentId ?? NOTES;
  await patchNotes(state.notes.filter((n) => n.folderId === id).map((n) => n.id), { folderId: parent });
  await changeMeta((m) => ({
    ...m,
    folders: m.folders.map((f) =>
      f.id === id ? { ...f, deleted: true, updatedAt: Date.now() }
      : f.parentId === id ? { ...f, parentId: parent, updatedAt: Date.now() }
      : f
    )
  }));
}

export async function addTag(name: string): Promise<string> {
  const clean = name.trim().replace(/^#/, '');
  const have = state.meta.tags.find((t) => !t.deleted && t.name.toLowerCase() === clean.toLowerCase());
  if (have) return have.id;
  const id = uid();
  await changeMeta((m) => ({ ...m, tags: [...m.tags, { id, name: clean, updatedAt: Date.now() }] }));
  return id;
}
export const renameTag = (id: string, name: string) =>
  changeMeta((m) => ({ ...m, tags: m.tags.map((t) => (t.id === id ? { ...t, name: name.trim(), updatedAt: Date.now() } : t)) }));
export async function removeTag(id: string) {
  await Promise.all(
    state.notes.filter((n) => n.tags.includes(id)).map((n) => mutate(n.id, (x) => ({ ...x, tags: x.tags.filter((t) => t !== id) })))
  );
  await changeMeta((m) => ({ ...m, tags: m.tags.map((t) => (t.id === id ? { ...t, deleted: true, updatedAt: Date.now() } : t)) }));
}
export async function tagNotes(ids: string[], tag: string, on: boolean, quiet = false) {
  await Promise.all(
    ids.map((id) => mutate(id, (n) => ({ ...n, tags: on ? [...new Set([...n.tags, tag])] : n.tags.filter((t) => t !== tag) })))
  );
  const name = state.meta.tags.find((t) => t.id === tag)?.name;
  if (on && !quiet) toast(`#${name} 태그를 붙였습니다`, { label: '되돌리기', run: () => void tagNotes(ids, tag, false, true) });
}

/* ---------- 구독하는 달력, 정리 주기 ---------- */
export const putFeed = (f: Omit<Feed, 'updatedAt'>) =>
  changeMeta((m) => ({ ...m, feeds: [...(m.feeds ?? []).filter((x) => x.id !== f.id), { ...f, updatedAt: Date.now() }] }));
/** 캘린더 프리셋을 고친다. 처음 고칠 때는 지금 보이는 캘린더를 담은 프리셋부터 만든다. */
export const editPresets = (fn: (list: Preset[]) => Preset[]) =>
  changeMeta((m) => {
    const was = presetsOf(m, state.settings.calOff);
    const next = fn(was);
    const at = Date.now();
    const out = new Map((m.presets ?? []).map((p) => [p.id, p]));
    next.forEach((p, i) => {
      const old = out.get(p.id);
      if (!old || old.deleted || old.name !== p.name || old.has !== p.has || old.rank !== i) out.set(p.id, { ...p, rank: i, updatedAt: at, deleted: undefined });
    });
    for (const p of was) if (!next.some((x) => x.id === p.id) && out.has(p.id)) out.set(p.id, { ...p, has: [], deleted: true, updatedAt: at });
    return { ...m, presets: [...out.values()] };
  });
/** 구독을 끊는다. 주소도 남기지 않는다. */
export async function removeFeed(f: Feed) {
  await putFeed({ id: f.id, name: '', url: '', color: f.color, deleted: true });
  await dropFeed(f.id);
  await queueDelete([feedPath(f.id)]);
  await loadFeeds();
  channel?.postMessage('feeds');
  syncSoon();
  pushNativeSoon();
}
/** 달력에서 새로 받은 일정이나 받지 못한 까닭을 적는다 */
export async function saveFeed(id: string, got: { text: string } | { error: string }) {
  await editFeed(id, (r) => ('error' in got ? { ...r, at: Date.now(), error: got.error } : { ...r, at: Date.now(), error: undefined, text: got.text, dirty: r.dirty || r.text !== got.text }));
  await loadFeeds();
  channel?.postMessage('feeds');
  if (state.feeds[id]?.dirty) syncSoon();
  pushNativeSoon();
}

/* ---------- 휴대폰의 캘린더 ---------- */
/** 이 기기에 있어 바로 고칠 수 있는 캘린더 */
let onPhone = new Set<string>();
let reading: Promise<void> | null = null;
/**
 * 휴대폰에 동기화된 캘린더를 읽어 다른 기기와 나눌 사본을 만든다. 바뀌지 않은 캘린더는 다시 받지 않는다.
 * @param all 전에 목록에서 뺀 캘린더도 다시 넣는다
 */
export const readPhone = (all = false): Promise<void> => (reading ??= readNow(all).finally(() => (reading = null)));
async function readNow(all: boolean) {
  if (!isNative || !(await Native.calState()).ok) return;
  const have = (await kvGet<Record<string, string>>('calMarks')) ?? {};
  const known = new Map(state.meta.feeds.map((f) => [f.id, f]));
  const { list } = await Native.calRead({ have: all ? {} : have, drop: all ? [] : state.meta.feeds.filter((f) => f.deleted).map((f) => f.id) });
  const marks = { ...have };
  for (const c of list) {
    const f = known.get(c.id);
    onPhone.add(c.id);
    // 휴대폰의 캘린더 앱에서 꺼 둔 것은 여기에서도 꺼 둔 채로 넣는다
    if ((!f || f.deleted) && !c.shown && !state.settings.calOff.includes(c.id)) await setSettings({ calOff: [...state.settings.calOff, c.id] });
    if (!f || f.deleted || f.name !== c.name || f.phone?.owner !== c.owner || f.phone.edit !== c.edit || f.phone.account !== c.account)
      await putFeed({ id: c.id, name: c.name, url: '', color: f && !f.deleted ? f.color : c.color, phone: { owner: c.owner, edit: c.edit, ...(c.account !== undefined ? { account: c.account } : {}) } });
    if (c.text !== undefined) await saveFeed(c.id, { text: c.text });
    marks[c.id] = c.mark;
  }
  await kvSet('calMarks', marks);
}
/** 캘린더 권한을 묻고 읽는다. */
export async function connectPhone(): Promise<boolean> {
  const { ok, asked } = await Native.calAsk();
  if (!ok) {
    toast(asked ? '캘린더 권한을 허용해야 휴대폰의 일정을 보여 줄 수 있습니다' : '권한에서 캘린더를 허용한 다음 Journal로 돌아와 다시 눌러 주세요');
    return false;
  }
  await readPhone(true);
  toast('휴대폰의 캘린더를 함께 보여 줍니다');
  return true;
}
if (isNative) {
  onEdits({
    has: async (feed) => {
      if (!onPhone.size) await readPhone();
      return onPhone.has(feed);
    },
    apply: async (e) => {
      const { ok } = await Native.calApply({ edit: e });
      if (!ok) toast(`PC에서 고친 일정 ‘${e.set?.title ?? ''}’을 캘린더에서 찾지 못했습니다`);
      await readPhone();
    }
  });
}

/** 일정을 넣거나 고치거나 지운다. 휴대폰이면 캘린더에 바로 쓰고, PC면 휴대폰에 맡기고 이 화면에 먼저 보여 준다. */
export async function changeEvent(e: { feed: string; op: EventEdit['op']; scope?: EventEdit['scope']; uid?: string; begin?: number; set?: EventFields }): Promise<boolean> {
  const feed = state.meta.feeds.find((f) => f.id === e.feed && !f.deleted);
  if (!feed || !canEdit(feed)) return toast('이 캘린더는 고칠 수 없습니다'), false;
  const id = uid();
  const order: EventEdit = { id, at: Date.now(), feed: feed.id, op: e.op, scope: e.scope ?? 'all', uid: e.uid ?? id, begin: e.begin, set: e.set };
  try {
    const got = await editIcs(state.feeds[feed.id]?.text ?? '', order);
    if (!got) return toast('그 사이에 지워졌거나 바뀐 일정입니다'), false;
    if (isNative && onPhone.size === 0) await readPhone();
    if (onPhone.has(feed.id)) {
      const { ok } = await Native.calApply({ edit: got.edit });
      if (!ok) return toast('휴대폰의 캘린더에서 이 일정을 찾지 못했습니다'), false;
      await readPhone();
      return true;
    }
    await queueEdit(got.edit);
    await editFeed(feed.id, (r) => ({ ...r, text: got.text }));
    await loadFeeds();
    channel?.postMessage('feeds');
    syncSoon();
    return true;
  } catch (err) {
    toast(`일정을 고치지 못했습니다: ${(err as Error).message}`);
    return false;
  }
}

export const setTidy = (t: Omit<Tidy, 'updatedAt'>) => changeMeta((m) => ({ ...m, tidy: { ...t, updatedAt: Date.now() } }));

/* ---------- 첨부 ---------- */
const extOf = (name: string) => /\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1].toLowerCase() ?? 'bin';

export async function attach(noteId: string, blob: Blob, name: string): Promise<Attachment> {
  const n = findNote(noteId);
  const locked = !!n?.locked;
  if (locked && !key) throw new Error('잠금을 먼저 풀어 주세요');
  const a: Attachment = {
    id: `${uid()}.${extOf(name)}`,
    name,
    mime: blob.type || 'application/octet-stream',
    size: blob.size,
    ...(locked ? { enc: true } : {})
  };
  await putFile({ id: a.id, blob: locked ? await sealBlob(key!, blob) : blob, uploaded: false });
  await mutate(noteId, (x) => ({ ...x, attachments: [...x.attachments, a] }));
  return a;
}

/** 파일 없이 필기만 하는 종이를 붙인다 */
export async function addPaper(noteId: string): Promise<Attachment> {
  const a: Attachment = { id: `${uid()}.paper`, name: '스케치', mime: PAPER, size: 0, ...(findNote(noteId)?.locked ? { enc: true } : {}) };
  await mutate(noteId, (x) => ({ ...x, attachments: [...x.attachments, a] }));
  return a;
}

/** 첨부 하나를 다른 메모에도 붙인다. 원래 메모의 이전 버전이 쓰던 파일을 그대로 쓰도록 파일은 새로 만든다. 본문에는 부른 쪽이 넣는다. */
export async function giveAttachment(fromId: string, attId: string, toId: string): Promise<Attachment> {
  const [from, to] = [findNote(fromId), findNote(toId)];
  const a = from?.attachments.find((x) => x.id === attId);
  if (!from || !to || !a) throw new Error('옮길 파일이나 메모를 찾지 못했습니다');
  if ((a.enc || to.locked) && !key) throw new Error('잠금을 먼저 풀어 주세요');
  const again = async (old: string, mime: string) => {
    const raw = await rawFile(old);
    const id = `${uid()}.${extOf(old)}`;
    await putFile({ id, blob: !!a.enc === !!to.locked ? raw : to.locked ? await sealBlob(key!, raw) : await unsealBlob(key!, raw, mime), uploaded: false });
    return id;
  };
  const { enc: _enc, ink, ...rest } = a;
  const b: Attachment = { ...rest, id: a.mime === PAPER ? `${uid()}.paper` : await again(a.id, a.mime), ...(ink ? { ink: await again(ink, 'application/json') } : {}), ...(to.locked ? { enc: true } : {}) };
  // 고쳐 준 필기 글자를 잃지 않게 읽어 둔 것도 함께 옮긴다. 잠겨진 메모에는 적어 두지 않는다.
  const d = from.locked || to.locked ? undefined : from.derived?.[attId];
  const read = d && { ...d, ...(ink && d.thumbOf === ink ? { thumbOf: b.ink } : {}), ...(ink && d.inkOf === ink ? { inkOf: b.ink } : {}) };
  await mutate(toId, (x) => ({ ...x, attachments: [...x.attachments, b], ...(read ? { derived: { ...x.derived, [b.id]: read } } : {}) }));
  return b;
}

/** 필기를 새 파일로 저장하고 첨부에 연결한다. ink가 null이면 필기를 뺀다. */
export async function saveInk(noteId: string, attId: string, ink: Blob | null): Promise<void> {
  const a = findNote(noteId)?.attachments.find((x) => x.id === attId);
  if (!a) throw new Error('메모에서 빠진 첨부라 필기를 저장하지 못했습니다');
  if (a.enc && !key) throw new Error('잠금을 먼저 풀어 주세요');
  const id = ink ? `${uid()}.ink` : undefined;
  if (ink && id) await putFile({ id, blob: a.enc ? await sealBlob(key!, ink) : ink, uploaded: false });
  remember(noteId);
  await mutate(noteId, (n) => ({
    ...n,
    editedAt: Date.now(),
    attachments: n.attachments.map((x) => {
      if (x.id !== attId) return x;
      const { ink: _old, ...rest } = x;
      return id ? { ...rest, ink: id } : rest;
    })
  }));
  if (a.ink) await queueDelete(await releaseFiles([a.ink], noteId));
}
/**
 * 필기장을 연 사이 다른 기기가 지운 스케치나 파일에 쓰던 것을 새 스케치로 남긴다. 메모까지 지워졌으면 새 메모를 만든다.
 * @param secret 잠겨진 메모에 쓰던 것인지
 */
export async function rescueInk(noteId: string, ink: Blob, secret: boolean): Promise<void> {
  if (secret && !key) throw new Error('잠금을 먼저 풀어 주세요');
  let n = findNote(noteId);
  if (!n) await addNotes([(n = newNote({ title: '지운 메모에 쓰던 필기', locked: secret }))]);
  const { id } = n;
  const a = await addPaper(id);
  await saveInk(id, a.id, ink);
  n = findNote(id)!;
  const doc = n.locked ? (await readSecret(n))?.content : n.content;
  await setContent(id, { type: 'doc', content: [...(doc?.content ?? []), { type: 'sheet', attrs: { attId: a.id, name: '' } }, { type: 'paragraph' }] });
}
export async function readInk(a: Attachment): Promise<string | null> {
  if (!a.ink) return null;
  const raw = await rawFile(a.ink);
  if (!a.enc) return raw.text();
  if (!key) throw new Error('잠금을 먼저 풀어 주세요');
  return (await unsealBlob(key, raw, 'application/json')).text();
}

/** 첨부에서 읽어낸 것을 적는다. 사용자가 고친 것이 아니므로 고친 시각은 바꾸지 않는다. */
export async function setDerived(noteId: string, attId: string, more: Partial<Derived> | ((d: Derived | undefined) => Partial<Derived>)) {
  const n = findNote(noteId);
  if (!n || n.locked || !n.attachments.some((a) => a.id === attId)) return;
  await mutate(noteId, (x) => {
    if (x.locked) return x;
    const d = x.derived?.[attId];
    return { ...x, derived: { ...x.derived, [attId]: { ...d, ...(typeof more === 'function' ? more(d) : more), at: Date.now() } } };
  }, false);
}

/** 고쳐 준 필기에서 배운다 */
export async function learnHand(samples: Sample[]) {
  if (!samples.length) return;
  await editHand((h) => ({ ...h, samples: [...samples, ...h.samples] }));
  syncSoon();
}
export async function clearHand() {
  await editHand((h) => ({ ...h, samples: [], cleared: Date.now() }));
  syncSoon();
}

/** 스케치의 블록 서랍에 담거나 고친다 */
export async function saveSymbols(items: readonly SymItem[]) {
  if (!items.length) return;
  await putSymbols(items);
  syncSoon();
}
export async function removeSymbols(ids: readonly string[]) {
  await dropSymbols(ids);
  syncSoon();
}

/** 필압과 손떨림을 맞춘 값. 맞추지 않은 다른 기기도 가져다 쓴다. */
export async function saveTune(t: Tune | null) {
  await setTune(t);
  syncSoon();
}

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
  toast(`메모 ${list.length}개를 하나로 병합했습니다. 원래 메모는 Deleted에 30일 동안 있습니다${left ? `. 알림은 가장 이른 것 하나만 남겼습니다` : ''}`, {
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

/* ---------- Diary ---------- */
/** 그날의 일기를 찾고, 없으면 만든다. isNew면 아무것도 쓰지 않고 닫을 때 지운다. */
export async function openDiary(date: string): Promise<{ id: string; isNew: boolean }> {
  const had = diaryOf(state.notes, date);
  return had ? { id: had.id, isNew: false } : { id: (await addNote(newDiary(state.notes, date))).id, isNew: true };
}

/** 가계부 한 줄을 더하거나 고친다. 적은 말은 메모의 본문이 된다. */
export async function putLedger(id: string | null, ledger: Ledger, memo?: string): Promise<string> {
  const content: JSONContent | undefined = memo === undefined ? undefined : { type: 'doc', content: memo.split('\n').map((t) => ({ type: 'paragraph', ...(t ? { content: [{ type: 'text', text: t }] } : {}) })) };
  const body = content && { content, text: docText(content) };
  if (!id) {
    // 보관해 두어 Inbox에 나타나지 않게 한다
    const n = await addNote({ title: ledgerTitle(ledger), ledger, archived: true, archivedAt: Date.now(), ...body });
    syncSoon();
    return n.id;
  }
  remember(id);
  await mutate(id, (n) => ({ ...n, ledger, ...(!n.ledger || n.title === ledgerTitle(n.ledger) ? { title: ledgerTitle(ledger) } : {}), ...body, editedAt: Date.now() }));
  return id;
}

/* ---------- Claude가 시킨 일 ---------- */
/** 메모 하나에 남겨 두는 일의 수 */
const ASKED_MAX = 20;
const addAsked = (n: Note, a: Omit<Asked, 'id' | 'at'>): Note => ({ ...n, asked: [...(n.asked ?? []), { id: uid(), at: Date.now(), ...a }].slice(-ASKED_MAX) });
const dropAsked = (n: Note, id: string): Note => ({ ...n, asked: n.asked?.filter((a) => a.id !== id) });
/** 확인했거나 하지 않기로 한 일을 목록에서 뺀다 */
export const clearAsked = (note: string, id: string) => mutate(note, (n) => dropAsked(n, id), false);

/** Claude가 바꾸려는 내용대로 메모를 바꾼다. 바꾸기 전의 글은 이전 버전으로 남는다. */
export async function acceptAsked(note: string, id: string): Promise<void> {
  const n = findNote(note);
  const w = n?.asked?.find((a) => a.id === id)?.want;
  if (!n || !w) return;
  if (n.locked) throw new Error('잠겨진 메모는 Claude가 바꿀 수 없습니다');
  if (n.unseen) throw new Error('Claude에게 보이지 않게 한 메모는 Claude가 바꿀 수 없습니다');
  await clearAsked(note, id);
  if (w.trash) return setTrashed([note], true, 'Claude의 제안을 받아들였습니다');
  beginEditing(note);
  if (w.title !== undefined) await setTitle(note, w.title);
  if (w.body !== undefined) await setContent(note, w.append ? extend(n.content, w.body) : rewrite(n.content, w.body));
  toast('메모를 바꿨습니다. 바꾸기 전의 글은 이전 버전에 있습니다', { label: '되돌리기', run: () => void mutate(note, (x) => ({ ...x, title: n.title, content: n.content, text: n.text, editedAt: Date.now() })) });
}
export async function undoAsked(note: string, id: string): Promise<void> {
  await mutate(note, (n) => {
    const a = n.asked?.find((x) => x.id === id);
    return a?.undo ? { ...dropAsked(n, id), ...a.undo } : n;
  });
}

const keep = <K extends keyof Note>(n: Note, ...ks: K[]): Partial<Note> => Object.fromEntries(ks.map((k) => [k, n[k] ?? null]));
/** @returns 하지 못한 까닭 */
async function follow(o: Order): Promise<string[]> {
  const why = o.why;
  if (o.do === 'new') {
    const content = o.body ? markdownDoc(o.body) : null;
    const tags = await Promise.all(o.tags.map(addTag));
    const n = await addNote({
      title: o.title, content, text: docText(content), tags, folderId: o.folder ? await ensureFolder(o.folder) : null,
      reminder: bellFor(o)
    });
    await mutate(n.id, (x) => addAsked(x, { what: '새 메모를 만들었습니다', why, undo: { trashed: true, trashedAt: Date.now() } }), false);
    return [];
  }
  if (o.do === 'ledger') {
    const id = await putLedger(null, o.ledger, o.memo);
    await mutate(id, (x) => addAsked(x, { what: '가계부에 적었습니다', why, undo: { trashed: true, trashedAt: Date.now() } }), false);
    return [];
  }
  const bad: string[] = [];
  const add = o.do === 'tag' ? await Promise.all(o.add.map(addTag)) : [];
  const folder = o.do === 'move' ? await ensureFolder(o.folder) : null;
  for (const id of o.notes) {
    const n = findNote(id);
    if (!n || n.trashed || n.locked || n.unseen) {
      bad.push(!n ? `id가 ‘${id.slice(0, 40)}’인 메모를 찾지 못했습니다` : `‘${n.title || '제목 없음'}’ 메모는 ${n.locked ? '잠겨 있어' : n.unseen ? 'Claude에게 보이지 않게 해 두어' : 'Deleted에 있어'} 바꾸지 않았습니다`);
      continue;
    }
    const did = async (what: string, p: Partial<Note>, undo: Partial<Note>) => {
      await log('claude', [n], what);
      await mutate(id, (x) => addAsked({ ...x, ...p }, { what, why, undo }));
    };
    const ask = (what: string, want: Asked['want']) => mutate(id, (x) => addAsked(x, { what, why, want }));
    const name = (t: string) => state.meta.tags.find((x) => x.id === t)?.name ?? '';
    switch (o.do) {
      case 'tag': {
        const drop = n.tags.filter((t) => o.drop.some((w) => w.toLowerCase() === name(t).toLowerCase()));
        const tags = [...new Set([...n.tags.filter((t) => !drop.includes(t)), ...add])];
        const text = [add.length && `${add.map((t) => `#${name(t)}`).join(' ')} 태그를 붙였습니다`, drop.length && `${drop.map((t) => `#${name(t)}`).join(' ')} 태그를 뗐습니다`].filter(Boolean).join('. ');
        if (text) await did(text, { tags }, { tags: n.tags });
        break;
      }
      case 'move':
        if (inDiary(n)) bad.push('일기와 가계부는 폴더로 옮기지 않습니다');
        else await did(`‘${folderPath(state.meta.folders, folder).replaceAll('/', ' / ')}’ 폴더로 옮겼습니다`, filed(folder), keep(n, ...PLACE));
        break;
      case 'archive':
        if (inDiary(n)) bad.push('일기와 가계부는 보관하지 않습니다');
        else await did('보관했습니다', filed(liveFolder(n.folderId) ? n.folderId : null), keep(n, ...PLACE));
        break;
      case 'remind':
        await did(o.at ? '알림을 맞췄습니다' : '알림을 껐습니다', { reminder: bellFor(o), snoozeAt: null, firedAt: null }, keep(n, 'reminder', 'snoozeAt', 'firedAt'));
        break;
      case 'append': await ask('본문 뒤에 글을 붙이려고 합니다', { body: o.body, append: true }); break;
      case 'rewrite': await ask(o.body === undefined ? '제목을 바꾸려고 합니다' : '본문을 고치려고 합니다', { title: o.title, body: o.body }); break;
      case 'trash': await ask('이 메모를 Deleted로 옮기려고 합니다', { trash: true }); break;
    }
  }
  return bad;
}

async function followAll(files: OrderFile[]) {
  for (const f of files) {
    const bad = [...f.bad];
    const before = askedList(state.notes).length;
    if (f.orders.length || bad.length) await markOrder(f.id);
    for (const o of f.orders) bad.push(...(await follow(o).catch((e: Error) => [e.message])));
    const [did, wait] = [askedList(state.notes).length - before, askedList(state.notes).filter((x) => x.a.want).length];
    if (bad.length) {
      await fileAlert({ id: f.id, source: 'Claude', title: '시킨 일 가운데 하지 못한 것이 있습니다', body: [...new Set(bad)].join('\n'), at: Date.now() }, new Set(state.meta.folders.map((x) => x.id)));
      await reload();
    }
    if (did) toast(wait ? `Claude에게 시킨 일을 받았습니다. Proposal에서 ${wait}건을 확인해 주세요` : 'Claude에게 시킨 일을 했습니다. Proposal에서 보거나 되돌릴 수 있습니다');
    await dbx?.remove(f.path);
  }
}

const ASKED_DAYS = 7;
/** 확인할 것을 먼저, 이미 한 일은 며칠 동안만 보여 준다 */
export const askedList = (notes: Note[]): { note: Note; a: Asked }[] =>
  notes
    .filter((n) => n.asked?.length && !n.trashed)
    .flatMap((note) => note.asked!.map((a) => ({ note, a })))
    .filter((x) => x.a.want || Date.now() - x.a.at < ASKED_DAYS * 86_400_000)
    .sort((x, y) => Number(!!y.a.want) - Number(!!x.a.want) || y.a.at - x.a.at);

/** 이 첨부를 인터넷 없이 바로 읽을 수 있는지 */
export { hasFile } from './db';

const inflight = new Map<string, Promise<Blob>>();
async function rawFile(id: string): Promise<Blob> {
  const f = await getFile(id);
  if (f) {
    if (Date.now() - (f.at ?? 0) > 86_400_000) void touchFile(id);
    return f.blob;
  }
  if (!dbx) throw new Error('이 첨부는 아직 이 기기에 없습니다. 드롭박스에 연결되면 받아옵니다');
  let p = inflight.get(id);
  if (!p) {
    p = dbx.download(filePath(id)).then(async ({ blob }) => {
      await putFile({ id, blob, uploaded: true });
      return blob;
    });
    inflight.set(id, p);
    void p.catch(() => {}).finally(() => inflight.delete(id));
  }
  return p;
}
const UNUSED = 30 * 86_400_000;
/**
 * 브라우저가 쓰는 저장 공간이 끝없이 늘지 않게, 오래 열지 않은 사진과 파일을 이 브라우저에서만 비운다. 글은 비우지 않는다.
 * 드롭박스에 그대로 있는지 하루에 한 번 확인하고, 있는 것만 비운다. 다시 열면 받아 온다.
 */
export async function dropUnused(now = Date.now()): Promise<number> {
  if (isNative || !dbx || now - ((await kvGet<number>('filesSwept')) ?? 0) < 86_400_000) return 0;
  const from = (await kvGet<number>('filesFrom')) ?? now;
  await kvSet('filesFrom', from);
  await kvSet('filesSwept', now);
  const old = await idleFiles(now - UNUSED, from);
  if (!old.length) return 0;
  const there = new Map((await dbx.children(`${ROOT}/files`)).filter((e) => e['.tag'] === 'file').map((e) => [e.name, e.size]));
  const safe = old.filter((f) => there.has(f.id) && (f.size === null || there.get(f.id) === f.size));
  for (const f of safe) await dropFile(f.id);
  return safe.length;
}
export async function readAttachment(a: Attachment): Promise<Blob> {
  const raw = await rawFile(a.id);
  if (!a.enc) return raw.type === a.mime ? raw : new Blob([raw], { type: a.mime });
  if (!key) throw new Error('잠금을 먼저 풀어 주세요');
  return unsealBlob(key, raw, a.mime);
}

/* ---------- 메모 잠금 ---------- */
let key: CryptoKey | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
const IDLE_MS = 5 * 60_000;

function setKey(k: CryptoKey | null) {
  key = k;
  set({ unlocked: !!k });
  touchVault();
  // 잠겨 있어 옮겨 적지 못한 글이 있으면 마저 적는다
  if (k) void restoreDrafts().catch(() => {});
}
export const lockNow = () => setKey(null);
/** 5분 동안 아무 조작이 없으면 다시 잠근다 */
export function touchVault() {
  clearTimeout(idle);
  if (key) idle = setTimeout(lockNow, IDLE_MS);
}

export async function setupVault(password: string) {
  // 다른 기기에서 이미 만든 비밀번호가 있으면 그것을 써야 하므로 먼저 확인한다
  if (state.auth) {
    await syncNow();
    if (state.sync.status !== 'idle') throw new Error('드롭박스와 동기화된 상태에서만 잠금 비밀번호를 만들 수 있습니다');
    if (state.meta.vault) throw new Error('다른 기기에서 만든 잠금 비밀번호가 있습니다. 그 비밀번호를 입력해 주세요');
  }
  const v = await createVault(password);
  await changeMeta((m) => ({ ...m, vault: v.vault }));
  setKey(v.key);
  await syncNow();
}
export async function unlockVault(password: string): Promise<boolean> {
  const k = state.meta.vault && (await openVault(state.meta.vault, password));
  if (k) setKey(k);
  return !!k;
}
/* 지문으로 잠겨진 메모 열기(휴대폰 앱) */
/** 비밀번호를 한 번 확인하고, 열쇠를 지문으로 잠가 이 휴대폰에 둔다. 비밀번호가 틀리면 false */
export async function keepFinger(password: string): Promise<boolean> {
  const raw = state.meta.vault && (await rawKey(state.meta.vault, password));
  if (raw) await Lock.keepVault({ key: raw });
  return !!raw;
}
/** 지문으로 잠금을 푼다. 지문을 새로 등록했거나 잠금을 다른 비밀번호로 새로 만들었으면 false이고, 비밀번호로 다시 켜야 한다. */
export async function openFinger(): Promise<boolean> {
  const { key: raw } = await Lock.openVault();
  if (!raw) return false;
  const k = await keyFrom(raw);
  const one = state.notes.find((n) => n.locked && n.enc);
  if (one && !(await unseal(k, one.enc!).then(() => true, () => false))) {
    await Lock.forgetVault();
    return false;
  }
  setKey(k);
  return true;
}
export async function changeVaultPassword(oldPw: string, newPw: string): Promise<boolean> {
  const v = state.meta.vault && (await changePassword(state.meta.vault, oldPw, newPw));
  if (v) await changeMeta((m) => ({ ...m, vault: v }));
  return !!v;
}
export async function readSecret(n: Note): Promise<{ content: JSONContent | null; web?: Note['web'] } | null> {
  if (!key || !n.enc) return null;
  return unseal(key, n.enc);
}

const swapIds = (doc: JSONContent | null, map: Map<string, string>): JSONContent | null =>
  doc && {
    ...doc,
    ...(doc.attrs
      ? { attrs: Object.fromEntries(Object.entries(doc.attrs).map(([k, v]) => [k, typeof v === 'string' ? (map.get(v) ?? v) : v])) }
      : {}),
    ...(doc.content ? { content: doc.content.map((c) => swapIds(c, map)!) } : {})
  };

/** 똑같은 메모를 하나 더 만든다. 알림은 원래 메모에만 둔다. 첨부는 따로 저장해 한쪽을 고쳐도 다른 쪽이 바뀌지 않는다. */
export async function duplicate(id: string, to?: Partial<Note>): Promise<string> {
  await complete([id]);
  const n = findNote(id);
  if (!n) throw new Error('메모를 찾지 못했습니다');
  if (n.locked && !key) throw new Error('잠금을 먼저 풀어 주세요');
  const ids = new Map<string, string>();
  const again = async (old: string) => {
    const next = `${uid()}.${extOf(old)}`;
    await putFile({ id: next, blob: await rawFile(old), uploaded: false });
    return next;
  };
  const attachments: Attachment[] = [];
  for (const a of n.attachments) {
    const b: Attachment = { ...a, id: a.mime === PAPER ? `${uid()}.paper` : await again(a.id), ...(a.ink ? { ink: await again(a.ink) } : {}) };
    ids.set(a.id, b.id);
    attachments.push(b);
  }
  const pages = async (web: Note['web']) => {
    const out: Record<string, WebPage> = {};
    for (const [url, w] of Object.entries(web ?? {})) out[url] = w.file ? { ...w, file: { ...w.file, id: await again(w.file.id) } } : w;
    return web && out;
  };
  const body = n.locked ? await unseal(key!, n.enc!) : null;
  const web = await pages(body ? body.web : n.web);
  const copy = await addNote({
    title: `${nameOf(n)}의 복사본`,
    color: n.color,
    // 알림이 울려 나온 메모도 사본은 원래 폴더에 둔다
    folderId: n.folderId,
    ...to,
    tags: n.tags,
    keywords: n.keywords,
    ...(n.unseen ? { unseen: true } : {}),
    attachments,
    locked: n.locked,
    ...(body
      ? { enc: await seal(key!, { ...body, content: swapIds(body.content, ids), web }), lockedFiles: webFiles(web) }
      : {
          content: swapIds(n.content, ids),
          text: n.text,
          web,
          autoKeywords: n.autoKeywords,
          derived: n.derived && Object.fromEntries(Object.entries(n.derived).flatMap(([k, d]) => (ids.has(k) ? [[ids.get(k)!, { ...d, ...inkOf(k) }]] : [])))
        })
  });
  syncSoon();
  return copy.id;

  /** 미리보기와 읽은 글자가 어느 필기에서 나왔는지도 새 파일로 바꿔 적는다 */
  function inkOf(old: string): Partial<Derived> {
    const [was, now] = [n!.attachments.find((a) => a.id === old)?.ink, attachments.find((a) => a.id === ids.get(old))?.ink];
    const d = n!.derived![old];
    return { ...(was && d.thumbOf === was ? { thumbOf: now } : {}), ...(was && d.inkOf === was ? { inkOf: now } : {}) };
  }
}

/** 본문과 첨부를 모두 다시 쓴다. 첨부는 새 이름으로 저장하고 원래 파일은 지운다. */
export async function setLocked(id: string, locked: boolean) {
  if (!key) throw new Error('잠금을 먼저 풀어 주세요');
  await complete([id]);
  const n = findNote(id);
  if (!n || n.locked === locked) return;
  const k = key;
  const body: SecretBody = n.locked ? await unseal(k, n.enc!) : { content: n.content, text: n.text, web: n.web, autoKeywords: n.autoKeywords };
  // 잠그지 않은 내용이 이전 버전에 남지 않게 함께 잠근다. 받지 못한 버전이 있으면 시작하지 않는다.
  await keeping;
  const past = await Promise.all((locked ? await versionsOf(id) : []).map(async (v) => ({ ...v, body: await loadBody(v, dbx) }))).catch(() => {
    throw new Error('이전 버전까지 함께 잠그려면 드롭박스에 연결되어 있어야 합니다');
  });
  const ids = new Map<string, string>();
  const attachments: Attachment[] = [];
  const store = async (ext: string, plain: Blob) => {
    const id = `${uid()}.${ext}`;
    await putFile({ id, blob: locked ? await sealBlob(k, plain) : plain, uploaded: false });
    return id;
  };
  /** 같은 파일을 여러 버전이 함께 쓰므로 한 번만 다시 쓴다 */
  const again = async (a: Attachment): Promise<Attachment> => {
    const { enc: _drop, ink, ...rest } = a;
    if (!ids.has(a.id)) ids.set(a.id, a.mime === PAPER ? `${uid()}.paper` : await store(extOf(a.id), await readAttachment(a)));
    if (ink && !ids.has(ink)) ids.set(ink, await store('ink', new Blob([(await readInk(a))!])));
    return { ...rest, id: ids.get(a.id)!, ...(ink ? { ink: ids.get(ink) } : {}), ...(locked ? { enc: true } : {}) };
  };
  for (const a of n.attachments) attachments.push(await again(a));
  const web: Record<string, WebPage> = {};
  for (const [url, w] of Object.entries(body.web ?? {})) {
    if (!w.file) web[url] = w;
    else {
      const { enc: _drop, ...file } = w.file;
      web[url] = { ...w, file: { ...file, id: await store('mhtml', await readPage(w)), ...(locked ? { enc: true } : {}) } };
    }
  }
  const content = swapIds(body.content, ids);
  const enc = locked ? await seal(k, { ...body, content, web }) : null;
  const plain = past.filter((v) => !v.body.locked);
  const sealed: Version[] = [];
  for (const v of plain) {
    const files = [];
    for (const a of v.body.attachments) files.push(await again(a));
    const b: VersionBody = {
      ...v.body, locked: true, content: null, text: '', attachments: files, lockedFiles: webFiles(web),
      enc: await seal(k, { content: swapIds(v.body.content, ids), text: v.body.text, web })
    };
    sealed.push({ ...v, body: b, files: v.files || webFiles(web).length > 0, uploaded: false });
  }
  await mutate(id, (x) => ({
    ...x,
    locked,
    enc,
    content: locked ? null : content,
    text: locked ? '' : body.text,
    attachments,
    // 읽어낸 글자와 미리보기는 잠그면 버리고, 잠금을 풀면 다시 만든다
    derived: undefined,
    web: locked ? undefined : web,
    lockedFiles: locked ? webFiles(web) : undefined,
    autoKeywords: locked ? undefined : body.autoKeywords,
    // 이어 둔 일정의 이름도 남기지 않는다. 화면에는 캘린더에서 찾아 적는다.
    ...(locked && x.events ? { events: x.events.map(({ title: _, ...l }) => l) } : {}),
    editedAt: Date.now()
  }));
  await editVersions(sealed);
  await log('lock', [n], locked ? '잠갔습니다' : '잠금을 풀었습니다');
  await queueDelete([
    ...plain.filter((v, i) => v.uploaded && versionPath(v) !== versionPath(sealed[i])).map(versionPath),
    ...(await releaseFiles([...noteFiles(n), ...plain.flatMap((v) => v.body.attachments.flatMap(fileIdsOf))], id))
  ]);
}

/* ---------- 설정 ---------- */
export async function setSettings(p: Partial<Settings>) {
  set({ settings: { ...state.settings, ...p } });
  await kvSet('settings', state.settings);
}

/* ---------- 동기화 ---------- */
let dbx: Dropbox | null = null;
let running: Promise<void> | null = null;
let again = false;
let soon: ReturnType<typeof setTimeout> | undefined;

/** 연결을 바꾸는 일(잇기, 끊기, 열쇠 받기, 암호화)은 겹치지 않게 한 번에 하나씩 한다 */
let linking: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const p = linking.then(fn);
  linking = p.catch(() => {});
  return p;
}

/** 암호화했으면 감싸고 푸는 연결을, 아니면 그냥 연결을 만든다 */
async function boxFor(auth: Auth): Promise<Dropbox> {
  const s = await loadSafe();
  if (!s) return new Dropbox(auth);
  const box = boxOf(auth, s);
  const change = async (x: Partial<Safe>) => {
    const now = await loadSafe();
    if (now) await saveSafe({ ...now, ...x });
  };
  box.onVault = async (text) => {
    await change({ vault: parseVault(text) });
  };
  box.onMoved = async (root) => {
    await change({ root, where: box.place.where });
    if (isNative) await nativeAuth(auth, await loadSafe());
  };
  return box;
}
async function showSafe(p: Partial<SafeState> = {}) {
  const s = await loadSafe();
  set({ safe: { ...noSafe, on: !!s, lite: !!s?.lite, guest: !!(await kvGet('guest')), root: s?.root ?? '', next: !!(await loadNext()), left: await seesLeft(s), undo: await seesUndo(s), rest: await sealedLeft(), ...p } });
}
/** 암호화를 끄다가 만 기기가 있는지 */
const seesUndo = async (s: Safe | null): Promise<SafeState['undo']> => (!s?.vault.undo || s.lite ? null : (await undoing(s)) ? 'mine' : 'other');
const seesLeft = async (s: Safe | null) => !!s && !s.lite && !!(await kvGet('plainLeft'));
/** 동기화하면서 원래 파일을 다 지웠는지 화면에 알린다 */
async function showLeft() {
  const s = await loadSafe();
  const [left, undo, rest] = [await seesLeft(s), await seesUndo(s), await sealedLeft()];
  if (left !== state.safe.left || undo !== state.safe.undo || rest !== state.safe.rest) set({ safe: { ...state.safe, left, undo, rest } });
}
/** 암호화를 끈 뒤 원래 자리로 동기화를 잇는다 */
async function backHome(where: Where | null) {
  const auth = state.auth!;
  const locks = globalThis.navigator?.locks;
  const go = () => comeBack(new Dropbox(auth), where);
  await (locks ? locks.request('journal-sync', go) : go());
  dbx = await boxFor(auth);
  unfinished = true;
  if (isNative) await nativeAuth(auth, null);
  await reload();
  await showSafe({ step: state.safe.step });
  channel?.postMessage('safe');
}
/** 다른 탭에서 암호화했거나 연결을 바꿨다 */
const resafe = () => inTurn(async () => {
  await running;
  const auth = await kvGet<Auth>('auth');
  dbx = auth ? await boxFor(auth) : null;
  set({ auth: auth ?? null });
  await showSafe();
  await Promise.all([reload(), loadWiki()]);
  void syncNow();
});
/** 동기화가 끝나기를 기다렸다가, 다른 탭의 동기화도 막고 한다 */
async function alone<T>(fn: () => Promise<T>): Promise<T> {
  const was = dbx;
  dbx = null;
  clearTimeout(soon);
  try {
    await running;
    const locks = globalThis.navigator?.locks;
    return await (locks ? (locks.request('journal-sync', fn) as Promise<T>) : fn());
  } finally {
    dbx ??= was;
  }
}

async function setGuest(guest: boolean) {
  await kvSet('guest', guest);
  set({ safe: { ...state.safe, guest } });
}

/** 종이에 적어 둔 복구 열쇠를 넣었다. @returns 틀리면 false */
export function openSafe(typed: string): Promise<boolean> {
  return inTurn(async () => {
    const { auth, safe: { need } } = state;
    if (!auth || !need) return state.safe.on;
    const bare = new Dropbox(auth);
    // 화면을 켜 둔 사이 다른 기기에서 암호화를 껐으면 열쇠가 필요 없다
    const now = await readWhere(bare);
    if (now?.state !== 'done') {
      await showSafe();
      await syncNow();
      return !state.safe.need;
    }
    const file = await bare.download(need.file).catch((e) => { if (e instanceof DbxError && e.status === 409) return bare.download(need.root + VAULT); throw e; });
    const vault = parseVault(await file.blob.text());
    const raw = await openWith(vault, typed);
    if (raw) await unlock(raw, vault);
    return !!raw;
  });
}
/** 드롭박스에는 이미 연결했고 열쇠가 없던 기기를 연다 */
async function unlock(raw: string, vault: VaultFile) {
  const auth = state.auth!;
  const need = state.safe.need!;
  const safe: Safe = { raw, root: need.root, vault, where: need };
  const app = state.safe.guest ? await readLink(boxOf(auth, safe), vault.id) : null;
  if (app) return narrow(app, raw, vault);
  await alone(async () => adopt(safe, await readMoved(boxOf(auth, safe))));
  await setGuest(false);
  await started();
}
/** 드롭박스 전체를 보던 기기에 암호화한 메모만 남긴다 */
async function narrow(app: Auth, raw: string, vault: VaultFile) {
  const old = new Dropbox(state.auth!);
  if (!isNative) await shelter();
  // 연결과 열쇠의 자리는 한 쌍이라 함께 바꾼다
  await alone(() => kvSetAll({ auth: app, safe: { raw, root: '', vault, lite: true } satisfies Safe, cursor: null, home: true, plainLeft: false, wikiCursor: null, wikiFound: null, guest: false }));
  await Promise.all([clearWiki(), clearDrive(true)]);
  set({ auth: app });
  await loadWiki();
  await started();
  await old.revoke().catch(quietly('예전 연결 끊기'));
}
/** 암호화한 메모만 보던 기기에 클로드를 연결한다. full은 드롭박스 전체를 보는 연결이다. */
async function widen(full: Auth) {
  const s = (await loadSafe())!;
  const box = new Dropbox(full);
  try {
    const where = await readWhere(box);
    if (where?.state === 'off' && where.id === s.vault.id) {
      // 다른 기기에서 암호화를 껐다. 이 기기에만 있는 글을 지키며 원래 자리로 돌아간다
      await alone(async () => { await kvSetAll({ auth: full, root: null }); await comeBack(box, where); });
      set({ auth: full });
      return await started();
    }
    if (where?.state !== 'done' || where.id !== s.vault.id) throw new Error('이 드롭박스에는 지금 쓰는 메모가 없습니다. 메모를 암호화해 둔 드롭박스 계정으로 로그인해 주세요');
    await alone(() => kvSetAll({ auth: full, safe: { raw: s.raw, root: where.root, vault: s.vault, where } satisfies Safe, cursor: null, home: true, root: null }));
  } catch (e) {
    void box.revoke().catch(() => {});
    throw e;
  }
  set({ auth: full });
  await started();
}
/** 클로드 연결을 끊고 암호화한 메모만 남긴다. @returns 건네받을 연결이 없으면 false. 드롭박스에서 허용하고(relink) 다시 부른다 */
export function leaveClaude(): Promise<boolean> {
  return inTurn(async () => {
    const { box, s } = await claude();
    await syncNow(true);
    if (state.sync.status !== 'idle') throw new Error(state.sync.message || '먼저 동기화를 마쳐야 합니다. 인터넷 연결을 확인해 주세요');
    const app = await readLink(box, s.vault.id);
    if (app) await narrow(app, s.raw, s.vault);
    return !!app;
  });
}
/** 클로드를 연결한 기기에서만 하는 일에 쓴다 */
async function claude() {
  const s = await loadSafe();
  if (!(dbx instanceof SafeBox) || !s || s.lite) throw new Error('클로드를 연결하고 메모를 암호화한 기기에서만 할 수 있습니다');
  return { box: dbx, s };
}

/** 새 자리로 동기화를 시작한다 */
async function started() {
  const auth = state.auth!;
  dbx = await boxFor(auth);
  unfinished = true;
  if (isNative) await nativeAuth(auth, await loadSafe());
  await reload();
  await showSafe();
  channel?.postMessage('safe');
  await syncNow();
}

/** 암호화를 준비한다. 아직 아무것도 옮기지 않는다. app은 앱 폴더만 보는 연결이다. */
export function prepareSafe(app: Auth, spare: string) {
  return inTurn(async () => {
    if (!state.auth) throw new Error('드롭박스에 연결되어 있어야 합니다');
    // 전에 암호화했다가 끈 폴더를 다 비운 다음에 새로 만든다
    if (await sealedLeft()) await syncNow(true);
    if (await sealedLeft()) await syncNow(true);
    if (await sealedLeft()) throw new Error('전에 쓰던 암호화한 폴더를 아직 비우지 못했습니다. 동기화를 마친 다음 다시 해 주세요');
    await prepare(new Dropbox(state.auth), app, spare);
    await showSafe();
  });
}
/** 모두 암호화해 옮기고 원래 파일을 지운다. 도중에 끊기면 다시 불러 이어서 한다. */
export function startSafe(on?: (s: Step) => void) {
  return inTurn(async () => {
    const { auth } = state;
    const next = await loadNext();
    if (!auth || !next) throw new Error('먼저 복구 열쇠를 만들어 주세요');
    const step = (s: Step) => { on?.(s); set({ safe: { ...state.safe, step: s } }); };
    step({ what: '이 기기의 글을 모두 올리는 중', done: 0, all: 0 });
    await syncNow(true);
    if (state.sync.status !== 'idle') { await showSafe(); throw new Error(state.sync.message || '먼저 동기화를 마쳐야 합니다. 인터넷 연결을 확인해 주세요'); }
    try {
      await alone(async () => {
        const { safe, map } = await moveAll(new Dropbox(auth), next, step);
        await adopt(safe, map);
      });
    } catch (e) {
      await showSafe();
      throw e;
    }
    step({ what: '원래 파일을 지우는 중', done: 1, all: 1 });
    await started();
  });
}
/** 옮기기를 그만둔다. 원래 파일은 그대로다. */
export function stopSafe() {
  return inTurn(async () => {
    if (state.auth) await giveUp(new Dropbox(state.auth));
    await showSafe();
  });
}
/** 암호화를 끄고 원래 자리로 되돌린다. 도중에 끊기면 다시 불러 이어서 한다. */
export function startUndo(on?: (s: Step) => void) {
  return inTurn(async () => {
    const step = (s: Step) => { on?.(s); set({ safe: { ...state.safe, step: s } }); };
    try {
      await claude();
      step({ what: '이 기기의 글을 모두 올리는 중', done: 0, all: 0 });
      await syncNow(true);
      // 그 사이 다른 기기에서 껐다
      if (!(await loadSafe())) return;
      if (state.sync.status !== 'idle') throw new Error(state.sync.message || '먼저 동기화를 마쳐야 합니다. 인터넷 연결을 확인해 주세요');
      if (await kvGet('plainLeft')) throw new Error('암호화하기 전의 원래 파일을 아직 다 지우지 못했습니다. 동기화를 한 번 더 누른 다음 다시 해 주세요');
      const { box } = await claude();
      await alone(() => undoAll(box, step));
      step({ what: '암호화한 폴더를 비우는 중', done: 1, all: 1 });
      await backHome(null);
      await syncNow(true);
      // 비운 다음 그 사이 올라온 것이 없는지 한 번 더 본다
      await syncNow(true);
    } finally {
      await showSafe();
    }
  });
}
/** 끄다가 그만둔다. 전처럼 암호화한 채로 쓴다. */
export function stopUndo() {
  return inTurn(async () => {
    const { box } = await claude();
    await alone(() => keepSealed(box));
    await showSafe();
    await syncNow(true);
  });
}
/** 복구 열쇠를 새로 만든다 */
export function renewSafe(spare: string) {
  return inTurn(async () => {
    const { box, s } = await claude();
    const { text, rev } = await box.readVault();
    await box.writeVault(JSON.stringify(await respare(parseVault(text), s.raw, spare)), rev);
  });
}
/** 암호화하기 전에, 이 계정의 Journal을 쓰는 기기와 그 버전을 본다 */
export const safeDevices = () => readLogs(dbx);

/* ---------- QR로 로그인하기 ---------- */
/** 로그인한 기기에서 건네받은 것으로 이 기기를 연다 */
export function enter({ raw, vault, app }: Bundle): Promise<void> {
  return inTurn(async () => {
    const { auth, safe } = state;
    const other = new Error('QR을 찍은 휴대폰이 다른 드롭박스를 쓰고 있습니다. 같은 계정을 쓰는 휴대폰으로 찍어 주세요');
    if (auth && safe.need) {
      if (safe.need.id !== vault.id) throw other;
      return unlock(raw, vault);
    }
    if (!app || (auth && !safe.lite)) throw new Error('이미 로그인한 기기입니다');
    const now = await vaultIn(app);
    // 로그인이 풀렸던 기기다. 다른 드롭박스의 메모와 섞이면 안 된다
    const had = await loadSafe();
    if (now.id !== vault.id || (had && had.vault.id !== now.id)) throw other;
    if (!isNative) await shelter();
    await link(app, { raw, root: '', vault: now, lite: true });
  });
}
/** 이미 드롭박스에 연결한 기기가, 건네받을 것이 드롭박스에 와 있는지 본다 */
export const handedToMe = async (id: string) => {
  const { auth, safe } = state;
  return auth && safe.need ? takeHand(new Dropbox(auth), safe.need.root, id) : null;
};
/**
 * QR을 띄운 기기에 로그인에 필요한 것을 건넨다. 클로드를 연결한 휴대폰에서 지문을 확인한 다음에 부른다.
 * @returns 건넬 연결이 없으면 null. 드롭박스에서 허용하고(relink) 다시 부른다
 */
export function letIn(ask: Ask): Promise<Bundle | null> {
  return inTurn(async () => {
    const { box, s } = await claude();
    const app = await readLink(box, s.vault.id);
    if (!app) return null;
    const b: Bundle = { v: 1, raw: s.raw, vault: s.vault, app };
    const sealed = await sealFor(ask, b);
    if (ask.way !== 'relay') await box.hand(ask.id, sealed);
    else if (!(await leave(ask.id, sealed))) throw new Error('이미 한 번 답한 QR입니다. 새 QR을 띄워 다시 찍어 주세요');
    return b;
  });
}
/** 건넨 것을 받아 갔는지 본다 */
export const taken = async (ask: Ask) => (ask.way === 'relay' ? (await look(ask.id)) === null : !(await (dbx as SafeBox).handed(ask.id)));
/** 받아 가지 않은 것을 치운다 */
export const takeBack = (ask: Ask) => (ask.way === 'relay' ? drop(ask.id) : (dbx as SafeBox).unhand(ask.id).then(() => {})).catch(() => {});
/** 로그인하는 기기에 건넬 연결을 드롭박스에서 다시 허용했다 */
export function relink(app: Auth) {
  return inTurn(async () => {
    const { box, s } = await claude();
    if ((await vaultIn(app)).id !== s.vault.id) throw new Error('지금 쓰는 암호화한 폴더가 아닙니다. 같은 드롭박스 계정으로 허용해 주세요');
    await writeLink(app, box);
  });
}
/** 암호화한 메모만 연결한 기기를 모두 로그아웃시킨다. 거기 이미 받아 둔 것은 지우지 못한다. */
export function logoutAll() {
  return inTurn(async () => cutLink((await claude()).box));
}
/** 이 기기에서 로그아웃하고 여기 둔 것을 모두 지운다. @returns 올리지 못한 메모나 파일이 있으면 지우지 않고 그 수를 돌려준다 */
export function logout(force = false): Promise<number> {
  return inTurn(async () => {
    clearTimeout(soon);
    if (!force) {
      await syncNow(true);
      const left = (await allRecs()).filter((r) => r.dirty).length;
      if (left) return left;
    }
    const old = dbx;
    dbx = null;
    await running;
    // 암호화한 메모만 보는 연결은 로그인한 기기들이 함께 쓰므로 끊지 않는다
    if (!state.safe.lite) await Promise.race([old?.revoke().catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
    if (isNative) await clearNative();
    await forget();
    return 0;
  });
}

/** @param fresh 이 기기를 새로 쓰려고 로그인했다. 암호화한 드롭박스면 암호화한 메모만 연결한다 */
export const connect = (auth: Auth, fresh = false) => inTurn(async () => {
  if (state.safe.lite) return widen(auth);
  await setGuest(fresh);
  await link(auth);
});
async function link(auth: Auth, safe?: Safe) {
  await kvSetAll({ auth, ...(safe && { safe, cursor: null }) });
  await moveIn(auth.account);
  // 새로 연결한 계정에 옛 이름의 폴더가 있는지 다시 살핀다
  await kvSet('root', null);
  dbx = await boxFor(auth);
  await showSafe();
  set({ auth, sync: { status: 'busy', at: null, message: '' } });
  if (isNative) await nativeAuth(auth, await loadSafe());
  channel?.postMessage('safe');
  await syncNow();
}

export function disconnect() {
  return inTurn(async () => {
    clearTimeout(soon);
    await running;
    const old = dbx;
    dbx = null;
    await kvSet('auth', null);
    // 인터넷이 없어도 이 기기에서는 바로 끊는다
    const revoked = await Promise.race([
      old?.revoke().then(() => true, (e) => e instanceof AuthLostError) ?? true,
      new Promise<boolean>((r) => setTimeout(r, 8000, false))
    ]);
    await forgetRemote();
    await saveSafe(null);
    unfinished = false;
    await clearDrive(true);
    await markFilesPending();
    if (isNative) await nativeAuth(null, null);
    await Promise.all([reload(), loadWiki()]);
    await showSafe();
    set({ auth: null, sync: { status: 'off', at: null, message: '' } });
    toast(revoked ? '드롭박스 연결을 끊었습니다' : '이 기기에서 연결을 끊었습니다. 접근 권한까지 없애려면 드롭박스 홈페이지의 설정 > 연결된 앱에서 Journal용으로 만든 앱을 해제해 주세요');
  });
}

function syncSoon() {
  if (!dbx) return;
  clearTimeout(soon);
  soon = setTimeout(() => void syncNow(), 1200);
}

let flushRecords = false;
/** all: 방금 쓴 메모까지 기다리지 않고 업무 기록으로 내보낸다 */
export function syncNow(all = false): Promise<void> {
  if (!dbx) return Promise.resolve();
  flushRecords ||= all;
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await runSync();
      } while (again && state.sync.status === 'idle');
    } finally {
      running = null;
    }
  })();
  return running;
}

/** 내가 만든 프로그램이 보낸 알림을 메모에 적은 뒤에 부른다 */
let onAlerted: (notes: Note[]) => void = () => {};
export const setAlertHandler = (f: typeof onAlerted) => (onAlerted = f);
/** 프로그램이 보낸 것처럼 알림을 하나 보내 본다 */
export async function testAlert() {
  await sendAlert(online(), { source: '시험', title: '알림 시험', body: '이 메모가 Inbox 맨 위에 고정되어 보이면 잘 되는 것입니다.' });
  await syncNow();
}

/** 새로 받은 첨부에서 글자를 읽는 일 등, 동기화가 끝난 뒤 이어서 할 일 */
let onSynced: () => void = () => {};
export const setSyncedHandler = (f: () => void) => (onSynced = f);

let partial: ReturnType<typeof setTimeout> | undefined;
/** 드롭박스에 연결했지만 메모를 끝까지 받은 적이 없다. 이 기기에 있는 것만 보고 지우거나 알림을 울리면 안 된다. */
let unfinished = false;
/** 메모가 많을수록 다시 읽는 데 오래 걸리므로 그만큼 뜸하게 한다 */
const reloadSoon = (first?: State['first']) =>
  void (partial ??= setTimeout(() => {
    void reload()
      // 다시 읽지 못해도 다음에 또 읽을 수 있게 자리를 비운다
      .finally(() => { partial = undefined; })
      .then(() => { if (first && state.first) set({ first }); })
      .catch(quietly('받은 메모 다시 읽기'));
  }, 400 + state.notes.length / 4));
/** 도중에 끊긴 뒤에도 하던 받기가 조금 더 이어질 수 있다 */
const busy = () => state.sync.status === 'busy';
/** 처음 연결했을 때 받는 대로 보여 준다 */
const firstLook: Follow = {
  packed: async (recs) => {
    const { meta } = await loadMeta();
    // 이보다 먼저 읽기 시작한 reload가 이 메모들을 지우지 않게 한다
    version++;
    const have = new Set(state.notes.map((n) => n.id));
    for (const r of recs) revs.set(r.id, r.rev);
    const notes = [...state.notes, ...recs.filter((r) => !have.has(r.id)).map((r) => r.note)];
    set({ meta: shape(meta), notes, first: busy() ? { done: notes.length, all: 0 } : null });
  },
  read: () => reloadSoon(),
  some: (done, all) => {
    if (all < 30 || !busy()) return;
    if (!state.first) set({ first: { done, all } });
    reloadSoon({ done, all });
  },
  pulled: async (n) => {
    unfinished = false;
    if (!n && !state.first) return;
    clearTimeout(partial);
    partial = undefined;
    await Promise.all([reload(), loadFeeds()]);
    set({ first: null });
  }
};
/** 휴대폰의 뒤쪽 동기화가 열쇠를 기다리고 있었으면 이제 기다리지 않아도 된다고 한 번 알린다 */
let freed: Dropbox | null = null;
/** 메모를 끝까지 받으면 cursor가 생긴다 */
const checkFinished = async () => void (unfinished = !!dbx && !(await kvGet('cursor')));

async function runSync() {
  const client = dbx;
  if (!client) return;
  clearTimeout(soon);
  set({ sync: { ...state.sync, status: 'busy', message: '' } });
  const started = version;
  await checkFinished();
  try {
    // 탭을 여러 개 열어도 동기화는 한 번에 하나만 한다
    const locks = globalThis.navigator?.locks;
    const all = flushRecords;
    flushRecords = false;
    const { wiki, alerted, orders } = locks ? await locks.request('journal-sync', () => syncOnce(client, all, firstLook)) : await syncOnce(client, all, firstLook);
    if (started === version) unsent.clear();
    await Promise.all([reload(), loadFeeds()]);
    if (orders.length) await followAll(orders);
    announce();
    if (wiki) {
      await loadWiki();
      channel?.postMessage('wiki');
    }
    await settleAll();
    pushNativeSoon();
    await showLeft();
    set({ sync: { status: 'idle', at: Date.now(), message: '' }, bad: Object.values(await loadBad()) });
    if (alerted.length) onAlerted(alerted.map(findNote).filter((n) => !!n));
    // 다른 기기에서 되살린 메모를 지우지 않도록 동기화가 끝난 뒤에만 비운다
    await emptyOldTrash();
    await sweepVersions();
    await dropUnused().catch(quietly('안 쓰는 파일 비우기'));
    // 암호화하지 않은 드롭박스다. 나중에 암호화하더라도 이 기기는 연결한 그대로 둔다
    if (state.safe.guest) await setGuest(false);
    // 열쇠를 기다리는 사이 다른 기기에서 암호화를 껐다
    if (state.safe.need) await showSafe();
    if (isNative && freed !== client && !(client instanceof SafeBox)) {
      freed = client;
      await nativeAuth(state.auth, null, true);
    }
    onSynced();
  } catch (x) {
    let e = x;
    if (x instanceof OffError && state.auth && dbx === client) {
      try {
        await backHome(x.where);
        return await runSync();
      } catch (y) {
        e = y;
      }
    }
    clearTimeout(partial);
    partial = undefined;
    const status = e instanceof MovedError ? 'locked' : e instanceof MovingError ? 'wait' : e instanceof AuthLostError ? 'lost' : isOffline(e) ? 'offline' : 'error';
    const message = status === 'error' ? tell(e, '동기화') : (e as Error).message;
    // 저장소까지 잘못되었더라도 '동기화 중'에서 멈추지 않는다
    try {
      await Promise.all([reload(), loadWiki()]);
      await showLeft();
      if (e instanceof MovedError && state.auth && !(await loadSafe())) set({ safe: { ...state.safe, need: e.where } });
    } catch (x) {
      report(x, '동기화가 멈춘 뒤 메모 다시 읽기');
    }
    set({ sync: { ...state.sync, status, message }, first: null });
  }
}

/* ---------- 메모 기록과 사라진 메모 ---------- */
export const allLogs = () => readLogs(dbx);
export async function setDeviceName(name: string) {
  await nameDevice(name);
  syncSoon();
}
export const searchLost = (on: (f: Found | null, done: number, all: number) => void, signal: AbortSignal) => findLost(dbx, new Set(state.notes.map((n) => n.id)), on, signal);
/** 찾은 메모를 되살린다. 첨부도 드롭박스에 남아 있으면 함께 되살린다. @returns 되살리지 못한 첨부의 수 */
export async function bringBack(n: Note): Promise<number> {
  const now = Date.now();
  const back: Note = { ...n, trashed: false, trashedAt: null, firedAt: null, record: null, updatedAt: now };
  let missing = 0;
  await pool([...new Set(noteFiles(back))], 4, async (f) => {
    if (await getFile(f)) return;
    if (!dbx || !(await undelete(dbx, filePath(f)))) missing++;
  });
  await addNote(back);
  await dropLost(n.id);
  await log('back', [back], '사라진 메모 찾기에서 되살렸습니다');
  syncSoon();
  return missing;
}

/* ---------- 백업 ---------- */
/** 지금까지 쓴 것을 모두 zip 하나에 담아 sink에 쓴다 */
export async function saveBackup(o: { password: string; sink: WritableStream<Uint8Array>; history: boolean; on: (p: Progress) => void; signal: AbortSignal }): Promise<Made> {
  await keeping;
  // 미리보기 그림은 없어도 다시 만들 수 있으므로, 받지 못해도 백업은 한다
  const thin = dbx ? state.notes.filter(isThin) : [];
  let done = 0;
  await pool(thin, 6, async (n) => {
    if (!o.signal.aborted) await bring(n.id).catch(() => {});
    o.on({ what: '미리보기', done: ++done, total: thin.length });
  });
  return (await import('./backup')).makeBackup({ ...o, dbx });
}
export async function applyBackup(b: Opened, on: (p: Progress) => void): Promise<Restored> {
  const { restoreBackup } = await import('./backup');
  const r = await writing(() => restoreBackup(b, key, on));
  set({ settings: fixSettings(await kvGet('settings'), DEFAULTS) });
  await Promise.all([reload(), loadFeeds()]);
  await settleAll();
  announce();
  pushNativeSoon();
  void syncNow();
  return r;
}

/* ---------- 업무위키 ---------- */
export const online = () => {
  if (!dbx) throw new Error('드롭박스에 연결되어 있어야 합니다');
  return dbx;
};
/** 드롭박스를 있는 그대로 보는 연결. Drive에서 쓴다 */
export const outside = () => {
  const d = online();
  return d instanceof SafeBox ? d.bare : d;
};
/** 암호화한 폴더의 자리. 이 기기가 아직 열쇠를 받지 않았어도 안다 */
export const safeRoot = () => state.safe.root || state.safe.need?.root || '';
export async function openWiki(f: WikiFile): Promise<string> {
  const text = await (f.text !== null ? f.text : fetchWiki(online(), f));
  if (f.text === null) await loadWiki();
  return text;
}
export async function editWiki(f: WikiFile, text: string) {
  await saveWiki(online(), f, text);
  await loadWiki();
  channel?.postMessage('wiki');
  syncSoon();
}

/* ---------- 시작 ---------- */
/** 메모에 옮겨 적기 전에 앱이 꺼졌으면 치던 글을 되살린다 */
async function restoreDrafts() {
  const back = async () => {
    let later = false;
    for (const d of await allDrafts()) {
      const n = findNote(d.id);
      if (!isNative && Date.now() - d.at < 3000) {
        // 다른 탭에서 지금 치고 있는 글일 수 있다
        later = true;
        continue;
      }
      const typed = { ...(d.title !== undefined ? { title: d.title } : {}), ...(d.content ? { content: d.content, text: docText(d.content) } : {}) };
      if (!n) {
        // 메모가 없어졌으면 치던 글로 다시 만든다
        const note = newNote({ id: d.id, ...typed, editedAt: d.at, updatedAt: Date.now() });
        if (!isBlank(note)) await restored(note);
      } else if (n.locked && d.content) {
        // 치는 사이 다른 기기가 잠근 메모다. 잠금을 풀 때 옮겨 적는다.
        if (!key) continue;
        await setContent(d.id, d.content);
      } else if (d.at > n.editedAt - 3000 && mark({ ...n, ...typed }) !== mark(n)) {
        // 앞 글자를 옮겨 적은 때가 마지막 글자를 친 때보다 조금 늦을 수 있어 몇 초는 너그럽게 본다
        remember(d.id, d.content && docText(d.content).length);
        // 치는 사이 다른 기기가 버린 메모면 글과 함께 되살린다
        await mutate(d.id, (x) => ({ ...x, ...typed, ...(x.trashed ? { trashed: false, trashedAt: null } : {}), editedAt: Math.max(d.at, x.editedAt) }));
      }
      await dropDraft(d.id, d.at);
    }
    return later;
  };
  if (await back()) setTimeout(() => void back(), 3500);
}
/** 없어진 메모에 치던 글을 살린다 */
async function restored(note: Note) {
  await unbury([note.id]);
  await addNote(note);
  await log('kept', [note], '지워진 메모에 쓰던 글이 있어 되살렸습니다');
}
/** 편집 화면이 열린 채 다른 기기가 지운 메모에 쓴 글을 살린다 */
export async function reviveNote(last: Note, typed: Partial<Note>): Promise<void> {
  if (findNote(last.id)) return;
  await restored({ ...last, ...typed, trashed: false, trashedAt: null, editedAt: Date.now(), updatedAt: Date.now() });
  syncSoon();
}

/** Journal을 연다. 메모를 읽지 못하면 화면에 알리고(broken), 읽은 뒤의 일이 잘못되면 적어 두고 계속한다. */
export async function init(): Promise<boolean> {
  about.state = facts;
  try {
    await begin();
    return true;
  } catch (e) {
    report(e, 'Journal 열기');
    if (!state.ready) set({ broken: { error: e, text: tell(e, 'Journal 열기') } });
    return state.ready;
  }
}
/** 오류 기록에 적을 지금의 모습. 메모의 제목이나 글을 넣지 않는다 */
const facts = (): string[] => [
  `메모: ${state.notes.length}개, 폴더 ${state.meta.folders.filter((f) => !f.deleted).length}개`,
  `동기화: ${state.auth ? state.sync.status : '연결 안 함'}${state.sync.at ? `, 마지막 ${Math.round((Date.now() - state.sync.at) / 1000)}초 전` : ''}, 암호화 ${state.safe.on ? (state.safe.lite ? '켬(암호화한 메모만)' : '켬') : '끔'}, 잠금 ${state.unlocked ? '풀림' : '잠김'}`
];
/** 오류를 Inbox의 고정한 메모에 적는다 */
const fileFault = async (a: Alert, first: boolean) => {
  await fileAlert(a, new Set(state.meta.folders.filter((f) => !f.deleted).map((f) => f.id)));
  await reload();
  syncSoon();
  if (first) toast('프로그램 오류가 있어 Inbox에 적어 두었습니다');
};
/** 되지 않아도 메모를 보고 쓰는 데는 지장이 없는 일 */
const soft = (where: string, fn: () => Promise<unknown>): Promise<unknown> => fn().catch((e: unknown) => report(e, `Journal 열기: ${where}`));

/** 8.5까지는 깨진 메모도 받은 그대로 저장했다. 한 번만 살펴 고친다. 그 뒤로는 받을 때마다 살핀다. */
async function checkStored() {
  if ((await kvGet<number>('shaped')) === 1) return;
  let n = 0;
  await editRecs((await allRecs()).map((r) => r.id), (r) => {
    const [note, base] = [saveNote(r.note), r.base && saveNote(r.base)];
    if (!note || (note === r.note && base === r.base)) return undefined;
    n++;
    return { ...r, note, base };
  });
  const { meta } = await loadMeta();
  const good = fixMeta(meta) ?? { ...emptyMeta(), vault: fixVault((meta as Partial<Meta> | null)?.vault) };
  if (good !== meta) await editMeta(() => good);
  await kvSet('shaped', 1);
  if (n) console.info(`모양이 다른 메모 ${n}개를 고쳤습니다`);
}

async function begin() {
  begun = true;
  whenTorn((e, k) => report(new Error(`이 기기에 저장한 것 ${k}개를 풀지 못해 건너뛰었습니다`, { cause: e }), 'Journal 열기: 저장한 메모'));
  await showSafe();
  const [settings, auth] = await Promise.all([kvGet<Settings>('settings'), kvGet<Auth>('auth')]);
  // 메모를 먼저 보여 주고 동기화는 그 뒤에 시작한다. 그 사이에 연결하지 않은 것처럼 로그인 단추가 스치지 않게 한다
  set({ settings: fixSettings(settings, DEFAULTS), auth: auth ?? null, ...(auth ? { sync: { status: 'busy', at: null, message: '' } } : {}) });
  unfinished = !!auth && !(await kvGet('cursor'));
  // 7.0까지는 '최근 수정순'이 처음 값이었다. 한 번만 '최근 작성순'으로 바꾸고, 그 뒤에 직접 고른 것은 그대로 둔다.
  if (settings && !(await kvGet('sort71')) && settings.sort === 'edited') await setSettings({ sort: 'created' });
  await kvSet('sort71', true);
  // 7.2까지는 정렬이 기기마다 하나였다. 이 기기에서 바꿔 둔 것이 있으면 아직 따로 고르지 않은 자리의 정렬로 삼는다.
  if (!(await kvGet('sort73'))) {
    const by = state.settings.sort;
    if (by && by !== 'created') await editMeta((m) => (m.sorts?.some((x) => x.id === '*') ? m : { ...m, sorts: [...(m.sorts ?? []), { id: '*', by, updatedAt: 1 }] }));
    await kvSet('sort73', true);
  }
  if (!state.settings.webFrom) await setSettings({ webFrom: Date.now() });
  await soft('저장한 메모 살피기', checkStored);
  await Promise.all([reload(), soft('업무위키', loadWiki), soft('구독하는 달력', loadFeeds)]);
  await soft('치던 글 되살리기', restoreDrafts);
  await soft('건너뛴 파일', async () => set({ bad: Object.values(await loadBad()) }));
  // 지난번에 창을 닫으면서 올렸을 수 있는 메모
  if (auth) await soft('올린 메모 표시', async () => markSent((await allRecs()).filter((r) => r.dirty).map((r) => r.note)));
  await soft('알림', settleAll);
  await soft('휴대폰에서 온 일', takeNativeActions);
  if (!auth) await soft('오래된 것 비우기', async () => { await emptyOldTrash(); await sweepVersions(); });
  set({ ready: true });
  startFiling({ file: fileFault, full: toast });
  if (isNative) void takeNativeFaults().catch(quietly('화면 뒤의 오류 가져오기'));
  void navigator.storage?.persist?.();
  if (auth) {
    dbx = await boxFor(auth);
    if (isNative) await soft('뒤쪽 동기화에 연결 넘기기', async () => nativeAuth(auth, await loadSafe()));
    void syncNow();
  }
  pushNativeSoon();

  // 창을 닫으면 pagehide 다음에 visibilitychange가 온다. 편집기가 마지막 글자를 넘긴 뒤에 보내도록 두 번 살핀다.
  let leaving = false;
  window.addEventListener('pagehide', () => { leaving = true; rescue(); });
  window.addEventListener('pageshow', () => (leaving = false));
  const visible = () => document.visibilityState === 'visible';
  document.addEventListener('visibilitychange', () => {
    if (leaving) return rescue();
    if (visible()) {
      void settleAll();
      void takeNativeActions();
      void readPhone();
      if (isNative) void takeNativeFaults().catch(quietly('화면 뒤의 오류 가져오기'));
    }
    // 화면을 떠날 때도 남은 변경을 바로 올린다
    void syncNow();
  });
  window.addEventListener('online', () => void syncNow());
  // PC에서는 다른 창을 보고 있어도 프로그램이 보낸 알림을 받게 1분마다 확인한다. 앱은 화면을 떠나면 SyncWorker가 맡는다.
  setInterval(() => (visible() || (!isNative && Date.now() - (state.sync.at ?? 0) > 50_000)) && void syncNow(), 25_000);
  if (isNative) await Native.addListener('wake', () => { void takeNativeActions(); void syncNow(); });
  if (isNative) {
    await Native.addListener('calendar', () => void readPhone());
    void readPhone();
  }
  for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, touchVault, { passive: true });
}

