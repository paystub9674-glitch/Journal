import type { JSONContent } from '@tiptap/core';
import type { Stamp } from './room/stamp';

export type Repeat = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Reminder {
  /** 처음 정한 시각. 반복 계산의 기준이 된다. */
  start: number;
  /** 다음에 울릴 시각 */
  at: number;
  repeat: Repeat;
  /** 매일, 매주, 매월, 매년만으로 나타낼 수 없는 것. 이 값을 모르는 옛 앱은 repeat만 보고 울린다. */
  rule?: Rule;
}

export interface Rule {
  /** 몇 번에 한 번. 2이고 repeat가 weekly면 2주마다 */
  every?: number;
  /** 매주 울릴 요일들. 1이 월요일, 7이 일요일 */
  days?: number[];
  /** 매월 몇 번째 요일. n이 -1이면 마지막 */
  nth?: { n: number; day: number };
  /** 매월 마지막 날 */
  last?: boolean;
  /** 토요일과 일요일에 걸리면 그 앞 금요일로 */
  early?: boolean;
  /** 이날(YYYY-MM-DD)까지만 */
  until?: string;
  /** 모두 이만큼만. start부터 센다. */
  count?: number;
  /** 한 번만 다른 날로 옮긴 것: 빼는 시각과 더하는 시각 */
  skip?: number[];
  extra?: number[];
}

export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  /** 잠겨진 메모의 첨부는 암호화된 채로 저장된다 */
  enc?: boolean;
  /** 이 첨부 위에 쓴 필기가 담긴 파일. 고칠 때마다 새 파일로 저장하고 이 값을 바꾼다. */
  ink?: string;
}

/** 파일 없이 필기만 있는 종이 */
export const PAPER = 'application/x-journal-paper';

/** 필기에서 읽은 한 줄 */
export interface InkLine {
  /** 이 줄을 이루는 획들의 해시. 획이 그대로면 다시 읽지 않는다. 글자로 바꾼 것은 '='로 시작한다. */
  k: string;
  t: string;
  /** 인식기가 내놓은 후보들. 첫 번째가 인식기의 답이다. */
  r?: string[];
  /** 사용자가 고친 줄. 다시 읽어도 바꾸지 않는다. */
  fixed?: true;
}

/** 첨부 하나에서 읽어 둘 글의 길이 */
export const TEXT_LIMIT = 60_000;
/** 읽은 줄들을 이어 붙인 글 */
export const lineText = (lines: readonly InkLine[]) => lines.map((l) => l.t).filter(Boolean).join('\n').slice(0, TEXT_LIMIT);

/** 첨부에서 뽑아낸 것. 언제든 다시 만들 수 있으므로 두 기기의 값이 달라도 사본을 만들지 않는다. */
export interface Derived {
  /** 첫 쪽 미리보기(data URL) */
  thumb?: string;
  /** 필기가 없는 사진의 작은 그림. 원본을 받기 전에 보인다. 빈 글자는 '만들어 봤지만 없음'이다 */
  small?: string;
  /** 원본 사진의 너비와 높이(px) */
  px?: [number, number];
  /** thumb에 함께 그린 필기 파일. 필기가 없으면 빈 글자 */
  thumbOf?: string;
  pages?: number;
  /** 파일에 들어 있거나 사진에서 읽은 글자. 빈 글자도 '읽어 봤지만 없음'을 뜻한다. */
  text?: string;
  /** 글자 정보가 없는 스캔본이라 휴대폰의 글자 인식을 기다리는 중 */
  scan?: boolean;
  /** 필기를 읽은 글자 */
  inkText?: string;
  /** inkText를 읽어낸 필기 파일. Attachment.ink와 다르면 다시 읽어야 한다. */
  inkOf?: string;
  /** inkText를 줄마다 나눈 것 */
  inkLines?: InkLine[];
  /** 덜 받은 항목. thin.ts에서 다룬다 */
  later?: Later;
  at: number;
}

/** 이 메모를 업무 기록으로 내보낸 상태 */
export interface RecordLink {
  /** 기록 파일 이름(확장자 제외) */
  file: string;
  /** 내보낸 내용의 해시 */
  hash: string;
  at: number;
  /** '날짜 기록번호'. 맨 앞이 가장 최근 기록이다. */
  ids: string[];
}

