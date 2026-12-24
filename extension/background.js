// Journal 화면이 부탁한 일만 한다: 주소 읽기, 페이지 저장, Claude 예약 작업 시작. 다른 곳으로 보내거나 따로 저장하지 않는다.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LOAD_MS = 30_000;
const PAGE_MAX = 40_000_000;

function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** 로그인 정보 없이 앞부분만 받는다 */
async function get(url, max) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 20_000);
  try {
    const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal });
    const parts = [];
    let size = 0;
    const r = res.body?.getReader();
    while (r && size < max) {
      const { done, value } = await r.read();
      if (done) break;
      parts.push(value);
      size += value.length;
    }
    void r?.cancel();
    const all = new Uint8Array(size);
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    return { status: res.status, url: res.url, type: res.headers.get('content-type') ?? '', data: base64(all) };
  } finally {
    clearTimeout(timer);
  }
}

/** 화면에 보일 때 받으려고 미뤄 둔 그림을 모두 받는다. 뒤에 연 탭은 그려지지 않아 내려 보는 것만으로는 받지 않는다. */
async function loadLazy() {
  for (const e of document.querySelectorAll('img,iframe,source')) {
    const later = e.dataset.src || e.dataset.lazySrc || e.dataset.original;
    if (e.localName !== 'source' && later && (!e.getAttribute('src') || e.src.startsWith('data:'))) e.src = later;
    if (e.dataset.srcset && !e.srcset) e.srcset = e.dataset.srcset;
    if (e.loading === 'lazy') e.loading = 'eager';
  }
  scrollTo(0, document.documentElement.scrollHeight);
  const wait = [...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; }));
  await Promise.race([Promise.all(wait), new Promise((r) => setTimeout(r, 6000))]);
  scrollTo(0, 0);
}

/** 크롬은 페이지를 임시 파일로 넘겨주는데, PC가 바쁘면 읽기 전에 그 파일이 지워질 때가 있다. 그러면 다시 담는다. */
async function capture(tabId) {
  for (let left = 5; ; left--) {
    const page = await chrome.pageCapture.saveAsMHTML({ tabId });
    if (!page) throw new Error('이 페이지는 저장할 수 없습니다');
    if (page.size > PAGE_MAX) throw new Error('페이지가 너무 커서 저장하지 못했습니다');
    try {
      return new Uint8Array(await page.arrayBuffer());
    } catch {
      if (left <= 1) throw new Error('페이지를 저장하지 못했습니다');
      await wait(100);
    }
  }
}

async function snap(url) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await chrome.tabs.update(tab.id, { muted: true });
    for (const end = Date.now() + LOAD_MS; Date.now() < end; await wait(250)) if ((await chrome.tabs.get(tab.id)).status === 'complete') break;
    await wait(1200);
    await Promise.race([chrome.scripting.executeScript({ target: { tabId: tab.id }, func: loadLazy }).catch(() => {}), wait(7000)]);
    await wait(800);
    return { data: base64(await capture(tab.id)) };
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

/** 업무위키 정리를 시작한다. 토큰은 이 한 곳으로만 보내고 저장하지 않는다. */
async function fire({ routine, token, text }) {
  if (!/^trig_[A-Za-z0-9]+$/.test(routine)) throw new Error('예약 작업 주소가 맞지 않습니다');
  const res = await fetch(`https://api.anthropic.com/v1/claude_code/routines/${routine}/fire`, {
    method: 'POST',
    credentials: 'omit',
    headers: { Authorization: `Bearer ${token}`, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', 'Content-Type': 'application/json' },
    body: JSON.stringify({ text })
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const say = (e) => (e.name === 'AbortError' ? '시간 안에 받지 못했습니다' : e instanceof TypeError ? '사이트에 연결하지 못했습니다' : e.message);

// 탭을 한꺼번에 여러 개 열지 않는다
let last = Promise.resolve();
chrome.runtime.onMessage.addListener((m, from, send) => {
  if (from.id !== chrome.runtime.id || (m.op !== 'fire' && !/^https?:\/\//i.test(m.url))) return;
  const work = m.op === 'fire' ? fire(m) : m.op === 'snap' ? (last = last.catch(() => {}).then(() => snap(m.url))) : get(m.url, m.max);
  work.then((value) => send({ value }), (e) => send({ error: say(e) }));
  return true;
});
