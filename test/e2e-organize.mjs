// 폴더 트리, 키워드, 캘린더, 제안, 두 메모 편집 시험: node test/e2e-organize.mjs [스크린샷 폴더]
import { addFolder, devices, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('organize', 8815);
const W = '/업무위키/';
mock.put(`${W}00_운영규칙.md`, '# 업무위키 운영규칙\n');

const pc = await device({ viewport: { width: 1280, height: 820 } });
const P = pc.page;
const NOW = new Date('2026-12-24T10:00:00+09:00');
await P.clock.install({ time: NOW });
await P.reload();
const side = (t) => P.locator('.side-item', { hasText: t }).first();
const link = (t) => side(t).locator('.side-link').click();
/** 메모 메뉴의 키워드 */
const words = async () => { await P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click(); await P.locator('.note-menu .menu-item', { hasText: '키워드' }).click(); await P.getByLabel('키워드 추가').waitFor(); };
const write = async (title, body, stay = false) => {
  await P.getByRole('button', { name: '새 메모' }).first().click();
  // 새 메모는 커서를 본문에 두므로 그 뒤에 적는다
  await P.locator('.ProseMirror-focused').waitFor();
  await P.getByLabel('제목', { exact: true }).fill(title);
  await P.locator('.ProseMirror').click();
  await P.keyboard.type(body);
  await P.waitForTimeout(500);
  if (!stay) await P.keyboard.press('Escape');
};
const notes = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => mock.json(k));
const drag = async (from, to, wait = 0) => {
  const a = await from.boundingBox();
  await P.mouse.move(a.x + 30, a.y + a.height / 2);
  await P.mouse.down();
  await P.mouse.move(a.x + 50, a.y + a.height / 2 + 12, { steps: 4 });
  const b = await to().boundingBox();
  await P.mouse.move(b.x + 60, b.y + b.height / 2, { steps: 6 });
  if (wait) await P.waitForTimeout(wait);
  return async () => { await P.mouse.up(); await P.waitForTimeout(200); };
};

await step('왼쪽 순서와 접기', async () => {
  await connect(P);
  const t = (await P.locator('.side-scroll').innerText()).split('\n').map((x) => x.trim()).filter(Boolean);
  const at = ['Inbox', 'Reminders', 'Recent', 'Calendar', 'Proposal', 'To do', 'Notes', 'Tag', 'Diary', 'Wiki', 'Archive', 'Deleted'].map((x) => t.indexOf(x));
  ok('To do, Notes, Tag, Wiki 순서로 놓인다', at.every((x, i) => x >= 0 && (!i || x > at[i - 1])), t.join());
  await P.getByRole('button', { name: 'Wiki', exact: true }).click();
  await P.getByRole('button', { name: 'Tag', exact: true }).click();
  await P.waitForTimeout(150);
  await P.reload();
  await P.locator('.side-scroll').waitFor();
  await P.waitForTimeout(300);
  ok('업무위키와 태그를 접으면 다시 열어도 접혀 있다', await side('매뉴얼').count() === 0 && await P.getByRole('button', { name: 'Tag', exact: true }).getAttribute('aria-expanded') === 'false');
  await P.getByRole('button', { name: 'Tag', exact: true }).click();
});