/** 7.2까지 메모에 붙일 수 있던 할 일 날짜. 이제는 쓰지 않고, 남아 있으면 bells.ts가 리마인더로 바꾼다. */
export interface OldTodo {
  id: string;
  /** YYYY-MM-DD. 시간대가 달라도 같은 날로 보이도록 글자로 둔다. */
  date: string;
  /** HH:MM */
  time?: string;
  /** 비어 있으면 메모 제목을 보여 준다 */
  text: string;
  done: boolean;
}

/** 본문에 적힌 주소에서 가져온 것 */
export interface WebPage {
  title?: string;
  desc?: string;
  site?: string;
  /** 대표 그림(data URL) */
  thumb?: string;
  /** 통째로 저장한 페이지(MHTML) */
  file?: { id: string; size: number; at: number; enc?: boolean };
  /** 저장한 페이지의 글. 찾을 때 쓴다. */
  text?: string;
  /** true: 통째로 저장해 달라고 했다. 이 기기가 못 하면 다른 기기가 한다. false: 저장한 것을 지웠으니 저절로 하지 않는다 */
  want?: boolean;
  /** 실패한 까닭과 횟수 */
  error?: string;
  tries?: number;
  /** 사이트가 막았다. 몇 시간 뒤와 다음 날에 다시 해 본다. */
  refused?: boolean;
  /** 썸네일을 지웠다. 본문에 주소가 있어도 보이지 않고 다시 가져오지 않는다. */
  hide?: boolean;
  later?: Later;
  at: number;
}
/** 아직 받지 않은 것. text: 읽은 글자와 그림, thumb: 미리보기 그림과 필기의 줄. 드롭박스에 있는 메모에는 없다. */
export type Later = 'text' | 'thumb';

export interface Sealed {
  iv: string;
  ct: string;
}

/** 내가 만든 프로그램이 보낸 알림을 모은 메모 */
export interface AlertInfo {
  /** 같은 곳에서 온 같은 제목이면 같다 */
  key: string;
  source: string;
  /** 마지막 알림이 온 때와 그 내용의 앞부분 */
  at: number;
  brief: string;
  count: number;
  /** 이미 적은 알림. 같은 알림을 두 번 적지 않는다. */
  seen: string[];
}

/** 가계부 한 줄 */
export interface Ledger {
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM */
  time?: string;
  /** out: 쓴 돈, in: 들어온 돈, cancel: 결제 취소 */
  kind: 'out' | 'in' | 'cancel';
  /** 언제나 0보다 크다. cur가 없으면 원 */
  amount: number;
  /** 외화로 결제했을 때 USD처럼 적는다. 합계에는 넣지 않는다. */
  cur?: string;
  /** 거래처. 들어온 돈이면 보낸 사람 */
  shop: string;
  /** 알림에 적혀 있던 거래처 이름. 사용자가 고쳤을 때만 있고, 다음부터 이 이름을 고친 이름으로 바꾼다. */
  read?: string;
  /** 산 물품. 없으면 전에 적은 것에서 짐작하고, 빈 글이면 비워 두기로 한 것이다. */
  item?: string;
  /** 직접 고른 분류. 없으면 가게 이름으로 짐작한다. */
  category?: string;
  /** 카드나 통장 이름 */
  method?: string;
  /** 카드 결제가 아니라 계좌에서 오간 돈 */
  transfer?: boolean;
}

/** AI에게 시켜서 생긴 일. 이미 한 일이면 undo가, 사용자의 확인을 기다리는 일이면 want가 있다. */
export interface Asked {
  id: string;
  at: number;
  /** 무엇을 했거나 하려는지 한 줄로 적은 것 */
  what: string;
  why?: string;
  /** 바꾸려는 내용. body는 마크다운이고, append면 지금 본문 뒤에 붙인다. */
  want?: {
    title?: string; body?: string; append?: boolean; trash?: boolean; archive?: boolean;
    /** 붙이고 뗄 태그의 이름 */
    tags?: { add: string[]; drop: string[] };
    /** 옮길 폴더의 경로 */
    folder?: string;
    /** at이 null이면 끈다 */
    bell?: { at: number | null; repeat: Repeat; rule?: Rule };
    /** 가계부에 적을 것. 이 메모는 확인받으려고 만든 것이라 답하면 없앤다 */
    ledger?: { ledger: Ledger; memo: string };
  };
  /** 되돌릴 때 다시 넣을 값 */
  undo?: Partial<Note>;
}

