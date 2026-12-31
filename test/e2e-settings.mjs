// 설정의 탭, 중복 메모, 사라진 메모, 메모 기록, 건너뛴 파일, 알림 연결 값 시험: node test/e2e-settings.mjs [스크린샷 폴더]
import { strToU8, zipSync } from 'fflate';
import { devices, seed, setting, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('settings', 9051);
const LONG = '준공 전 점검에서 확인할 것. 방화문 자동 폐쇄 장치와 유도등의 점등 상태를 층마다 확인하고 사진으로 남긴다. 기계실 배수 펌프는 두 대 모두 자동으로 돌려 본다.';
seed(mock, [
  { title: '회의', body: '세 시에 모임', at: '2026-12-20T10:00:00+09:00' },
  { title: '회의 (겹친 수정본)', body: '세 시에 모임', at: '2026-12-21T10:00:00+09:00' },
  { title: '점검', body: LONG, at: '2026-12-20T11:00:00+09:00' },
  { title: '점검 새로 쓴 것', body: `${LONG}\n승강기도 본다`, at: '2026-12-21T11:00:00+09:00' },
  { title: '남길 것', body: '다른 메모와 관계없는 글', at: '2026-12-19T11:00:00+09:00' },
  { title: '지울 것', body: '곧 지울 글이지만 되찾아야 한다', at: '2026-12-18T11:00:00+09:00' }
]);
const { page: P } = await device({ viewport: { width: 1280, height: 820 } });
const shot = (p, n) => p.screenshot({ path: `${process.argv[2] ?? 'test-shots'}/${n}.png` });
const { page: M } = await device({ ...devices['Pixel 7'] });
const note = (t) => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).flatMap((k) => { try { return [mock.json(k)]; } catch { return []; } }).find((n) => n.title === t);
await step('준비', async () => { await connect(P); await synced(P); await connect(M); await synced(M); });

await step('탭', async () => {
  await P.getByRole('button', { name: 'Setting' }).first().click();
  const d = P.getByRole('dialog', { name: 'Setting' });
  const names = (await d.getByRole('tab').allInnerTexts()).map((x) => x.split('\n')[0]);
  ok('비슷한 것끼리 탭으로 나뉜다', names.join() === '일반,동기화,받아 두기,메모,캘린더,알림,잠금과 암호화,찾기와 복구,백업과 가져오기,AI,단축키', names.join());
  ok('처음에는 일반이 열린다', await d.getByRole('tab', { name: '일반' }).getAttribute('aria-selected') === 'true' && await d.getByRole('heading', { name: '화면' }).count() === 1);
  await shot(P, 'set-1');
  const long = [];
  for (const n of names) {
    await d.getByRole('tab', { name: n }).click();
    const s = await d.locator('.settings-scroll').evaluate((e) => [e.scrollTop, e.scrollWidth - e.clientWidth, e.querySelectorAll('section').length]);
    if (s[0] || s[1] > 0 || !s[2]) long.push(`${n} ${s}`);
  }
  ok('탭마다 내용이 있고, 위에서 시작하며 옆으로 넘치지 않는다', !long.length, long.join(' / '));
  const box = await d.boundingBox();
  await d.getByRole('tab', { name: '일반' }).click();
  ok('탭을 바꿔도 창의 크기가 그대로다', JSON.stringify(await d.boundingBox()) === JSON.stringify(box));
  await P.keyboard.press('ArrowDown');
  ok('화살표로 탭을 옮긴다', await d.getByRole('tab', { name: '동기화' }).getAttribute('aria-selected') === 'true');
  await P.keyboard.press('Escape');
  ok('Esc로 닫는다', await d.count() === 0);
});

