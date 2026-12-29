// 겹친 글 견주고 고르기 시험: node test/e2e-forks.mjs [스크린샷 폴더]
import { devices, seed, setting, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('forks', 9301);
const at = '2026-12-20T10:00:00+09:00';
const later = '2026-12-21T10:00:00+09:00';
const same = Array.from({ length: 20 }, (_, i) => `같은 줄 ${i + 1}`).join('\n');
const pair = (id, title, a, b, more = {}, tied = true) => [
  { id, title, body: a, at, ...more },
  { id: `${id}-copy`, title: `${title} (겹친 수정본)`, body: b, at: later, ...(tied ? { copyOf: id } : {}) }
];
// 겹친 수정본에만 사진이 있는 메모
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
const p = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
mock.put('/Journal/files/red.png', PNG);
seed(mock, [
  ...pair('one', '공정 회의', `오전 회의는 10시에 시작\n장소는 3층\n${same}\n끝`, `오전 회의는 11시에 시작\n장소는 3층\n${same}\n준비물은 노트북\n끝`),
  ...pair('two', '자재 목록', '시멘트 열 포\n모래 두 차', '시멘트 스무 포\n모래 두 차'),
  ...pair('three', '전화 내용', '거래처 전화\n월요일에 다시', '거래처 전화\n화요일에 다시', {}, false),
  ...pair('four', '읽기만', '그대로 둘 글', '바뀐 글', { readOnly: true }),
  ...pair('five', '똑같은 글', '같은 내용', '같은 내용'),
  ...pair('six', '잠글 글', '비밀 하나\n비밀 둘', '비밀 하나\n비밀 셋'),
  { id: 'live', title: '함께 고칠 글', body: '처음 글', at }
]);
const pc = await device({ viewport: { width: 1280, height: 860 } });
const phone = await device({ ...devices['Pixel 7'] });
const [P, M] = [pc.page, phone.page];
const out = process.argv[2] ?? 'test-shots';
const shot = (p, n) => p.screenshot({ path: `${out}/${n}.png` });
const note = (id) => mock.json(`/journal/notes/${id}.json`);
const all = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => mock.json(k));
const board = (p) => p.getByRole('dialog', { name: '겹친 글 견주기' });
const card = (p, t) => p.locator('article', { hasText: t }).first();
const undo = (p) => p.getByRole('button', { name: '되돌리기', exact: true });
const said = (p, t) => p.getByText(t).first().waitFor();

await step('준비', async () => { await connect(P); await synced(P); await connect(M); await synced(M); });

await step('개수와 목록', async () => {
  const gear = P.getByRole('button', { name: /^Setting/ }).first();
  ok('메뉴의 Setting에 겹친 글의 개수가 보인다', await gear.locator('.count').innerText() === '6', await gear.innerText());
  await shot(P, 'fork-0-menu');
  const d = await setting(P, '동기화');
  ok('탭에도 개수가 보이고 맨 위에 나온다', await d.locator('.settings-tabs button.on .count').innerText() === '6' && (await d.locator('.settings-scroll h3').first().innerText()).startsWith('겹친 글'));
  ok('적어 둔 짝이 없는 옛 사본도 찾는다', await d.getByRole('button', { name: '전화 내용 견주기' }).count() === 1);
  await shot(P, 'fork-1-list');
});

