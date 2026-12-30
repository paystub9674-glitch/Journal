import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { calendarItems, nameOf } from './calendar';
import { addDays, dayKey } from './dates';
import { isLedger } from './diary';
import type { Auth } from './dropbox';
import type { Safe } from './keys';
import type { EventEdit, FeedEvent } from './ics';
import { knownOf, type Known } from './learn';
import { allKeywords, derivedText, type Note, type Rule } from './model';
import { hash } from './records';
import { nextDue } from './reminders';

export interface NativeItem {
  id: string;
  title: string;
  body: string;
  start: number;
  at: number;
  repeat: string;
  rule?: Rule;
  snoozeAt: number;
  firedAt: number;
}
export interface NativeAction {
  id: string;
  type: 'done' | 'snooze';
  /** snooze: 다시 울릴 시각, done: 누른 시각 */
  at: number;
}
/** 화면 뒤에서 난 오류나 앱이 꺼진 까닭(Faults.java) */
export interface NativeFault {
  id: string;
  where: string;
  at: number;
  app: string;
  facts: string[];
  name: string;
  message: string;
  stack: string;
  cause?: Pick<NativeFault, 'name' | 'message' | 'stack' | 'cause'>;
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

/** 결제 알림을 읽을 앱. money: 카드·은행·간편결제, talk: 카드사가 글을 보내는 문자와 카카오톡 */
export interface HeardApp { id: string; name: string; kind: 'money' | 'talk' | 'other'; on: boolean }
export interface HeardState {
  on: boolean;
  /** 휴대폰 설정에서 알림 접근을 허용했는지 */
  access: boolean;
  /** 결제를 적은 다음 산 물품을 알림으로 물을지 */
  ask: boolean;
  apps: HeardApp[];
  /** 마지막으로 가계부에 적은 때와 그 앱 */
  last: number;
  lastApp: string;
}

interface RemindersPlugin {
  /** dirty: 아직 올리지 못한 메모, cursor: 드롭박스에서 어디까지 받았는지 */
  setAll(o: { items: NativeItem[]; alerts: NativeAlert[]; dirty: string[]; cursor: string | null }): Promise<void>;
  /** plain: 열쇠 없이 동기화되는 것을 확인했다. safe: 암호화한 폴더의 자리와 열쇠. 앱이 닫혀 있을 때 알림과 일정을 받는 데 쓴다. 이 앱만 읽을 수 있는 곳에 적힌다 */
  setAuth(o: { appKey: string; refreshToken: string; safeRoot?: string; safeKey?: string; plain?: boolean }): Promise<void>;
  clearAuth(): Promise<void>;
  /** go: 위젯에서 누른 것, pair: 카메라로 찍은 QR에 적힌 것(pair.ts) */
  takeActions(): Promise<{ actions: NativeAction[]; openId: string | null; query: string | null; go?: Go | null; pair?: string | null }>;
  /** QR의 주소를 브라우저 대신 이 앱이 바로 여는지. 안드로이드 12부터 사용자가 정한다. can이 false면 정할 수 없는 휴대폰이다. */
  linkState(): Promise<{ on: boolean; can: boolean }>;
  /** 제도하는 동안 화면을 가로로 붙잡아 둔다 */
  lie(o: { on: boolean }): Promise<void>;
  openLinkSettings(): Promise<void>;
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
  /** 준 것만 바꾼다 */
  setHeard(o: { on?: boolean; ask?: boolean; app?: string; appOn?: boolean }): Promise<HeardState>;
  /** access: 알림 접근 허용 화면, app: 이 앱의 정보 화면(제한된 설정 허용이 있는 곳) */
  openHeardSettings(o: { page: 'access' | 'app' }): Promise<void>;
  /** 앱이 닫혀 있어도 거래처와 물품을 채우고 물을 수 있게 전에 적은 것을 넘긴다. 물품을 적은 내역의 물음은 알림창에서 치운다. */
  setLearned(o: { list: Known[] }): Promise<void>;
  /** 적어 둔 다음 doneFaults를 부른다 */
  takeFaults(): Promise<{ list: NativeFault[] }>;
  doneFaults(o: { ids: string[] }): Promise<void>;
  /** 다른 앱에서 공유한 것과 위젯에서 찍은 사진. 저장소에 넣은 다음 doneShared를 부른다. ok가 false면 다음에 다시 준다. */
  takeShared(): Promise<{ list: { note: Note; dir: string }[] }>;
  doneShared(o: { id: string; ok: boolean }): Promise<void>;
  /** 손으로 누르지 않고 연 새 메모에 글자판을 띄운다 */
  showKeyboard(): Promise<void>;
  /** 끌어 놓을 때의 진동 */
  haptic(o: { kind: 'lift' | 'drop' | 'back' }): Promise<void>;
  /** 홈 화면 위젯에 보일 것. 알림은 setAll로 넘긴 것을 쓴다. */
  setWidget(o: WidgetData): Promise<void>;
  /** 위젯을 홈 화면에 놓을지 휴대폰이 묻게 한다. 그렇게 할 수 없는 홈 화면이면 ok가 false다. */
  /** 빠른 메모 바로가기를 홈 화면에 놓을지 묻는다 */
  pinQuick(): Promise<{ ok: boolean }>;
  /** 휴대폰에 동기화된 캘린더를 읽어도 되는지 */
  calState(): Promise<{ ok: boolean }>;
  /** 캘린더 권한을 묻는다. asked가 false면 휴대폰이 더는 묻지 않으므로 앱 정보 화면을 열었다. */
  calAsk(): Promise<{ ok: boolean; asked: boolean }>;
  /** have는 전에 받은 것의 표시(mark). 바뀌지 않은 캘린더는 text가 없다. drop은 목록에서 뺀 캘린더 */
  calRead(o: { have: Record<string, string>; drop: string[] }): Promise<{ list: PhoneCalendar[] }>;
  /** 캘린더에 옮긴다. 그 캘린더가 이 기기에 없으면 ok가 false다. */
  calApply(o: { edit: EventEdit }): Promise<{ ok: boolean }>;
  /** 휴대폰의 캘린더에서 무엇인가 바뀌었다 */
  addListener(event: 'calendar', fn: () => void): Promise<PluginListenerHandle>;
  pinWidget(o: { kind: 'all' | 'today' | 'plan' | 'pins' }): Promise<{ ok: boolean }>;
  addListener(event: 'wake', fn: () => void): Promise<PluginListenerHandle>;
}

export interface PhoneCalendar {
  id: string;
  name: string;
  owner: string;
  /** 동기화하는 계정. 휴대폰에만 있으면 빈 글 */
  account?: string;
  edit: boolean;
  /** 휴대폰의 캘린더 앱에서도 켜 둔 것인지 */
  shown: boolean;
  color: string;
  mark: string;
  text?: string;
}

/** 위젯에서 누른 것. text, draw는 새 메모, 나머지는 열 화면 */
export type Go = 'text' | 'draw' | 'calendar' | 'home';
interface WidgetItem { kind: 'event'; date: string; time?: string; title: string; from?: string }
export interface WidgetData {
  items: WidgetItem[];
  pins: { id: string; title: string; body: string }[];
}

/** 큰 파일을 사용자가 고른 자리에 나눠 쓴다 */
interface SaverPlugin {
  /** 저장할 자리를 묻는다. 고르지 않으면 ok가 false다. down이면 묻지 않고 다운로드 폴더에 저장한다(안드로이드 9까지는 묻는다). */
  start(o: { name: string; mime?: string; down?: boolean }): Promise<{ ok: boolean }>;
  /** 이름을 journal.apk, 종류를 apk로 받아 둔 새 버전의 설치 화면을 연다. 이 앱에서 설치하는 것을 허용하지 않았으면 그 설정부터 열고, 켜지 않으면 ok가 false다. */
  install(): Promise<{ ok: boolean }>;
  write(o: { data: string }): Promise<void>;
  /** 저장된 파일을 다시 읽어 크기와 CRC-32를 돌려준다. cancel이면 쓰던 파일을 지운다. */
  end(o: { cancel?: boolean }): Promise<{ size: number; crc: number }>;
  /** 화면의 인쇄용 모습을 휴대폰의 인쇄 화면으로 넘기고, 그 화면을 닫으면 돌아온다 */
  print(o: { name: string }): Promise<void>;
}

export interface LockState {
  /** 지문: ok 쓸 수 있음, empty 등록한 것이 없음, none 읽는 장치가 없음 */
  finger: 'ok' | 'empty' | 'none';
  /** 지문이나 휴대폰 화면 잠금 가운데 하나라도 쓸 수 있는지 */
  screen: boolean;
  /** 앱을 열 때 확인하는지 */
  app: boolean;
  /** 잠겨진 메모의 열쇠를 지문으로 잠가 두었는지 */
  vault: boolean;
}
/** 지문을 대지 않고 그만두면 code가 cancel인 오류가 난다 */
interface LockPlugin {
  state(): Promise<LockState>;
  setApp(o: { on: boolean }): Promise<LockState>;
  keepVault(o: { key: string }): Promise<LockState>;
  /** 지문을 새로 등록해 쓸 수 없게 되었으면 key가 없다 */
  openVault(): Promise<{ key?: string }>;
  forgetVault(): Promise<LockState>;
  /** 지문이나 화면 잠금으로 본인인지 확인한다. 취소하면 거절한다. */
  confirm(o: { title: string; text: string }): Promise<void>;
}
/** 상주 기기가 백업을 두는 폴더(BackupFolder.java). path가 빈 글이면 고르지 않았다 */
export interface BackupPlace {
  path: string;
  /** SD카드인지 */
  card: boolean;
  /** 지금 쓸 수 있는지. SD카드를 뺐거나 폴더를 지웠으면 false */
  ok: boolean;
  /** 만들어 둔 백업. 새것부터 */
  files: { name: string; size: number; at: number }[];
}
/** 화면 뒤에서 얼어 상주 기기가 스스로 되살린 일. 지난 하루의 횟수와 마지막 때(없으면 0) */
export interface Thaws { count: number; last: number }
export interface ResidentState { on: boolean; live: boolean; wifi: boolean; plugged: boolean; saver?: boolean; thaws?: Thaws; folder: BackupPlace }
interface ResidentPlugin {
  /* 앱 화면이 부르는 것 */
  state(): Promise<ResidentState>;
  set(o: { on: boolean }): Promise<void>;
  /** 때를 기다리지 않고 지금 하게 한다. 상주 기기가 돌고 있지 않으면 ok가 false다 */
  now(o: { what: 'backup' | 'watch' }): Promise<{ ok: boolean }>;
  /** 백업을 둘 폴더를 고른다 */
  pick(): Promise<{ ok: boolean }>;
  /* 화면 없는 페이지(ResidentPage.java)가 부르는 것 */
  ready(): Promise<void>;
  alive(): Promise<void>;
  /** 한 차례를 마쳤다. said는 알림에 보일 말 */
  done(o: { said: string }): Promise<void>;
  /** 상주 기기를 그만둔다 */
  quit(): Promise<void>;
  folder(): Promise<BackupPlace>;
  thaws(): Promise<Thaws>;
  open(o: { name: string }): Promise<void>;
  write(o: { data: string }): Promise<void>;
  check(): Promise<{ size: number; crc: number }>;
  /** 확인한 백업에 제 이름을 붙이고 새것부터 keep개만 남긴다 */
  keep(o: { name: string; keep: number }): Promise<void>;
  cancel(): Promise<void>;
}
/** 화면 없이 상주 기기로 일하는 페이지인지(src/resident). 알림, 위젯, 로그인은 앱 화면이 맡고 여기서는 건드리지 않는다. */
export const isResident = 'JournalResident' in globalThis;
export const Resident = registerPlugin<ResidentPlugin>('Resident');
/** 통신과 배터리를 쓴 양 */
export interface Spent { cell: number; wifi: number }
export interface Worked {
  /** 충전기에서 뺀 때 */
  since: number;
  /** 그 뒤로 화면 뒤에서 동기화한 횟수와 걸린 시간 */
  count: number;
  ms: number;
  /** 안드로이드가 어림한 배터리 사용량(mAh). 알려 주지 않는 기기에서는 0 */
  mah: number;
}
interface LinePlugin {
  state(): Promise<{ net: 'wifi' | 'cell' | 'roam' | 'none'; saver: boolean; plugged: boolean; free: number }>;
  /** spans의 [시작, 끝]마다 Journal이 쓴 통신량(바이트) */
  usage(o: { spans: [number, number][] }): Promise<{ list: Spent[] }>;
  worked(): Promise<Worked>;
  /** 휴대폰의 배터리 화면을 연다 */
  openBattery(): Promise<void>;
  addListener(name: 'line', f: (s: { net: 'wifi' | 'cell' | 'roam' | 'none'; saver: boolean; plugged: boolean; free: number }) => void): Promise<PluginListenerHandle>;
}
export const Power = registerPlugin<LinePlugin>('Line');
export const Saver = registerPlugin<SaverPlugin>('Saver');
export const Lock = registerPlugin<LockPlugin>('Lock');

export const isNative = Capacitor.isNativePlatform();
export const Native = registerPlugin<RemindersPlugin>('Reminders');

/** 휴대폰 알람에 넘길 목록. 잠겨진 메모의 본문은 넘기지 않는다. */
export function nativeItems(notes: Note[]): NativeItem[] {
  return notes
    .filter((n) => !n.trashed && (nextDue(n) !== null || n.firedAt !== null))
    .map((n) => ({
      id: n.id,
      title: n.title || (n.locked ? '잠겨진 메모' : '메모 알림'),
      body: n.locked ? '' : n.text.slice(0, 300),
      start: n.reminder?.start ?? 0,
      at: n.reminder?.at ?? 0,
      repeat: n.reminder?.repeat ?? 'none',
      ...(n.reminder?.rule ? { rule: n.reminder.rule } : {}),
      snoozeAt: n.snoozeAt ?? 0,
      firedAt: n.firedAt ?? 0
    }));
}

/** 이만큼 앞의 일정까지 위젯에 넘긴다. 앱을 오래 열지 않아도 비지 않게 넉넉히 준다. */
const AHEAD = 45;
/** 위젯에 보일 일정과 고정 메모. 알림은 휴대폰이 스스로 읽는다. 잠겨진 메모는 제목만 넘긴다. */
export function widgetData(notes: Note[], events: FeedEvent[], now = Date.now()): WidgetData {
  const today = dayKey(new Date(now));
  const items = calendarItems([], today, addDays(today, AHEAD), events)
    .map((x) => ({ kind: 'event' as const, date: x.date, time: x.time, title: x.title.slice(0, 200), from: x.from?.slice(0, 80) }));
  const pins = notes
    .filter((n) => n.pinned && !n.archived && !n.trashed)
    .sort((a, b) => b.editedAt - a.editedAt)
    .slice(0, 30)
    .map((n) => {
      const title = nameOf(n);
      const text = n.locked ? '' : n.text.trim();
      // 제목으로 쓴 첫 줄은 되풀이하지 않는다
      return { id: n.id, title, body: (text.startsWith(title) ? text.slice(title.length) : text).replace(/\s*\n\s*/g, '\n').trim().slice(0, 200) };
    });
  return { items: items.slice(0, 1500), pins };
}

export const nativeAlerts = (notes: Note[]): NativeAlert[] =>
  notes.filter((n) => n.alert && n.pinned && !n.archived && !n.trashed).map((n) => ({ id: n.id, key: n.alert!.key, seen: n.alert!.seen }));

/** 앱이 닫힌 동안 배움의 근거로 쓸 내역. 오래된 것은 넘기지 않는다. */
export const nativeLearned = (notes: Note[]): Known[] =>
  notes.filter(isLedger).filter((n) => n.ledger.item !== undefined || n.ledger.read).map(knownOf).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 2000);

const INDEX_MAX = 20_000;
const memo = new WeakMap<Note, IndexItem>();
/** SyncWorker.java의 toIndex와 같은 모양. 잠겨진 메모와 Deleted는 넣지 않는다. */
export function indexItems(notes: Note[]): IndexItem[] {
  return notes
    .filter((n) => !n.trashed && !n.locked)
    .map((n) => {
      const had = memo.get(n);
      if (had) return had;
      const body = [n.text, n.ledger?.item, n.ledger?.read, allKeywords(n).join(' '), derivedText(n)].filter(Boolean).join('\n').slice(0, INDEX_MAX);
      const item = { id: n.id, title: n.title, body, mark: hash(`${n.title}\n${body}`), edited: n.editedAt };
      memo.set(n, item);
      return item;
    })
    .filter((x) => x.title || x.body);
}

export const nativeAuth = (a: Auth | null, safe: Safe | null, plain = false) =>
  isResident ? Promise.resolve() : a ? Native.setAuth({ appKey: a.appKey, refreshToken: a.refreshToken, ...(safe && { safeRoot: safe.root, safeKey: safe.raw }), ...(plain && { plain }) }) : Native.clearAuth();