await step('휴대폰의 설정', async () => {
  const d = await setting(M, '동기화');
  ok('고른 것만 보이고 위에 이름이 나온다', await d.getByRole('heading', { name: '동기화', exact: true }).count() === 1 && await d.locator('.settings-tabs').count() === 0);
  await M.screenshot({ path: `${process.argv[2] ?? 'test-shots'}/set-m2.png` });
  await M.keyboard.press('Escape');
  await d.locator('.settings-tabs').waitFor();
  await shot(M, 'set-m1');
  // 이름과 그 설명은 한 덩어리로, 다른 갈래와는 떨어져 보여야 한다
  const gap = await d.locator('.settings-tabs').evaluate((l) => {
    const box = (n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect(); };
    const all = [...l.querySelectorAll('button .grow')].map((s) => [box([...s.childNodes].find((n) => n.nodeType === 3)), box(s.querySelector('small'))]);
    return { near: Math.max(...all.map(([n, w]) => w.top - n.bottom)), far: Math.min(...all.slice(1).map(([n], i) => n.top - all[i][1].bottom)), lines: [...l.querySelectorAll('button')].filter((b) => parseFloat(getComputedStyle(b).borderBottomWidth) > 0).length, n: all.length };
  });
  ok('이름과 설명은 붙고, 갈래 사이는 넓게 벌어져 가는 줄로 나뉜다', gap.near <= 6 && gap.far >= 26 && gap.lines === gap.n - 1, JSON.stringify(gap));
  ok('뒤로 가면 목록이고, 한 번 더 뒤로 가면 닫힌다', await d.locator('.settings-tabs button').count() >= 10);
  await M.keyboard.press('Escape');
  await M.waitForTimeout(300);
  ok('닫혔다', await d.count() === 0);
});

await step('이 기기의 이름', async () => {
  const d = await setting(P, '동기화');
  const box = d.getByLabel('이 기기의 이름');
  await P.waitForFunction(() => document.querySelector('[aria-label="이 기기의 이름"]')?.value);
  ok('처음에는 기기의 종류로 부른다', /PC [(]크롬[)]$|맥/.test(await box.inputValue()), await box.inputValue());
  await box.fill('회사 PC');
  await d.getByRole('button', { name: '저장' }).click();
  await P.getByText('이 기기의 이름을 정했습니다').waitFor();
});

await step('중복 메모', async () => {
  await (await setting(P, '찾기와 복구')).getByRole('button', { name: '중복 메모 찾기' }).click();
  const d = P.getByRole('dialog', { name: '중복 메모' });
  await d.getByText('중복 1묶음, 의심 1묶음을 찾았습니다').waitFor();
  const [same, near] = [d.getByRole('group', { name: /^중복/ }), d.getByRole('group', { name: /^의심/ })];
  ok('똑같은 것은 원래 것을 남기도록 골라 둔다', await same.locator('.twin.off').innerText().then((t) => t.includes('겹친 수정본')) && await same.getByRole('button', { name: '1개 삭제' }).isEnabled());
  ok('의심은 아무것도 고르지 않고 까닭을 적는다', await near.locator('.twin.off').count() === 0 && /비슷합니다|들어 있습니다/.test(await near.locator('.twins-head').innerText()), await near.locator('.twins-head').innerText());
  const [a, b] = await Promise.all([0, 1].map((i) => near.locator('.twin').nth(i).boundingBox()));
  ok('두 글을 나란히 놓고 창만 위아래로 넘긴다', Math.abs(a.y - b.y) < 2 && b.x >= a.x + a.width && await d.evaluate((e) => [...e.querySelectorAll('.broad-scroll *')].every((x) => x.scrollHeight <= x.clientHeight + 2 || getComputedStyle(x).overflowY === 'visible')), JSON.stringify([a, b]));
  ok('한쪽에만 있는 줄을 색칠한다', (await near.locator('mark').allInnerTexts()).join() === '승강기도 본다');
  await shot(P, 'set-2');
  await same.getByRole('button', { name: '1개 삭제' }).click();
  await same.waitFor({ state: 'detached' });
  await synced(P);
  ok('고른 것만 Deleted로 간다', note('회의 (겹친 수정본)').trashed && !note('회의').trashed);
  await near.getByRole('button', { name: '모두 남기기' }).click();
  await near.waitFor({ state: 'detached' });
  await d.getByRole('button', { name: '다시 찾기' }).click();
  await d.getByText('중복된 메모가 없습니다').waitFor();
  ok('모두 남긴 것은 다시 나오지 않는다', !note('점검').trashed && !note('점검 새로 쓴 것').trashed);
  await P.keyboard.press('Escape');
  ok('Esc는 넓은 창부터 닫는다', await d.count() === 0 && await P.getByRole('dialog', { name: 'Setting' }).count() === 1);
  await P.keyboard.press('Escape');
});

