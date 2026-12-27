// 오류가 났을 때(8.6) 시험: node test/e2e-faults.mjs [스크린샷 폴더]
import { devices, fakeAndroid, newSketch, seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish, expected } = await start('faults', 9221);

const at = (d) => new Date(Date.UTC(2026, 11, d)).toISOString();
seed(mock, [{ title: '비밀 계약', body: '금액은 삼천만 원', at: at(1) }, { title: '새 앱이 쓴 메모', body: '첫 줄', at: at(2) }, { title: '깨진 메모', body: '글', at: at(3) }]);
const body = (i) => JSON.parse(mock.text(`/Journal/notes/seed-${i}.json`));
const put = (i, more) => mock.put(`/Journal/notes/seed-${i}.json`, JSON.stringify({ ...body(i), ...more, updatedAt: Date.now() }));
const notes = () => [...mock.files.values()].filter((f) => /^\/journal\/notes\//i.test(f.path)).map((f) => JSON.parse(f.data));
/** 일부러 낸 오류 */
const WHY = "Cannot read properties of undefined (reading 'width')";
expected.push(WHY);
const trap = () => {
  const real = window.matchMedia.bind(window);
  window.matchMedia = (q) => { if (window.bad && q.includes('coarse')) throw new TypeError("Cannot read properties of undefined (reading 'width')"); return real(q); };
};
const pen = async (d) => {
  const c = await d.ctx.newCDPSession(d.page);
  const to = (type, x, y) => c.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.5 });
  return async (y) => { await to('mousePressed', 400, y); for (let i = 1; i < 15; i++) await to('mouseMoved', 400 + i * 15, y + i * 2); await to('mouseReleased', 620, y + 30); await d.page.waitForTimeout(150); };
};

await step('메모에 편집기가 모르는 서식이 있을 때', async () => {
  const odd = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '첫 줄' }] }, { type: 'mindmap', attrs: { size: 3 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '그림 속의 글' }] }] }] };
  put(1, { content: odd, text: '첫 줄\n그림 속의 글' });
  put(2, { content: 'x', text: '글' });
  const { page: p, ctx, shot } = await device({ viewport: { width: 1300, height: 850 } });
  await connect(p);
  await p.locator('article', { hasText: '새 앱이 쓴 메모' }).first().click();
  const ed = p.locator('.editor .ProseMirror').first();
  await ed.waitFor();
  ok('글자가 모두 보인다', /첫 줄[\s\S]*그림 속의 글/.test(await ed.innerText()));
  ok('까닭을 알리고 고칠 수 없게 한다', await p.locator('.editor .notice', { hasText: '더 새로운 Journal' }).count() === 1 && await ed.getAttribute('contenteditable') === 'false');
  await shot('faults-1-odd');
  await ed.click();
  await p.keyboard.type('덮어쓰기');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(600);
  await synced(p);
  ok('원래 서식이 그대로 남는다', JSON.stringify(body(1).content) === JSON.stringify(odd));
  ok('본문이 깨진 메모는 덮지 않고 알린다', body(2).content === 'x' && await p.locator('article').count() >= 2);
  await ctx.close();
  put(2, { content: { type: 'doc', content: [{ type: 'paragraph' }] } });
});

