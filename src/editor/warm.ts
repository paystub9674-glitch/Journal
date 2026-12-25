import { Editor } from '@tiptap/core';
import { extensions } from './extensions';

/** 앱을 켜고 한가할 때 편집기를 한 번 만들어 버린다. 처음 여는 메모가 멈칫하지 않는다. */
export function warmUp() {
  const go = () => {
    const el = document.createElement('div');
    new Editor({ element: el, extensions: extensions(), content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '가' }] }] } }).destroy();
  };
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 5000 });
  else setTimeout(go, 1500);
}