await step('완전히 지운 메모를 되찾는다', async () => {
  await M.locator('article', { hasText: '지울 것' }).first().waitFor();
  await P.locator('article', { hasText: '지울 것' }).first().click({ modifiers: ['Control'] });
  await P.keyboard.press('Control+d');
  await P.locator('.side-item', { hasText: 'Deleted' }).locator('.side-link').click();
  await P.getByRole('button', { name: 'Deleted 비우기' }).click();
  await P.locator('article', { hasText: '지울 것' }).waitFor({ state: 'detached' });
  await synced(P);
  await P.waitForTimeout(300);
  ok('드롭박스에서도 지워졌다', !note('지울 것') && !!mock.json('/journal/gone.json').gone['seed-5']);
  await synced(M);
  ok('휴대폰에서도 없어진다', await M.locator('article', { hasText: '지울 것' }).count() === 0);

  // 버린 것과 보관한 것도 한 줄에 모인다
  await P.locator('.side-item', { hasText: 'Inbox' }).locator('.side-link').click();
  for (const [name, key] of [['점검 새로 쓴 것', 'Control+d'], ['남길 것', 'Control+e']]) {
    await P.locator('article', { hasText: name }).first().click({ modifiers: ['Control'] });
    await P.keyboard.press(key);
    await P.locator('article', { hasText: name }).waitFor({ state: 'detached' });
  }
  await (await setting(P, '찾기와 복구')).getByRole('button', { name: '사라진 메모 보기' }).click();
  const d = P.getByRole('dialog', { name: '사라진 메모와 메모 기록' });
  const row = d.locator('.lost li', { hasText: '지울 것' });
  await row.getByText('곧 지울 글이지만').waitFor();
  const say = await row.innerText();
  ok('언제 어느 기기가 지웠는지와 글이 함께 나온다', say.includes('회사 PC') && say.includes('완전히 지움'), say);
  const [bin, away] = [d.locator('.lost li.trash'), d.locator('.lost li.away')];
  ok('버린 것과 보관한 것도 함께 나온다', /점검 새로 쓴 것/.test(await bin.innerText()) && /Deleted로 옮김/.test(await bin.innerText()) && /남길 것/.test(await away.innerText()) && /Archive로 옮김/.test(await away.innerText()), `${await bin.allInnerTexts()} / ${await away.allInnerTexts()}`);
  await shot(P, 'set-3a');
  await d.getByRole('button', { name: /^Deleted \d/ }).click();
  ok('까닭으로 골라 본다', await row.count() === 0 && await d.locator('.lost li').count() === 1);
  await bin.getByRole('button', { name: /되살리기/ }).click();
  await bin.waitFor({ state: 'detached' });
  await d.getByRole('button', { name: /^보관과 이동 \d/ }).click();
  await away.getByRole('button', { name: /Inbox로 꺼내기/ }).click();
  await away.waitFor({ state: 'detached' });
  ok('그 자리에서 되돌린다', await d.getByText('해당하는 메모가 없습니다').count() === 1);
  await d.getByRole('button', { name: /^모두 \d/ }).click();
  await d.getByRole('button', { name: '드롭박스에서 더 찾기' }).click();
  await d.getByText(/지운 파일에서 메모 \d+개를 찾아/).waitFor();
  await d.getByLabel('사라진 메모에서 검색').fill('곧 지울');
  ok('글로도 찾는다', await d.locator('.lost li').count() === 1, String(await d.locator('.lost li').count()));
  await shot(P, 'set-3');
  await row.getByRole('button', { name: /되살리기/ }).click();
  await row.waitFor({ state: 'detached' });
  await synced(P);
  await P.waitForTimeout(200);
  ok('드롭박스에 돌아온다', note('지울 것')?.trashed === false);
  await synced(M);
  await M.locator('article', { hasText: '지울 것' }).first().waitFor();
  ok('휴대폰에도 돌아온다', true);
});

