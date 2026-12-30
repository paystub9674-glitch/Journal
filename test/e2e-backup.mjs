// 백업과 되살리기 시험: node test/e2e-backup.mjs [스크린샷 폴더]
import { readFileSync } from 'node:fs';
import { devices, setting, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('backup', 8876);
// 다른 기기에서 35일 전에 백업했다
mock.put('/Journal/meta.json', JSON.stringify({ v: 1, folders: [], tags: [], feeds: [], vault: null, answered: [], tidy: null, backup: Date.now() - 35 * 86_400_000 - 60_000 }));
/** 메뉴 단추의 빨간 점과 메뉴 맨 위의 백업 */
const late = (page) => page.evaluate(() => ({
  dot: getComputedStyle(document.querySelector('.burger'), '::after').backgroundColor === 'rgb(229, 52, 42)', title: document.querySelector('.burger').title,
  item: document.querySelector('.side-link.late')?.innerText.replace(/\s+/g, ' ') ?? '', first: !!document.querySelector('.side nav .side-link')?.matches('.late')
}));

const PW = 'long-enough-1';
/** 저장할 자리를 묻는 창은 시험에서 누를 수 없으므로 브라우저 안의 저장 공간에 있는 파일을 골랐다고 친다 */
const picks = (page) => page.addInitScript(() => {
  window.showSaveFilePicker = async (o) => {
    window.asked = o.suggestedName;
    if (window.refuse) throw new DOMException('no', 'AbortError');
    return (await navigator.storage.getDirectory()).getFileHandle('picked.zip', { create: true });
  };
});
const settings = async (page) => {
  await setting(page, '백업과 가져오기');
  await page.getByRole('button', { name: '백업 만들기' }).scrollIntoViewIfNeeded();
};
/** 잠시 뒤에 나타날 글 */
const seen = (loc) => loc.waitFor().then(() => true, () => false);
const field = (page, name) => page.getByLabel(name, { exact: true });
const picked = (page) => page.evaluate(async () => {
  const f = await (await (await navigator.storage.getDirectory()).getFileHandle('picked.zip')).getFile();
  const u = new Uint8Array(await f.arrayBuffer());
  let s = '';
  for (let i = 0; i < u.length; i += 30000) s += String.fromCharCode(...u.subarray(i, i + 30000));
  return btoa(s);
});

const pc = await device({ viewport: { width: 1280, height: 860 } });
const P = pc.page;
const tab = await device({ ...devices['Pixel 7'] });
const T = tab.page;
let zip;
await step('백업 만들기', async () => {
  await picks(P);
  await P.reload();
  await connect(P);
  for (const [t, b] of [['현장 회의', '3층 배관 옮기기'], ['장보기', '우유']]) {
    await P.getByRole('button', { name: '새 메모' }).first().click();
    await P.locator('.ProseMirror-focused').waitFor();
    await P.getByLabel('제목', { exact: true }).fill(t);
    await P.locator('.ProseMirror').click();
    await P.keyboard.type(b);
    if (t === '현장 회의') {
      const [fc] = await Promise.all([P.waitForEvent('filechooser'), P.getByRole('button', { name: /파일 첨부/ }).click()]);
      await fc.setFiles({ name: '큰 파일.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(3_000_000, 'journal') });
      await P.getByText('큰 파일.bin').first().waitFor();
    }
    await P.locator('.editor-top').getByRole('button', { name: '닫기' }).click();
  }
  await synced(P);
  await connect(T);
  await synced(T);
  for (const [n, p] of [['PC', P], ['휴대폰', T]]) {
    await p.locator('.burger.late').waitFor();
    const l = await late(p);
    ok(`${n}: 한 달이 넘으면 메뉴 단추에 빨간 점이 뜨고 메뉴에 백업이 생긴다`, l.dot && l.title.includes('백업한 지 한 달') && l.item === '백업 35일 전', l);
  }
  await pc.shot('b0-late');
  await T.locator('.burger').tap();
  await T.locator('.side-link.late').waitFor();
  await T.waitForTimeout(350);
  await tab.shot('b0-late-phone');
  await T.locator('.side-link.late').tap();
  ok('누르면 백업하는 자리가 열린다', await seen(T.getByRole('dialog', { name: 'Setting' }).getByRole('button', { name: '백업 만들기' })));
  await T.getByRole('dialog', { name: 'Setting' }).getByLabel('닫기').click();
  await P.locator('.side-link.late').click();
  await P.getByRole('button', { name: '백업 만들기' }).click();
  const go = P.getByRole('button', { name: '저장할 곳 고르기' });
  await field(P, '백업 암호').fill('한글로적은암호열두글자입니다');
  await field(P, '백업 암호 한 번 더').fill('한글로적은암호열두글자입니다');
  await go.click();
  ok('한글 암호는 받지 않는다', await seen(P.getByText('영문, 숫자, 기호로')));
  await field(P, '백업 암호').fill('short');
  await go.click();
  ok('짧은 암호는 받지 않는다', await seen(P.getByText('12자 이상으로 정해')));
  await P.getByRole('button', { name: '암호 만들어 주기' }).click();
  await P.getByRole('button', { name: '복사', exact: true }).waitFor();
  const made = await field(P, '백업 암호').inputValue();
  ok('만들어 준 암호가 두 칸에 들어가고 보인다', made.length === 29 && made === await field(P, '백업 암호 한 번 더').inputValue() && await field(P, '백업 암호').getAttribute('type') === 'text', made.length);
  await pc.shot('b1-make');
  await field(P, '백업 암호').fill(PW);
  await field(P, '백업 암호 한 번 더').fill(PW);
  await go.click();
  ok('적어 두었다고 표시해야 만든다', await seen(P.getByText('암호를 적어 두었는지')));
  await P.getByText('암호를 따로 적어 두었습니다').click();
  await P.evaluate(() => (window.refuse = true));
  await go.click();
  await P.waitForTimeout(300);
  ok('저장할 곳을 고르지 않으면 그대로 있다', await go.isVisible() && await field(P, '백업 암호').inputValue() === PW);
  await P.evaluate(() => (window.refuse = false));
  await go.click();
  await P.getByText('저장된 파일을 다시 읽어').waitFor({ timeout: 30000 });
  await pc.shot('b2-made');
  ok('무엇을 담았는지 알린다', await P.getByText(/메모 2개, 첨부 1개/).isVisible());
  ok('파일 이름에 날짜가 있다', /^Journal-backup-\d{4}-\d\d-\d\d\.zip$/.test(await P.evaluate(() => window.asked)));
  zip = Buffer.from(await picked(P), 'base64');
  ok('제목이 드러나지 않는다', zip.length > 1000 && !zip.includes(Buffer.from('회의')) && !zip.includes(Buffer.from('배관')), zip.length);
  await P.getByRole('button', { name: '닫기', exact: true }).last().click();
  ok('마지막으로 백업한 때가 남는다', await P.getByText('모든 기기에서 마지막으로 백업한 때').isVisible());
  const l = await late(P);
  ok('백업하면 점과 메뉴의 백업이 사라진다', !l.dot && !l.item, l);
  for (let i = 0; i < 60 && JSON.parse(mock.text('/Journal/meta.json')).backup < Date.now() - 600_000; i++) await P.waitForTimeout(250);
  await T.reload();
  await synced(T);
  await T.locator('.burger.late').waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
  const t = await late(T);
  ok('다른 기기에서도 사라진다', !t.dot && !t.item, t);
});

await step('저장할 자리를 고를 수 없는 브라우저', async () => {
  await P.evaluate(() => delete window.showSaveFilePicker);
  await P.evaluate(() => (window.showSaveFilePicker = undefined));
  await P.getByRole('button', { name: '백업 만들기' }).click();
  await field(P, '백업 암호').fill(PW);
  await field(P, '백업 암호 한 번 더').fill(PW);
  await P.getByText('암호를 따로 적어 두었습니다').click();
  const [d] = await Promise.all([P.waitForEvent('download'), P.getByRole('button', { name: '저장할 곳 고르기' }).click()]);
  ok('내려받은 파일로 저장된다', readFileSync(await d.path()).subarray(0, 2).toString() === 'PK' && d.suggestedFilename().startsWith('Journal-backup'), d.suggestedFilename());
});

const m = await device({ ...devices['Galaxy S24'] ?? devices['Pixel 7'] });
const M = m.page;
await step('다른 기기에서 되살리기', async () => {
  await settings(M);
  await M.getByRole('button', { name: '백업에서 되살리기' }).click();
  const [fc] = await Promise.all([M.waitForEvent('filechooser'), M.getByRole('button', { name: '백업 파일 고르기' }).click()]);
  await fc.setFiles({ name: 'Journal-backup-2026-12-24.zip', mimeType: 'application/zip', buffer: zip });
  await field(M, '백업 암호 또는 복구 열쇠').fill('wrong-password');
  await M.getByRole('button', { name: '열기', exact: true }).click();
  await M.getByText('비밀번호가 맞지 않습니다').waitFor();
  await field(M, '백업 암호 또는 복구 열쇠').fill(PW);
  await M.getByRole('button', { name: '열기', exact: true }).click();
  await M.getByText('에 만든 백업입니다').waitFor();
  await m.shot('b3-open');
  await M.getByRole('button', { name: '되살리기', exact: true }).click();
  await M.getByText('없던 메모를 되살렸습니다').waitFor();
  await m.shot('b4-back');
  ok('두 개를 되살렸다', await M.locator('.result').getByText('2개').isVisible());
  await M.getByRole('dialog', { name: 'Setting' }).getByLabel('닫기').click();
  await M.getByText('현장 회의').first().waitFor();
  await M.getByText('현장 회의').first().click();
  await M.getByText('큰 파일.bin').first().waitFor();
  ok('본문과 첨부가 있다', await M.locator('.ProseMirror').innerText().then((t) => t.includes('3층 배관 옮기기')));
});

if (process.env.BIG) await step('큰 첨부', async () => {
  await picks(P);
  await P.reload();
  await P.getByText('장보기').first().click();
  const [fc] = await Promise.all([P.waitForEvent('filechooser'), P.getByRole('button', { name: /파일 첨부/ }).click()]);
  const big = Buffer.alloc(200e6);
  for (let i = 0; i < big.length; i += 4) big.writeUInt32LE((Math.imul(i, 2654435761) ^ (i >>> 7)) >>> 0, i);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(`${process.env.BIG}/big.bin`, big);
  await fc.setFiles(`${process.env.BIG}/big.bin`);
  await P.getByText('big.bin').first().waitFor({ timeout: 60000 });
  await P.locator('.editor-top').getByRole('button', { name: '닫기' }).click();
  await settings(P);
  await P.getByRole('button', { name: '백업 만들기' }).click();
  await field(P, '백업 암호').fill(PW);
  await field(P, '백업 암호 한 번 더').fill(PW);
  await P.getByText('암호를 따로 적어 두었습니다').click();
  const t = Date.now();
  await P.getByRole('button', { name: '저장할 곳 고르기' }).click();
  await P.waitForTimeout(1500);
  await pc.shot('b5-busy');
  await P.getByText('저장된 파일을 다시 읽어').waitFor({ timeout: 120000 });
  console.log('200MB', `${(Date.now() - t) / 1000}초`);
});

await finish();
