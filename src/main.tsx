import { createRoot } from 'react-dom/client';
import { isNative } from './core/native';
import { followTidy } from './core/routine';
import { addAutoKeywords, getState, init, setSyncedHandler } from './core/store';
import { readSuggestions } from './core/suggest';
import { deriveAll } from './sheet/derive';
import './sheet/read';
import './styles.css';
import './terminal.css';
import { App } from './ui/App';
import { webSoon } from './web/capture';
import { refreshFeeds } from './web/feeds';
import { listenExtension } from './web/grab';

createRoot(document.getElementById('root')!).render(<App />);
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
void init().then(() => {
  follow();
  listenExtension(() => {
    webSoon();
    void refreshFeeds();
  });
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
window.addEventListener('vite:preloadError', () => {
  if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem('renewed') ?? 0) < 60_000) return;
  sessionStorage.setItem('renewed', String(Date.now()));
  location.reload();
});