await step('메모 기록', async () => {
  const d = P.getByRole('dialog', { name: '사라진 메모와 메모 기록' });
  await d.getByRole('button', { name: '메모 기록' }).click();
  await d.getByRole('button', { name: '지움과 되살림' }).click();
  await d.locator('.log li', { hasText: '되살림' }).first().waitFor();
  const rows = await d.locator('.log li:not(.log-day)').allInnerTexts();
  const flat = rows.map((r) => r.replace(/\s+/g, ' '));
  ok('지우고 되살린 일이 새것부터 나온다', /지울 것 되살림 사라진 메모 찾기에서 되살렸습니다/.test(flat[0]) && flat.some((r) => /지울 것 완전히 지움/.test(r) && r.includes('회사 PC')) && flat.some((r) => /회의 \(겹친 수정본\) Deleted로 옮김 중복 메모를 정리했습니다/.test(r)), flat.join(' / '));
  ok('지운 기기의 기록이 있으면 다른 기기에서 없어진 줄은 되풀이하지 않는다', !flat.some((r) => r.includes('이 기기에서도 없앰')), flat.join(' / '));
  await shot(P, 'set-4');
  await d.locator('.log').getByRole('button', { name: '지울 것' }).first().click();
  ok('제목을 누르면 그 메모가 열린다', await P.locator('.editor').getByLabel('제목', { exact: true }).inputValue() === '지울 것' && await P.getByRole('dialog', { name: 'Setting' }).count() === 0);
  await P.keyboard.press('Escape');
});

await step('읽지 못하는 파일', async () => {
  mock.put('/Journal/notes/broken.json', '{"id":"broken","tit');
  mock.put('/Journal/notes/good.json', JSON.stringify({ ...note('남길 것'), id: 'good', title: '함께 온 메모' }));
  await P.locator('.side-item', { hasText: 'Inbox' }).locator('.side-link').click();
  await synced(P);
  const item = P.locator('.side-link.sync');
  await P.locator('.side-link.sync.bad').waitFor();
  await P.locator('article', { hasText: '함께 온 메모' }).first().waitFor();
  ok('나머지는 받고, 왼쪽 메뉴에 표시가 난다', (await item.getAttribute('aria-label')).includes('파일 1개를 동기화하지 못했습니다'), await item.getAttribute('aria-label'));
  await item.click();
  const d = P.getByRole('dialog', { name: 'Setting' });
  await d.getByRole('heading', { name: '건너뛴 파일 1개' }).waitFor();
  ok('누르면 어떤 파일인지, 왜인지 나온다', (await d.locator('.bads').innerText()).includes('/journal/notes/broken.json') && (await d.locator('.bads').innerText()).includes('깨져'), await d.locator('.bads').innerText());
  await shot(P, 'set-5');
  mock.removePath('/Journal/notes/broken.json');
  await d.getByRole('button', { name: '다시 해 보기' }).click();
  await d.getByRole('heading', { name: '건너뛴 파일 1개' }).waitFor({ state: 'detached' });
  ok('고쳐지면 표시가 사라진다', await P.locator('.side-link.sync.bad').count() === 0);
});