await step('폴더 안의 폴더', async () => {
  await addFolder(P, ['Notes'], '공사');
  const path = ['공사', '2층', '회의실', '가벽'];
  for (let i = 1; i < path.length; i++) await addFolder(P, ['Notes', ...path.slice(0, i)], path[i]);
  for (const x of path.slice(0, 3)) await P.getByRole('button', { name: `${x} 펼치기` }).click();
  const depth = await side('가벽').evaluate((e) => parseInt(e.style.paddingLeft));
  ok('폴더를 네 단계까지 이어 만든다', depth === 42, String(depth));
  await write('현장 실측', '12월 30일까지 견적 제출');
  await write('업체 연락처', '김 소장');
  await write('단가표', '석고보드 두 겹');
  await P.getByRole('button', { name: '공사 접기' }).click();
  ok('접으면 아래가 모두 숨는다', await side('회의실').count() === 0);
  const drop = await drag(P.locator('article', { hasText: '현장 실측' }), () => side('공사'), 900);
  ok('접힌 폴더 위에 머물면 펼쳐진다', await side('2층').count() === 1);
  for (const name of ['2층', '회의실', '가벽']) {
    const b = await side(name).boundingBox();
    await P.mouse.move(b.x + 80, b.y + b.height / 2, { steps: 5 });
    await P.waitForTimeout(name === '가벽' ? 100 : 800);
  }
  await pc.shot('80-tree-drag');
  await drop();
  ok('놓으면 잠깐 펼쳤던 폴더가 다시 접힌다', await side('가벽').count() === 0 && await side('2층').count() === 0 && await side('공사').locator('.count').count() === 0);
  for (const name of ['공사', '2층', '회의실']) await P.getByRole('button', { name: `${name} 펼치기` }).click();
  ok('끌어서 깊은 폴더에 넣는다', await side('가벽').locator('.count').innerText() === '1');
  await link('가벽');
  ok('왼쪽에는 폴더만 보이고 메모는 오른쪽 목록에 보인다', await P.locator('.side', { hasText: '현장 실측' }).count() === 0 && await P.locator('article', { hasText: '현장 실측' }).count() === 1);
  await (await drag(P.locator('article', { hasText: '현장 실측' }), () => side('2층')))();
  ok('목록에서 끌어 다른 폴더로 옮긴다', await side('가벽').locator('.count').count() === 0 && await side('2층').locator('.count').innerText() === '1');
});

await step('알림과 원래 폴더', async () => {
  await link('2층');
  await P.locator('article', { hasText: '현장 실측' }).click();
  await P.locator('.editor').getByRole('button', { name: '리마인더', exact: true }).click();
  await P.getByRole('button', { name: /내일 아침/ }).click();
  await P.keyboard.press('Escape');
  await P.waitForTimeout(200);
  await P.clock.setSystemTime(new Date('2026-12-25T09:01:00+09:00'));
  await P.reload();
  await P.locator('article').first().waitFor();
  ok('다시 열면 하위 폴더는 접혀 있다', await side('공사').count() === 1 && await side('2층').count() === 0);
  await P.getByRole('button', { name: '공사 펼치기' }).click();
  ok('알림이 울리면 폴더에서 Inbox 맨 위로 나온다', (await P.locator('article').first().innerText()).includes('현장 실측') && await side('2층').locator('.count').count() === 0);
  await pc.shot('81-surfaced');
  await P.locator('article').first().click();
  await P.locator('.editor').getByRole('button', { name: '보관' }).click();
  await P.waitForTimeout(250);
  ok('보관을 누르면 원래 폴더로 돌아간다', await P.getByText('‘2층’ 폴더로 돌려놓았습니다').count() === 1 && await side('2층').locator('.count').innerText() === '1');
});

await step('키워드', async () => {
  await P.locator('article', { hasText: '업체 연락처' }).click();
  await words();
  await P.getByLabel('키워드 추가').fill('목공, 협력사');
  await P.keyboard.press('Enter');
  await P.waitForTimeout(150);
  ok('쉼표로 끊어 여러 키워드를 붙인다', await P.locator('.chip.word').count() === 2);
  await P.getByRole('button', { name: '키워드 목공 빼기' }).click();
  await P.keyboard.press('Escape');
  await P.keyboard.press('Escape');
  await P.getByLabel('Search', { exact: true }).fill('협력사');
  await P.waitForTimeout(200);
  ok('키워드로 메모를 찾는다', await P.locator('article').count() === 1 && (await P.locator('article').innerText()).includes('업체 연락처'));
  await P.getByLabel('Search', { exact: true }).fill('목공');
  await P.waitForTimeout(200);
  ok('뺀 키워드로는 찾아지지 않는다', await P.locator('article').count() === 0);
  await P.getByLabel('찾기 지우기').click();
});

