import { createRoot } from 'react-dom/client';
import { inMemory } from './core/db';
import { followErrors, quietly, report, tell } from './core/errors';
import { isNative } from './core/native';
import { line, onLine } from './core/line';
import { loadLock, onHide, watch } from './core/lock';
import { finishLogin, takePop, takeReply } from './core/login';
import { followTidy } from './core/routine';
import { followSteps } from './core/trail';
import { addAutoKeywords, connect, getState, init, keepUp, setFetchedHandler, setSyncedHandler, sweepResident, toast } from './core/store';
import { readSuggestions } from './core/suggest';
import { takeGoogle } from './google/login';
import { deriveAll } from './sheet/derive';
import './sheet/read';
import './styles.css';
import { App } from './ui/App';
import { Fence } from './ui/Fence';
import { LockScreen } from './ui/LockScreen';
import { installCarry } from './ui/carry';
import { followKeyboard } from './ui/keyboard';
import { stretchSelection } from './ui/stretch';
import { installNames } from './ui/names';
import { webSoon } from './web/capture';
import { refreshFeeds } from './web/feeds';
import { listenExtension } from './web/grab';

/** 구글이나 드롭박스 로그인을 마치고 돌아온 작은 창. 답만 넘기고 아무것도 시작하지 않는다. */
const passing = takeGoogle() || takePop();
const reply = takeReply();
followErrors();
followSteps();
installNames();
followKeyboard();
stretchSelection();
installCarry();
const root = createRoot(passing ? document.createElement('div') : document.getElementById('root')!, {
  // 막아 둔 자리(Fence)에서 난 것은 그쪽에서 적는다
  onUncaughtError: (e, info) => { console.error(e); report(e, '화면 그리기', info.componentStack); },
  onRecoverableError: (e, info) => { console.warn(e); report((e as Error).cause ?? e, '화면을 다시 그려 넘긴 오류', info.componentStack); }
});
/** 정리할 때 Claude가 고른 키워드를 메모에 붙인다 */
async function applyKeywords() {
  const { wiki, notes } = getState();
  for (const [id, words] of readSuggestions(wiki.files, notes).keywords) await addAutoKeywords(id, words);
}
// 다른 기기나 휴대폰 알림에서 들어온 메모도 미리보기와 찾을 글자를 만들고 웹페이지를 가져온다
const follow = () => {
  void keepUp();
  void deriveAll();
  void applyKeywords();
  webSoon();
  void refreshFeeds();
  void followTidy();
  void sweepResident().catch(quietly('상주 기기의 소식 치우기'));
};
setSyncedHandler(follow);
setFetchedHandler(() => void deriveAll());
onLine((was) => {
  // 절전 모드에서 벗어났거나 충전기를 꽂았거나 Wi-Fi에 연결됐으면 미룬 일을 이어서 한다
  if ((was.saver && !line().saver) || (!was.plugged && line().plugged) || (was.net !== 'wifi' && line().net === 'wifi')) { void deriveAll(); webSoon(); }
});
async function endLogin(q: URLSearchParams) {
  try {
    const got = await finishLogin(q);
    if (!got) return toast('로그인을 취소했습니다');
    await connect(got.auth, got.guest);
    if (!getState().safe.need) toast('로그인했습니다');
  } catch (e) {
    toast(tell(e, '드롭박스 로그인', '인터넷 연결을 확인하고 다시 로그인해 주세요'));
  }
}
function start() {
  root.render(<Fence whole where="Journal 전체"><App /></Fence>);
  void init().then((ok) => {
    if (!ok) return;
    if (reply) void endLogin(reply);
    follow();
    listenExtension(() => {
      webSoon();
      void refreshFeeds();
    });
  });
}
// PC 웹에서 브라우저 잠금을 켰으면 암호로 연 다음에 시작한다
onHide(() => root.render(<LockScreen />));
if (!passing) void (isNative ? Promise.resolve(null) : loadLock().catch(() => null)).then((lock) => {
  if (!lock) return start();
  document.documentElement.dataset.theme = ['light', 'dark'].find((x) => x === localStorage.getItem('look')) ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  root.render(<LockScreen open={() => { start(); watch(); }} />);
});
window.addEventListener('online', () => webSoon());

if (!isNative && import.meta.env.PROD && location.protocol.startsWith('http') && 'serviceWorker' in navigator) {
  // 오프라인에서 열거나 브라우저가 막아 두었으면 등록하지 못한다. 앱은 그대로 쓸 수 있다
  navigator.serviceWorker.register('./sw.js').catch(quietly('오프라인 준비'));
  // 옛 주소(/rememo/)에 보관된 옛 버전이 열려 메모를 옛 폴더에 올리지 않게 치운다
  if (!location.pathname.startsWith('/rememo/'))
    navigator.serviceWorker.getRegistrations().then((all) => all.forEach((r) => new URL(r.scope).pathname === '/rememo/' && void r.unregister()), quietly('옛 버전 치우기'));
}
// 이름을 Journal로 바꾸기 전의 저장소에는 드롭박스 연결 정보가 남아 있으므로 지운다
try {
  indexedDB.deleteDatabase('rememo');
  localStorage.removeItem('rememo-auth');
} catch {
  /* 저장소를 막아 둔 브라우저다. 시작할 때 화면에 알린다(store/start.ts의 init) */
}

// 새 버전이 올라간 뒤 옛 화면에서 나중에 받는 파일을 찾으면 이미 없다. 새 화면으로 바꾼다.
// 이 이벤트는 파일을 받은 뒤 그 안에서 난 오류에도 온다. 그런 오류는 부른 쪽이 알린다.
window.addEventListener('vite:preloadError', (e) => {
  if (!/dynamically imported module|importing a module script|preload css/i.test(String((e as Event & { payload?: Error }).payload?.message))) return;
  // 1차 로그인한 화면은 새로 고치면 로그아웃된다
  if (inMemory()) return void toast('새 버전이 나와 이 기능을 열 수 없습니다. 로그아웃한 다음 다시 로그인해 주세요');
  if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem('renewed') ?? 0) < 60_000) return;
  sessionStorage.setItem('renewed', String(Date.now()));
  location.reload();
});
