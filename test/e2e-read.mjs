// 글자 인식과 삼성 노트 PDF 가져오기 시험: node test/e2e-read.mjs [스크린샷 폴더]
// 인식기 자체(ML Kit)는 실제 기기에만 있으므로 가짜로 바꾸고, 넘기는 값과 그 뒤의 흐름을 본다.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { devices, newDrawing, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('read', 8797);

mock.put('/업무위키/00_운영규칙.md', '# 업무위키 운영규칙\n');
const pdfOf = async (text) => {
  const d = await PDFDocument.create();
  const p = d.addPage([595, 842]);
  if (text) p.drawText(text, { x: 60, y: 700, size: 20, font: await d.embedFont(StandardFonts.Helvetica) });
  else p.drawLine({ start: { x: 60, y: 600 }, end: { x: 400, y: 500 }, thickness: 3 });
  return Buffer.from(await d.save());
};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function fakeAndroid() {
  const has = (k) => sessionStorage.getItem(k) === '1';
  window.calls = { ink: [], image: 0, prepare: 0, tidy: [], heard: [], claude: [] };
  window.heard = { on: false, access: false, ask: true, last: 0, lastApp: '', apps: [{ id: 'card.app', name: '무슨카드', kind: 'money', on: true }, { id: 'com.kakao.talk', name: '카카오톡', kind: 'talk', on: true }, { id: 'game', name: '게임', kind: 'other', on: false }] };
  const plugins = {
    Reader: {
      status: async () => ({ ink: has('model'), metered: !has('wifi') }),
      prepare: async () => { window.calls.prepare++; sessionStorage.setItem('model', '1'); },
      ink: async (o) => { window.calls.ink.push(o); return { text: ['천장 배관', '확인 요망'][window.calls.ink.length - 1] ?? '덧쓴 글' }; },
      image: async (o) => { if (!o.data.startsWith('/9j/')) throw new Error('JPEG가 아님'); window.calls.image++; return { text: '현장 간판 글자' }; }
    },
    Reminders: {
      setTidy: async (o) => { window.calls.tidy.push(o); }, clearTidy: async () => { window.calls.tidy.push(null); }, tidyState: async () => ({ done: 0, error: '' }),
      heardState: async () => window.heard,
      setHeard: async (o) => { window.calls.heard.push(o); const h = window.heard; if (o.on !== undefined) h.on = o.on; if (o.ask !== undefined) h.ask = o.ask; if (o.app) h.apps.find((a) => a.id === o.app).on = o.appOn; return structuredClone(h); },
      setLearned: async (o) => { window.calls.learned = o.list; },
      openHeardSettings: async (o) => { window.calls.heard.push(o); },
      openClaude: async (o) => { window.calls.claude.push(o.text); return { how: 'app' }; },
      finderState: async () => ({ marks: { ...window.calls.index }, asked: 0 }),
      setFinder: async (o) => { window.calls.finder = o.on; if (!o.on) window.calls.index = {}; for (const x of o.put) window.calls.index[x.id] = x.mark; for (const id of o.drop) delete window.calls.index[id]; },
      calState: async () => ({ ok: false }),
      setAll: async () => {}, setAuth: async () => {}, clearAuth: async () => {}, askNotifications: async () => {}, askExactAlarm: async () => {}, askBattery: async () => {},
      takeActions: async () => ({ actions: [], openId: null }),
      status: async () => ({ notifications: true, exactAlarm: true, batteryFree: true })
    },
    App: { exitApp: async () => {} }
  };
  window.CapacitorCustomPlatform = { name: 'android', plugins: {} };
  window.Capacitor = {
    PluginHeaders: Object.entries(plugins).map(([name, m]) => ({
      name,
      methods: [...Object.keys(m).map((n) => ({ name: n, rtype: 'promise' })), { name: 'addListener', rtype: 'callback' }, { name: 'removeListener', rtype: 'callback' }]
    })),
    nativePromise: (p, m, o) => plugins[p][m](o ?? {}),
    nativeCallback: () => 'listener'
  };
}

const pc = await device({ viewport: { width: 1280, height: 820 } });
const P = pc.page;
await connect(P);