/** 메모에 이어 둔 캘린더 일정 */
export interface EventLink {
  feed: string;
  uid: string;
  /** 되풀이되는 일정이면 이은 것이 원래 있던 때 */
  begin?: number;
  /** 이을 때의 날과 시각, 이름. 캘린더에서 찾지 못하면 이것을 보여 준다. */
  date: string;
  time?: string;
  title?: string;
}

export interface Note {
  id: string;
  title: string;
  content: JSONContent | null;
  /** 검색과 미리보기에 쓰는 본문 텍스트 */
  text: string;
  color: ColorId;
  pinned: boolean;
  archived: boolean;
  archivedAt: number | null;
  trashed: boolean;
  trashedAt: number | null;
  folderId: string | null;
  tags: string[];
  reminder: Reminder | null;
  snoozeAt: number | null;
  /** 알림이 울렸고 아직 확인하지 않은 시각 */
  firedAt: number | null;
  locked: boolean;
  enc: Sealed | null;
  attachments: Attachment[];
  derived?: Record<string, Derived>;
  /** 알림이 울려 Inbox로 나온 메모가 원래 있던 곳. 보관을 누르면 그리로 돌아간다. */
  surfaced?: 'folder' | 'archive' | null;
  /** 마지막으로 폴더에 넣거나 되돌려 놓은 시각 */
  filedAt?: number | null;
  /** 찾기 쉽게 직접 적은 말 */
  keywords?: string[];
  /** 정리할 때 Claude가 붙인 말 */
  autoKeywords?: string[];
  /** 지운 자동 키워드. 다음 정리 때 다시 붙이지 않는다. */
  hiddenKeywords?: string[];
  todos?: OldTodo[];
  /** 직접 정한 순서. 클수록 위에 온다. 없으면 만든 시각을 쓰므로 새 메모가 맨 위에 온다. */
  rank?: number;
  /** 이어 둔 메모 */
  related?: string[];
  /** 이어 둔 캘린더 일정 */
  events?: EventLink[];
  /** 주소별로 가져온 것 */
  web?: Record<string, WebPage>;
  /** 잠겨진 메모의 웹페이지 파일. 주소와 제목은 암호화된 본문 안에 있다. */
  lockedFiles?: string[];
  record?: RecordLink | null;
  /** 읽기 모드. 제목과 본문을 고칠 수 없다. */
  readOnly?: boolean;
  /** Favourite */
  fav?: boolean;
  /** AI에게 보이지 않는다. 드롭박스의 AI용 사본과 업무 기록에 넣지 않는다 */
  unseen?: boolean;
  /** 이 메모의 주소에서 썸네일을 만들거나 페이지를 저절로 저장하지 않는다. 있던 것은 그대로 둔다 */
  noWeb?: boolean;
  alert?: AlertInfo;
  /** 일기를 쓴 날(YYYY-MM-DD). 하루에 하나이고 id도 날짜로 정한다. */
  diary?: string;
  ledger?: Ledger;
  asked?: Asked[];
  /** AI나 메일에서 온 메모. by는 AI가 스스로 적은 이름이다 */
  came?: { from: 'ai' | 'mail'; by: string };
  /** 다른 앱의 알림을 적은 메모 */
  heard?: { app: string; at: number };
  /** 1차 로그인한 화면에 건넨 메모에 붙는 표. 원래 메모에는 없다 */
  room?: Stamp;
  /** 겹친 수정본이면 원래 메모의 id. 견주어 보고 둘 다 남기기로 했으면 빈 글자다(forks.ts) */
  copyOf?: string;
  /** 1차 로그인한 화면에서 만든 메모면 그 방(room/info.ts) */
  born?: string;
  createdAt: number;
  editedAt: number;
  updatedAt: number;
}

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  /** 직접 정한 순서. 작을수록 위에 온다. 없으면 정한 것들 뒤에 이름순으로 놓인다. */
  rank?: number;
  updatedAt: number;
  deleted?: boolean;
}

