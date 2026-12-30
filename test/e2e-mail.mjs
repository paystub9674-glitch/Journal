// 메일의 PDF를 Inbox로, AI가 새 메모를 넣는 길 시험: node test/e2e-mail.mjs [스크린샷 폴더]
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { devices, fakeAndroid, LIVE, seed, setting, start } from './e2e-lib.mjs';
const { mock, ok, step, device, connect, synced, finish } = await start('mail', 9481);

const d = await PDFDocument.create();
d.addPage([595, 842]).drawText('Quotation 1', { x: 60, y: 760, size: 24, font: await d.embedFont(StandardFonts.Helvetica) });
const pdf = Buffer.from(await d.save());
const BOX = '/앱/Journal Mail';
mock.state.box = BOX;
/** 구글 스크립트가 놓는 대로 놓는다 */
const drop = (id, p = {}) => {
  const names = p.names ?? ['견적서.pdf'];
  names.forEach((_, i) => mock.put(`${BOX}/${id}/${i}.pdf`, pdf));
  mock.put(`${BOX}/${id}/mail.json`, JSON.stringify({ v: 1, id, at: Date.parse('2026-12-28T09:05:00+09:00'), subject: '견적 보냅니다', from: '홍길동 <a@example.com>', text: '안녕하세요.\n견적입니다.', html: '', lost: [], others: [], pdfs: names.map((name) => ({ name, size: pdf.length })), ...p }));
};
const waiting = () => [...mock.files.keys()].filter((k) => k.startsWith(BOX.toLowerCase()) && !k.endsWith('journal-mail.json'));
const notes = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/')).map((k) => mock.json(k));
const find = (t) => notes().filter((n) => n.title === t);
seed(mock, [{ title: '메모 하나', body: '내용', at: '2026-10-01T09:00:00+09:00' }]);

const pc = await device({ viewport: { width: 1360, height: 900 } });
const P = pc.page;
const card = (t, p = P) => p.locator('article', { hasText: t });
await connect(P);
await synced(P);

await step('연결하기', async () => {
  await P.evaluate(() => { window.open = (u) => ((window.__auth = u), null); });
  const s = await setting(P, '메모');
  await s.getByRole('heading', { name: '메일의 PDF 받기' }).waitFor();
  await s.getByLabel('메일 폴더 App key').fill('mailkey12345abc');
  await s.getByRole('button', { name: '드롭박스에서 허용하기' }).click();
  const code = s.getByLabel('메일 폴더 코드');
  await code.waitFor();
  const q = new URL(await P.evaluate(() => window.__auth)).searchParams;
  ok('그 폴더에 쓰는 권한만 받는다', q.get('scope') === 'files.content.write' && q.get('client_id') === 'mailkey12345abc' && q.get('token_access_type') === 'offline', q.toString());
  mock.state.scope = 'account_info.read';
  await code.fill('app-code');
  await s.getByRole('button', { name: '확인', exact: true }).click();
  ok('쓰는 권한을 켜지 않았으면 알려 준다', await s.getByText('files.content.write를 켜고').waitFor().then(() => true, () => false));
  mock.state.scope = 'account_info.read files.content.write';
  await s.getByRole('button', { name: '확인', exact: true }).click();
  await s.getByText('폴더에서 가져옵니다').waitFor();
  ok('드롭박스의 어느 폴더인지 찾아 보여 준다', (await s.innerText()).includes(BOX));
  ok('회사 메일 주소를 적기 전에는 스크립트를 복사할 수 없다', await s.getByRole('button', { name: '스크립트 복사' }).isDisabled());
  await s.getByLabel('회사 메일 주소').fill('me@work.example.com');
  await pc.shot('mail-01-ready');
  await s.getByRole('button', { name: '스크립트 복사' }).click();
  const text = await P.evaluate(() => navigator.clipboard.readText());
  ok('복사한 스크립트에 두 값이 들어 있다', text.includes('const COMPANY = "me@work.example.com";') && text.includes('const DROPBOX = "mailkey12345abc:refresh-app";') && text.includes('function install()'), text.slice(0, 300));
  await s.getByRole('button', { name: '설정 파일 복사' }).click();
  ok('설정 파일도 복사한다', JSON.parse(await P.evaluate(() => navigator.clipboard.readText())).timeZone === 'Asia/Seoul');
  const kept = await P.evaluate(async () => {
    const out = [JSON.stringify(localStorage), JSON.stringify(sessionStorage)];
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((r) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); });
      for (const t of db.objectStoreNames) out.push(JSON.stringify(await new Promise((r) => { const q = db.transaction(t).objectStore(t).getAll(); q.onsuccess = () => r(q.result); })));
      db.close();
    }
    return out.join('\n');
  });
  const cloud = [...mock.files.values()].map((f) => f.data.toString()).join('\n');
  ok('회사 주소와 연결 값은 기기와 드롭박스에 남지 않는다', !/work\.example|refresh-app/.test(kept + cloud) && kept.length > 1000, `${/.{60}(work\.example|refresh-app).{40}/.exec(kept + cloud)?.[0]} ${kept.length}`);
});

