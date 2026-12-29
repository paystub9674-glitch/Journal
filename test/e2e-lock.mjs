// PC 웹 잠금 시험: node test/e2e-lock.mjs [스크린샷 폴더]
import { devices, fakeAndroid, seed, setting, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('lock', 8941);
seed(mock, [
  { title: '비밀 회의', body: '아무도 모르는 이야기', at: '2026-12-02T09:00:00Z' },
  ...Array.from({ length: 600 }, (_, i) => ({ title: `메모 ${i}`, body: `아무도 모르는 줄 ${i} `.repeat(30), at: '2026-12-01T09:00:00Z' }))
]);
const PW = 'correct horse 1';
const pc = await device({ viewport: { width: 1280, height: 820 } });
const P = pc.page;
const box = (p) => p.getByLabel('브라우저 잠금 암호');
const open = async (p, pw = PW) => { await box(p).fill(pw); await p.getByRole('button', { name: '열기' }).click(); };
const settings = async (p) => { await setting(p, '잠금'); await p.getByRole('heading', { name: '브라우저 잠금' }).scrollIntoViewIfNeeded(); };
const part = (p) => p.locator('section', { hasText: 'Journal을 열 때 암호를 묻고' });
/** 저장소에 적힌 그대로 */
const raw = (p) => p.evaluate(async () => {
  const d = await new Promise((f, x) => { const r = indexedDB.open('journal'); r.onsuccess = () => f(r.result); r.onerror = x; });
  let out = JSON.stringify({ ...localStorage });
  const dec = new TextDecoder();
  for (const s of d.objectStoreNames) {
    const all = await new Promise((f) => { const r = d.transaction(s).objectStore(s).getAll(); r.onsuccess = () => f(r.result); });
    for (const v of all) out += JSON.stringify(v, (_, x) => (x instanceof Uint8Array ? dec.decode(x) : x)) + (v?.blob ? dec.decode(await v.blob.arrayBuffer()) : '');
  }
  d.close();
  return out;
});

await step('켜기', async () => {
  await connect(P);
  await P.locator('article', { hasText: '비밀 회의' }).waitFor();
  await synced(P);
  ok('잠금을 켜기 전에도 저장소에 글을 그대로 적지 않는다', !(await raw(P)).includes('아무도 모르는'));
  await settings(P);
  await part(P).getByRole('button', { name: '잠금 켜기' }).click();
  await P.getByLabel('새 암호', { exact: true }).fill('짧음');
  await P.getByLabel('암호 한 번 더').fill('짧음');
  await part(P).getByRole('button', { name: '잠금 켜기' }).click();
  ok('짧은 암호는 받지 않는다', await part(P).getByText('8자 이상으로').count() === 1);
  await pc.shot('660-lock-form');
  await P.getByLabel('새 암호', { exact: true }).fill(PW);
  await P.getByLabel('암호 한 번 더').fill(PW);
  const t = Date.now();
  await part(P).getByRole('button', { name: '잠금 켜기' }).click();
  await part(P).getByRole('button', { name: '지금 잠그기' }).waitFor({ timeout: 15000 });
  ok('메모 600개도 금방 끝난다', Date.now() - t < 6000, `${Date.now() - t}ms`);
  await pc.shot('661-lock-on');
  const r = await raw(P);
  ok('메모, 드롭박스 연결 정보가 모두 암호화된다', !r.includes('아무도 모르는') && !r.includes('비밀 회의') && !/refresh/.test(r), r.slice(0, 200));
  await P.keyboard.press('Escape');
});

await step('다시 열기', async () => {
  await P.locator('article', { hasText: '비밀 회의' }).click();
  await P.locator('.ProseMirror').click();
  await P.keyboard.press('End');
  await P.keyboard.type(' 마지막 글자');
  // 치자마자 잠근다
  await P.keyboard.press('Alt+l');
  await box(P).waitFor();
  await pc.shot('662-locked');
  ok('잠그면 글이 화면에 남지 않는다', !(await P.content()).includes('비밀 회의'));
  ok('치던 글도 암호화해 두었다', !(await raw(P)).includes('마지막 글자'));
  await open(P, 'wrong password');
  await P.getByText('암호가 맞지 않습니다').waitFor();
  const t = Date.now();
  await open(P);
  await P.locator('article', { hasText: '비밀 회의' }).waitFor({ timeout: 10000 });
  ok('암호로 연다', Date.now() - t < 4000, `${Date.now() - t}ms`);
  await P.locator('.title-input').waitFor();
  ok('보던 메모가 다시 열린다', await P.locator('.title-input').inputValue() === '비밀 회의');
  await P.keyboard.press('Escape');
  await P.locator('.editor').waitFor({ state: 'detached' });
  ok('잠그기 직전에 친 글이 남아 있다', (await P.locator('article', { hasText: '비밀 회의' }).innerText()).includes('마지막 글자'));
  await synced(P);
  ok('드롭박스에는 그대로 올라간다', mock.json([...mock.files.keys()].find((k) => k.startsWith('/journal/notes/') && mock.json(k).title === '비밀 회의')).text.includes('마지막 글자'));
});

await step('여러 탭', async () => {
  const Q = await pc.ctx.newPage();
  await Q.goto(P.url());
  await box(Q).waitFor();
  ok('새 탭도 암호를 묻는다', await Q.locator('article').count() === 0);
  // 다른 탭에서 저장하는 동안에도 치던 암호가 남아 있어야 한다
  await box(Q).fill('corr');
  await P.getByRole('button', { name: '새 메모' }).first().click();
  await P.keyboard.type('두 탭을 함께 쓰기', { delay: 30 });
  await P.keyboard.press('Escape');
  await synced(P);
  await Q.waitForTimeout(500);
  ok('다른 탭에서 저장해도 치던 암호가 지워지지 않는다', await box(Q).inputValue() === 'corr', await box(Q).inputValue());
  await open(Q);
  await Q.locator('article').first().waitFor();
  await P.getByRole('button', { name: '잠그기', exact: true }).click();
  await Promise.all([box(P).waitFor(), box(Q).waitFor()]);
  ok('한 탭에서 잠그면 모두 잠긴다', true);
  await Q.close();
  await open(P);
  await P.locator('article').first().waitFor();
});

await step('저절로 잠기기', async () => {
  await P.reload();
  await box(P).waitFor();
  await P.clock.install();
  await P.reload();
  await open(P);
  await P.locator('article').first().waitFor();
  await P.clock.runFor(14 * 60_000);
  ok('정한 시간이 지나기 전에는 그대로다', await box(P).count() === 0);
  await P.mouse.move(300, 300);
  await P.clock.runFor(14 * 60_000);
  ok('마우스를 움직이면 다시 센다', await box(P).count() === 0);
  await P.clock.runFor(2 * 60_000);
  await box(P).waitFor();
  ok('쓰지 않으면 잠긴다', true);
});

await step('바꾸고 끄기', async () => {
  await open(P);
  await P.locator('article').first().waitFor();
  await settings(P);
  await part(P).getByLabel('쓰지 않으면 잠그기').selectOption('60');
  await part(P).getByRole('button', { name: '암호 바꾸기' }).click();
  await P.getByLabel('지금 암호').last().fill(PW);
  await P.getByLabel('새 암호', { exact: true }).fill('another horse 2');
  await part(P).getByRole('button', { name: '바꾸기', exact: true }).click();
  await part(P).getByRole('button', { name: '잠금 끄기' }).click();
  await P.getByLabel('지금 암호').last().fill(PW);
  await part(P).getByRole('button', { name: '잠금 끄기' }).click();
  ok('옛 암호로는 끌 수 없다', await part(P).getByText('지금 암호가 맞지 않습니다').waitFor().then(() => true, () => false));
  // 다른 탭이 열려 있어도 끈 뒤에 읽지 못하는 것이 남지 않는다
  const Q = await pc.ctx.newPage();
  await Q.goto(P.url());
  await open(Q, 'another horse 2');
  await Q.locator('article', { hasText: '비밀 회의' }).click();
  await Q.locator('.ProseMirror').click();
  await Q.keyboard.type('다른 탭의 글 ');
  await P.getByLabel('지금 암호').last().fill('another horse 2');
  await part(P).getByRole('button', { name: '잠금 끄기' }).click();
  await part(P).getByRole('button', { name: '잠금 켜기' }).waitFor({ timeout: 15000 });
  await P.reload();
  await P.locator('article', { hasText: '비밀 회의' }).waitFor();
  ok('끄면 암호 없이 열리고, 글은 그대로 적히지 않는다', await box(P).count() === 0 && !(await raw(P)).includes('아무도 모르는'));
  // 방금 친 글은 다른 탭에서 쓰는 중일 수 있어 3초 뒤에 되살린다
  ok('다른 탭에서 쓰던 글도 남아 있다', await Q.locator('article', { hasText: '다른 탭의 글' }).waitFor({ timeout: 9000 }).then(() => true, () => false));
  await Q.close();
});

await step('암호를 잊었을 때', async () => {
  await settings(P);
  await part(P).getByRole('button', { name: '잠금 켜기' }).click();
  await P.getByLabel('새 암호', { exact: true }).fill(PW);
  await P.getByLabel('암호 한 번 더').fill(PW);
  await part(P).getByRole('button', { name: '잠금 켜기' }).click();
  await part(P).getByRole('button', { name: '지금 잠그기' }).click({ timeout: 15000 });
  await P.getByRole('button', { name: '암호를 잊었습니다' }).click();
  await pc.shot('663-lost');
  await P.getByRole('button', { name: '모두 지우고 다시 시작' }).click();
  await P.getByRole('main', { name: '로그인' }).waitFor();
  ok('모두 지우고 로그인 화면으로 돌아간다', await P.locator('article').count() === 0 && await box(P).count() === 0);
  await P.evaluate(() => localStorage.setItem('journal-solo', '1'));
  await P.reload();
  await connect(P);
  await P.locator('article', { hasText: '비밀 회의' }).waitFor({ timeout: 15000 });
  ok('드롭박스에 다시 연결하면 메모가 돌아온다', true);
});

await step('휴대폰 앱', async () => {
  const m = await device({ ...devices['Galaxy S9+'], viewport: { width: 393, height: 800 }, init: fakeAndroid });
  await setting(m.page, '잠금');
  ok('앱에는 지문 잠금이 있으므로 브라우저 잠금이 없다', await m.page.getByRole('heading', { name: '브라우저 잠금' }).count() === 0 && await m.page.getByRole('heading', { name: '메모 잠금' }).count() === 1);
});
await finish();