export interface Tag {
  id: string;
  name: string;
  updatedAt: number;
  deleted?: boolean;
}

export interface Vault {
  salt: string;
  iter: number;
  iv: string;
  wrapped: string;
  updatedAt: number;
}

/** 구독하는 달력. 주소를 아는 사람은 일정을 볼 수 있으므로 드롭박스 밖으로 내보내지 않는다. */
export interface Feed {
  id: string;
  name: string;
  url: string;
  /** 정해 둔 색 이름. 휴대폰 캘린더는 #rrggbb */
  color: string;
  updatedAt: number;
  deleted?: boolean;
  /** 휴대폰에 동기화된 캘린더면 그 정보. 이때 url은 비어 있다. */
  phone?: {
    /** 같은 계정의 같은 캘린더를 비공개 주소로도 구독했는지 견줄 때 쓴다 */
    owner: string;
    /** 일정을 고칠 수 있는지 */
    edit: boolean;
    /** 이 캘린더를 동기화하는 계정. 휴대폰에만 있는 캘린더면 빈 글 */
    account?: string;
  };
}

/** 함께 켜고 끄는 캘린더의 묶음 */
export interface Preset {
  id: string;
  name: string;
  /** 달력의 id나 phonecal.ts의 BELLS, OWN */
  has: string[];
  rank: number;
  updatedAt: number;
  deleted?: boolean;
}

/** 업무위키를 정리하는 주기 */
export interface Tidy {
  mode: 'daily' | 'weekly';
  /** 매주일 때 요일. 0이 일요일 */
  days: number[];
  /** HH:MM */
  time: string;
  /** 정한 시각에 정리를 시작할 휴대폰이나 태블릿이 있는지 */
  phone: boolean;
  updatedAt: number;
}

export type SortKey = 'edited' | 'created' | 'title' | 'manual';
const SORTS: ReadonlySet<string> = new Set<SortKey>(['edited', 'created', 'title', 'manual']);
/** 한 자리의 메모를 늘어놓는 차례. id는 'inbox', 'folder:<폴더 id>'처럼 적고, '*'는 따로 고르지 않은 자리에 쓴다. */
export interface Sorting { id: string; by: SortKey; updatedAt: number }

/** Deleted에 둔 메모를 완전히 지우기까지. 0이면 지우지 않는다. 모든 기기가 나눈다 */
export interface Keep { days: number; updatedAt: number }
/** 1차 로그인한 화면에 보여도 되는 폴더. 그 안의 폴더까지 연다 */
export interface Allowed { id: string; on: boolean; updatedAt: number }

/** 구글 스크립트가 메일을 놓는 앱 폴더. 드롭박스의 언어에 따라 /Apps가 /앱이기도 하다 */
export interface MailBox {
  root: string;
  /** 그 폴더에 둔 표지 파일의 고유 번호(id:…). 폴더를 옮겨도 바뀌지 않는다 */
  file: string;
  updatedAt: number;
  /** 그만 받기로 했다 */
  off?: boolean;
}

export interface Meta {
  folders: Folder[];
  tags: Tag[];
  vault: Vault | null;
  /** 받아들였거나 넘긴 제안 */
  answered: { id: string; updatedAt: number }[];
  feeds: Feed[];
  presets?: Preset[];
  /** 캘린더를 감춘 계정. 휴대폰이 읽지도 올리지도 않는다. id는 phonecal.ts의 accountOf */
  accounts?: { id: string; off?: boolean; updatedAt: number }[];
  /** 자리마다 고른 정렬. 모든 기기가 나눈다. */
  sorts?: Sorting[];
  keep?: Keep;
  allow?: Allowed[];
  /** 메일의 PDF를 놓는 드롭박스 폴더(mail.ts) */
  mail?: MailBox;
  /** 어느 기기에서든 마지막으로 백업한 때 */
  backup?: number;
  tidy: Tidy | null;
}