await step('PC에서 준비', async () => {
  await newDrawing(P);
  await P.locator('.sheet').getByRole('button', { name: '펜', exact: true }).waitFor();
  const b = await P.locator('.board').boundingBox();
  // 두 줄로 글씨처럼 짧은 획을 여러 개 쓴다
  for (const [row, n] of [[180, 8], [300, 6]])
    for (let i = 0; i < n; i++) {
      const x = b.x + 420 + i * 34;
      await P.mouse.move(x, b.y + row);
      await P.mouse.down();
      for (let k = 1; k <= 6; k++) await P.mouse.move(x + (k % 3) * 8, b.y + row + k * 6);
      await P.mouse.up();
    }
  await P.getByRole('button', { name: '필기 닫기' }).click();
  await P.locator('.sheet-open img').waitFor();
  await P.getByLabel('제목', { exact: true }).fill('현장 필기');
  await P.waitForTimeout(500);
  await P.keyboard.press('Escape');

  await P.getByRole('button', { name: '새 메모' }).first().click();
  await P.locator('.ProseMirror-focused').waitFor();
  await P.getByLabel('제목', { exact: true }).fill('현장 사진');
  const [fc] = await Promise.all([P.waitForEvent('filechooser'), P.getByRole('button', { name: /^사진/ }).first().click()]);
  await fc.setFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
  await P.locator('.photo').waitFor();
  await P.waitForTimeout(500);
  await P.keyboard.press('Escape');
});

await step('삼성 노트 PDF 가져오기', async () => {
  const files = [
    { name: '1층 현황.pdf', mimeType: 'application/pdf', buffer: await pdfOf('typed memo') },
    { name: '2층 현황.pdf', mimeType: 'application/pdf', buffer: await pdfOf('') },
    { name: '메모.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') }
  ];
  const pick = async () => {
    const [fc] = await Promise.all([P.waitForEvent('filechooser'), P.getByRole('button', { name: 'PDF 파일 고르기' }).click()]);
    await fc.setFiles(files);
    await P.getByText(/필기 \d+개를 가져왔습니다/).waitFor();
  };
  await P.getByRole('button', { name: 'Setting' }).click();
  await pick();
  ok('여러 PDF를 한꺼번에 옮긴다', await P.getByText('필기 2개를 가져왔습니다').count() === 1);
  ok('PDF가 아닌 파일은 이름을 알려 준다', await P.getByText('옮기지 않았습니다: 메모.pdf').count() === 1);
  await pick();
  await P.getByText('필기 0개를 가져왔습니다').waitFor();
  ok('같은 파일은 다시 옮기지 않는다', await P.getByText('이미 있는 2개는').count() === 1);
  await P.getByRole('heading', { name: '삼성 노트 필기 가져오기' }).scrollIntoViewIfNeeded();
  await pc.shot('50-import');
  ok('PC에서는 읽기를 기다리는 것을 알려 준다', await P.getByText('필기 1개, 사진과 스캔본 3개가 읽기를 기다립니다').count() === 1);
  await P.getByRole('dialog', { name: 'Setting' }).getByRole('button', { name: '닫기' }).click();
  await P.waitForTimeout(800);
  await P.locator('.side-item', { hasText: '삼성 노트' }).locator('.side-link').click();
  ok('폴더에 미리보기와 함께 들어간다', await P.locator('article .sheet-thumb').count() === 2);
  await P.getByRole('button', { name: /^Inbox/ }).click();
  await synced(P);
});

const m = await device({ ...devices['Galaxy S9+'], viewport: { width: 393, height: 800 }, init: fakeAndroid });
const M = m.page;
const calls = () => M.evaluate(() => window.calls);

await step('휴대폰: 데이터 연결', async () => {
  await connect(M);
  await M.locator('article', { hasText: '현장 필기' }).waitFor();
  await synced(M);
  await M.waitForTimeout(800);
  const c = await calls();
  // 목록에 보이느라 이미 받은 사진 한 장은 읽어도 된다. 기다리는 나머지 둘은 받지 않아야 한다.
  ok('데이터 연결에서는 큰 자료를 스스로 받지 않는다', c.prepare === 0 && c.image <= 1 && c.ink.length === 0, JSON.stringify([c.prepare, c.image, c.ink.length]));
  await M.getByRole('button', { name: '메뉴', exact: true }).click();
  await M.getByRole('button', { name: 'Setting' }).click();
  await M.getByRole('heading', { name: '글자 인식' }).scrollIntoViewIfNeeded();
  await m.shot('51-read');
  await M.getByRole('button', { name: '지금 받기' }).click();
  await M.getByText('손글씨 인식 준비됨').waitFor();
  await M.waitForTimeout(600);
  const d = await calls();
  ok('지금 받기를 누르면 필기를 줄마다 읽는다', d.prepare === 1 && d.ink.length === 2, JSON.stringify([d.prepare, d.ink.length]));
  const [a, b] = d.ink;
  ok('줄마다 획과 시각, 앞줄의 글을 넘긴다', a.strokes.length === 8 && b.strokes.length === 6 && b.before === '천장 배관'
    && a.strokes.every((s) => s.length % 3 === 0 && s.every(Number.isFinite)) && a.w > a.h && Math.min(...a.strokes.flatMap((s) => s.filter((_, i) => i % 3 === 0))) === 0
    && a.strokes.flatMap((s) => s.filter((_, i) => i % 3 === 2)).every((t, i, all) => !i || t >= all[i - 1]), JSON.stringify([a.strokes.length, b.strokes.length, a.w, a.h, b.before]));
  await M.getByRole('dialog', { name: 'Setting' }).getByRole('button', { name: '닫기' }).click();
});

