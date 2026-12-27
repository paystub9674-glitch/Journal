// 움직임과 진동 시험: node test/e2e-motion.mjs [스크린샷 폴더]
import { devices, fakeAndroid, seed, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('motion', 8991);
seed(mock, Array.from({ length: 30 }, (_, i) => ({ title: `메모 ${i}`, body: `내용 ${i}\n둘째 줄`, at: `2026-10-${String(28 - (i % 28)).padStart(2, '0')}T09:00:00+09:00`, ...(i === 5 ? { archived: true, archivedAt: 1 } : {}) })));
/** 카드에서 넘친 글의 끝을 흐리는 것은 늘 붙어 있고 시간이 지나도 바뀌지 않으므로 움직임으로 세지 않는다 */
const STILL = 'cut-text';
/** 지금 하는 일 동안의 움직임을 적는다 */
const watch = (p) => p.evaluate((still) => {
  window.seen = [];
  const f = () => { for (const a of document.getAnimations()) if (a.animationName !== still) window.seen.push(`${document.documentElement.dataset.move ?? ''}|${a.effect?.pseudoElement ?? a.effect?.target?.className ?? ''}|${a.animationName ?? 'js'}`); window.seenRaf = requestAnimationFrame(f); };
  cancelAnimationFrame(window.seenRaf);
  f();
}, STILL);
const seen = (p) => p.evaluate(() => [...new Set(window.seen)]);
const calmNow = (p) => p.waitForFunction((still) => !document.documentElement.dataset.move && document.getAnimations().every((a) => a.animationName === still), STILL);
const opts = { ...devices['Galaxy S24'] ?? devices['Pixel 7'], reducedMotion: 'no-preference' };
const ph = await device({ ...opts, init: fakeAndroid });
const p = ph.page;
await connect(p);
await synced(p);

await step('메모가 제자리에서 펼쳐지고 접힌다', async () => {
  await calmNow(p);
  await watch(p);
  const row = p.locator('.notes article', { hasText: '메모 3' }).first();
  await row.tap();
  await p.locator('.editor').waitFor();
  await p.waitForTimeout(90);
  await ph.shot('m1-open');
  let s = await seen(p);
  ok('누른 메모와 열린 메모를 잇는다', s.some((x) => x.startsWith('open|::view-transition-old(note)')) && s.some((x) => x.startsWith('open|::view-transition-new(note)')), s.join(' '));
  await calmNow(p);
  ok('끝나면 붙인 이름을 치운다', await p.evaluate(() => ![...document.querySelectorAll('*')].some((e) => e.style?.viewTransitionName)));
  await watch(p);
  await p.locator('.editor-top .icon').first().tap();
  await p.locator('.editor').waitFor({ state: 'detached' });
  await p.waitForTimeout(80);
  await ph.shot('m2-close');
  s = await seen(p);
  ok('닫으면 그 자리로 돌아간다', s.some((x) => x.startsWith('close|::view-transition-new(note)')), s.join(' '));
  // 움직이는 동안에도 누를 수 있다
  await p.locator('.notes article', { hasText: '메모 4' }).first().tap();
  await p.locator('.editor').waitFor();
  await p.evaluate(() => window.goBack());
  await p.locator('.editor').waitFor({ state: 'detached' });
  await calmNow(p);
});

await step('움직이는 동안 눌러도 듣는다', async () => {
  const at = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const card = p.locator('.notes article', { hasText: '메모 4' }).first();
  const spot = await at(card);
  const moving = () => p.waitForFunction(() => document.documentElement.dataset.move && document.getAnimations().some((a) => a.effect?.pseudoElement?.includes('note')));
  await card.tap();
  await p.locator('.editor').waitFor();
  const back = await at(p.locator('.editor-top .icon').first());
  await calmNow(p);
  await p.touchscreen.tap(...back);
  await moving();
  await p.touchscreen.tap(...spot);
  await p.locator('.editor').waitFor();
  ok('접히는 동안 누른 메모가 열린다', await p.getByLabel('제목', { exact: true }).inputValue() === '메모 4');
  await moving();
  await p.touchscreen.tap(...back);
  await p.locator('.editor').waitFor({ state: 'detached' });
  ok('펼쳐지는 동안 화살표를 누르면 닫힌다', true);
  await calmNow(p);
  const c = await ph.ctx.newCDPSession(p);
  await card.tap();
  await p.locator('.editor').waitFor();
  await calmNow(p);
  await p.touchscreen.tap(...back);
  await moving();
  const t = (type, y) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 180, y }] });
  await t('touchStart', 600);
  for (let i = 1; i <= 12; i++) { await t('touchMove', 600 - i * 30); await p.waitForTimeout(12); }
  await t('touchEnd');
  ok('접히는 동안 목록을 넘길 수 있다', await p.locator('.notes').evaluate((e) => e.scrollTop) > 200, `${await p.locator('.notes').evaluate((e) => e.scrollTop)}`);
  await p.waitForTimeout(700);
  await p.locator('.notes').evaluate((e) => e.scrollTo(0, 0));
  await calmNow(p);
});