await step('Calendar', async () => {
  await link('Calendar');
  ok('본문에 날짜가 적혀 있기만 한 메모는 달력에 나오지 않는다', await P.locator('.cal-item', { hasText: '견적 제출' }).count() === 0);
  await P.getByRole('button', { name: /^12월 28일 .요일/ }).click();
  await P.locator('.day-pop').getByRole('button', { name: '이날 알림' }).click();
  // 새 메모는 열리면서 커서를 본문에 둔다. 그 전에 채우면 글이 본문으로 들어간다
  await P.locator('.editor .ProseMirror-focused').waitFor();
  await P.getByLabel('제목', { exact: true }).fill('자재 주문');
  await P.waitForTimeout(500);
  await P.locator('.editor').getByRole('button', { name: '리마인더', exact: true }).click();
  ok('할 일로 올리는 단추가 없다', await P.locator('.reminder-menu').count() === 1 && await P.getByText('할 일').count() === 0);
  await P.keyboard.press('Escape');
  await P.keyboard.press('Escape');
  await synced(P);
  ok('고른 날 08시에 알림이 울리는 메모를 만든다', await P.locator('.cal-item.reminder', { hasText: '자재 주문' }).count() === 1 && notes().find((n) => n.title === '자재 주문').reminder.at === Date.parse('2026-12-28T08:00:00+09:00'));
  ok('메모를 닫으면 그날의 목록으로 돌아온다', await P.locator('.day-pop').count() === 1);
  await pc.shot('82-calendar');
  await P.keyboard.press('Escape');
  await P.locator('.day-pop').waitFor({ state: 'detached' });
  await synced(P);
});

await step('Claude 제안', async () => {
  // 메모를 기록으로 내보낸 뒤 예약 작업이 제안 파일을 남긴 상황
  await P.getByRole('button', { name: /^Wiki/ }).click();
  await link('모든 기록');
  await P.getByRole('button', { name: '지금 정리' }).click();
  await P.getByText('기록을 모두 보냈습니다').waitFor();
  await synced(P);
  const id = (t) => notes().find((n) => n.title === t).record.ids[0];
  mock.put(`${W}06_제안/2026-12-25_1950.json`, JSON.stringify({
    키워드: [{ 기록: id('단가표'), 키워드: ['석고보드', '내장재'] }],
    '할 일': [{ 기록: id('업체 연락처'), 날짜: '2026-12-31', 내용: '김 소장에게 전화' }],
    연관: [{ 기록: [id('단가표'), id('현장 실측')], 까닭: '둘 다 같은 벽을 다룬다' }],
    패턴: [{ 제목: '견적이 늘 월말에 몰린다', 내용: '세 달째 같은 일이 있었다', 기록: [id('현장 실측')] }],
    분류: [{ 기록: [id('단가표')], 폴더: '공사/자료', 까닭: '공사 단가' }]
  }));
  await synced(P);
  await P.waitForTimeout(300);
  ok('제안이 온 수를 보여 준다', await side('Proposal').locator('.count').innerText() === '4');
  await link('Proposal');
  await pc.shot('83-suggest');
  await P.locator('.suggestion', { hasText: '같은 벽' }).getByRole('button', { name: '서로 잇기' }).click();
  await P.locator('.suggestion', { hasText: '공사 / 자료' }).getByRole('button', { name: '옮기기' }).click();
  await P.locator('.suggestion', { hasText: '월말' }).getByRole('button', { name: '확인했음' }).click();
  await P.waitForTimeout(300);
  ok('답한 제안은 사라진다', await P.locator('.suggestion').count() === 1);
  ok('없는 폴더는 만들어 옮긴다', await side('자료').locator('.count').innerText() === '1');
  await P.locator('.suggestion', { hasText: '전화' }).getByRole('button', { name: '리마인더 걸기' }).click();
  await P.waitForTimeout(300);
  ok('날짜를 찾아 준 제안은 리마인더가 된다', await P.locator('.suggestion').count() === 0);
  await link('Calendar');
  ok('그 리마인더가 달력에 보인다', await P.locator('.cal-day[data-day="2026-12-31"] .cal-item.reminder', { hasText: '업체 연락처' }).count() === 1);
  await link('자료');
  await P.locator('article', { hasText: '단가표' }).click();
  ok('이어진 메모가 아래에 보인다', await P.locator('.related-row', { hasText: '현장 실측' }).count() === 1);
  await words();
  ok('비슷한 키워드를 저절로 붙인다', (await P.locator('.chip.word.auto').allInnerTexts()).join() === '석고보드,내장재');
  await P.getByRole('button', { name: '키워드 내장재 빼기' }).click();
  await P.keyboard.press('Escape');
  await P.keyboard.press('Escape');
  await synced(P);
  await synced(P);
  await P.locator('article', { hasText: '단가표' }).click();
  await words();
  ok('뺀 키워드는 다시 붙지 않는다', (await P.locator('.chip.word.auto').allInnerTexts()).join() === '석고보드');
  await P.keyboard.press('Escape');
  await P.keyboard.press('Escape');
});

