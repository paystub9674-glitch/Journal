import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { Auth } from './dropbox';
import { allKeywords, derivedText, type Note } from './model';
import { hash } from './records';
import { nextDue } from './reminders';

export interface NativeItem {
  id: string;
  title: string;
  body: string;
  start: number;
  at: number;
  repeat: string;
  snoozeAt: number;
  firedAt: number;
}
export interface NativeAction {
  id: string;
  type: 'done' | 'snooze';
  /** snooze: 다시 울릴 시각, done: 누른 시각 */
  at: number;
}
export interface NativeStatus {
  notifications: boolean;
  exactAlarm: boolean;
  batteryFree: boolean;
}

/** 휴대폰의 검색(삼성 Finder)이 찾아볼 메모 */
export interface IndexItem {
  id: string;
  title: string;
  body: string;
  /** 내용이 바뀌었는지 견주는 값 */
  mark: string;
  edited: number;
}
export interface FinderState {
  /** 넣어 둔 메모와 그 mark */
  marks: Record<string, string>;
  /** Finder가 마지막으로 물어본 때. 아직 없으면 0 */
  asked: number;
}
/** 프로그램이 보낸 알림의 메모. 화면에서 이미 본 것은 알림창에 다시 띄우지 않는다. */
export interface NativeAlert {
  id: string;
  key: string;
  seen: string[];
}

/** 알림을 읽을 수 있는 다른 앱. money: 카드·은행, talk: 메신저·문자·메일 */
export interface HeardApp { id: string; name: string; kind: 'money' | 'talk' | 'other'; on: boolean }
export interface HeardState {
  on: boolean;
  /** 휴대폰 설정에서 알림 접근을 허용했는지 */
  access: boolean;
  /** Claude API 키를 넣어 두었는지. 키 자체는 화면으로 넘기지 않는다. */
  key: boolean;
  apps: HeardApp[];
  /** 마지막으로 노트에 적은 때와 그 앱 */
  last: number;
  lastApp: string;
  error: string;
}

interface RemindersPlugin {
  /** dirty: 아직 올리지 못한 메모, cursor: 드롭박스에서 어디까지 받았는지 */
  setAll(o: { items: NativeItem[]; alerts: NativeAlert[]; dirty: string[]; cursor: string | null }): Promise<void>;
  setAuth(o: { appKey: string; refreshToken: string }): Promise<void>;
  clearAuth(): Promise<void>;
  takeActions(): Promise<{ actions: NativeAction[]; openId: string | null; query: string | null }>;
  finderState(): Promise<FinderState>;
  /** on이 false면 넣어 둔 것을 모두 지우고 물어봐도 답하지 않는다 */
  setFinder(o: { on: boolean; put: IndexItem[]; drop: string[] }): Promise<void>;
  status(): Promise<NativeStatus>;
  askNotifications(): Promise<NativeStatus>;
  askExactAlarm(): Promise<void>;
  askBattery(): Promise<void>;
  /** 정한 시각에 업무위키 정리를 시작한다. 토큰은 이 기기 밖으로 나가지 않는다. */
  setTidy(o: { routine: string; token: string; mode: string; days: number[]; time: string }): Promise<void>;
  clearTidy(): Promise<void>;
  /** done: 마지막으로 정리를 시작한 때, error: 시작하지 못한 까닭 */
  tidyState(): Promise<{ done: number; error: string }>;
  /** Claude 앱에 글을 넘긴다. 앱이 없으면 브라우저로 연다. */
  openClaude(o: { text: string }): Promise<{ how: 'app' | 'web' }>;
  heardState(): Promise<HeardState>;
  /** 준 것만 바꾼다. key가 빈 글이면 지운다. */
  setHeard(o: { on?: boolean; key?: string; app?: string; appOn?: boolean }): Promise<HeardState>;
  /** access: 알림 접근 허용 화면, app: 이 앱의 정보 화면(제한된 설정 허용이 있는 곳) */
  openHeardSettings(o: { page: 'access' | 'app' }): Promise<void>;
  addListener(event: 'wake', fn: () => void): Promise<PluginListenerHandle>;
}

export const isNative = Capacitor.isNativePlatform();
export const Native = registerPlugin<RemindersPlugin>('Reminders');

/** 휴대폰 알람에 넘길 목록. 잠긴 메모의 본문은 넘기지 않는다. */
export function nativeItems(notes: Note[]): NativeItem[] {
  return notes
    .filter((n) => !n.trashed && (nextDue(n) !== null || n.firedAt !== null))
    .map((n) => ({
      id: n.id,
      title: n.title || (n.locked ? '잠긴 메모' : '메모 알림'),
      body: n.locked ? '' : n.text.slice(0, 300),
      start: n.reminder?.start ?? 0,
      at: n.reminder?.at ?? 0,
      repeat: n.reminder?.repeat ?? 'none',
      snoozeAt: n.snoozeAt ?? 0,
      firedAt: n.firedAt ?? 0
    }));
}

export const nativeAlerts = (notes: Note[]): NativeAlert[] =>
  notes.filter((n) => n.alert && n.pinned && !n.archived && !n.trashed).map((n) => ({ id: n.id, key: n.alert!.key, seen: n.alert!.seen }));

const INDEX_MAX = 20_000;
const memo = new WeakMap<Note, IndexItem>();
/** SyncWorker.java의 toIndex와 같은 모양. 잠근 메모와 Deleted는 넣지 않는다. */
export function indexItems(notes: Note[]): IndexItem[] {
  return notes
    .filter((n) => !n.trashed && !n.locked)
    .map((n) => {
      const had = memo.get(n);
      if (had) return had;
      const body = [n.text, allKeywords(n).join(' '), derivedText(n)].filter(Boolean).join('\n').slice(0, INDEX_MAX);
      const item = { id: n.id, title: n.title, body, mark: hash(`${n.title}\n${body}`), edited: n.editedAt };
      memo.set(n, item);
      return item;
    })
    .filter((x) => x.title || x.body);
}

export const nativeAuth = (a: Auth | null) =>
  a ? Native.setAuth({ appKey: a.appKey, refreshToken: a.refreshToken }) : Native.clearAuth();