await step('새 메모와 화면 전환', async () => {
  await watch(p);
  await p.locator('.fab').last().tap();
  await p.locator('.ProseMirror').waitFor();
  // 움직임은 화면이 바뀐 다음 장면에서 시작한다
  for (let i = 0; i < 40 && !(await seen(p)).some((x) => x.includes('note-up')); i++) await p.waitForTimeout(25);
  ok('새 메모는 아래에서 올라온다', (await seen(p)).some((x) => x.includes('note-up')), (await seen(p)).join(' '));
  await p.locator('.ProseMirror').fill('빨리 적은 글');
  await p.locator('.editor-top .icon').first().tap();
  await p.locator('.notes article', { hasText: '빨리 적은 글' }).waitFor();
  await calmNow(p);
  await watch(p);
  await p.getByRole('button', { name: '메뉴', exact: true }).tap();
  await p.locator('.side').getByRole('button', { name: /^Archive/ }).tap();
  await p.locator('.notes article', { hasText: '메모 5' }).waitFor();
  await p.waitForTimeout(60);
  const s = await seen(p);
  ok('다른 목록은 살짝 올라오며 나타난다', s.some((x) => x.includes('|notes ')), s.join(' '));
  await p.getByRole('button', { name: '메뉴', exact: true }).tap();
  await p.locator('.side').getByRole('button', { name: /^Inbox/ }).tap();
  await p.locator('.notes article', { hasText: '메모 3' }).first().waitFor();
  await calmNow(p);
});

await step('들고 놓을 때 떤다', async () => {
  const c = await ph.ctx.newCDPSession(p);
  const touch = (type, x, y) => c.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const calls = () => p.evaluate(() => window.calls.haptic.splice(0).join());
  await p.getByRole('button', { name: '보기와 정렬' }).tap();
  await p.locator('.popover').getByRole('button', { name: '목록형' }).tap();
  if (!await p.locator('.popover').count()) await p.getByRole('button', { name: '보기와 정렬' }).tap();
  await p.locator('.popover').getByRole('button', { name: '사용자 지정' }).tap();
  await p.locator('.popover').waitFor({ state: 'detached' });
  await p.waitForTimeout(400);
  await calls();
  const at = async (i) => { const b = await p.locator('.notes article').nth(i).boundingBox(); return [b.x + 120, b.y + b.height - 8]; };
  const names = async () => (await p.locator('.notes article').allInnerTexts()).map((t) => t.split('\n')[0]);
  const was = await names();
  let [x, y] = await at(1);
  const [, y2] = await at(3);
  await watch(p);
  await touch('touchStart', x, y);
  await p.waitForTimeout(450);
  ok('들면 떤다', await calls() === 'lift');
  for (let i = 1; i <= 8; i++) await touch('touchMove', x, y + ((y2 - y) * i) / 8);
  await touch('touchEnd');
  await p.waitForTimeout(120);
  ok('놓으면 떤다', await calls() === 'drop');
  const now = await names();
  ok('놓은 자리로 옮겨진다', now[3] === was[1] && now[1] === was[2], JSON.stringify([was.slice(0, 4), now.slice(0, 4)]));
  const s = await seen(p);
  ok('다른 메모가 미끄러져 비켜 준다', s.some((v) => /\|card.*\|js/.test(v)), s.join(' '));
  await p.locator('.head.select button').first().tap().catch(() => {});
  await p.waitForTimeout(300);
  [x, y] = await at(1);
  await touch('touchStart', x, y);
  await p.waitForTimeout(450);
  await touch('touchMove', x, y - 20);
  await touch('touchMove', x, 12);
  await touch('touchEnd');
  ok('놓을 수 없는 곳이면 살짝만 떤다', await calls() === 'lift,back');
});

await step('움직임을 줄인 기기', async () => {
  const q = await device({ ...opts, reducedMotion: 'reduce' });
  await connect(q.page);
  await synced(q.page);
  await watch(q.page);
  await q.page.locator('.notes article').first().tap();
  await q.page.locator('.editor').waitFor();
  await q.page.locator('.editor-top .icon').first().tap();
  await q.page.waitForTimeout(60);
  ok('움직이지 않고 바로 바뀐다', (await seen(q.page)).length === 0, (await seen(q.page)).join(' '));
});
await finish();
