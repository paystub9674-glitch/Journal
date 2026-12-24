// Journal 화면과 확장 프로그램 사이에서 말을 전한다
const here = () => window.postMessage({ journal: 'here', version: Number(chrome.runtime.getManifest().version) }, location.origin);
window.addEventListener('message', (e) => {
  const m = e.data;
  if (e.source !== window || e.origin !== location.origin || !m) return;
  if (m.journal === 'hello') here();
  if (m.journal !== 'ask') return;
  const reply = (r) => window.postMessage({ journal: 'reply', id: m.id, ...r }, location.origin);
  try {
    chrome.runtime.sendMessage({ op: m.op, url: m.url, max: m.max, routine: m.routine, token: m.token, text: m.text }, (r) => reply(chrome.runtime.lastError || !r ? { error: '확장 프로그램이 답하지 않습니다. 화면을 새로 고쳐 주세요' } : r));
  } catch {
    // 확장 프로그램을 새로 깔면 열려 있던 화면과는 끊긴다
    reply({ error: '확장 프로그램이 바뀌었습니다. 화면을 새로 고쳐 주세요' });
  }
});
here();