await step('줄마다 골라 합치기', async () => {
  const d = await setting(P, '동기화');
  await d.getByRole('button', { name: '공정 회의 견주기' }).click();
  const b = board(P);
  await b.getByText('다른 곳이 2곳 있습니다').waitFor();
  ok('바뀐 낱말에만 표시한다', (await b.locator('mark').allInnerTexts()).map((x) => x.trim()).join() === '10시에,11시에', (await b.locator('mark').allInnerTexts()).join());
  ok('길게 이어지는 같은 줄은 접는다', await b.getByRole('button', { name: /같은 줄 \d+개 펼치기/ }).count() === 1 && await b.getByText('같은 줄 10', { exact: true }).count() === 0);
  await shot(P, 'fork-2-board');
  await b.getByRole('button', { name: /펼치기/ }).click();
  ok('누르면 모두 보인다', await b.getByText('같은 줄 10', { exact: true }).count() === 2);
  const [x, y] = [b.locator('.fork-cell.a'), b.locator('.fork-cell.b')];
  ok('처음에는 메모의 줄과 한쪽에만 있는 줄이 골라져 있다', await x.first().getAttribute('aria-pressed') === 'true' && await y.first().getAttribute('aria-pressed') === 'false' && await y.last().getAttribute('aria-pressed') === 'true');
  await x.first().click();
  await y.first().click();
  await b.getByRole('button', { name: '고른 줄로 합치기' }).click();
  await b.waitFor({ state: 'detached' });
  await said(P, '고른 줄로 합쳤습니다');
  await synced(P);
  const n = note('one');
  ok('고른 줄로 메모를 적는다', n.text === `오전 회의는 11시에 시작\n장소는 3층\n${same}\n준비물은 노트북\n끝`, n.text);
  ok('제목은 메모의 것이고 겹친 수정본은 Deleted로 간다', n.title === '공정 회의' && note('one-copy').trashed && note('one-copy').text.includes('11시에'));
  ok('목록에서 빠지고 개수가 준다', await d.getByRole('button', { name: '공정 회의 견주기' }).count() === 0 && await d.locator('.settings-tabs button.on .count').innerText() === '5');
});

await step('오른쪽만 남기고 되돌리기', async () => {
  const d = await setting(P, '동기화');
  await d.getByRole('button', { name: '자재 목록 견주기' }).click();
  await board(P).getByRole('button', { name: '오른쪽만 남기기' }).click();
  await said(P, '겹친 수정본의 글을 남겼습니다');
  await synced(P);
  ok('메모에 겹친 수정본의 글이 적힌다', note('two').text === '시멘트 스무 포\n모래 두 차' && note('two').title === '자재 목록', JSON.stringify([note('two').title, note('two').text]));
  ok('메모에 있던 글은 Deleted에 있다', note('two-copy').trashed && note('two-copy').text === '시멘트 열 포\n모래 두 차', note('two-copy').text);
  await undo(P).last().click();
  await d.getByRole('button', { name: '자재 목록 견주기' }).waitFor();
  await synced(P);
  ok('되돌리면 두 글이 모두 처음으로 돌아온다', note('two').text === '시멘트 열 포\n모래 두 차' && !note('two-copy').trashed && note('two-copy').text === '시멘트 스무 포\n모래 두 차', JSON.stringify([note('two').text, note('two-copy').text, note('two-copy').trashed]));
  await d.getByRole('button', { name: '자재 목록 견주기' }).click();
  await board(P).getByRole('button', { name: '왼쪽만 남기기' }).click();
  await said(P, '메모의 글을 남겼습니다');
  await synced(P);
  ok('왼쪽만 남기면 겹친 수정본만 지운다', note('two').text === '시멘트 열 포\n모래 두 차' && note('two-copy').trashed);
});

await step('둘 다 남기기와 읽기 모드', async () => {
  const d = await setting(P, '동기화');
  await d.getByRole('button', { name: '전화 내용 견주기' }).click();
  await board(P).getByRole('button', { name: '둘 다 남기기' }).click();
  await said(P, '둘 다 남겼습니다');
  await synced(P);
  ok('둘 다 남기면 다시 묻지 않는다', !note('three').trashed && !note('three-copy').trashed && note('three-copy').copyOf === '' && await d.getByRole('button', { name: '전화 내용 견주기' }).count() === 0);
  await d.getByRole('button', { name: '읽기만 견주기' }).click();
  const b = board(P);
  await b.getByRole('button', { name: '왼쪽만 남기기' }).waitFor();
  ok('읽기 모드인 메모의 글은 바꾸지 못하고 까닭을 알려 준다', await b.getByRole('button', { name: '오른쪽만 남기기' }).isDisabled() && await b.getByRole('button', { name: '고른 줄로 합치기' }).isDisabled() && /읽기 모드/.test(await b.getByRole('button', { name: '고른 줄로 합치기' }).getAttribute('title')));
  await P.keyboard.press('Escape');
  await b.waitFor({ state: 'detached' });
  ok('Esc는 견주는 창만 닫는다', await d.count() === 1);
  await d.getByRole('button', { name: '똑같은 글 견주기' }).click();
  await b.getByText('똑같습니다').waitFor();
  await b.getByRole('button', { name: '겹친 수정본 지우기' }).click();
  await b.waitFor({ state: 'detached' });
  await synced(P);
  ok('똑같으면 겹친 수정본만 지우면 된다', note('five-copy').trashed && !note('five').trashed);
  await P.keyboard.press('Escape');
});

