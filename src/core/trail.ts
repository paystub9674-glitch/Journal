/*
 * 오류가 나기 직전에 한 일. 최근 몇 가지만 메모리에 둔다.
 * 단추의 이름에는 메모의 제목이나 파일 이름이 섞일 수 있으므로 쓰지 않고, 화면의 어느 자리인지만 적는다.
 */
const MOST = 14;
interface Step { at: number; what: string; n: number }
const steps: Step[] = [];

/** @param what 프로그램에 적어 둔 말만 넘긴다. 메모의 제목이나 글을 넣지 않는다. */
export function step(what: string, now = Date.now()): void {
  const last = steps.at(-1);
  if (last?.what === what) {
    last.n++;
    last.at = now;
    return;
  }
  steps.push({ at: now, what, n: 1 });
  if (steps.length > MOST) steps.shift();
}
export const trail = (now = Date.now()) => steps.map((s) => `${((now - s.at) / 1000).toFixed(1)}초 전 ${s.what}${s.n > 1 ? ` (${s.n}번)` : ''}`);
export const clearTrail = () => void (steps.length = 0);

const tagOf = (e: Element) => {
  const names = [...e.classList].slice(0, 3).join('.');
  return `${e.tagName.toLowerCase()}${names && `.${names}`}`;
};
/** 화면의 어느 자리인지. 몇 번째 단추인지까지 적으면 소스에서 찾을 수 있다. */
export function spotOf(el: Element | null): string {
  const hit = el?.closest('button, a, input, textarea, select, label, summary, [role], [draggable], canvas, .ProseMirror') ?? el;
  if (!hit) return '';
  const out: string[] = [];
  for (let e: Element | null = hit; e && out.length < 4 && e !== document.body; e = e.parentElement) if (e === hit || e.classList.length) out.unshift(tagOf(e));
  const like = hit.parentElement ? [...hit.parentElement.children].filter((x) => x.tagName === hit.tagName) : [];
  return `${out.join(' > ')}${like.length > 1 ? ` [${like.indexOf(hit) + 1}/${like.length}]` : ''}`;
}

/** 글자를 치는 것은 적지 않고, 단축키와 화면을 다루는 키만 적는다 */
const keyOf = (e: KeyboardEvent) => {
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.metaKey && 'Meta', e.shiftKey && 'Shift'].filter(Boolean);
  const plain = /^(Escape|Enter|Delete|Backspace|Tab|F\d+)$/.test(e.key);
  if (!plain && !e.ctrlKey && !e.altKey && !e.metaKey) return '';
  if (/^(Control|Alt|Meta|Shift)$/.test(e.key)) return '';
  // 한글 자판에서는 key에 글자가 들어오므로 자판의 자리를 적는다
  return [...mods, plain ? e.key : e.code].join('+');
};
let followed = false;
export function followSteps(): void {
  if (followed) return;
  followed = true;
  const on = <K extends keyof WindowEventMap>(name: K, fn: (e: WindowEventMap[K]) => void) => window.addEventListener(name, fn, { capture: true, passive: true });
  on('click', (e) => step(`누름 ${spotOf(e.target instanceof Element ? e.target : null)}`));
  on('contextmenu', (e) => step(`길게 누름·오른쪽 단추 ${spotOf(e.target instanceof Element ? e.target : null)}`));
  on('drop', (e) => step(`놓음 ${spotOf(e.target instanceof Element ? e.target : null)}`));
  on('keydown', (e) => { const k = keyOf(e); if (k) step(`자판 ${k}`); });
  on('online', () => step('인터넷 연결됨'));
  on('offline', () => step('인터넷 끊김'));
  document.addEventListener('visibilitychange', () => step(document.visibilityState === 'visible' ? '화면으로 돌아옴' : '화면을 떠남'));
}