await step('휴대폰: 정리 주기 맡기기', async () => {
  await M.getByRole('button', { name: '메뉴', exact: true }).click();
  await M.getByRole('button', { name: 'Setting' }).click();
  const d = M.getByRole('dialog', { name: 'Setting' });
  await d.getByLabel('예약 작업 주소').fill('https://api.anthropic.com/v1/claude_code/routines/trig_01Test/fire');
  await d.getByLabel('예약 작업 토큰').fill('sk-test');
  await d.getByLabel('예약 작업 토큰').locator('..').getByRole('button', { name: '저장' }).click();
  await d.getByText('휴대폰이나 태블릿이 정리를 시작합니다').waitFor();
  await d.getByRole('button', { name: '매일' }).click();
  await M.waitForTimeout(300);
  await d.getByRole('heading', { name: '업무위키 정리' }).scrollIntoViewIfNeeded();
  await m.shot('52-phone-tidy');
  const t = (await calls()).tidy.filter(Boolean);
  ok('토큰을 넣으면 휴대폰이 정한 시각을 맡는다', t[0]?.routine === 'trig_01Test' && t[0].token === 'sk-test' && t[0].mode === 'weekly' && t.at(-1).mode === 'daily' && t.at(-1).time === '19:47', JSON.stringify(t));
  await d.getByRole('button', { name: '닫기' }).click();
  await synced(M);
  ok('휴대폰이 맡았다는 것을 다른 기기도 안다', mock.json('/journal/meta.json').tidy.phone === true && ![...mock.files.values()].some((f) => f.data.toString().includes('sk-test')));
});

await step('휴대폰: 결제 알림', async () => {
  await M.getByRole('button', { name: '메뉴', exact: true }).click();
  await M.getByRole('button', { name: 'Setting' }).click();
  const d = M.getByRole('dialog', { name: 'Setting' });
  await d.getByLabel('결제 알림 받기').check();
  await d.getByRole('button', { name: '허용하기' }).click();
  await M.evaluate(() => { window.heard.access = true; document.dispatchEvent(new Event('visibilitychange')); });
  await d.getByText('알림 읽기 허용됨').waitFor();
  await d.getByLabel('결제하면 산 물품을 알림으로 묻기').uncheck();
  await d.getByText('문자, 카카오톡 1 / 1').click();
  await d.getByLabel('카카오톡').uncheck();
  await d.getByText('문자, 카카오톡 0 / 1').waitFor();
  await d.getByRole('heading', { name: '결제 알림 받기' }).scrollIntoViewIfNeeded();
  await m.shot('53-phone-heard');
  const h = (await calls()).heard;
  ok('켜기, 허용, 묻기, 앱 고르기를 휴대폰에 넘긴다', JSON.stringify(h) === JSON.stringify([{ on: true }, { page: 'access' }, { ask: false }, { app: 'com.kakao.talk', appOn: false }]), JSON.stringify(h));
  await d.getByRole('button', { name: '닫기' }).click();

  // Heard.java가 올리는 것과 같은 모양의 메모
  const at = Date.now();
  const made = (id, title, text, more) => mock.put(`/Journal/notes/${id}.json`, JSON.stringify({ id, title, content: { type: 'doc', content: text.split('\n').map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) }, text, color: 'default', pinned: false, archived: false, archivedAt: null, trashed: false, trashedAt: null, folderId: null, tags: [], reminder: null, snoozeAt: null, firedAt: null, locked: false, enc: null, attachments: [], createdAt: at, editedAt: at, updatedAt: at, heard: { app: '카카오톡', at }, ...more }));
  const today = new Date(at - new Date(at).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  made('pay-1', '스타벅스 5,000원', '신한카드(1234)승인 5,000원 스타벅스', { archived: true, archivedAt: at, ledger: { date: today, time: '12:08', kind: 'out', amount: 5000, shop: '스타벅스', item: '라떼', method: '신한카드' } });
  await synced(M);
  ok('결제는 Inbox에 나오지 않는다', await M.locator('article', { hasText: '스타벅스' }).count() === 0);
  await M.getByRole('button', { name: '메뉴', exact: true }).click();
  await M.locator('.side-item', { hasText: '가계부' }).locator('.side-link').click();
  await M.getByText('스타벅스').first().waitFor();
  await M.waitForTimeout(300);
  await m.shot('54-phone-ledger');
  ok('결제는 가계부에 분류해 넣는다', (await M.locator('.main').innerText()).includes('카페·간식'));
  await M.waitForFunction(() => window.calls.learned?.length);
  const l = (await calls()).learned;
  ok('배운 것을 휴대폰에 넘긴다', l.length === 1 && l[0].id === 'pay-1' && l[0].item === '라떼' && l[0].at === `${today} 12:08`, JSON.stringify(l));
  await M.getByRole('button', { name: '메뉴', exact: true }).click();
  await M.getByRole('button', { name: /^Inbox/ }).click();
});