const DAY = 86_400_000;
/** 어느 기기에서든 마지막으로 백업한 때. 없으면 0. 시계가 앞서간 기기가 적은 때는 믿지 않는다 */
export const lastBackup = (m: Pick<Meta, 'backup'>, now = Date.now()): number => (m.backup && m.backup < now + DAY ? m.backup : 0);
/** 백업하지 않은 지 한 달이 넘었으면 지난 날 수. 한 번도 하지 않았으면 가장 오래된 메모부터 센다 */
export function backupLate(m: Pick<Meta, 'backup'>, notes: readonly Pick<Note, 'createdAt' | 'trashed'>[], now = Date.now()): { days: number; never: boolean } | null {
  const last = lastBackup(m, now);
  const from = last || notes.reduce((a, n) => (n.trashed ? a : Math.min(a, n.createdAt)), now);
  return now - from > 30 * DAY ? { days: Math.floor((now - from) / DAY), never: !last } : null;
}

export const sortOf = (m: Meta, place: string): SortKey => {
  const by = (m.sorts?.find((x) => x.id === place) ?? m.sorts?.find((x) => x.id === '*'))?.by;
  // 더 새로운 앱이 만든 정렬일 수 있다
  return by && SORTS.has(by) ? by : 'created';
};

/** 1차 로그인한 화면에 보여 줄 폴더. 지운 폴더는 뺀다 */
export const allowed = (m: Pick<Meta, 'allow' | 'folders'>) => (m.allow ?? []).filter((a) => a.on && (isRoot(a.id) || m.folders.some((f) => f.id === a.id && !f.deleted))).map((a) => a.id);

/* 왼쪽 메뉴의 두 묶음. 폴더처럼 쓰지만 이름을 바꾸거나 옮기거나 지울 수 없어 드롭박스에는 적지 않는다. */
export const TODO = 'todo';
export const NOTES = 'notes';
const ROOTS: Folder[] = [{ id: TODO, name: 'To do', parentId: null, updatedAt: 0 }, { id: NOTES, name: 'Notes', parentId: null, updatedAt: 0 }];
export const isRoot = (id: string | null) => id === TODO || id === NOTES;

/** 화면에서 쓰는 폴더 목록. 모든 폴더가 두 묶음 가운데 하나에 달린다. 부모가 없거나 서로 물려 있는 폴더는 Notes에 둔다. */
export function folderTree(folders: Folder[]): Folder[] {
  const live = folders.filter((f) => !f.deleted && !isRoot(f.id));
  const up = new Map(live.map((f) => [f.id, f.parentId]));
  for (const [id, p] of up) if (!p || (!up.has(p) && !isRoot(p))) up.set(id, NOTES);
  for (const { id } of [...live].sort((a, b) => a.id.localeCompare(b.id))) {
    const seen = new Set<string>();
    let p = up.get(id)!;
    while (!isRoot(p) && p !== id && !seen.has(p)) {
      seen.add(p);
      p = up.get(p)!;
    }
    if (p === id) up.set(id, NOTES);
  }
  return [...ROOTS, ...live.map((f) => (up.get(f.id) === f.parentId ? f : { ...f, parentId: up.get(f.id)! }))];
}

/** 이 폴더들과 그 안의 폴더 */
export function insideOf(all: Folder[], ids: string[]): Set<string> {
  const tree = folderTree(all);
  const out = new Set(ids.filter((id) => tree.some((f) => f.id === id)));
  for (let n = -1; n !== out.size; ) {
    n = out.size;
    for (const f of tree) if (f.parentId && out.has(f.parentId)) out.add(f.id);
  }
  return out;
}

/** 같은 자리에 있는 폴더의 차례 */
export const folderOrder = (a: Folder, b: Folder) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.name.localeCompare(b.name, 'ko', { numeric: true });

/** 'To do/2층 공사'처럼 적은 자리 */
export function folderPath(folders: Folder[], id: string | null): string {
  const out: string[] = [];
  for (let f = folders.find((x) => x.id === id && !x.deleted); f && out.length < 20; f = folders.find((x) => x.id === f!.parentId && !x.deleted)) out.unshift(f.name);
  return out.join('/');
}
/** 기록과 제안에서는 'Notes/'를 떼고 적는다 */
export const barePath = (path: string) => path.replace(/^Notes(?:\/|$)/, '');

