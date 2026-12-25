/** 이보다 적게 가리면 자판이 아니라 주소창 같은 것이다(px) */
const LEAST = 80;

/**
 * 화면 자판이 올라오면 앱을 자판 위까지만 채워, 맨 아래의 서식 줄과 커서가 가려지지 않게 한다.
 * 자판이 뜰 때 화면을 줄이는 방식은 브라우저와 휴대폰마다 다르다. 이미 줄여 주는 곳에서는 할 일이 없다.
 * 안드로이드 앱은 자판이 메모 화면을 실제로 가린 높이를 재어 window.journalKeys에 적는다(MainActivity).
 */
export function followKeyboard() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  const told = window as { journalKeys?: number };
  let was = '';
  const put = () => {
    const pan = vv?.offsetTop ?? 0;
    const over = told.journalKeys ?? (vv ? root.clientHeight - vv.height : 0);
    // 손가락으로 확대해 보는 중이면 자판 때문에 좁아진 것이 아니다
    const on = !(vv && vv.scale > 1.05) && (over > LEAST || (told.journalKeys !== undefined && pan > 1));
    const now = on ? `${Math.round(over - pan)} ${Math.round(pan)}` : '';
    if (now === was) return;
    was = now;
    root.toggleAttribute('data-keys', on);
    const [below, above] = now.split(' ');
    root.style.setProperty('--keys', `${below || 0}px`);
    root.style.setProperty('--pan', `${above || 0}px`);
    if (on) requestAnimationFrame(showCaret);
  };
  vv?.addEventListener('resize', put);
  vv?.addEventListener('scroll', put);
  window.addEventListener('resize', put);
  window.addEventListener('journal-keys', put);
}

/** 좁아진 자리에서도 쓰던 줄이 보이게 한다 */
function showCaret() {
  const s = getSelection();
  const box = document.activeElement?.closest('.editor-scroll');
  if (!box || !s?.rangeCount) return;
  const at = s.getRangeAt(0);
  const el = at.startContainer instanceof Element ? at.startContainer : at.startContainer.parentElement;
  const r = at.getClientRects()[0] ?? el?.getBoundingClientRect();
  const edge = box.getBoundingClientRect().bottom - 12;
  if (r && r.bottom > edge) box.scrollTop += r.bottom - edge;
}
