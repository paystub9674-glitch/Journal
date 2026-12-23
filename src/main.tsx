import { createRoot } from 'react-dom/client';
import { isNative } from './core/native';
import { init } from './core/store';
import './styles.css';
import { App } from './ui/App';

createRoot(document.getElementById('root')!).render(<App />);
void init();

if (!isNative && import.meta.env.PROD && location.protocol.startsWith('http') && 'serviceWorker' in navigator)
  void navigator.serviceWorker.register('./sw.js');
