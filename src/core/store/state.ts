/* 화면이 보는 상태 하나와 설정, 화면 아래에 뜨는 말. 다른 부분이 모두 여기에 기댄다 */
import { useSyncExternalStore } from 'react';
import { kvUpdate, type FeedRec, type WikiFile } from '../db';
import type { Auth } from '../dropbox';
import type { Place, Rules } from '../keep';
import type { Hitch } from '../net';
import { hideAway } from '../phonecal';
import type { Where } from '../keys';
import { allowed, emptyMeta, folderTree, inReach, insideOf, type SortKey, type Note, type Meta } from '../model';
import type { Step } from '../move';
import type { Carry } from '../room/bridge';
import type { Given, Room } from '../room/info';
import type { Bad, Held } from '../sync';

export type ViewMode = 'cards' | 'list' | 'split';
export type CalView = 'month' | 'year';
export type Theme = 'system' | 'light' | 'dark';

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
  /** 계층형의 메모 목록, 떠오르는 메모 창, 목록형의 너비(px). 끌어서 바꾸지 않았으면 비어 있다. */
  listW?: number;
  noteW?: number;
  oneW?: number;
  /** 삼성 Finder가 이 기기의 메모를 찾을 수 있게 할지 */
  finder: boolean;
  /** 이 시각 뒤에 쓴 메모의 웹페이지는 묻지 않고 가져온다 */
  webFrom: number;
  /** PC에서 Claude에게 물을 때 여는 곳 */
  claudeAt: 'app' | 'web';
  /** 9.2까지 이 기기에서 마지막으로 백업한 때. 이제 폴더 목록(meta.backup)에 적어 모든 기기가 나눈다 */
  backupAt?: number;
  /** 이 기기에서 마지막으로 구글 드라이브에 옮긴 때 */
  googleAt?: number;
  /** 나란히 띄워 둔 두 메모. 닫을 때까지 앱을 다시 열어도 그대로 둔다. list는 옆에 목록을 펼쳐 두었는지 */
  pair?: { ids: (string | null)[]; list: boolean };
  /** 계층형에서도 메모를 카드형과 목록형처럼 가운데 창에 여는지 */
  float?: boolean;
  /** 첨부를 받아 두는 기준 가운데 처음 값에서 바꾼 것 */
  keep?: Partial<Record<Place, Partial<Rules>>>;
  /** 메모의 서식 도구 막대를 펼쳐 둘지. 정하지 않았으면 웹에서는 펼치고 앱에서는 접어 둔다. */
  tools?: boolean;
}
export const DEFAULTS: Settings = { view: 'cards', theme: 'system', closedGroups: [], calView: 'month', calOff: [], presetOff: [], calSide: true, finder: true, webFrom: 0, claudeAt: 'app' };

export interface SyncState {
  /** locked: 암호화한 메모의 열쇠를 받아야 한다, wait: 다른 기기가 암호화하는 중이다 */
  status: 'off' | 'idle' | 'busy' | 'offline' | 'error' | 'lost' | 'locked' | 'wait';
  at: number | null;
  message: string;
  /** 통신 문제로 되지 않는 까닭과 그 일이 시작된 때. 한 번이라도 되면 없어진다 */
  why?: Hitch;
  since?: number;
  /** 1차 로그인한 화면을 다른 기기에서 닫았다. 다시 로그인할 때까지 그대로다 */
  shut?: boolean;
}

export interface SafeState {
  /** 드롭박스에 암호화해서 두고 있다 */
  on: boolean;
  /** 드롭박스 전체를 보지 못하는 연결이다. 1차 로그인한 화면과, 8.7까지 QR로 모든 메모를 열어 둔 기기가 그렇다 */
  lite: boolean;
  /** 이 기기를 새로 쓰려고 드롭박스에 로그인했다. 열쇠를 받을 때까지 로그인 화면에 머문다 */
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
  /** 1차 로그인한 화면이다. 이 창의 메모리에만 두고, 창을 닫으면 로그아웃된다 */
  room: Given | null;
  /** 지금 1차 로그인을 열어 두었으면 언제까지인지 */
  lent: Pick<Room, 'until'> | null;
}

export interface State {
  safe: SafeState;
  ready: boolean;
  /** 이 기기의 저장소를 열지 못해 메모를 보일 수 없다 */
  broken: { error: unknown; text: string } | null;
  /** 모든 메모 */
  notes: Note[];
  /** 화면에 보일 메모. 1차 로그인한 화면에서 보관하거나 지운 것은 원래 쪽에 옮기기 전에도 바로 빠진다 */
  shown: Note[];
  /** 처음 연결해 메모를 받는 중이면 받은 수와 받을 수. 받을 수를 아직 모르면 all은 0 */
  first: { done: number; all: number } | null;
  /** 1차 로그인한 화면에 건네는 중이면 어디까지 했는지 */
  carry: Carry | null;
  meta: Meta;
  settings: Settings;
  auth: Auth | null;
  sync: SyncState;
  /** 읽거나 올리지 못해 건너뛴 것 */
  bad: Bad[];
  /** 드롭박스에서 지웠다는 기록 없이 없어져, 이 기기에서도 지울지 묻고 있는 메모 */
  held: Held | null;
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
export const shape = (m: Meta): Meta => ({ ...m, feeds: hideAway(m.feeds ?? [], m), tidy: m.tidy ?? null, folders: folderTree(m.folders) });

export const noSafe: SafeState = { on: false, lite: false, guest: false, need: null, next: false, step: null, root: '', left: false, undo: null, rest: false, room: null, lent: null };
export let state: State = {
  safe: noSafe,
  ready: false,
  broken: null,
  notes: [],
  shown: [],
  first: null,
  carry: null,
  meta: shape(emptyMeta()),
  settings: DEFAULTS,
  auth: null,
  sync: { status: 'off', at: null, message: '' },
  bad: [],
  held: null,
  unlocked: false,
  feeds: {},
  wiki: { found: null, files: [] }
};
const subs = new Set<() => void>();
export const set = (p: Partial<State>) => {
  const was = state;
  state = { ...was, ...p };
  const { safe, meta, notes } = state;
  if (notes !== was.notes || !safe.room !== !was.safe.room || (safe.room && meta !== was.meta)) {
    const [inside, live] = [insideOf(meta.folders, allowed(meta)), new Set(meta.folders.map((f) => f.id))];
    state = { ...state, shown: safe.room ? notes.filter((n) => inReach(n, inside, live)) : notes };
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

/**
 * 1차 로그인한 화면에서 할 수 없는 일의 앞에 둔다. 단추는 화면에서 감추지만 단축키나 끌어 놓기로도 오기 때문이다.
 * @returns 할 수 없으면 알리고 true
 */
export function notInRoom(): boolean {
  if (state.safe.room) toast(NOT_IN_ROOM);
  return !!state.safe.room;
}
export const NOT_IN_ROOM = '2차 로그인하면 쓸 수 있습니다';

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

/* ---------- 설정 ---------- */
/** 1차 로그인한 화면의 보기 설정은 창을 닫기 전에 올려야 다음에 다시 쓸 수 있다 */
let carryLook: () => void = () => {};
export const onLook = (f: () => void) => (carryLook = f);
export async function setSettings(p: Partial<Settings>) {
  set({ settings: { ...state.settings, ...p } });
  // 창을 두 개 열어 두었을 때 다른 창에서 바꾼 설정을 이 창이 들고 있던 옛것으로 되돌리지 않게, 바꾼 것만 적는다
  await kvUpdate<Partial<Settings>>('settings', state.settings, (s) => ({ ...s, ...p }));
  if (state.safe.room) carryLook();
}
