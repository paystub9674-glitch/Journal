import { isNative } from '../core/native';

/** 단축키로 하는 일 */
export type Cmd =
  | 'new' | 'newFolder' | 'find' | 'findAll' | 'replace' | 'findNext' | 'findPrev' | 'pin' | 'fav' | 'move' | 'archive' | 'trash' | 'save' | 'date' | 'time' | 'print'
  | 'inbox' | 'reminders' | 'recent' | 'calendar' | 'suggest' | 'diary' | 'ledger' | 'favourite' | 'archived' | 'drive' | 'deleted'
  | 'ask' | 'prev' | 'next' | 'up' | 'back' | 'all' | 'undo' | 'cut' | 'copy' | 'paste' | 'settings' | 'keys' | 'lock' | 'float' | 'pair' | 'side' | 'cards' | 'list' | 'split'
  | 'rename' | 'more' | 'remind' | 'tag' | 'shelf' | 'photo' | 'file' | 'sketch' | 'table' | 'full';

const CTRL: Record<string, Cmd> = {
  KeyN: 'new', KeyF: 'find', KeyH: 'replace', KeyP: 'print', KeyM: 'move', KeyE: 'archive', KeyD: 'trash', KeyS: 'save', KeyA: 'all', KeyZ: 'undo', KeyX: 'cut', KeyC: 'copy', KeyV: 'paste',
  Semicolon: 'date', Comma: 'settings', Slash: 'keys'
};
/** Ctrl+Shift+T와 N은 브라우저 탭에서는 브라우저가 써서 오지 않는다. 설치한 창과 앱에서만 온다 */
const CTRL_SHIFT: Record<string, Cmd> = { KeyF: 'findAll', Semicolon: 'time', KeyT: 'float', KeyN: 'newFolder', Digit1: 'cards', Digit2: 'list', Digit3: 'split' };
const ALT: Record<string, Cmd> = {
  KeyN: 'new', KeyQ: 'pin', KeyA: 'archive', KeyD: 'trash', KeyF: 'fav', KeyR: 'remind', KeyG: 'tag', KeyS: 'save', KeyV: 'shelf', KeyC: 'ask', KeyL: 'lock', KeyT: 'float', KeyW: 'pair', KeyB: 'side',
  Digit1: 'inbox', Digit2: 'reminders', Digit3: 'recent', Digit4: 'calendar', Digit5: 'suggest', Digit6: 'diary', Digit7: 'ledger', Digit8: 'favourite', Digit9: 'archived', Digit0: 'drive', Minus: 'deleted',
  ArrowUp: 'up', ArrowLeft: 'back', PageUp: 'prev', PageDown: 'next', Enter: 'more', NumpadEnter: 'more'
};
const ALT_SHIFT: Record<string, Cmd> = { KeyN: 'newFolder', KeyG: 'photo', KeyF: 'file', KeyK: 'sketch', KeyT: 'table' };
/** 혼자 누르는 글쇠. 전체 화면은 브라우저가 스스로 하므로 앱에서만 맡는다 */
const ALONE: Record<string, Cmd> = { F1: 'keys', F2: 'rename', F3: 'findNext', F5: 'save', ...(isNative ? { F11: 'full' as const } : {}) };
const SHIFT: Record<string, Cmd> = { F3: 'findPrev' };
const MARKS: Record<string, string> = { ';': 'Semicolon', ':': 'Semicolon', ',': 'Comma', '/': 'Slash', '-': 'Minus' };

/** 한글 자판에서도 같은 자리의 글쇠로 알아본다. 자리를 알려 주지 않는 자판이면 글자로 알아본다. */
const codeOf = (e: KeyboardEvent) =>
  e.code || MARKS[e.key] || (/^[a-z]$/i.test(e.key) ? `Key${e.key.toUpperCase()}` : /^\d$/.test(e.key) ? `Digit${e.key}` : e.key);

export function commandOf(e: KeyboardEvent): Cmd | null {
  if (e.metaKey || (e.ctrlKey && e.altKey)) return null;
  const map = e.altKey ? (e.shiftKey ? ALT_SHIFT : ALT) : e.ctrlKey ? (e.shiftKey ? CTRL_SHIFT : CTRL) : e.shiftKey ? SHIFT : ALONE;
  const code = codeOf(e);
  return Object.hasOwn(map, code) ? map[code] : null;
}
/** 글을 고치는 데에도 쓰는 글쇠. 글을 치는 중이거나 글자를 골라 두었으면 원래 하던 일을 한다 */
export const BOTH: ReadonlySet<Cmd> = new Set<Cmd>(['all', 'undo', 'cut', 'copy', 'paste']);

