/** 단축키로 하는 일 */
export type Cmd =
  | 'new' | 'find' | 'findAll' | 'pin' | 'fav' | 'read' | 'move' | 'archive' | 'trash' | 'save' | 'date' | 'time'
  | 'inbox' | 'reminders' | 'recent' | 'calendar' | 'suggest' | 'diary' | 'ledger' | 'ask' | 'prev' | 'next' | 'all' | 'undo' | 'settings' | 'keys' | 'lock' | 'float';

const CTRL: Record<string, Cmd> = {
  KeyN: 'new', KeyF: 'find', KeyP: 'pin', KeyM: 'move', KeyE: 'archive', KeyD: 'trash', KeyS: 'save', KeyA: 'all', KeyZ: 'undo', Semicolon: 'date', Comma: 'settings', Slash: 'keys'
};
/** Ctrl+Shift+T는 브라우저 탭에서는 닫은 탭을 다시 여는 데 쓰여 오지 않는다. 설치한 창과 앱에서만 온다 */
const CTRL_SHIFT: Record<string, Cmd> = { KeyF: 'findAll', Semicolon: 'time', KeyT: 'float' };
const ALT: Record<string, Cmd> = {
  KeyN: 'new', KeyR: 'read', KeyS: 'fav', Digit1: 'inbox', Digit2: 'reminders', Digit3: 'recent', Digit4: 'calendar', Digit5: 'suggest', Digit6: 'diary', Digit7: 'ledger', KeyC: 'ask', KeyL: 'lock', KeyT: 'float', ArrowUp: 'prev', ArrowDown: 'next'
};
const MARKS: Record<string, string> = { ';': 'Semicolon', ':': 'Semicolon', ',': 'Comma', '/': 'Slash' };

/** 한글 자판에서도 같은 자리의 글쇠로 알아본다. 자리를 알려 주지 않는 자판이면 글자로 알아본다. */
const codeOf = (e: KeyboardEvent) =>
  e.code || MARKS[e.key] || (/^[a-z]$/i.test(e.key) ? `Key${e.key.toUpperCase()}` : /^\d$/.test(e.key) ? `Digit${e.key}` : e.key);

export function commandOf(e: KeyboardEvent): Cmd | null {
  if (e.metaKey || e.ctrlKey === e.altKey) return null;
  const map = e.altKey ? (e.shiftKey ? {} : ALT) : e.shiftKey ? CTRL_SHIFT : CTRL;
  const code = codeOf(e);
  return Object.hasOwn(map, code) ? map[code] : null;
}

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
      ['Enter, Shift + Enter', '메모에서 찾는 중에 다음, 이전으로 가기'],
      ['Alt + C', 'Claude에게 묻거나 시키기'],
      ['Ctrl + Enter', '전체 메모에서 찾던 말을 Claude에게 묻기']
    ]
  },
  {
    title: '메모',
    keys: [
      ['Ctrl + N', '새 메모. 브라우저 탭에서는 새 창이 열리므로 Alt + N을 쓰거나 Journal을 앱으로 설치해 쓰세요'],
      ['Ctrl + P', '고정하거나 풀기'],
      ['Alt + S', 'Favourite로 정하거나 풀기'],
      ['Alt + R', '읽기 모드 켜거나 끄기'],
      ['Ctrl + M', '폴더로 옮기기'],
      ['Ctrl + E', '보관하거나 Archive에서 꺼내기'],
      ['Ctrl + D', 'Deleted로 옮기기'],
      ['Ctrl + S', '바로 동기화. 저장은 글자를 칠 때마다 저절로 됩니다'],
      ['Ctrl + ;', '오늘 날짜 넣기'],
      ['Ctrl + Shift + ;', '지금 시각 넣기']
    ]
  },
  {
    title: '화면 옮기기',
    keys: [
      ['Alt + 1 ~ 7', 'Inbox, Reminders, Recent, Calendar, Proposal, 일기, 가계부'],
      ['J, K', '목록의 다음 메모, 이전 메모. 글을 치는 중이 아닐 때 씁니다'],
      ['Alt + ↑, Alt + ↓', '글을 치는 중에도 목록의 이전 메모, 다음 메모'],
      ['Alt + T', '계층형에서 메모를 옆 칸에 열지, 카드형처럼 가운데 창에 열지 바꾸기. 설치한 앱에서는 Ctrl + Shift + T도 됩니다'],
      ['Alt + ←', '한 단계 뒤로. 폴더에서는 위 폴더로 갑니다'],
      ['Esc', '맨 위에 떠 있는 창이나 메모 닫기'],
      ['Alt + L', '브라우저 잠금을 켰을 때 바로 잠그기'],
      ['Ctrl + ,', 'Setting 열고 닫기'],
      ['Ctrl + /', '이 단축키 목록 열고 닫기']
    ]
  },
  {
    title: '캘린더',
    keys: [
      ['화살표, Enter', '월간 보기에서 날짜 옮기기, 그날의 목록 열기'],
      ['J, ← / L, →', '그날의 목록에서 전날, 다음 날로 옮기기'],
      ['↑, ↓, Enter', '그날의 목록에서 일정 고르기, 열기'],
      ['C', '새 일정 쓰기'],
      ['E', '고르거나 연 일정 고치기'],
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
      ['Ctrl + Shift + S', '취소선'],
      ['Ctrl + Shift + H', '형광펜'],
      ['Ctrl + Alt + 2', '제목 크기. 1은 더 크게, 3은 더 작게'],
      ['Ctrl + Shift + 7, 8, 9', '번호 목록, 글머리 목록, 체크리스트'],
      ['Ctrl + Shift + B', '인용'],
      ['Tab, Shift + Tab', '목록 한 단계 들이기, 내기'],
      ['Ctrl + Z, Ctrl + Y', '실행 취소, 다시 실행'],
      ['Ctrl + Shift + V', '서식 없이 글자만 붙여넣기']
    ]
  },
  {
    title: '도면 재기',
    keys: [
      ['Enter', '잰 것을 치수로 남기기'],
      ['Backspace', '마지막에 찍은 점 지우기'],
      ['Esc', '재던 것 지우기']
    ]
  }
];