await step('두 메모 나란히', async () => {
  await link('Inbox');
  await P.locator('article', { hasText: '업체 연락처' }).click();
  await P.getByRole('button', { name: '옆에 다른 메모 열기' }).click();
  ok('보던 메모는 오른쪽으로 가고 왼쪽에서 함께 볼 메모를 고른다', await P.locator('.main.dual .edit-pane').count() === 2 && await P.locator('.edit-pane').first().locator('.pick article').count() >= 3);
  await P.locator('.pick article', { hasText: '단가표' }).click();
  const pane = (i) => P.locator('.edit-pane').nth(i);
  const title = (i) => pane(i).getByLabel('제목', { exact: true }).inputValue();
  await pane(0).locator('.ProseMirror p').last().click();
  await P.keyboard.press('End');
  await P.keyboard.type(' 왼쪽');
  await pane(1).locator('.ProseMirror p').last().click();
  await P.keyboard.press('End');
  await P.keyboard.type(' 오른쪽');
  await P.waitForTimeout(600);
  await pc.shot('84-dual');
  await synced(P);
  ok('두 메모를 번갈아 고쳐도 각각 저장된다', notes().find((n) => n.title === '업체 연락처').text.endsWith('오른쪽') && notes().find((n) => n.title === '단가표').text.endsWith('왼쪽'));
  await link('2층');
  await P.locator('article', { hasText: '현장 실측' }).click();
  ok('폴더에서 고르면 왼쪽에 열리고 오른쪽은 그대로다', await title(0) === '현장 실측' && await title(1) === '업체 연락처', `${await title(0)} ${await title(1)}`);
  await link('Calendar');
  ok('캘린더에서는 두 메모가 물러난다', await P.locator('.main.dual').count() === 0);
  await link('Inbox');
  ok('다녀와도 두 메모와 목록이 나란히 있다', await title(0) === '현장 실측' && await title(1) === '업체 연락처' && await P.locator('.main.dual > .list-pane').count() === 1);
  await P.getByRole('button', { name: '목록 접기' }).click();
  ok('목록을 접을 수 있다', await P.locator('.main.dual > .list-pane').count() === 0 && await P.locator('.main.dual .editor').count() === 2);
  await synced(P);
  await P.reload();
  await P.locator('.main.dual .editor').nth(1).waitFor();
  ok('앱을 다시 열어도 두 메모가 그대로다', await title(0) === '현장 실측' && await title(1) === '업체 연락처' && await P.locator('.main.dual > .list-pane').count() === 0);
  await P.setViewportSize({ width: 800, height: 1100 });
  await P.waitForTimeout(200);
  ok('세로로 돌리면 만지던 메모만 보인다', await P.locator('.editor').count() === 1);
  await P.setViewportSize({ width: 1280, height: 820 });
  await P.waitForTimeout(200);
  ok('다시 가로로 돌리면 둘 다 보인다', await P.locator('.editor').count() === 2);
  await pane(1).getByRole('button', { name: '닫기' }).click();
  await P.waitForTimeout(150);
  ok('한쪽을 닫으면 남은 메모만 보인다', await P.locator('.main.dual').count() === 0 && await P.locator('.editor').count() === 1);
  await P.keyboard.press('Escape');
  // 방금 친 글이 저장되기 전에 화면을 나누거나 돌려도 그대로 이어져야 한다
  const before = await P.locator('article').count();
  await P.locator('article', { hasText: '업체 연락처' }).click();
  await P.locator('.ProseMirror p').last().click();
  await P.keyboard.press('End');
  await P.keyboard.type(' 바로');
  await P.getByRole('button', { name: '옆에 다른 메모 열기' }).click();
  await pane(1).locator('.ProseMirror p').last().click();
  await P.keyboard.press('End');
  await P.keyboard.type(' 이어서');
  await P.setViewportSize({ width: 800, height: 1100 });
  await P.waitForTimeout(700);
  ok('저장 전에 화면이 바뀌어도 글이 이어진다', (await P.locator('.ProseMirror').innerText()).trim().endsWith('오른쪽 바로 이어서'), await P.locator('.ProseMirror').innerText());
  await P.setViewportSize({ width: 1280, height: 820 });
  await pane(0).getByRole('button', { name: '닫기' }).click();
  await P.keyboard.press('Escape');
  await P.waitForTimeout(300);
  ok('겹친 수정본이 생기지 않는다', await P.locator('article').count() === before && await P.getByText('겹친 수정본').count() === 0);
  // 빈 새 메모를 연 채 나란히 보기로 바꿔도 사라지지 않아야 한다
  const n = await P.locator('article').count();
  await P.getByRole('button', { name: '새 메모' }).first().click();
  await P.getByRole('button', { name: '옆에 다른 메모 열기' }).click();
  await P.waitForTimeout(300);
  ok('빈 새 메모도 나란히 보기로 옮겨진다', await pane(1).locator('.ProseMirror').count() === 1);
  await pane(0).getByRole('button', { name: '닫기' }).click();
  await P.keyboard.press('Escape');
  await P.waitForTimeout(300);
  ok('끝내 비어 있으면 남기지 않는다', await P.locator('article').count() === n);
});