await step('휴대폰: Claude에게 묻기', async () => {
  await M.locator('.search').click();
  await M.getByRole('button', { name: /Claude에게 묻거나/ }).click();
  await M.getByPlaceholder(/Claude/).fill('이번 주에 할 일은?');
  await M.getByRole('button', { name: 'Claude에게 보내기' }).click();
  await M.waitForFunction(() => window.calls.claude.length === 1);
  const q = (await calls()).claude[0];
  ok('질문을 읽는 법과 함께 Claude 앱에 넘긴다', q.startsWith('이번 주에 할 일은?') && q.includes('/Journal/claude/00_읽는 법.md'), q);
  ok('넘기기 전에 읽을 자료를 드롭박스에 둔다', mock.files.has('/journal/claude/목록.md'), [...mock.files.keys()].filter((k) => k.includes('claude')).join());
});

await step('휴대폰: 와이파이', async () => {
  await M.evaluate(() => sessionStorage.setItem('wifi', '1'));
  await synced(M);
  await M.waitForTimeout(2500);
  ok('와이파이에서 사진과 스캔본을 읽는다', (await calls()).image === 3, String((await calls()).image));
  await synced(M);
  await M.waitForTimeout(500);
  const c = await calls();
  ok('한 번 읽은 것은 다시 읽지 않는다', c.image === 3 && c.ink.length === 2);
});

await step('PC에서 찾기', async () => {
  await synced(P);
  const find = async (q) => {
    await P.getByLabel('Search', { exact: true }).fill(q);
    await P.waitForTimeout(200);
    return (await P.locator('article').allInnerTexts()).map((t) => t.split('\n')[0]).sort();
  };
  ok('손글씨로 메모를 찾는다', (await find('배관')).join() === '현장 필기');
  await pc.shot('52-found');
  ok('사진과 스캔본 속 글자로 찾는다', (await find('간판')).join() === '1층 현황,2층 현황,현장 사진', (await find('간판')).join());
  ok('PDF에 들어 있던 글자도 남아 있다', (await find('typed memo')).join() === '1층 현황');
  await P.getByLabel('찾기 지우기').click();
  await P.locator('.side-item', { hasText: '모든 기록' }).locator('.side-link').click();
  await P.getByRole('button', { name: '지금 정리' }).click();
  await P.waitForTimeout(1500);
  ok('기록에도 읽은 글자가 들어간다', [...mock.files.keys()].some((k) => k.includes('/업무위키/') && mock.text(k).includes('천장 배관')));
});

await step('필기를 고치면 다시 읽는다', async () => {
  await M.locator('article', { hasText: '현장 필기' }).click();
  await M.locator('.sheet-open').click();
  await M.locator('.sheet').getByRole('button', { name: '펜', exact: true }).click();
  await M.getByRole('button', { name: '더 보기' }).click();
  await M.getByText('손가락으로도 쓰기').click();
  await M.keyboard.press('Escape');
  const t = await m.ctx.newCDPSession(M);
  for (let i = 0; i < 4; i++) {
    const x = 100 + i * 40;
    await t.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: 500, id: 0 }] });
    for (let k = 1; k < 5; k++) await t.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 6 * k, y: 500 + 8 * k, id: 0 }] });
    await t.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await M.getByRole('button', { name: '필기 닫기' }).click();
  await M.waitForTimeout(1200);
  const c = await calls();
  ok('고친 필기만 다시 읽는다', c.ink.length > 2 && c.image === 3, JSON.stringify([c.ink.length, c.image]));
});

await finish();
