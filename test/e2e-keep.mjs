// 킵 가져오기와 PC용 단일 HTML(파일을 직접 연 경우) 시험: node test/e2e-keep.mjs [스크린샷 폴더]
import { zipSync, strToU8 } from 'fflate';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { startMock } from './mock-dropbox.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] ?? 'test-shots';
const mock = await startMock(8793);
mock.state.pageSize = 2000;
process.env.VITE_DBX_API = process.env.VITE_DBX_CONTENT = mock.url;
// 모의 드롭박스에서는 앱 키를 직접 적는 화면으로 시험한다. 앱 키가 든 판은 e2e-login과 e2e-ship이 본다.
process.env.VITE_DBX_KEY ??= '';
await build({ mode: 'single', logLevel: 'error', build: { outDir: 'dist-e2e-single' } });

const usec = (s) => new Date(s).getTime() * 1000;
const base = { color: 'DEFAULT', isTrashed: false, isPinned: false, isArchived: false, userEditedTimestampUsec: usec('2025-03-02T10:00:00+09:00'), createdTimestampUsec: usec('2024-01-01T09:00:00+09:00') };
const J = (o) => strToU8(JSON.stringify({ ...base, ...o }));
const many = Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`Takeout/Keep/메모 ${i}.json`, J({ title: `메모 ${i}`, textContent: `내용 ${i}`, createdTimestampUsec: base.createdTimestampUsec + i })]));
const zip = zipSync({
  'Takeout/archive_browser.html': strToU8('<html>'),
  'Takeout/Keep/Labels.txt': strToU8('업무\n'),
  'Takeout/Keep/서식.json': J({ title: '서식', textContent: '굵은 글\n둘째 줄', textContentHtml: '<p dir="ltr"><span style="font-weight:700">굵은 글</span></p><p dir="ltr"><span>둘째 줄</span></p>', color: 'CERULEAN', isPinned: true, labels: [{ name: '업무' }, { name: '집' }] }),
  'Takeout/Keep/서식.html': strToU8('<html>'),
  'Takeout/Keep/목록.json': J({ title: '목록', listContent: [{ text: '하나', isChecked: true }, { text: '둘', isChecked: false }], isArchived: true, labels: [{ name: '업무' }] }),
  'Takeout/Keep/사진.json': J({ title: '사진', textContent: '', attachments: [{ filePath: 'abc.123.jpeg', mimetype: 'image/jpeg' }, { filePath: 'gone.png', mimetype: 'image/png' }] }),
  'Takeout/Keep/abc.123.jpg': new Uint8Array(readFileSync('public/icon-192.png')),
  'Takeout/Keep/링크.json': J({ title: '링크', textContent: '볼 것', annotations: [{ title: '예시 사이트', url: 'https://example.com/a', source: 'WEBLINK' }] }),
  'Takeout/Keep/버린 것.json': J({ title: '버린 것', textContent: 'x', isTrashed: true }),
  ...many
});
const dir = mkdtempSync(join(tmpdir(), 'keep-'));
const zipPath = join(dir, 'takeout-20261224.zip');
writeFileSync(zipPath, zip);

let failed = 0;
const ok = (name, cond, extra = '') => { if (!cond) failed++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ` ${extra}`}`); };
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
await ctx.addInitScript(() => { try { localStorage.setItem('journal-solo', '1'); } catch { /* 빈 화면 */ } });
const page = await ctx.newPage();
page.setDefaultTimeout(5000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const file = `file://${resolve('dist-e2e-single/index.html')}`;
try {
  await page.goto(file);
  await page.evaluate(() => { window.open = () => null; });
  await page.getByRole('button', { name: '드롭박스 연결' }).click();
  await page.getByLabel('App key').fill('k');
  await page.getByRole('button', { name: '코드 받기' }).click();
  await page.getByLabel('드롭박스 코드').fill('good-code');
  await page.getByRole('button', { name: '연결', exact: true }).click();
  await page.getByText('연결됨').waitFor();
  ok('HTML 파일을 직접 열어도 드롭박스에 연결된다', true);

  await page.locator('.settings-tabs button', { hasText: '백업과 가져오기' }).click();
  const pick = async () => {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'zip 파일 고르기' }).click()]);
    await fc.setFiles(zipPath);
    await page.locator('.result').waitFor({ timeout: 20000 });
    return page.locator('.result').innerText();
  };
  const r1 = await pick();
  ok('메모 604개를 가져온다', r1.includes('604개를 가져왔습니다') && r1.includes('라벨이 있던 2개는 그 이름의 폴더에'), r1);
  ok('찾지 못한 첨부를 알려준다', r1.includes('찾지 못한 첨부 1개'), r1);
  await page.locator('.result').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${out}/20-keep-result.png` });
  const r2 = await pick();
  ok('다시 가져와도 겹치지 않는다', r2.includes('메모 0개') && r2.includes('604개는 건너뛰'), r2);
  await page.getByRole('button', { name: '닫기' }).click();

  const first = page.locator('article').first();
  ok('고정, 색상, 라벨(첫째는 폴더, 나머지는 태그), 굵은 글씨를 옮긴다', (await first.getAttribute('data-color')) === 'cerulean' && (await first.locator('b').innerText()) === '굵은 글' && !(await first.innerText()).includes('#업무') && await page.locator('.side-item', { hasText: '업무' }).count() >= 1 && (await first.innerText()).includes('#집'), await first.innerText());
  await page.getByLabel('Search', { exact: true }).fill('사진');
  await page.locator('article .thumbs img').waitFor();
  ok('확장자가 다른 사진도 찾아 옮긴다', true);
  await page.getByLabel('Search', { exact: true }).fill('');
  await page.locator('.side-item', { hasText: 'Archive' }).locator('.side-link').click();
  ok('보관 상태와 체크를 옮긴다', (await page.locator('article .task.done').count()) === 1 && (await page.locator('article').count()) === 1);
  await page.locator('.side-item', { hasText: 'Inbox' }).locator('.side-link').click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/21-keep-cards.png` });
  const rows = await page.locator('article').count();
  ok('메모가 많아도 나눠서 그린다', rows <= 180, String(rows));

  for (let i = 0; i < 40 && [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).length < 604; i++) await page.waitForTimeout(250);
  ok('가져온 메모가 모두 드롭박스에 올라간다', [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).length === 604);
  await page.reload();
  await page.locator('article').first().waitFor();
  ok('파일을 다시 열어도 메모와 연결이 남아 있다', await page.locator('.side .sync').waitFor().then(() => true, () => false));
} catch (e) {
  ok('진행', false, e.message.split('\n').slice(0, 5).join(' | '));
}
ok('화면 오류 없음', !errors.length, errors.join(' || '));
await browser.close();
mock.close();
console.log(failed ? `\n실패 ${failed}건` : '\n모두 통과');
process.exit(failed ? 1 : 0);