await step('잠겨진 메모', async () => {
  const lock = async (title, first) => {
    await card(P, title).click();
    await P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
    await P.getByRole('button', { name: '메모 잠금' }).click();
    if (first) {
      await P.getByLabel('비밀번호', { exact: true }).fill('secret1');
      await P.getByLabel('비밀번호 확인').fill('secret1');
      await P.getByRole('button', { name: '만들기' }).click();
    }
    await P.locator('.editor .lock-note').waitFor({ timeout: 15000 });
    await P.keyboard.press('Escape');
    await P.waitForTimeout(300);
  };
  // 겹친 수정본에 사진을 넣고, 원래 메모만 잠근다
  const c = note('six-copy');
  mock.put('/Journal/notes/six-copy.json', JSON.stringify({ ...c, content: { type: 'doc', content: [p('비밀 하나'), p('비밀 셋'), { type: 'photo', attrs: { attId: 'red.png' } }] }, attachments: [{ id: 'red.png', name: 'red.png', mime: 'image/png', size: PNG.length }], updatedAt: c.updatedAt + 1000 }));
  await synced(P);
  await P.locator('article', { hasText: '비밀 둘' }).first().waitFor();
  await lock('비밀 둘', true);
  await synced(P);
  await P.reload();
  const d = await setting(P, '동기화');
  await d.getByRole('button', { name: '잠글 글 견주기' }).click();
  const b = board(P);
  await b.getByLabel('비밀번호', { exact: true }).waitFor();
  ok('잠겨진 메모는 비밀번호를 넣기 전에는 글이 보이지 않는다', !(await b.innerText()).includes('비밀 셋') && await b.locator('.fork-cell').count() === 0);
  await b.getByLabel('비밀번호', { exact: true }).fill('secret1');
  await b.getByRole('button', { name: '열기' }).click();
  await b.getByText('다른 곳이 2곳 있습니다').waitFor();
  await b.locator('.fork-shot img').waitFor();
  await shot(P, 'fork-6-lock');
  await b.locator('.fork-cell.b').first().click();
  await b.getByRole('button', { name: '고른 줄로 합치기' }).click();
  await b.waitFor({ state: 'detached' });
  await synced(P);
  const n = note('six');
  const a = n.attachments[0];
  const file = a && mock.files.get(`/journal/files/${a.id}`.toLowerCase());
  ok('합친 뒤에도 잠겨 있고 글이 새지 않는다', n.locked && !!n.enc && !n.content && !JSON.stringify(n).includes('비밀'), JSON.stringify(n).slice(0, 300));
  ok('가져온 사진은 새 파일로 잠가 저장한다', !!a && a.enc === true && a.id !== 'red.png' && !!file && !Buffer.from(file.data).includes(PNG.subarray(0, 8)), JSON.stringify(a));
  ok('겹친 수정본의 사진은 그대로 있다', note('six-copy').trashed && mock.files.has('/journal/files/red.png'));
  await d.getByRole('button', { name: '닫기' }).first().click();
  await d.waitFor({ state: 'detached' });
  await P.locator('article', { hasText: '잠글 글' }).first().click();
  await P.locator('.ProseMirror').waitFor();
  const text = await P.locator('.ProseMirror').innerText();
  ok('열면 고른 줄과 사진이 모두 있다', ['비밀 하나', '비밀 둘', '비밀 셋'].every((x) => text.includes(x)) && await P.locator('.ProseMirror img').first().evaluate(async (e) => { for (let i = 0; i < 40 && !e.naturalWidth; i++) await new Promise((f) => setTimeout(f, 50)); return e.naturalWidth; }) === 10, text);
  await P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  await P.getByRole('button', { name: '이전 버전' }).click();
  await P.locator('.version-list > button').first().waitFor();
  await P.locator('.version-list > button').first().click();
  await P.waitForTimeout(300);
  ok('합치기 전의 글이 이전 버전에 있다', /비밀 둘/.test(await P.locator('.version-view').innerText()) && !/비밀 셋/.test(await P.locator('.version-view').innerText()), await P.locator('.version-view').innerText());
  await P.keyboard.press('Escape');
  await P.keyboard.press('Escape');
});