await step('화면의 한 부분에서 오류가 날 때', async () => {
  const d = await device({ viewport: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, init: fakeAndroid });
  const { page: p, ctx, shot } = d;
  await p.addInitScript(trap);
  await p.reload();
  await connect(p);
  await newSketch(p);
  const line = await pen(d);
  await line(300);
  await p.locator('.sheet button[aria-label="필기 닫기"]').first().tap();
  await p.locator('.sheet').waitFor({ state: 'detached' });
  await p.evaluate(() => { window.bad = true; });
  await p.locator('.sheet-open').first().tap();
  const fence = p.locator('.fence');
  await fence.waitFor();
  ok('흰 화면 대신 까닭과 할 일을 보인다', /이 부분을 보여 주지 못했습니다/.test(await fence.innerText()) && await p.locator('.side').count() === 1);
  await shot('faults-2-fence');
  await p.evaluate(() => { navigator.clipboard.writeText = async (t) => { window.copied = t; }; });
  await fence.getByRole('button', { name: '오류 내용 복사' }).tap();
  const copied = await p.evaluate(() => window.copied);
  ok('오류 내용을 복사한다', copied.includes(WHY) && copied.includes('필기장') && /Journal \d/.test(copied), copied.slice(0, 200));
  await p.evaluate(() => { window.bad = false; });
  await fence.getByRole('button', { name: '다시 열기' }).tap();
  await p.locator('.sheet .kit').waitFor();
  ok('다시 열면 쓰던 필기장이 열린다', await fence.count() === 0);
  await p.locator('.sheet button[aria-label="필기 닫기"]').first().tap();
  await p.keyboard.press('Escape');

  const first = p.locator('article').first();
  await p.locator('article', { hasText: 'TypeError' }).first().waitFor({ timeout: 15000 });
  ok('오류가 Inbox 맨 위에 고정된 메모로 온다', /TypeError/.test(await first.innerText()), (await first.innerText()).slice(0, 80));
  await synced(p);
  const mine = notes().filter((n) => n.title.startsWith('[Journal 오류] TypeError'));
  const text = mine[0]?.text ?? '';
  ok('메모 하나로 드롭박스에 올라간다', mine.length === 1 && mine[0].pinned && !mine[0].folderId);
  ok('원본의 파일과 줄이 적힌다', /src\/sheet\/SheetView\.tsx:\d+/.test(text), text.slice(0, 900));
  for (const x of ['[오류]', '[하던 일]', '[난 때', '화면 그리기: 필기장']) ok(`${x}이 적힌다`, text.includes(x));
  ok('메모의 제목과 글, 로그인 정보는 적지 않는다', !/비밀 계약|삼천만|refresh|access-1|testkey|good-code/.test(text + mine[0].title));
  await first.click();
  await p.locator('.editor .ProseMirror').first().waitFor();
  await shot('faults-3-memo');
  await p.keyboard.press('Escape');

  // 같은 오류가 또 나면 새 메모를 만들지 않는다
  await p.evaluate(() => { for (let i = 0; i < 3; i++) setTimeout(() => { throw new RangeError('같은 오류'); }, i * 30); });
  expected.push('같은 오류');
  await p.locator('article', { hasText: 'RangeError' }).first().waitFor({ timeout: 15000 });
  await p.evaluate(() => { setTimeout(() => { throw new RangeError('같은 오류'); }, 0); });
  await p.waitForTimeout(2500);
  await synced(p);
  ok('같은 오류는 메모 하나에 모인다', notes().filter((n) => n.title.startsWith('[Journal 오류] RangeError')).length === 1);
  await ctx.close();
});

await step('필기장을 연 사이 다른 기기가 그 스케치를 지울 때', async () => {
  const d = await device({ viewport: { width: 1280, height: 800 }, isMobile: true, hasTouch: true, init: fakeAndroid });
  const { page: p, ctx, shot } = d;
  await connect(p);
  const before = new Set(notes().map((n) => n.id));
  await newSketch(p);
  const line = await pen(d);
  await line(260);
  await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); });
  for (let i = 0; i < 40 && !notes().some((n) => !before.has(n.id) && n.attachments[0]?.ink); i++) await p.waitForTimeout(200);
  const n = notes().find((x) => !before.has(x.id));
  ok('쓴 필기가 올라가 있다', !!n?.attachments[0]?.ink);
  await line(420);
  const now = Date.now() + 5000;
  mock.put(`/Journal/notes/${n.id}.json`, JSON.stringify({ ...n, attachments: [], content: { type: 'doc', content: [{ type: 'paragraph' }] }, updatedAt: now, editedAt: now }));
  await p.evaluate(() => window.dispatchEvent(new Event('online')));
  await p.locator('.sheet').waitFor({ state: 'detached', timeout: 15000 });
  await p.locator('.toast', { hasText: '새 스케치로 남겼습니다' }).waitFor();
  ok('흰 화면이 되지 않고 필기장이 닫힌다', await p.locator('.fence').count() === 0 && await p.locator('.side').count() === 1);
  await p.locator('.sheet-open').first().waitFor();
  await shot('faults-4-rescued');
  await p.locator('.sheet-open').first().tap();
  await p.locator('.sheet .kit').waitFor();
  await p.locator('.sheet button[aria-label="필기 닫기"]').first().tap();
  await p.waitForTimeout(800);
  await synced(p);
  const left = notes().find((x) => x.id === n.id);
  const ink = left.attachments[0]?.ink && JSON.parse(mock.text(`/Journal/files/${left.attachments[0].ink}`));
  ok('쓰던 획이 모두 새 스케치에 있다', left.attachments.length === 1 && left.attachments[0].id !== n.attachments[0].id && ink?.pages[0].length === 2, JSON.stringify(left.attachments));
  await ctx.close();
});