await step('알림 연결 값', async () => {
  const d = await setting(P, '알림');
  await d.getByText('GitHub에서 보내는 방법').click();
  await P.evaluate(() => { window.open = (u) => ((window.__auth = u), null); });
  await d.getByRole('button', { name: '연결 값 만들기' }).click();
  await d.getByLabel('알림용 드롭박스 코드').fill('good-code');
  const url = new URL(await P.evaluate(() => window.__auth));
  ok('쓰기 권한만 청한다', url.searchParams.get('scope') === 'files.content.write' && url.searchParams.get('token_access_type') === 'offline', url.search);
  await d.getByRole('button', { name: '확인', exact: true }).click();
  await d.getByRole('button', { name: '연결 값 복사' }).click();
  const v = await P.evaluate(() => navigator.clipboard.readText());
  ok("'앱키:토큰' 한 줄이 복사된다", (process.env.LIVE ? /^[a-z0-9]{10,}:refresh-ok$/ : /^testkey:refresh-ok$/).test(v), v);
  ok('화면에는 값이 그대로 보이지 않는다', !(await d.innerText()).includes('refresh-ok'));
  await d.locator('.alert-key').evaluate((e) => e.scrollIntoView());
  await shot(P, 'set-6');
  await P.keyboard.press('Escape');
});
/** 안드로이드 앱의 꾸러미를 흉내 낸 것. more: 크기를 늘리는 바이트 */
const apk = (version, more = 10) => Buffer.from(zipSync({ 'AndroidManifest.xml': strToU8('x'), 'assets/public/version.json': strToU8(JSON.stringify({ version })), 'classes.dex': [new Uint8Array(more).map((_, i) => i * 7), { level: 0 }] }));
const APP = '/Journal/app/';
await step('설치 파일을 드롭박스에 넣기', async () => {
  mock.put(`${APP}second.json`, '{"그대로":1}');
  const d = await setting(P, '일반');
  const box = d.getByRole('group', { name: '설치 파일 넣기' });
  await box.getByText('지금은 설치 파일이 들어 있지 않습니다').waitFor();
  const drop = async (name, bytes) => {
    const dt = await P.evaluateHandle(([n, b]) => { const t = new DataTransfer(); t.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], n)); return t; }, [name, bytes.toString('base64')]);
    await box.dispatchEvent('dragover', { dataTransfer: dt });
    await box.dispatchEvent('drop', { dataTransfer: dt });
  };
  const files = () => [...mock.files.values()].map((f) => f.path).filter((p) => p.toLowerCase().startsWith(APP.toLowerCase())).sort();
  await drop('사진.apk', Buffer.from('설치 파일이 아니다'));
  await box.getByRole('alert').waitFor();
  ok('설치 파일이 아니면 올리지 않고 알린다', (await box.getByRole('alert').innerText()).includes('설치 파일이 아니거나') && files().length === 1, files().join());
  await drop('다른 앱.apk', Buffer.from(zipSync({ 'AndroidManifest.xml': strToU8('x') })));
  await box.getByText('Journal의 설치 파일이 아닙니다').waitFor();
  ok('다른 앱의 설치 파일도 올리지 않는다', files().length === 1);
  const one = apk('99.1.0', 5_000_000);
  await drop('journal-9 (1).apk', one);
  await box.getByText('99.1.0을 넣었습니다').waitFor();
  ok('안에 적힌 버전의 이름으로 온전히 올라간다', files().join() === `${APP}journal-99.1.0.apk,${APP}second.json` && mock.files.get(`${APP}journal-99.1.0.apk`.toLowerCase()).data.equals(one), files().join());
  ok('들어 있는 것을 알려 준다', (await box.innerText()).includes('지금 들어 있는 것: 99.1.0'));
  await box.scrollIntoViewIfNeeded();
  await shot(P, 'set-7');
  const [fc] = await Promise.all([P.waitForEvent('filechooser'), box.getByRole('button', { name: '파일 고르기' }).click()]);
  await fc.setFiles({ name: 'journal-99.1.0.apk', mimeType: 'application/vnd.android.package-archive', buffer: one });
  await box.getByText('99.1.0은 이미 들어 있습니다').waitFor();
  ok('같은 파일은 다시 올리지 않는다', files().length === 2);
  ok('다른 파일은 그대로 둔다', mock.text(`${APP}second.json`) === '{"그대로":1}');
  await P.keyboard.press('Escape');
});
await finish();