export const COLORS = [
  { id: 'default', name: '기본' },
  { id: 'red', name: '빨강' },
  { id: 'orange', name: '주황' },
  { id: 'yellow', name: '노랑' },
  { id: 'green', name: '초록' },
  { id: 'teal', name: '청록' },
  { id: 'blue', name: '파랑' },
  { id: 'cerulean', name: '남색' },
  { id: 'purple', name: '보라' },
  { id: 'pink', name: '분홍' },
  { id: 'brown', name: '갈색' },
  { id: 'gray', name: '회색' }
] as const;
export type ColorId = (typeof COLORS)[number]['id'];

export const uid = () => crypto.randomUUID();

export function newNote(init: Partial<Note> = {}): Note {
  const now = Date.now();
  return {
    id: uid(),
    title: '',
    content: null,
    text: '',
    color: 'default',
    pinned: false,
    archived: false,
    archivedAt: null,
    trashed: false,
    trashedAt: null,
    folderId: null,
    tags: [],
    reminder: null,
    snoozeAt: null,
    firedAt: null,
    locked: false,
    enc: null,
    attachments: [],
    createdAt: now,
    editedAt: now,
    updatedAt: now,
    ...init
  };
}

export const emptyMeta = (): Meta => ({ folders: [], tags: [], vault: null, answered: [], feeds: [], tidy: null });

/** 일기의 제목. 직접 바꾸지 않았으면 이 제목만 있는 일기는 빈 메모로 본다. */
export function diaryTitle(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return `${y}년 ${m}월 ${d}일 (${'일월화수목금토'[new Date(y, m - 1, d).getDay()]})`;
}

export function isBlank(n: Note): boolean {
  return !n.locked && !n.ledger && (!n.title.trim() || (!!n.diary && n.title === diaryTitle(n.diary))) && !n.text.trim() && n.attachments.length === 0 && !hasStructure(n.content);
}

function hasStructure(doc: JSONContent | null): boolean {
  if (!doc) return false;
  if (doc.type === 'table' || doc.type === 'photo' || doc.type === 'fileChip' || doc.type === 'sheet' || doc.type === 'horizontalRule') return true;
  return (doc.content ?? []).some(hasStructure);
}

/** 문서에서 검색용 텍스트를 뽑는다 */
/** @param rows 표의 행마다 줄을 바꾼다. 줄 수를 셀 때만 쓴다 */
export function docText(doc: JSONContent | null, rows = false): string {
  if (!doc) return '';
  const out: string[] = [];
  const walk = (n: JSONContent) => {
    if (n.type === 'text') out.push(n.text ?? '');
    else if (n.type === 'hardBreak') out.push('\n');
    else if (n.type === 'fileChip' || n.type === 'sheet') out.push(`${n.attrs?.name ?? ''}\n`);
    else {
      (n.content ?? []).forEach(walk);
      if (n.type === 'tableCell' || n.type === 'tableHeader') out.push('\t');
      else if (rows && n.type === 'tableRow') out.push('\n');
      else if (n.type === 'paragraph' || n.type === 'heading' || n.type === 'codeBlock') out.push('\n');
    }
  };
  walk(doc);
  return out.join('').replace(/\n\t/g, '\t').replace(/\n{3,}/g, '\n\n').trim();
}

/** 문서가 실제로 쓰고 있는 첨부 id */
export function docAttachmentIds(doc: JSONContent | null): Set<string> {
  const ids = new Set<string>();
  const walk = (n: JSONContent) => {
    if (n.attrs?.attId) ids.add(n.attrs.attId);
    if (n.attrs?.strokesId) ids.add(n.attrs.strokesId);
    (n.content ?? []).forEach(walk);
  };
  if (doc) walk(doc);
  return ids;
}

/** 이 첨부가 드롭박스에 두는 파일 */
export const fileIdsOf = (a: Attachment): string[] => [...(a.mime === PAPER ? [] : [a.id]), ...(a.ink ? [a.ink] : [])];

