// 모든 메모를 구글 드라이브에 구글 문서로 옮기기: node test/e2e-google.mjs [스크린샷 폴더]
import { readFileSync, writeFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { devices, fakeAndroid, LIVE, seed, setting, start } from './e2e-lib.mjs';
import { FOLDER, GDOC, startGoogle } from './mock-google.mjs';

const G = await startGoogle(9099);
if (!LIVE) Object.assign(process.env, { VITE_GOOGLE_ID: 'journal-test.apps.googleusercontent.com', VITE_GOOGLE_API: G.url, VITE_GOOGLE_AUTH: `${G.url}/auth` });
const t = await start('google', 9097);
const { mock, ok, step } = t;
const out = process.argv[2] ?? 'test-shots';
if (LIVE) {
  // 게시본에는 진짜 구글의 주소가 들어 있어 화면만 본다
  const d = await t.device({ viewport: { width: 1280, height: 860 } });
  await t.connect(d.page);
  const box = await setting(d.page, '백업과 가져오기');
  ok('구글 드라이브로 백업하는 자리가 있다', await box.getByRole('heading', { name: '구글 드라이브로 백업' }).isVisible());
  G.close();
  await t.finish();
}

const NOW = Date.parse('2026-12-24T09:40:00+09:00');
const ago = (h) => new Date(NOW - h * 3600_000).toISOString();
const p = (...c) => ({ type: 'paragraph', content: c.map((x) => (typeof x === 'string' ? { type: 'text', text: x } : x)) });
const png = readFileSync('public/icon-192.png');
const big = Buffer.alloc(19 * 1024 * 1024 + 77, 'journal ');
mock.put('/Journal/meta.json', JSON.stringify({
  v: 1, tags: [], vault: null, answered: [], tidy: null, feeds: [],
  folders: [{ id: 'f1', name: '현장', parentId: 'notes', updatedAt: 1 }, { id: 'f2', name: '3층/평면', parentId: 'f1', updatedAt: 1 }, { id: 'f3', name: '사무실', parentId: 'todo', updatedAt: 1 }]
}));
mock.put('/Journal/files/pic.png', png);
mock.put('/Journal/files/big', big);
mock.put('/Journal/files/plan', readFileSync('test/fixtures/plan.dxf'));
const at = (id) => ({ type: 'photo', attrs: { attId: id, strokesId: null } });
seed(mock, [
  { id: 'a', title: '사진이 든 메모', at: ago(30), editedAt: NOW - 3600_000, folderId: 'f1', archived: true, fav: true, keywords: ['누수', '3층'], color: 'yellow', related: ['b'],
    events: [{ feed: 'x', uid: 'u', date: '2026-12-28', time: '14:00', title: '현장 확인' }],
    reminder: { start: Date.parse('2026-12-29T09:00:00+09:00'), at: Date.parse('2026-12-29T09:00:00+09:00'), repeat: 'weekly' },
    attachments: [{ id: 'pic.png', name: '현장 사진.png', mime: 'image/png', size: png.length }],
    content: { type: 'doc', content: [p('사진 아래'), at('pic.png'), p({ type: 'text', text: '굵은 글', marks: [{ type: 'bold' }] })] } },
  { id: 'b', title: '도면 메모', at: ago(20), folderId: 'f2', archived: true, attachments: [{ id: 'plan', name: '평면도.dxf', mime: 'image/vnd.dxf', size: 100 }, { id: 'big', name: '큰 자료.zip', mime: 'application/zip', size: big.length }],
    content: { type: 'doc', content: [p('도면'), { type: 'sheet', attrs: { attId: 'plan', name: '평면도.dxf' } }] } },
  { id: 'c', title: '', body: '제목 없이 쓴 첫 줄\n[ ] 사다리\n[x] 장갑', at: ago(10) },
  { id: 'd', title: '보관한 것', body: '보관', at: ago(9), archived: true },
  { id: 'e', title: '사무실 일', body: '표를 볼 것', at: ago(8), folderId: 'f3', archived: true, unseen: true },
  { id: 'gone', title: '지운 메모', body: '지움', at: ago(7), trashed: true, trashedAt: NOW - 1000 },
  { id: 'diary-2026-12-23', title: '2026-12-23', body: '일기를 썼다', at: ago(6), diary: '2026-12-23' },
  { id: 'l1', title: '', at: ago(5), content: null, ledger: { date: '2026-12-23', time: '12:10', kind: 'out', amount: 12500, shop: '철물점', item: '나사', method: '카드' } },
  { id: 'miss', title: '첨부를 잃은 메모', at: ago(4), attachments: [{ id: 'nofile', name: '없는 사진.png', mime: 'image/png', size: 10 }], content: { type: 'doc', content: [p('글은 있다'), at('nofile')] } },
  { id: 's', title: '비밀 메모', body: '통장 비밀번호는 바다', at: ago(3) }
]);

const d = await t.device({ viewport: { width: 1280, height: 860 } });
const P = d.page;
await P.clock.setFixedTime(NOW);
await t.connect(P);
await t.synced(P);
const part = (page) => page.locator('.settings-scroll section', { has: page.getByRole('heading', { name: '구글 드라이브로 백업' }) });
const box = part(P);
const press = (page, name) => part(page).getByRole('button', { name }).click();
const until = async (f, n = 100) => { for (let i = 0; i < n; i++) { if (await f()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
const docs = () => G.live().filter((f) => f.appProperties?.kind === 'note');
const names = (list) => list.map(G.path).sort();
const words = (f) => { const z = unzipSync(new Uint8Array(f.data)); return { files: Object.keys(z), text: new TextDecoder().decode(z['word/document.xml']).replace(/<\/w:p>|<w:p\/>/g, '\n').replace(/<[^>]+>/g, '') }; };

await step('잠겨진 메모 만들기', async () => {
  await P.locator('article[aria-label="비밀 메모"]').click();
  await P.locator('.editor').getByRole('button', { name: '메뉴', exact: true }).click();
  await P.getByRole('button', { name: '메모 잠금' }).click();
  await P.getByLabel('비밀번호', { exact: true }).fill('secret1');
  await P.getByLabel('비밀번호 확인').fill('secret1');
  await P.getByRole('button', { name: '만들기' }).click();
  await P.locator('.editor .lock-note').waitFor({ timeout: 15000 });
  await P.keyboard.press('Escape');
  await t.synced(P);
  // 새로 열면 다시 잠겨 있다
  await P.reload();
  await t.synced(P);
});

await step('로그인', async () => {
  await setting(P, '백업과 가져오기');
  G.state.answer = 'deny';
  await press(P, '구글로 로그인');
  ok('허용하지 않으면 처음으로 돌아온다', await until(async () => await box.getByRole('button', { name: '구글로 로그인' }).count() === 1) && !await box.locator('.error').count());
  G.state.answer = 'narrow';
  await press(P, '구글로 로그인');
  await box.locator('.error').waitFor();
  ok('권한을 빼고 허용하면 까닭을 알린다', (await box.locator('.error').innerText()).includes('권한을 허용해야'));
  G.state.answer = 'ok';
  await press(P, '구글로 로그인');
  await box.getByText('someone@example.com').waitFor();
  const q = G.state.logins.at(-1);
  ok('자기가 만든 파일만 보는 권한을 묻는다', q.scope === 'https://www.googleapis.com/auth/drive.file' && q.response_type === 'token' && q.redirect_uri === `${new URL(P.url()).origin}/`, JSON.stringify(q));
  ok('로그인 창은 스스로 닫히고 주소에 열쇠가 남지 않는다', await until(() => d.ctx.pages().length === 1) && !P.url().includes('token'));
  ok('계정과 남은 공간을 보여 준다', (await box.innerText()).includes('남은 공간 12.0 GB'));
  ok('잠금을 풀기 전에는 시작할 수 없다', await box.getByText('먼저 잠금을 풀어 주세요').isVisible() && await box.getByRole('button', { name: /옮기기$/ }).count() === 0);
  await d.shot('google-locked');
});

await step('끊기고, 한도에 걸리고, 로그인이 끝나도 이어서 옮기기', async () => {
  // 폴더를 만들 때 서버 오류, 첫 문서들은 만들어 놓고 답이 오지 않는다
  const seen = new Set();
  let n = 0;
  G.state.rule = ({ q, meta }) => {
    if (q.method === 'GET') return;
    n++;
    if (n === 1) return 503;
    if (n === 3) return 429;
    if (n === 4) return 403;
    const of = meta?.appProperties?.of;
    if (of === 'a' && !seen.has('a')) { seen.add('a'); return meta.appProperties.kind === 'file' ? 'drop' : 'drop'; }
    if (of === 'c' && !seen.has('c')) { seen.add('c'); return 'drop'; }
    if (of === 'd' && meta.mimeType === GDOC) return 400;
    if (docs().length >= 5 && !seen.has('out')) { seen.add('out'); G.state.tokens.clear(); return 401; }
  };
  await box.getByLabel('비밀번호', { exact: true }).fill('secret1');
  await press(P, '열기');
  await press(P, '메모 9개 옮기기');
  await box.getByRole('button', { name: '멈추기' }).waitFor();
  await d.shot('google-going');
  // 설정을 닫아도 이어진다
  await P.keyboard.press('Escape');
  ok('로그인이 끝나면 멈추고 알린다', await until(() => seen.has('out'), 200) && await P.locator('.toast', { hasText: '옮기다가 멈췄습니다' }).waitFor({ timeout: 20000 }).then(() => true, () => false));
  await setting(P, '백업과 가져오기');
  await box.getByRole('button', { name: '구글로 다시 로그인' }).waitFor();
  await d.shot('google-held');
  await press(P, '구글로 다시 로그인');
  await box.locator('.result').waitFor({ timeout: 60000 });
  await d.shot('google-done');
  G.state.rule = null;
  const text = await box.locator('.result').innerText();
  ok('다 옮긴 다음 드라이브에서 세어 본다', text.includes('메모 9개와 첨부 3개를') && text.includes('문서 9개가 모두 있는 것을 확인했습니다'), text);
  ok('같은 메모나 첨부를 두 번 만들지 않는다', docs().length === 9 && new Set(docs().map((f) => f.appProperties.of)).size === 9 && G.live().filter((f) => f.appProperties.kind === 'file').length === 3, String(docs().length));
  ok('브라우저가 두 번 보내 겹친 것만 드라이브의 휴지통에 있다', (G.state.binned ?? []).length <= 2 && (G.state.binned ?? []).every((f) => ['a', 'c'].includes(f.appProperties.of)), String(G.state.binned?.length));
  ok('받지 못한 첨부와 구글이 바꾸지 못한 메모를 알린다', text.includes('받지 못해 빠진 첨부 1개') && text.includes('Word 파일로 둔 메모 1개'), text);
  const dirs = G.live().filter((f) => f.mimeType === FOLDER);
  ok('폴더를 두 번 만들지 않는다', new Set(names(dirs)).size === dirs.length, names(dirs).join(', '));
  ok('잘못 보낸 요청이 없다', G.state.bad.length === 0, G.state.bad.join());
});

const R = 'Journal 백업/2026-12-24';
await step('옮긴 것 확인', async () => {
  const want = [`${R}/Archive/보관한 것.docx`, `${R}/Diary/가계부/2026-12-23 철물점 12,500원`, `${R}/Diary/일기/2026-12-23`, `${R}/Inbox/비밀 메모`, `${R}/Inbox/제목 없이 쓴 첫 줄`, `${R}/Inbox/첨부를 잃은 메모`, `${R}/Notes/현장/3층/평면/도면 메모`, `${R}/Notes/현장/사진이 든 메모`, `${R}/To do/사무실/사무실 일`].sort();
  const got = names(docs());
  ok('Journal의 폴더 그대로 놓인다', got.join() === want.join(), got.join('\n'));
  ok('첨부의 원본은 옆의 첨부 폴더에 있다', names(G.live().filter((f) => f.appProperties.kind === 'file')).join() === [`${R}/Notes/현장/3층/평면/첨부/도면 메모 - 큰 자료.zip`, `${R}/Notes/현장/3층/평면/첨부/도면 메모 - 평면도.dxf`, `${R}/Notes/현장/첨부/사진이 든 메모 - 현장 사진.png`].join(), names(G.live().filter((f) => f.appProperties.kind === 'file')).join('\n'));
  ok('큰 파일도 한 바이트도 다르지 않다', G.live().find((f) => f.name.endsWith('큰 자료.zip')).data.equals(big));
  const a = docs().find((f) => f.appProperties.of === 'a');
  ok('작성일과 수정일을 그대로 둔다', Date.parse(a.createdTime) === NOW - 30 * 3600_000 && Date.parse(a.modifiedTime) === NOW - 3600_000, `${a.createdTime} ${a.modifiedTime}`);
  ok('즐겨찾기는 별표가 되고 키워드로 찾을 수 있다', a.starred && a.description.includes('누수, 3층'));
  const w = words(a);
  ok('본문 위에 쓴 곳과 때, 리마인더, 이어 둔 것을 적는다', w.text.includes('사진이 든 메모\nNotes / 현장 · 2026-12-23 03:40 작성 · 2026-12-24 08:40 수정\n키워드: 누수, 3층\n리마인더: 2026-12-29 09:00 (매주 화요일)\n이어 둔 메모: 도면 메모\n이어 둔 일정: 2026-12-28 14:00 현장 확인\n색: 노랑\n\n사진 아래\n'), w.text);
  ok('사진이 문서 안에 들어 있다', w.files.some((f) => /^word\/media\/.*\.png$/.test(f)));
  const b = words(docs().find((f) => f.appProperties.of === 'b'));
  ok('도면은 그림과 원본의 주소로, 본문에 없던 첨부는 끝에 적는다', b.files.some((f) => /^word\/media\//.test(f)) && b.text.includes('첨부: 평면도.dxf\n') && b.text.trimEnd().endsWith('첨부: 큰 자료.zip'), b.text);
  ok('잠겨진 메모는 풀어서 옮긴다', words(docs().find((f) => f.appProperties.of === 's')).text.includes('통장 비밀번호는 바다'));
  ok('체크 목록과 가계부의 값도 있다', words(docs().find((f) => f.appProperties.of === 'c')).text.includes('☐ 사다리\n☑ 장갑') && /금액\n.*12,500/.test(words(docs().find((f) => f.appProperties.of === 'l1')).text), words(docs().find((f) => f.appProperties.of === 'l1')).text);
  ok('받지 못한 첨부의 이름을 문서에 남긴다', words(docs().find((f) => f.appProperties.of === 'miss')).text.includes('없는 사진.png (받지 못했습니다)'));
  for (const [i, f] of [a, docs().find((f) => f.appProperties.of === 'b'), docs().find((f) => f.appProperties.of === 'l1')].entries()) writeFileSync(`${out}/google-${i}.docx`, f.data);
});

await step('나중에 다시 하기', async () => {
  const before = new Map(docs().map((f) => [f.id, `${f.modifiedTime}${f.data.length}`]));
  await press(P, '닫기');
  await P.keyboard.press('Escape');
  await P.locator('article[aria-label="사무실 일"]').first().waitFor({ state: 'detached' }).catch(() => {});
  await P.getByRole('button', { name: '새 메모' }).first().click();
  await P.locator('.ProseMirror-focused').waitFor();
  await P.keyboard.type('백업한 뒤에 쓴 메모');
  await P.keyboard.press('Escape');
  await t.synced(P);
  await setting(P, '백업과 가져오기');
  await press(P, '구글로 로그인');
  await box.getByText('거기에 없는 메모가 1개 있습니다').waitFor();
  await d.shot('google-again');
  await box.getByLabel('비밀번호', { exact: true }).count().then((k) => ok('새로 옮길 것 가운데 잠겨진 메모가 없으면 묻지 않는다', k === 0));
  await press(P, '새 메모 1개만 더하기');
  await box.locator('.result').waitFor({ timeout: 30000 });
  ok('새로 쓴 메모만 같은 폴더에 더한다', docs().length === 10 && G.find(`${R}/Inbox/백업한 뒤에 쓴 메모`).length === 1, names(docs()).join('\n'));
  ok('먼저 옮긴 문서는 건드리지 않는다', [...before].every(([id, x]) => { const f = G.files.get(id); return `${f.modifiedTime}${f.data.length}` === x; }));
  await press(P, '더 옮기기');
  await box.getByText('새로 쓴 메모가 없습니다').waitFor();
  await box.getByLabel(/잠겨진 메모 1개는 빼기/).check();
  await box.getByLabel('Deleted에 있는 메모도 옮기기').check();
  // 지운 메모가 이 백업에는 없으므로 새것으로 센다
  await box.getByLabel(/새 폴더에 10개를 전부/).check();
  await press(P, '새 폴더에 전부 옮기기');
  await box.locator('.result').waitFor({ timeout: 60000 });
  const two = names(docs()).filter((x) => x.startsWith(`${R} (2)/`));
  ok('새 폴더에 전부 옮기고 Deleted도 넣는다', two.length === 10 && two.includes(`${R} (2)/Deleted/지운 메모`) && !two.some((x) => x.includes('비밀')), two.join('\n'));
});

await step('멈추기와 이어서 하기', async () => {
  await press(P, '더 옮기기');
  await box.getByLabel(/잠겨진 메모 1개는 빼기/).check();
  G.state.wait = 150;
  await press(P, '새 폴더에 전부 옮기기');
  const of = () => docs().filter((f) => G.path(f).startsWith(`${R} (3)/`)).length;
  await until(() => of() >= 2);
  await press(P, '멈추기');
  await box.getByRole('button', { name: '이어서 하기' }).waitFor({ timeout: 20000 });
  const half = of();
  ok('멈춘다', half >= 2 && half < 9, String(half));
  G.state.wait = 0;
  // 인터넷이 끊긴 채로 이어서 하면 멈추고, 돌아오면 저절로 이어진다
  await d.ctx.setOffline(true);
  t.expected.push('ERR_INTERNET_DISCONNECTED', 'net::ERR', 'Failed to load resource');
  await press(P, '이어서 하기');
  await box.locator('.error', { hasText: '인터넷 연결이 끊겼습니다' }).waitFor({ timeout: 60000 });
  await d.ctx.setOffline(false);
  await box.locator('.result').waitFor({ timeout: 60000 });
  ok('다시 연결되면 저절로 마저 옮긴다', of() === 9 && (await box.locator('.result').innerText()).includes('모두 있는 것을 확인했습니다'), String(of()));
  await press(P, '닫기');
});

await step('휴대폰', async () => {
  const m = await t.device({ ...devices['Galaxy S9+'], viewport: { width: 384, height: 780 }, init: fakeAndroid });
  const M = m.page;
  await M.clock.setFixedTime(NOW);
  await t.connect(M);
  await t.synced(M);
  const [one, two] = [G.token(), G.token()];
  await M.evaluate((l) => { window.phone.tokens = l; window.phone.google = 'setup'; }, [one, two]);
  await setting(M, '백업과 가져오기');
  await press(M, '구글로 로그인');
  await part(M).locator('.error').waitFor();
  await M.evaluate(() => { window.phone.google = null; });
  await press(M, '구글로 로그인');
  await part(M).getByText('someone@example.com').waitFor();
  await part(M).getByLabel(/잠겨진 메모 1개는 빼기/).check();
  await part(M).getByText('새 폴더에').first().scrollIntoViewIfNeeded().catch(() => {});
  await m.shot('google-phone');
  let k = 0;
  G.state.rule = ({ meta }) => { if (meta && ++k === 6) { G.state.tokens.delete(one); return 401; } };
  await press(M, '새 폴더에 전부 옮기기');
  await part(M).locator('.result').waitFor({ timeout: 60000 });
  G.state.rule = null;
  const asked = await M.evaluate(() => window.calls.google);
  ok('열쇠가 끝나면 휴대폰이 조용히 새로 받아 이어 간다', asked.some((x) => x.drop === one) && (await part(M).locator('.result').innerText()).includes('메모 9개와'), JSON.stringify(asked));
  const wide = await M.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok('옆으로 넘치지 않는다', wide <= 0, String(wide));
  await m.shot('google-phone-done');
});
ok('잘못 보낸 요청이 없다', G.state.bad.length === 0, G.state.bad.join());
G.close();
await t.finish();