await step('가져오기', async () => {
  const s = P.getByRole('dialog', { name: 'Setting' });
  await s.getByRole('button', { name: '지금 가져오기' }).click();
  ok('온 것이 없으면 없다고 한다', await P.locator('.toasts').getByText('새로 온 메일이 없습니다').waitFor().then(() => true, () => false));
  drop('18f00a1', { names: ['견적서.pdf', '내역서.pdf'] });
  await s.getByRole('button', { name: '지금 가져오기' }).click();
  ok('가져오면 알린다', await P.locator('.toasts').getByText('메일의 PDF를 Inbox에 넣었습니다').waitFor().then(() => true, () => false));
  await P.keyboard.press('Escape');
  await card('견적서.pdf 외 1개').waitFor();
  ok('Inbox에 메모가 생긴다', true);
  await synced(P);
  const [n] = find('견적서.pdf 외 1개');
  ok('메모와 PDF가 드롭박스에 올라간다', n?.attachments.length === 2 && n.attachments.every((a) => mock.files.get(`/journal/files/${a.id}`)?.data.equals(pdf)), JSON.stringify([n?.attachments, [...mock.files.keys()].filter((k) => k.includes('files'))]));
  ok('놓인 것은 치우고 표지는 둔다', waiting().length === 0 && mock.files.has(`${BOX.toLowerCase()}/journal-mail.json`), waiting().join());
  await pc.shot('mail-02-inbox');
  await card('견적서.pdf 외 1개').click();
  const e = P.locator('.editor');
  await e.locator('.ProseMirror').waitFor();
  const t = await e.innerText();
  ok('메일이 무엇인지와 글이 적혀 있다', ['견적 보냅니다', '홍길동', '2026년 12월 28일 오전 9:05', '견적입니다.', '내역서.pdf'].every((x) => t.includes(x)), t);
  await P.waitForTimeout(600);
  await pc.shot('mail-03-note');
  await P.locator('.editor-top').getByRole('button', { name: '닫기' }).click();
});

await step('AI가 읽는 사본', async () => {
  // 물어볼 때는 손을 멈추기를 기다리지 않고 바로 맞춘다
  await P.evaluate(() => document.addEventListener('click', (e) => e.target.closest?.('a[href^="claude:"]') && e.preventDefault(), true));
  await P.keyboard.press('Alt+c');
  await P.locator('.finder.ask').waitFor();
  await P.keyboard.type('무슨 메일이 왔어?');
  await P.keyboard.press('Enter');
  await synced(P);
  await P.waitForTimeout(800);
  await synced(P);
  const body = [...mock.files.keys()].filter((k) => k.startsWith('/journal/claude/')).map((k) => mock.text(k)).join('\n');
  ok('메일에서 온 메모도 보이고, 남이 쓴 글이라고 적는다', body.includes('견적입니다.') && body.includes('출처: 메일'));
  ok('읽는 법과 바꾸는 법이 따로 있다', mock.files.has('/journal/claude/00_읽는 법.md') && mock.files.has('/journal/claude/01_바꾸는 법.md') && mock.text('/journal/claude/00_읽는 법.md').includes('새 메모/'));
});

await step('AI가 넣은 새 메모', async () => {
  mock.put('/Journal/claude/새 메모/20261230-0900 회의 준비.md', '만든 이: ChatGPT\n제목: 회의 준비\n\n- [ ] 자료 뽑기\n- [x] 자리 잡기\n');
  await synced(P);
  await card('회의 준비').waitFor();
  ok('Inbox에 바로 생기고, 제목 아래에 누가 만들었는지 보인다', await card('회의 준비').locator('.came').innerText() === 'ChatGPT에서 만듦');
  await synced(P);
  const [n] = find('회의 준비');
  ok('체크리스트가 된다', n?.content.content[0].type === 'taskList' && n.came.by === 'ChatGPT', JSON.stringify(n?.content));
  ok('넣은 파일은 치운다', ![...mock.files.keys()].some((k) => k.startsWith('/journal/claude/새 메모/')));
  await pc.shot('mail-04-ai');
  const s = await setting(P, 'AI');
  const t = await s.innerText();
  ok('모두 같은 것을 보고, 드롭박스 전체가 열린다고 알린다', t.includes('연결한 AI는 모두 같은 것을 봅니다') && t.includes('드롭박스 전체'));
  await s.getByText('AI마다 연결하는 방법').click();
  await pc.shot('mail-05-ai-setting');
  await s.getByRole('button', { name: 'AI에게 부탁하는 글 복사' }).click();
  ok('부탁하는 글에 읽는 법의 자리가 있다', (await P.evaluate(() => navigator.clipboard.readText())).includes('/Journal/claude/00_읽는 법.md'));
  await P.keyboard.press('Escape');
});

const ph = await device({ ...devices['Galaxy S24'], init: fakeAndroid });
const M = ph.page;
await step('휴대폰', async () => {
  drop('18f00b2', { names: ['도면.pdf'], subject: '도면' });
  await connect(M);
  await synced(M);
  await card('도면.pdf', M).first().waitFor();
  ok('PC에서 이은 것을 휴대폰도 안다. 휴대폰을 열어도 가져온다', true);
  await synced(M);
  ok('메모는 하나이고 놓인 것은 치웠다', find('도면.pdf').length === 1 && waiting().length === 0, waiting().join());
  await ph.shot('mail-06-phone');
  const s = await setting(M, '메모');
  await s.getByRole('button', { name: '그만 받기' }).click();
  await s.getByText('그만 받고 있습니다').waitFor();
  await ph.shot('mail-07-phone-setting');
  await s.getByRole('button', { name: '닫기' }).click();
  drop('18f00c3', { names: ['나중.pdf'] });
  await synced(M);
  await synced(P);
  await P.reload();
  await synced(P);
  ok('그만 받기로 하면 어느 기기에서도 가져오지 않는다', waiting().length === 2 && !find('나중.pdf').length, waiting().join());
  const again = await setting(P, '메모');
  await again.getByRole('button', { name: '다시 받기' }).click();
  await again.getByRole('button', { name: '지금 가져오기' }).click();
  await P.locator('.toasts').getByText('메일의 PDF를 Inbox에 넣었습니다').waitFor();
  await synced(P);
  ok('다시 받으면 밀린 것까지 가져온다', find('나중.pdf').length === 1 && waiting().length === 0);
});
if (LIVE) mock.state.box = '';
await finish();