/** 이 메모가 드롭박스에 두는 파일 모두 */
export const noteFiles = (n: Note): string[] => [
  ...n.attachments.flatMap(fileIdsOf),
  ...webFiles(n.web),
  ...(n.lockedFiles ?? [])
];
export const webFiles = (web: Note['web']): string[] => Object.values(web ?? {}).flatMap((w) => (w.file ? [w.file.id] : []));

/** 첨부와 저장한 웹페이지에서 읽어낸 글자를 모두 합친 것. 검색에 쓴다. */
export const derivedText = (n: Note): string =>
  n.locked
    ? ''
    : [
        ...n.attachments.flatMap((a) => [n.derived?.[a.id]?.text, n.derived?.[a.id]?.inkText]),
        ...Object.entries(n.web ?? {}).flatMap(([url, w]) => [url, w.title, w.desc, w.site, w.text])
      ].filter(Boolean).join('\n');

export const allKeywords = (n: Note): string[] => [...new Set([...(n.keywords ?? []), ...(n.autoKeywords ?? [])])];

export const inDiary = (n: Note) => !!n.diary || !!n.ledger;

/**
 * 메모가 놓인 곳. Inbox에는 아직 폴더에 넣지 않은 메모와, 고정한 메모, 알림이 울려 나온 메모가 있다.
 * 폴더에 넣은 메모는 모두 보관한 것이다. 5.3까지는 archived를 켜지 않고 폴더에 넣었으므로 그런 메모도 같게 본다.
 * 다른 기기에서 지운 폴더에 들어 있던 메모는 Archive에서 보인다.
 * 일기와 가계부는 폴더나 보관 대신 Diary에 있고, 고정했거나 알림이 울렸을 때만 Inbox에 함께 나온다.
 */
export const placeOf = (n: Note, folders: Set<string>): 'inbox' | 'folder' | 'archive' | 'trash' | 'diary' =>
  n.trashed ? 'trash' : inDiary(n) ? (n.pinned || n.firedAt ? 'inbox' : 'diary') : n.folderId && folders.has(n.folderId) && (n.archived || (!n.surfaced && !n.pinned)) ? 'folder' : n.archived ? 'archive' : 'inbox';
/**
 * 1차 로그인한 화면에서 볼 수 있는 자리에 있는지. 허가한 폴더에 있거나, 폴더에 넣지 않고 Inbox에 둔 것이다.
 * 고정했거나 알림이 울려 Inbox에 나온 메모도 폴더는 그대로이므로 그 폴더로 가린다.
 * @param inside 허가한 폴더와 그 안의 폴더 @param live 있는 폴더 전부
 */
export const inReach = (n: Note, inside: ReadonlySet<string>, live: ReadonlySet<string>) =>
  !n.trashed && !n.locked && !inDiary(n) && (n.folderId && live.has(n.folderId) ? inside.has(n.folderId) : !n.archived);
/** 보관한 때. 폴더에 넣은 것도 보관이다. */
export const awayAt = (n: Note) => n.archivedAt ?? n.filedAt ?? n.editedAt;

/** Deleted에 두는 기간으로 고를 수 있는 것. 날 수로 적고 0은 지우지 않는 것이다 */
export const KEEPS: [number, string][] = [[30, '30일'], [90, '90일'], [180, '6개월'], [365, '1년'], [730, '2년'], [0, '지우지 않음']];
/** Deleted에 두는 날 수. 정하지 않았으면 1년 */
export const keepDays = (m: Meta) => m.keep?.days ?? 365;
/** '원래 메모는 Deleted에 1년 동안'처럼 쓸 말 */
export const keepFor = (m: Meta) => (keepDays(m) ? `${keepText(keepDays(m))} 동안 ` : '');
export const keepText = (days: number) => KEEPS.find(([d]) => d === days)?.[1] ?? `${days}일`;
/** Deleted에서 완전히 지워질 때까지 남은 날. 지우지 않으면 null */
export const trashLeft = (n: Note, days: number, now = Date.now()) => (days ? Math.max(0, Math.ceil(((n.trashedAt ?? n.updatedAt) + days * 86_400_000 - now) / 86_400_000)) : null);
export const trashExpired = (n: Note, days: number, now = Date.now()) => n.trashed && days > 0 && (n.trashedAt ?? n.updatedAt) + days * 86_400_000 <= now;