await step('두 기기에서 함께 고치면', async () => {
  await synced(M);
  await phone.ctx.setOffline(true);
  const write = async (p, t) => {
    await card(p, '함께 고칠 글').click();
    await p.locator('.ProseMirror p').first().click();
    await p.keyboard.press('End');
    await p.keyboard.type(t);
    await p.waitForTimeout(900);
    await p.locator('.editor').getByRole('button', { name: '닫기' }).first().click();
    await p.waitForTimeout(300);
  };
  await write(P, ' PC에서');
  await synced(P);
  await write(M, ' 휴대폰에서');
  await phone.ctx.setOffline(false);
  await synced(M);
  const c = all().find((n) => n.copyOf === 'live');
  ok('밀려난 글이 어느 메모의 것인지 적힌 채 따로 남는다', !!c && c.title === '함께 고칠 글 (겹친 수정본)' && [c.text, note('live').text].sort().join() === '처음 글 PC에서,처음 글 휴대폰에서', JSON.stringify([c?.text, note('live').text]));
});

await step('휴대폰의 메모에서 견주기', async () => {
  await card(M, '함께 고칠 글').waitFor();
  const own = M.locator('article', { hasText: '함께 고칠 글' }).filter({ hasNotText: '겹친 수정본' }).first();
  await own.click();
  await M.getByText('겹친 글이 있습니다').waitFor();
  await shot(M, 'fork-3-phone-note');
  await M.getByRole('button', { name: '견주기', exact: true }).click();
  const b = board(M);
  await b.getByRole('button', { name: '아래쪽만 남기기' }).waitFor();
  const [x, y] = [await b.locator('.fork-cell.a').first().boundingBox(), await b.locator('.fork-cell.b').first().boundingBox()];
  ok('휴대폰에서는 위아래로 놓인다', y.y >= x.y + x.height, JSON.stringify([x, y]));
  const wide = await b.locator('.fork-scroll').evaluate((e) => e.scrollWidth - e.clientWidth);
  const foot = await b.locator('.fork-foot').boundingBox();
  ok('옆으로 넘치지 않고 단추가 화면 안에 있다', wide <= 0 && foot.y + foot.height <= M.viewportSize().height + 1, `${wide} ${JSON.stringify(foot)}`);
  await shot(M, 'fork-4-phone-board');
  await b.locator('.fork-cell.b').first().click();
  await b.getByRole('button', { name: '고른 줄로 합치기' }).click();
  await b.waitFor({ state: 'detached' });
  await M.waitForTimeout(400);
  const body = await M.locator('.ProseMirror').innerText();
  ok('열려 있는 메모에 합친 글이 바로 보인다', body.includes('PC에서') && body.includes('휴대폰에서') && await M.getByText('겹친 글이 있습니다').count() === 0, body);
  await synced(M);
  ok('드롭박스에도 합친 글이 있다', note('live').text.includes('PC에서') && note('live').text.includes('휴대폰에서') && all().find((n) => n.copyOf === 'live').trashed);
  await M.locator('.editor').getByRole('button', { name: '닫기' }).first().click();
  await synced(P);
  ok('다른 기기에서도 정리된 것으로 보인다', await P.getByRole('button', { name: /^Setting/ }).first().locator('.count').innerText() === '1');
});

await step('겹친 수정본을 열어 견주기', async () => {
  const d = await setting(P, '동기화');
  await d.getByRole('button', { name: '읽기만 견주기' }).waitFor();
  await P.keyboard.press('Escape');
  await d.waitFor({ state: 'detached' });
  await card(P, '읽기만 (겹친 수정본)').click();
  await P.locator('.fork-bar').getByText('과 겹친 글입니다').waitFor();
  await shot(P, 'fork-5-copy');
  await P.locator('.fork-bar').getByRole('button', { name: '견주기' }).click();
  await board(P).getByRole('button', { name: '왼쪽만 남기기' }).click();
  await board(P).waitFor({ state: 'detached' });
  await P.waitForTimeout(400);
  ok('겹친 수정본이 지워지면 원래 메모가 열린다', (await P.locator('.ProseMirror').innerText()).includes('그대로 둘 글'), await P.locator('.ProseMirror').innerText());
  await P.keyboard.press('Escape');
  ok('모두 정리하면 개수가 사라진다', await P.getByRole('button', { name: /^Setting/ }).first().locator('.count').count() === 0);
});
await finish();