await step('안드로이드 앱이 화면 뒤에서 꺼졌을 때', async () => {
  const fault = { id: 'x1', where: '앱이 꺼짐(main)', at: Date.now() - 60_000, app: '8.5.9', facts: ['안드로이드: 14 (API 34), 가짜 기기'], name: 'NullPointerException', message: '', stack: 'at app.journal.personal.Widgets.draw(Widgets.java:12)' };
  const { page: p, ctx } = await device({ ...devices['Pixel 7'], init: fakeAndroid });
  await connect(p);
  await p.evaluate((x) => { window.phone.faults = [x]; document.dispatchEvent(new Event('visibilitychange')); }, fault);
  await p.locator('article', { hasText: 'NullPointerException' }).first().waitFor({ timeout: 15000 });
  // 메모로 적은 다음에야 앱의 기록을 지운다
  ok('다음에 열 때 메모로 남기고 앱의 기록은 지운다', await p.waitForFunction(() => window.phone.faults.length === 0, null, { timeout: 5000 }).then(() => true, () => false));
  await synced(p);
  const n = notes().find((x) => x.title.includes('NullPointerException'));
  ok('자바의 자리와 그때의 기기가 적힌다', !!n && n.pinned && ['Widgets.java:12', '가짜 기기', 'Journal 8.5.9'].every((x) => n.text.includes(x)), n?.text.slice(0, 400));
  await ctx.close();
});

await step('이 기기의 저장소가 고장 났을 때', async () => {
  const shut = await device({ viewport: { width: 1000, height: 700 }, init: () => { if (sessionStorage.getItem('fine')) return; IDBFactory.prototype.open = () => { throw new DOMException('Internal error opening backing store for indexedDB.open.', 'UnknownError'); }; } });
  const box = shut.page.locator('.fence.whole');
  await box.waitFor({ timeout: 20000 });
  ok('메모가 없는 것처럼 보이지 않고 까닭을 알린다', /메모를 열지 못했습니다[\s\S]*지워진 것은 아닙니다/.test(await box.innerText()) && await shut.page.locator('article').count() === 0);
  await shut.shot('faults-5-broken');
  await shut.page.evaluate(() => sessionStorage.setItem('fine', '1'));
  await box.getByRole('button', { name: '다시 시도' }).click();
  await shut.page.locator('.side').waitFor();
  ok('다시 시도하면 열린다', await box.count() === 0);
  await shut.ctx.close();

  const { page: p, ctx } = await device({ viewport: { width: 1300, height: 850 }, init: () => { const o = IDBFactory.prototype.open; window.dbs = []; IDBFactory.prototype.open = function (...a) { const r = o.apply(this, a); r.addEventListener('success', () => window.dbs.push(r.result)); return r; }; } });
  await connect(p);
  await p.evaluate(() => window.dbs.forEach((x) => x.close()));
  await p.locator('article', { hasText: '깨진 메모' }).first().click();
  const ed = p.locator('.editor .ProseMirror').first();
  await ed.click();
  await p.keyboard.type('끊긴 뒤에 적은 글');
  await p.waitForTimeout(900);
  await synced(p);
  ok('연결이 끊겨도 다시 이어 저장하고 올린다', body(2).text.includes('끊긴 뒤에 적은 글'), body(2).text);
  await p.reload();
  await p.locator('article', { hasText: '끊긴 뒤에 적은 글' }).first().waitFor();
  await ctx.close();
});

await step('휴대폰 크기에서', async () => {
  const { page: p, ctx, shot } = await device({ ...devices['Pixel 7'], init: () => { IDBFactory.prototype.open = () => { throw new DOMException('x', 'UnknownError'); }; } });
  await p.locator('.fence.whole').waitFor({ timeout: 20000 });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok('안내가 화면 안에 들어온다', over <= 0, `${over}px`);
  await shot('faults-6-phone');
  await ctx.close();
});
await finish();
