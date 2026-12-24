import { createRoot } from 'react-dom/client';
import { isNative } from './core/native';
import { init, setSyncedHandler } from './core/store';
import { deriveAll } from './sheet/derive';
import './sheet/read';
import './styles.css';
import { App } from './ui/App';

createRoot(document.getElementById('root')!).render(<App />);
// 다른 기기나 휴대폰 알림에서 들어온 첨부도 미리보기와 찾을 글자를 만든다
setSyncedHandler(() => void deriveAll());
void init().then(deriveAll);

if (!isNative && import.meta.env.PROD && location.protocol.startsWith('http') && 'serviceWorker' in navigator)
  void navigator.serviceWorker.register('./sw.js');

// 새 버전이 올라간 뒤 옛 화면에서 나중에 받는 파일을 찾으면 이미 없다. 새 화면으로 바꾼다.
window.addEventListener('vite:preloadError', () => {
  if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem('renewed') ?? 0) < 60_000) return;
  sessionStorage.setItem('renewed', String(Date.now()));
  location.reload();
});