/** Ctrl과 함께 누른 + 와 −. Shift를 누르고 친 +와 숫자판의 것도 같다 */
export const plusMinus = (e: KeyboardEvent): 1 | -1 | 0 =>
  !e.ctrlKey || e.altKey || e.metaKey ? 0 : e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '+' ? 1 : (e.code === 'Minus' || e.code === 'NumpadSubtract') && !e.shiftKey ? -1 : 0;

/** 글을 치는 중인지. 이때 Ctrl+A와 Ctrl+Z는 글에 쓰인다. */
export const typing = () => {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'checkbox'));
};

/** 설정에서 소개하는 단축키 */
export const KEY_GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: '찾기',
    keys: [
      ['Ctrl + F', '열어 둔 메모에서 찾기. 목록에서 메모를 여러 개 골랐으면 고른 메모 안에서만 찾습니다'],
      ['Ctrl + Shift + F', '전체 메모에서 찾기'],
      ['Ctrl + H', '열어 둔 메모에서 찾아 바꾸기'],
      ['F3, Shift + F3', '다음 찾기, 이전 찾기. 찾기 창을 닫은 뒤에도 됩니다'],
      ['Enter, Shift + Enter', '메모에서 찾는 중에 다음, 이전으로 가기'],
      ['Alt + C', 'Claude에게 묻거나 시키기'],
      ['Ctrl + Enter', '전체 메모에서 찾던 말을 Claude에게 묻기']
    ]
  },
  {
    title: '메모',
    keys: [
      ['Alt + N, Ctrl + N', '새 메모. 브라우저 탭에서는 Ctrl + N이 새 창을 엽니다'],
      ['Alt + Q', '고정하거나 풀기'],
      ['Alt + F', 'Favourite로 정하거나 풀기'],
      ['Alt + R', '리마인더 걸기'],
      ['Alt + G', '태그 붙이기'],
      ['Ctrl + M', '폴더로 옮기기'],
      ['Ctrl + X, Ctrl + V', '고른 메모를 다른 폴더로 옮기기. 붙여 넣기 전까지 메모는 제자리에 있습니다'],
      ['Ctrl + C, Ctrl + V', '고른 메모를 복사하기. 같은 폴더에 넣으면 ‘…의 복사본’이 됩니다'],
      ['Alt + A, Ctrl + E', '보관하거나 Archive에서 꺼내기'],
      ['Alt + D, Ctrl + D', 'Deleted로 옮기기'],
      ['Delete', '목록에서 고르거나 커서를 둔 메모, 폴더, Drive 파일 지우기'],
      ['F2', '이름 바꾸기. 메모의 제목, 폴더, Drive 파일'],
      ['Alt + Enter', '더보기 메뉴'],
      ['Shift + F10, 메뉴 키', '우클릭 메뉴'],
      ['Ctrl + P', 'PDF로 내보내기'],
      ['Ctrl + S, Alt + S, F5', '바로 동기화. 저장은 글자를 칠 때마다 저절로 됩니다'],
      ['Alt + V', '임시 클립보드 열고 닫기']
    ]
  },
  {
    title: '화면 옮기기',
    keys: [
      ['Alt + 1 ~ 7', 'Inbox, Reminders, Recent, Calendar, Proposal, 일기, 가계부'],
      ['Alt + 8, 9, 0, −', 'Favourite, Archive, Drive, Deleted'],
      ['J, K', '목록의 다음 메모, 이전 메모. 글을 치는 중이 아닐 때 씁니다'],
      ['Alt + PgUp, Alt + PgDn', '글을 치는 중에도 목록의 이전 메모, 다음 메모'],
      ['Alt + ↑', '위 폴더로 가기'],
      ['Alt + ←, Backspace', '한 단계 뒤로. 폴더에서는 위 폴더로 갑니다. Backspace는 글을 치는 중이 아닐 때 씁니다'],
      ['Esc', '맨 위에 떠 있는 창이나 메모 닫기'],
      ['Ctrl + Shift + 1, 2, 3', '카드형, 목록형, 계층형'],
      ['Alt + W', '두 메모 같이 보기, 그만 보기'],
      ['Alt + T', '계층형에서 메모를 옆 칸에 열지, 가운데 창에 열지 바꾸기. 설치한 앱에서는 Ctrl + Shift + T도 됩니다'],
      ['Alt + B', '왼쪽 메뉴 접고 펴기'],
      ['Alt + Shift + N', '새 폴더. 설치한 앱에서는 Ctrl + Shift + N도 됩니다'],
      ['F11', '전체 화면'],
      ['Alt + L', '브라우저 잠금을 켰을 때 바로 잠그기'],
      ['Ctrl + ,', 'Setting 열고 닫기'],
      ['F1, Ctrl + /', '이 단축키 목록 열고 닫기']
    ]
  },
  {
    title: '캘린더',
    keys: [
      ['화살표, Enter', '월간 보기에서 날짜 옮기기, 그날의 목록 열기'],
      ['J, ← / L, →', '그날의 목록에서 전날, 다음 날로 옮기기'],
      ['↑, ↓, Enter', '그날의 목록에서 일정 고르기, 열기'],
      ['C, Alt + N, Ctrl + N', '새 일정 쓰기. Alt + C와 Ctrl + C도 됩니다'],
      ['E', '고르거나 연 일정 고치기'],
      ['Delete, Alt + D', '고르거나 연 일정 지우기'],
      ['Ctrl + S', '일정을 쓰는 중에 저장하고 닫기']
    ]
  },
  {
    title: '목록에서 고르기',
    keys: [
      ['Ctrl + 클릭', '메모를 하나씩 더 고르거나 빼기'],
      ['Shift + 클릭', '마지막에 고른 메모부터 누른 메모까지 고르기'],
      ['길게 누르기', '메모나 폴더 고르기. 폴더도 Ctrl과 Shift를 누르고 고를 수 있습니다'],
      ['빈 곳에서 끌기', '네모 안의 메모를 한꺼번에 고르기. Ctrl이나 Shift를 누르고 끌면 메모 위에서도 됩니다'],
      ['Ctrl + A', '목록의 메모 모두 고르기'],
      ['Ctrl + Z', '방금 한 삭제, 보관, 옮기기를 되돌리기']
    ]
  },
  {
    title: '글 쓰기',
    keys: [
      ['Ctrl + B, I, U', '굵게, 기울임, 밑줄'],
      ['Alt + Shift + 5', '취소선'],
      ['Ctrl + Shift + H', '형광펜'],
      ['Ctrl + Alt + 2', '제목 크기. 1은 더 크게, 3은 더 작게'],
      ['Ctrl + Shift + 7, 8, 9', '번호 목록, 글머리 목록, 체크리스트. 글머리 목록은 Ctrl + Shift + L도 됩니다'],
      ['Ctrl + Shift + B', '인용'],
      ['Tab, Shift + Tab', '목록 한 단계 들이기, 내기'],
      ['Alt + Shift + G, F, K', '사진, 파일, 스케치 넣기'],
      ['Ctrl + ;', '오늘 날짜 넣기'],
      ['Ctrl + Shift + ;', '지금 시각 넣기'],
      ['Ctrl + Z, Ctrl + Y', '실행 취소, 다시 실행'],
      ['Ctrl + Shift + V', '서식 없이 글자만 붙여넣기']
    ]
  },
  {
    title: '표',
    keys: [
      ['Alt + Shift + T', '표 넣기. 표 안에서는 표에 할 일'],
      ['Alt + Shift + ↑, ↓', '행을 위로, 아래로 옮기기'],
      ['Ctrl + +', '행이나 열을 몇 개 더할지 묻기'],
      ['Ctrl + −', '행이나 열을 몇 개 지울지 묻기']
    ]
  },
  {
    title: '스케치, PDF, 도면',
    keys: [
      ['Ctrl + +, Ctrl + −', '확대, 축소'],
      ['Ctrl + 0', '화면에 맞추기'],
      ['P, H, E, S', '필기에서 펜, 형광펜, 지우개, 올가미'],
      ['Enter', '잰 것을 치수로 남기기'],
      ['Backspace', '마지막에 찍은 점 지우기'],
      ['Esc', '재거나 그리던 것 그만두기']
    ]
  },
  {
    title: '제도 (글자를 치고 Space나 Enter)',
    keys: [
      ['L, C, DLI', '선, 원, 치수'],
      ['I', '블록 넣기'],
      ['TR, EX, F', '자르기, 늘리기, 모깎기'],
      ['E, M, CO', '지우기, 옮기기, 복사. 고른 것이 없으면 먼저 고릅니다'],
      ['RO, MI', '90°씩 돌리기, 뒤집기'],
      ['DI, AA', '거리 재기, 면적 재기'],
      ['P', '화면 옮기기'],
      ['ZE', '화면에 맞추기'],
      ['F3', 'OSNAP 켜고 끄기']
    ]
  }
];
