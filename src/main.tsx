import { createRoot } from 'react-dom/client';
import { isNative } from './core/native';
import { loadLock, onHide, watch } from './core/lock';
import { finishLogin, takeReply } from './core/login';
import { followTidy } from './core/routine';
import { addAutoKeywords, connect, getState, init, setSyncedHandler, toast } from './core/store';
import { readSuggestions } from './core/suggest';
import { takeGoogle } from './google/login';
import { deriveAll } from './sheet/derive';
import './sheet/read';
import './styles.css';
import './terminal.css';
import { App } from './ui/App';
import { LockScreen } from './ui/LockScreen';
import { installCarry } from './ui/carry';
import { followKeyboard } from './ui/keyboard';
import { installNames } from './ui/names';
import { webSoon } from './web/capture';
import { refreshFeeds } from './web/feeds';
import { listenExtension } from './web/grab';

/** 구글 로그인을 마치고 돌아온 작은 창. 답만 넘기고 아무것도 시작하지 않는다. */
const passing = takeGoogle();
const reply = takeReply();
installNames();
followKeyboard();
installCarry();
const root = createRoot(passing ? document.createElement('div') : document.getElementById('root')!);
/** 정리할 때 Claude가 고른 키워드를 메모에 붙인다 */
async function applyKeywords() {
  const { wiki, notes } = getState();
  for (const [id, words] of readSuggestions(wiki.files, notes).keywords) await addAutoKeywords(id, words);
}
// 다른 기기나 휴대폰 알림에서 들어온 메모도 미리보기와 찾을 글자를 만들고 웹페이지를 가져온다
const follow = () => {
  void deriveAll();
  void applyKeywords();
  webSoon();
  void refreshFeeds();
  void followTidy();
};
setSyncedHandler(follow);
async function endLogin(q: URLSearchParams) {
  try {
    const got = await finishLogin(q);
    if (!got) return toast('로그인을 취소했습니다');
    const lite = getState().safe.lite;
    await connect(got.auth, got.guest);
    if (!getState().safe.need) toast(lite ? '클로드를 연결했습니다' : '드롭박스에 연결했습니다');
  } catch (e) {
    toast(e instanceof TypeError ? '인터넷 연결을 확인하고 다시 로그인해 주세요' : (e as Error).message);
  }
}
function start() {
  root.render(<App />);
  void init().then(() => {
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
  document.documentElement.dataset.theme = localStorage.getItem('look') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  root.render(<LockScreen open={() => { start(); watch(); }} />);
});
window.addEventListener('online', () => webSoon());

if (!isNative && import.meta.env.PROD && location.protocol.startsWith('http') && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./sw.js');
  // 옛 주소(/rememo/)에 보관된 옛 버전이 열려 메모를 옛 폴더에 올리지 않게 치운다
  if (!location.pathname.startsWith('/rememo/'))
    void navigator.serviceWorker.getRegistrations().then((all) => all.forEach((r) => new URL(r.scope).pathname === '/rememo/' && void r.unregister()));
}
// 이름을 Journal로 바꾸기 전의 저장소에는 드롭박스 연결 정보가 남아 있으므로 지운다
indexedDB.deleteDatabase('rememo');
localStorage.removeItem('rememo-auth');

// 새 버전이 올라간 뒤 옛 화면에서 나중에 받는 파일을 찾으면 이미 없다. 새 화면으로 바꾼다.
// 이 이벤트는 파일을 받은 뒤 그 안에서 난 오류에도 온다. 그런 오류는 부른 쪽이 알린다.
window.addEventListener('vite:preloadError', (e) => {
  if (!/dynamically imported module|importing a module script|preload css/i.test(String((e as Event & { payload?: Error }).payload?.message))) return;
  if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem('renewed') ?? 0) < 60_000) return;
  sessionStorage.setItem('renewed', String(Date.now()));
  location.reload();
});
