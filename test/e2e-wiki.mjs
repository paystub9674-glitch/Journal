// 업무위키 화면 시험: node test/e2e-wiki.mjs [스크린샷 폴더]
import { readFileSync } from 'node:fs';
import { devices, LIVE, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('wiki', 8795);

const W = '/업무위키/';
mock.put(`${W}00_운영규칙.md`, '# 업무위키 운영규칙\n\n## 5. 문서 틀\n\n### 매뉴얼 분류\n\n회의실 정비, 비용정산, 주간 루틴.\n여기에 맞지 않는 일이 두 번 이상 나오면 분류를 새로 만든다.\n\n## 6. 저장\n');
mock.put(`${W}00_목차.md`, '# 목차\n');
mock.put(`${W}01_기록/정리완료/2026-12-20_1810_a1b2.md`, '# 2026-12-20 기록\n- 입력: 2026-12-20 18:10 · 웹앱\n- 분류: 회의실 정비\n\n가벽을 세우고 보니 스프링클러 헤드가 막혔다. 다시 뜯었다.\n');
mock.put(`${W}02_위키/스프링클러.md`, '# 스프링클러\n> 요약: 가벽을 세우기 전에 헤드 위치를 본다\n> 최종 정리: 2026-12-22\n\n## 한눈에\n\n가벽이 헤드를 막으면 **재시공**이다. (근거 2026-12-20 a1b2)\n\n## 확인 필요\n\n- 이설 비용: 확인 필요\n\n## 관련 문서\n\n- [회의실 정비](../03_매뉴얼/회의실%20정비.md)\n');
mock.put(`${W}02_위키/개인/가계부 2026.md`, '# 가계부 2026\n> 요약: 달마다 쓴 돈과 자주 가는 곳\n> 최종 정리: 2026-12-22\n\n## 한눈에\n\n12월에는 책값이 많았다. (근거 2026-12-20 a1b2)\n');
mock.put(`${W}03_매뉴얼/회의실 정비.md`, '# 회의실 정비\n> 요약: 회의실을 고치는 순서\n> 최종 정리: 2026-12-22\n\n## 업무 절차\n\n| 단계 | 내용 | 담당 | 기한 |\n|---|---|---|---|\n| 1 | 현장 실측 | 나 | 공사 7일 전 |\n| 2 | 견적 요청 | 업체 | 공사 5일 전 |\n\n<script>window.hacked = 1</script>\n');
mock.put(`${W}04_체크리스트/가벽 설치 전 실측.md`, '# 가벽 설치 전 실측\n> 요약: 뜯지 않으려면 먼저 볼 것\n> 최종 정리: 2026-12-22\n\n## 사전\n\n- [ ] 스프링클러 헤드 위치 확인 (근거 2026-12-20 a1b2)\n- [ ] 콘센트 위치 확인\n\n## 당일\n\n- [ ] 소음 안내문 붙이기\n');
mock.put(`${W}05_인수인계/인수인계서.md`, '# 인수인계서\n> 요약: 처음 맡는 사람이 읽을 한 권\n> 최종 정리: 2026-12-22\n\n## 이 업무를 한마디로\n\n공간을 쓸 수 있게 만드는 일.\n\n## 복습 질문\n\n**Q. 가벽을 세우기 전에 먼저 볼 것은?**\n\nA. 헤드 위치. (근거 2026-12-20 a1b2)\n\n**Q. 견적은 언제 부르나?**\n\nA. 공사 5일 전.\n');
mock.put(`${W}99_이력/정리보고_2026-12-22_1950.md`, '# 정리 보고\n\n다룬 기록 1건.\n');

const pc = await device({ viewport: { width: 1280, height: 820 } });
const P = pc.page;
const side = (page, t) => page.locator('.side-item', { hasText: t }).first().locator('.side-link').click();

await step('연결 전 안내', async () => {
  await side(P, '위키');
  ok('연결 전에는 연결을 안내한다', await P.getByText('드롭박스에 연결하면 쓸 수 있습니다').count() === 1);
  await connect(P);
  // 로그인 화면에 다녀오면 첫 화면으로 돌아온다
  if (LIVE) await side(P, '위키');
  await P.locator('.doc-row').first().waitFor();
});

await step('위키 문서', async () => {
  const parts = await P.locator('.list-pane section').evaluateAll((all) => all.map((s) => [s.querySelector('h2').textContent, ...[...s.querySelectorAll('.doc-row b')].map((b) => b.textContent)].join('|')));
  ok('개인 기록으로 쓴 위키는 업무와 나눠 보인다', JSON.stringify(parts) === JSON.stringify(['업무 1|스프링클러', '개인 1|가계부 2026']));
  await pc.shot('19-wiki-parts');
  await P.locator('.doc-row', { hasText: '스프링클러' }).click();
  await P.locator('.md').waitFor();
  ok('요약과 정리한 날이 보인다', (await P.locator('.doc-top').innerText()).includes('최종 정리 2026-12-22'));
  ok('확인 필요를 눈에 띄게 표시한다', await P.locator('.md .todo').count() >= 1);
  await pc.shot('20-wiki-doc');
  await P.locator('.evidence button').first().click();
  ok('근거를 누르면 원본 기록이 보인다', (await P.locator('.record-pop').innerText()).includes('다시 뜯었다'));
  await pc.shot('21-wiki-evidence');
  await P.keyboard.press('Escape');
  await P.waitForTimeout(100);
  ok('Esc로 원본 기록을 닫는다', await P.locator('.record-pop').count() === 0);
  await P.locator('.doc-link', { hasText: '회의실 정비' }).click();
  ok('문서 사이 링크로 매뉴얼이 열린다', (await P.locator('.doc-top h1').innerText()) === '회의실 정비' && await P.locator('.md td').count() === 8);
  ok('문서에 든 HTML은 실행되지 않는다', !(await P.evaluate(() => window.hacked)));
  await pc.shot('22-wiki-manual');
});

await step('문서 고치기', async () => {
  await P.getByRole('button', { name: '문서 고치기' }).click();
  const box = P.getByLabel('문서 내용');
  await box.fill((await box.inputValue()).replace('공사 5일 전', '공사 6일 전'));
  await P.getByRole('button', { name: '저장', exact: true }).click();
  await P.locator('.md').waitFor();
  ok('고친 문서가 드롭박스에 저장된다', mock.text(`${W}03_매뉴얼/회의실 정비.md`).includes('공사 6일 전'));
  const old = [...mock.files.keys()].find((k) => /99_이력\/[\d_-]+\/03_매뉴얼\/회의실 정비\.md$/.test(k));
  ok('이전 판이 이력에 남는다', !!old && mock.text(old).includes('공사 5일 전'));
  const [dl] = await Promise.all([P.waitForEvent('download'), P.getByRole('button', { name: '인쇄용 파일 받기' }).click()]);
  const html = readFileSync(await dl.path(), 'utf8');
  ok('인쇄용 파일을 받는다', dl.suggestedFilename() === '회의실 정비.html' && html.includes('<td>') && html.includes('공사 6일 전') && !html.includes('<script'));
  await synced(P);
  await side(P, '정리 이력');
  ok('이력에 정리 보고와 이전 판이 보인다', await P.locator('.doc-row').count() === 2);
  await P.locator('.doc-row', { hasText: '이전 판' }).click();
  await P.locator('.md td').first().waitFor();
  ok('이전 판을 열어 볼 수 있다', (await P.locator('.md').innerText()).includes('공사 5일 전'));
});

await step('체크리스트', async () => {
  await side(P, '체크리스트');
  await P.locator('.doc-row').first().click();
  await P.locator('.md .check input').nth(0).click();
  await P.locator('.md .check input').nth(2).click();
  ok('진행률이 보인다', (await P.locator('.check-bar .count').innerText()) === '2/3');
  await side(P, '매뉴얼');
  await side(P, '체크리스트');
  await P.locator('.doc-row').first().click();
  await P.waitForTimeout(150);
  ok('다른 화면에 다녀와도 체크가 남는다', (await P.locator('.check-bar .count').innerText()) === '2/3');
  await P.getByRole('button', { name: '결과 저장' }).click();
  await P.getByLabel('건명').fill('3층 회의실');
  await P.getByLabel('남길 말').fill('콘센트는 내일 확인');
  await pc.shot('23-wiki-check');
  await P.getByRole('button', { name: '메모로 저장' }).click();
  await P.waitForTimeout(300);
  ok('저장하면 체크가 비워진다', (await P.locator('.check-bar .count').innerText()) === '0/3');
  await side(P, 'Inbox');
  const card = P.locator('article', { hasText: '점검: 가벽 설치 전 실측 · 3층 회의실' });
  ok('점검 결과가 메모로 남는다', await card.count() === 1 && await card.locator('.task.done').count() === 2 && (await card.innerText()).includes('콘센트는 내일 확인') && !(await card.innerText()).includes('근거'));
});

await step('인수인계', async () => {
  await side(P, '인수인계');
  await P.locator('.qa').first().waitFor();
  ok('답은 접혀 있다가 누르면 보인다', !(await P.locator('.qa p').first().isVisible()));
  await P.locator('.qa summary').first().click();
  ok('답이 펼쳐진다', await P.locator('.qa p').first().isVisible());
  await pc.shot('24-wiki-handover');
});

await step('모든 기록', async () => {
  await side(P, '모든 기록');
  ok('분류를 운영규칙에서 읽는다', (await P.getByLabel('분류', { exact: true }).locator('option').allInnerTexts()).join() === '분류 없음,회의실 정비,비용정산,주간 루틴');
  await P.getByLabel('분류', { exact: true }).selectOption('비용정산');
  await P.getByRole('button', { name: '무슨 일' }).click();
  await P.keyboard.type('세금계산서가 월말에 몰렸다');
  await P.getByRole('button', { name: '다음엔' }).click();
  await P.keyboard.type('20일에 미리 요청');
  await P.keyboard.press('Control+Enter');
  await P.waitForTimeout(200);
  await synced(P);
  ok('방금 쓴 메모는 잠시 기다렸다가 보낸다', ![...mock.files.keys()].some((k) => /01_기록\/[^/]+$/.test(k)));
  await P.getByRole('button', { name: '지금 정리' }).click();
  await P.getByText('기록을 모두 보냈습니다').waitFor();
  const files = [...mock.files.keys()].filter((k) => /01_기록\/[^/]+\.md$/.test(k));
  ok('지금 정리를 누르면 모든 메모를 기록으로 보낸다', files.length === 2);
  const rec = files.map((k) => mock.text(k)).find((t) => t.includes('세금계산서'));
  ok('기록에 분류와 원문이 그대로 들어간다', rec.includes('- 분류: 비용정산') && rec.includes('무슨 일: 세금계산서가 월말에 몰렸다\n다음엔: 20일에 미리 요청'), rec);
  ok('PC에서는 예약 작업 화면을 연다', (await P.getByRole('link', { name: '예약 작업 화면' }).getAttribute('href')).startsWith('https://claude.ai/code/routines'));
  await P.locator('.side-item', { hasText: '모든 기록' }).locator('.count', { hasText: '2' }).waitFor();
  await pc.shot('25-wiki-records');
  // 예약 작업이 기록을 옮기고 문서를 고친 상황
  for (const k of files) mock.move(k, k.replace('01_기록/', '01_기록/정리완료/'));
  mock.put(`${W}03_매뉴얼/비용정산.md`, `# 비용정산\n> 요약: 월말에 몰리지 않게\n> 최종 정리: 2026-12-25\n\n20일에 미리 요청한다. (근거 ${/# (\S+) 기록/.exec(rec)[1]} ${files.find((k) => mock.text(k.replace('01_기록/', '01_기록/정리완료/')).includes('세금계산서')).slice(-7, -3)})\n`);
  await synced(P);
  await P.waitForTimeout(200);
  ok('정리된 기록은 아래로 내려간다', (await P.locator('.list-pane').innerText()).includes('정리된 기록 3'));
  await side(P, '매뉴얼');
  await P.locator('.doc-row', { hasText: '비용정산' }).click();
  await P.locator('.evidence button').click();
  await P.getByRole('button', { name: '메모 열기' }).click();
  await P.locator('.editor .ProseMirror').waitFor();
  ok('근거에서 원래 메모를 바로 연다', (await P.locator('.ProseMirror').innerText()).includes('세금계산서'));
  await P.keyboard.press('Escape');
});

await step('통합 찾기', async () => {
  await P.getByLabel('Search', { exact: true }).fill('헤드');
  await P.waitForTimeout(200);
  const t = await P.locator('.list-pane').innerText();
  ok('메모와 문서와 기록을 한 번에 찾는다', t.includes('Wiki') && t.includes('스프링클러') && await P.locator('.doc-row time', { hasText: '기록' }).count() === 1 && await P.locator('article').count() === 1, t);
  ok('찾은 낱말을 표시한다', await P.locator('.doc-row mark').count() > 0);
  await pc.shot('26-wiki-search');
  await P.locator('.doc-row', { hasText: '스프링클러' }).first().click();
  await P.locator('.doc-top h1').waitFor();
});

await step('휴대폰', async () => {
  const m = await device({ ...devices['Galaxy S9+'], viewport: { width: 393, height: 800 } });
  await connect(m.page);
  const menu = async (t) => { await m.page.getByRole('button', { name: '메뉴', exact: true }).click(); await m.page.waitForTimeout(250); await side(m.page, t); await m.page.waitForTimeout(250); };
  await menu('모든 기록');
  await m.page.locator('.quick').waitFor();
  await m.shot('27-phone-records');
  await menu('매뉴얼');
  await m.page.locator('.doc-row', { hasText: '회의실 정비' }).click();
  await m.page.locator('.md').waitFor();
  await m.shot('28-phone-manual');
  ok('화면이 옆으로 넘치지 않는다', await m.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await m.page.getByRole('button', { name: '목록으로' }).click();
  ok('뒤로 가면 목록이 보인다', await m.page.locator('.doc-row').count() === 2);
});
await finish();