await step('휴대폰', async () => {
  await synced(P);
  const m = await device({ ...devices['Galaxy S9+'], viewport: { width: 393, height: 800 } });
  const M = m.page;
  await connect(M);
  await M.locator('article', { hasText: '업체 연락처' }).click();
  await M.getByRole('button', { name: '폴더 고르기' }).click();
  await M.getByRole('button', { name: '공사 펼치기' }).last().click();
  await m.shot('85-phone-folder');
  await M.getByRole('button', { name: '2층 안에 새 폴더' }).click();
  await M.getByLabel('새 폴더 이름').fill('탕비실');
  await M.getByRole('button', { name: '폴더 만들기' }).click();
  await M.waitForTimeout(250);
  ok('휴대폰에서 메뉴로 폴더를 고르고 하위 폴더도 만든다', (await M.locator('.place').getAttribute('title')).endsWith('공사/2층/탕비실'), await M.locator('.place').getAttribute('title'));
  ok('좁은 화면에서는 메모가 든 폴더의 이름만 보인다', (await M.locator('.place').innerText()).trim() === '탕비실', await M.locator('.place').innerText());
  ok('좁은 화면에는 나란히 보기 버튼이 없다', await M.getByRole('button', { name: '옆에 다른 메모 열기' }).count() === 0);
  await m.shot('86-phone-editor');
  await M.getByRole('button', { name: '닫기' }).click();
  await M.getByRole('button', { name: '메뉴', exact: true }).click();
  await M.waitForTimeout(250);
  await m.shot('87-phone-tree');
  await M.locator('.side-item', { hasText: 'Calendar' }).locator('.side-link').click();
  await M.waitForTimeout(250);
  await m.shot('88-phone-calendar');
  ok('화면이 옆으로 넘치지 않는다', await M.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

await step('Deleted 1년', async () => {
  // 앱을 다시 열었으므로 폴더가 접혀 있다
  await P.getByRole('button', { name: '공사 펼치기' }).click();
  await P.locator('.side-item', { hasText: '자료' }).locator('.side-link').click();
  await P.locator('article', { hasText: '단가표' }).click();
  await P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  await P.getByRole('button', { name: '메모 삭제' }).click();
  await P.waitForTimeout(200);
  await link('Deleted');
  ok('남은 날을 보여 준다', (await P.locator('article').innerText()).includes('365일 뒤 지워짐') && await P.getByText('1년이 지난 메모는 완전히 지워집니다').count() === 1);
  await synced(P);
  await P.clock.setSystemTime(new Date('2027-12-24T09:00:00+09:00'));
  await synced(P);
  ok('364일째에는 남아 있다', await P.locator('article').count() === 1);
  await P.clock.setSystemTime(new Date('2027-12-25T09:30:00+09:00'));
  await synced(P);
  await P.waitForTimeout(300);
  await synced(P);
  ok('30일이 지나면 드롭박스에서도 지워진다', await P.locator('article').count() === 0 && !notes().some((n) => n.title === '단가표'));
});
await finish();
