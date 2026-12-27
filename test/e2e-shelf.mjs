// 클립보드: 메모·일정·첨부·Drive의 파일을 올려 두었다가 다른 곳에 놓기. node test/e2e-shelf.mjs [스크린샷 폴더]
import { readFileSync, writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { devices, seed, start } from './e2e-lib.mjs';

const t = await start('shelf', 9085);
const { mock, ok, step } = t;
const NOW = Date.parse('2026-12-24T09:40:00+09:00');
const ago = (h) => new Date(NOW - h * 3600_000).toISOString();
const ev = (uid, from, to, title, ...rest) => ['BEGIN:VEVENT', `UID:${uid}`, ...[['DTSTART', from], ['DTEND', to]].map(([k, x]) => `${k}${x.length === 8 ? `;VALUE=DATE:${x}` : `;TZID=Asia/Seoul:${x}`}`), `SUMMARY:${title}`, ...rest, 'END:VEVENT'].join('\r\n');
const cal = (...e) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...e, 'END:VCALENDAR'].join('\r\n');
mock.put('/Journal/meta.json', JSON.stringify({
  v: 1, tags: [], vault: null, answered: [], tidy: null, folders: [{ id: 'f1', name: '현장', parentId: 'notes', updatedAt: 1 }],
  feeds: [
    { id: 'pwork', name: '업무', url: '', color: '#4a7fd4', updatedAt: 1, phone: { owner: 'work@example.com', edit: true } },
    { id: 'pred', name: '대한민국의 휴일', url: '', color: '#d2574b', updatedAt: 1, phone: { owner: 'holiday@example.com', edit: false } }
  ]
}));
mock.put('/Journal/calendar/pwork.ics', cal(
  ev('w1', '20261228T140000', '20261228T153000', '현장 확인', 'DESCRIPTION:사다리 챙기기'), ev('w2', '20261203T100000', '20261203T110000', '주간 회의', 'RRULE:FREQ=WEEKLY;BYDAY=TH'),
  ev('w3', '20261221', '20261224', '도면 검토 기간')
));
mock.put('/Journal/calendar/pred.ics', cal(ev('r1', '20261225', '20261226', '크리스마스')));
mock.put('/사무실/자료/읽기.txt', '읽을 거리의 내용');
mock.put('/사무실/견적.txt', '견적의 내용');
const png = readFileSync('public/icon-192.png');
mock.put('/Journal/files/pic.png', png);
/** 회의실 하나를 제도한 스케치. 벽, 치수 3,200, 문이 있다. */
const plan = { v: 1, size: [794, 1123], n: 1, mode: 'plan', per: 200, pages: { 0: [{"id":"s1","t":"pen","c":"#1d2321","w":2.5,"p":[],"at":1700000000000,"ms":0,"g":{"k":"poly","p":[200,200,520,200,520,500,200,500],"closed":true}},{"id":"s2","t":"pen","c":"#1d2321","w":1.1,"at":1700000000000,"ms":0,"p":[200,172,0.5,520,172,0.5],"g":{"k":"poly","p":[200,172,520,172],"closed":false},"n":[{"s":"3,200","x":360,"y":159.52,"h":16,"a":0}],"d":{"v":3200,"k":"tick","o":28}},{"id":"s3","t":"pen","c":"#1d2321","w":1.5,"at":1700000000000,"ms":0,"p":[240,500,0.5,240,504,0.5,240,410,0.5,251.747,410.77,0.5,263.294,413.067,0.5,274.442,416.851,0.5,285,422.058,0.5,294.789,428.598,0.5,303.64,436.36,0.5,311.402,445.211,0.5,317.942,455,0.5,323.149,465.558,0.5,326.933,476.706,0.5,329.23,488.253,0.5,330,500,0.5,330,504,0.5,330,500,0.5],"g":{"k":"poly","p":[240,500,240,504,240,410,251.747,410.77,263.294,413.067,274.442,416.851,285,422.058,294.789,428.598,303.64,436.36,311.402,445.211,317.942,455,323.149,465.558,326.933,476.706,329.23,488.253,330,500,330,504,330,500],"closed":false},"o":{"k":"swing","s":1,"w":2.5}}] } };
mock.put('/Journal/files/plan.json', JSON.stringify(plan));
seed(mock, [
  { id: 'a', title: '첨부가 든 메모', at: ago(1), attachments: [{ id: 'pic.png', name: '현장 사진.png', mime: 'image/png', size: png.length }], content: { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: '사진 아래' }] }, { type: 'photo', attrs: { attId: 'pic.png', strokesId: null } }] } },
  { id: 's', title: '현장 실측', at: ago(6), attachments: [{ id: 's1.paper', name: '스케치', mime: 'application/x-journal-paper', size: 0, ink: 'plan.json' }], content: { type: 'doc', content: [{ type: 'sheet', attrs: { attId: 's1.paper', name: '' } }, { type: 'paragraph' }] } },
  { id: 'b', title: '받을 메모', body: '받을 메모의 첫 줄', at: ago(2) },
  { id: 'c', title: '회의', body: '# 회의 내용\n배수 펌프 점검 — “따옴표” 漢字 ✓\n[ ] 사다리\n[x] 장갑', at: ago(3) },
  { id: 'e', title: '긴 메모와 표', at: ago(5), content: { type: 'doc', content: [
    ...Array.from({ length: 34 }, (_, i) => ({ type: 'paragraph', content: [{ type: 'text', text: `${i + 1}째 줄 ` }, { type: 'text', text: '굵은 글', marks: [{ type: 'bold' }] }, { type: 'text', text: ' 종이의 오른쪽 끝에서 줄이 바뀌도록 조금 길게 적은 글입니다. 낱말의 가운데에서 끊기지 않아야 합니다. ' }, { type: 'text', text: '주소', marks: [{ type: 'link', attrs: { href: 'https://example.com/a(1)' } }] }] })),
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '표' }] },
    { type: 'table', content: [['품목', '수량', '비고'], ...Array.from({ length: 18 }, (_, i) => [`자재 ${i + 1}`, String(i * 3), i % 3 ? '' : '두 줄이 되도록 길게 적은 비고입니다. 칸 안에서 줄이 바뀌고 표의 줄은 쪽 사이에서 잘리지 않아야 합니다'])].map((r, i) => ({ type: 'tableRow', content: r.map((x) => ({ type: i ? 'tableCell' : 'tableHeader', content: [{ type: 'paragraph', ...(x ? { content: [{ type: 'text', text: x }] } : {}) }] })) })) },
    { type: 'bulletList', content: ['하나', '둘'].map((x) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: x }] }] })) },
    { type: 'orderedList', attrs: { start: 1 }, content: ['첫째', '둘째'].map((x) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: x, marks: [{ type: 'highlight' }] }] }] })) },
    { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: '따온 글' }] }] },
    { type: 'codeBlock', content: [{ type: 'text', text: 'code 한 줄\n  둘째 줄' }] }, { type: 'horizontalRule' }, { type: 'paragraph', content: [{ type: 'text', text: '맨 끝 줄' }] }
  ] } },
  { id: 'd', title: '울릴 메모', body: '리마인더', at: ago(4), reminder: { start: Date.parse('2026-12-29T09:00:00+09:00'), at: Date.parse('2026-12-29T09:00:00+09:00'), repeat: 'none' } }
]);
const noteOf = (id) => JSON.parse(mock.text(`/Journal/notes/${id}.json`) ?? 'null');
const notes = () => [...mock.files.values()].filter((f) => /^\/Journal\/notes\/.*\.json$/i.test(f.path)).map((f) => JSON.parse(String(f.data)));
const until = async (f) => { for (let i = 0; i < 60 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); return f(); };
const paths = (dir) => [...mock.files.values()].map((f) => f.path).filter((p) => p.toLowerCase().startsWith(dir.toLowerCase())).map((p) => p.slice(dir.length));
const edits = () => [...mock.files.keys()].filter((k) => k.startsWith('/journal/calendar/edits/')).map((k) => JSON.parse(mock.files.get(k).data));

const d = await t.device({ viewport: { width: 1440, height: 900 } });
const P = d.page;
await P.clock.setSystemTime(NOW);
await t.connect(P);
await t.synced(P);
await P.getByRole('button', { name: '계층형' }).click();
const row = (name) => P.locator(`.list-pane article[aria-label="${name}"]`);
const side = (name) => P.locator('.side [data-drop]', { hasText: name }).first();
const mid = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const CORNER = [1370, 840];
const drag = async (from, to, hold) => {
  const [x, y] = Array.isArray(from) ? from : await mid(from);
  await P.mouse.move(x, y);
  await P.mouse.down();
  await P.mouse.move(x - 12, y - 12, { steps: 3 });
  const [a, b] = Array.isArray(to) ? to : await mid(to);
  await P.mouse.move(a, b, { steps: 8 });
  await P.mouse.move(a + 1, b + 1);
  await P.waitForTimeout(80);
  if (!hold) { await P.mouse.up(); await P.waitForTimeout(250); }
};
const btn = P.locator('.shelf-btn');
const count = async () => ((await btn.count()) ? Number(await P.locator('.shelf-count').innerText()) : 0);
const open = async () => { if (!await P.locator('.shelf-panel').count()) await btn.click(); await P.locator('.shelf-panel').waitFor(); };
const held = (name) => P.locator('.shelf-row', { hasText: name }).locator('.shelf-item');
const ask = P.getByRole('dialog', { name: '이동할지 복사할지 묻기' });
const say = (name) => ask.getByRole('button', { name, exact: true }).click();
const clear = async () => { if (await btn.count()) { await open(); await P.getByRole('button', { name: '모두 치우기' }).click(); } };

await step('메모를 올리고 폴더에 복사·이동', async () => {
  await drag(row('회의'), [900, 500], true);
  ok('끄는 동안 오른쪽 아래에 놓을 자리가 보인다', await P.locator('.shelf-zone').count() === 1 && await P.locator('.shelf-zone.near').count() === 0);
  await P.mouse.move(...CORNER, { steps: 5 });
  await P.waitForTimeout(200);
  ok('가까이 가면 커진다', await P.locator('.shelf-zone.near.over').count() === 1);
  await d.shot('shelf-zone');
  await P.mouse.up();
  await btn.waitFor();
  ok('올린 수가 보인다', await count() === 1);
  await open();
  await d.shot('shelf-panel');
  await side('Notes').locator('.side-fold').click();
  await drag(held('회의'), side('현장'), true);
  ok('끄는 동안 판이 비켜 준다', await P.locator('.shelf.away').count() === 1 && await P.locator('.side .over', { hasText: '현장' }).count() === 1);
  await P.mouse.up();
  await ask.waitFor();
  await d.shot('shelf-ask');
  await say('복사');
  await P.getByText('‘현장’에 복사했습니다').waitFor();
  ok('복사하면 클립보드에서 빠지고, 남은 것이 없으면 클립보드도 사라진다', await count() === 0 && await P.locator('.shelf').count() === 0);
  await t.synced(P);
  const copy = notes().find((n) => n.title === '회의의 복사본');
  ok('사본이 그 폴더에 생기고 원래 메모는 그대로다', copy?.folderId === 'f1' && noteOf('c').folderId === null && copy.archived);
  await side('Inbox').locator('.side-link').click();
  await drag(row('회의'), CORNER);
  await open();
  await drag(held('회의'), side('현장'));
  await say('이동');
  await P.waitForTimeout(400);
  ok('옮기면 클립보드에서 빠진다', await count() === 0);
  await t.synced(P);
  ok('메모가 폴더로 간다', noteOf('c').folderId === 'f1');
});

await step('일정을 다른 날과 메모에', async () => {
  await side('Calendar').click();
  const item = (name) => P.locator('.cal-item', { hasText: name }).first();
  await item('현장 확인').waitFor();
  await drag(item('현장 확인'), CORNER);
  ok('일정이 올라간다', await count() === 1);
  await drag(item('크리스마스'), CORNER);
  ok('고칠 수 없는 캘린더의 일정도 올릴 수 있다', await count() === 2);
  const dayCell = (k) => P.locator(`.cal-day[data-day="${k}"] .cal-num`);
  await open();
  await drag(held('현장 확인'), dayCell('2026-12-30'));
  await ask.waitFor();
  await d.shot('shelf-ask-event');
  await say('복사');
  await P.getByText('12월 30일에 복사했습니다').waitFor();
  await until(() => edits().some((e) => e.op === 'add'));
  ok('복사한 것만 빠지고 나머지는 남는다', await count() === 1);
  const add = edits().find((e) => e.op === 'add');
  ok('같은 시각에 하나 더 만든다', add?.set.title === '현장 확인' && add.set.start === Date.parse('2026-12-30T14:00:00+09:00') && add.set.end === Date.parse('2026-12-30T15:30:00+09:00') && add.set.note === '사다리 챙기기', JSON.stringify(add));
  await drag(item('현장 확인'), CORNER);
  await open();
  await drag(held('현장 확인'), dayCell('2026-12-31'));
  await say('이동');
  await until(() => edits().some((e) => e.op === 'set'));
  const set = edits().find((e) => e.op === 'set');
  ok('이동하면 그날로 옮기고 빠진다', set?.uid === 'w1' && set.set.start === Date.parse('2026-12-31T14:00:00+09:00') && await count() === 1, JSON.stringify(set));
  await open();
  await drag(held('크리스마스'), dayCell('2026-12-30'));
  ok('고칠 수 없는 일정은 복사만 묻는다', await ask.getByRole('button', { name: '이동' }).count() === 0 && await ask.getByRole('button', { name: '복사' }).count() === 1);
  await say('취소');
  await clear();
  // 되풀이되는 일정
  await drag(P.locator('.cal-day[data-day="2026-12-24"] .cal-item', { hasText: '주간 회의' }), CORNER);
  await open();
  await drag(held('주간 회의'), dayCell('2026-12-23'));
  ok('되풀이되는 일정은 어디까지 옮길지 묻는다', (await ask.innerText()).includes('이번 것만 이동') && (await ask.innerText()).includes('전체 이동'));
  await say('이번 것만 이동');
  await until(() => edits().some((e) => e.uid === 'w2'));
  ok('이번 것만 옮긴다', edits().some((e) => e.uid === 'w2' && e.scope === 'one' && e.set.start === Date.parse('2026-12-23T10:00:00+09:00')));
  // 일정을 메모에
  await drag(item('도면 검토 기간'), CORNER);
  await side('Inbox').locator('.side-link').click();
  await open();
  await drag(held('도면 검토'), row('받을 메모'), true);
  ok('받을 메모에 테두리가 보인다', await P.locator('.drop-frame').count() === 1);
  await d.shot('shelf-tie');
  await P.mouse.up();
  await P.getByText('이었습니다').waitFor();
  ok('이으면 클립보드에서 빠진다', await count() === 0);
  await t.synced(P);
  ok('메모에 일정이 이어진다', noteOf('b').events?.[0]?.uid === 'w3' && noteOf('b').events[0].title === '도면 검토 기간');
  await clear();
});

await step('메모를 일정과 날짜에', async () => {
  await drag(row('첨부가 든 메모'), CORNER);
  await side('Calendar').click();
  const item = P.locator('.cal-item', { hasText: '도면 검토 기간' }).first();
  await item.waitFor();
  await open();
  await drag(held('첨부가 든'), item, true);
  ok('일정에 테두리가 보인다', await P.locator('.drop-frame').count() === 1 && (await P.locator('.ghost-chip').innerText()).includes('이 일정과 잇기'));
  await P.mouse.up();
  await P.getByText('이었습니다').waitFor();
  await t.synced(P);
  ok('메모를 일정에 놓아도 이어진다', noteOf('a').events?.[0]?.uid === 'w3' && await count() === 0);
  // 캘린더의 리마인더
  await drag(P.locator('.cal-item.reminder', { hasText: '울릴 메모' }), CORNER);
  await open();
  await drag(held('울릴 메모'), P.locator('.cal-day[data-day="2026-12-30"] .cal-num'));
  await say('이동');
  await P.waitForTimeout(400);
  await t.synced(P);
  ok('리마인더는 시각을 지킨 채 그날로 간다', noteOf('d').reminder.at === Date.parse('2026-12-30T09:00:00+09:00') && await count() === 0);
  // 끌던 채로 일정 위에
  await drag(P.locator('.cal-item.reminder', { hasText: '울릴 메모' }), item);
  await P.waitForTimeout(300);
  await t.synced(P);
  ok('리마인더를 여러 날 일정 위에 놓으면 그날로 간다', noteOf('d').reminder.at < Date.parse('2026-12-30T00:00:00+09:00') || /이미 지난/.test(await P.locator('.toasts').innerText()), String(new Date(noteOf('d').reminder.at)));
});

await step('첨부와 Drive', async () => {
  await side('Inbox').locator('.side-link').click();
  await row('첨부가 든 메모').click();
  const pic = P.locator('.ProseMirror .photo img');
  await pic.waitFor();
  await drag(pic, CORNER);
  ok('메모의 사진이 올라간다', await count() === 1);
  await side('Drive').locator('.side-link').click();
  const dr = (name) => P.locator('.drive-row', { hasText: name });
  await dr('사무실').waitFor();
  await open();
  await drag(held('현장 사진.png'), dr('사무실'));
  await say('복사');
  await P.getByText('폴더에 복사했습니다').waitFor();
  ok('Drive의 폴더에 올라간다', paths('/사무실/').includes('현장 사진.png') && await count() === 0, paths('/사무실/').join());
  // Drive에서 메모로
  await dr('사무실').locator('.drive-open').click();
  await dr('견적.txt').waitFor();
  await drag(dr('견적.txt').locator('.drive-open svg'), CORNER);
  ok('Drive의 파일이 올라간다', await count() === 1);
  await dr('현장 사진.png').waitFor();
  await d.shot('shelf-drive');
  await side('Inbox').locator('.side-link').click();
  await open();
  await drag(held('견적.txt'), row('받을 메모'));
  await say('이동');
  await P.getByText('메모로 옮겼습니다').waitFor({ timeout: 9000 });
  ok('메모에 붙고 드롭박스에 올라간 다음 Drive에서 지워진다', noteOf('b').attachments?.[0]?.name === '견적.txt' && !paths('/사무실/').includes('견적.txt') && mock.text(`/Journal/files/${noteOf('b').attachments[0].id}`) === '견적의 내용', paths('/사무실/').join());
  ok('옮긴 것은 빠진다', await count() === 0);
});

await step('제도한 스케치', async () => {
  await row('현장 실측').click();
  await drag(P.locator('.ProseMirror .sheet-open'), CORNER);
  await open();
  ok('스케치가 올라간다', (await P.locator('.shelf-row').innerText()).includes('스케치') && await count() === 1, await P.locator('.shelf-row').innerText());
  await drag(held('스케치'), row('받을 메모'));
  await say('복사');
  await P.getByText('메모에 복사했습니다').waitFor();
  const paper = () => noteOf('b').attachments?.find((a) => a.mime === 'application/x-journal-paper');
  await until(() => paper()?.ink && mock.text(`/Journal/files/${paper().ink}`));
  const got = JSON.parse(mock.text(`/Journal/files/${paper().ink}`));
  await drag(P.locator('.ProseMirror .sheet-open'), CORNER);
  ok('벽과 치수, 문, 축척까지 그대로 복사되고 원래 것과 따로 있다', JSON.stringify([got.pages, got.mode, got.per]) === JSON.stringify([plan.pages, 'plan', 200]) && paper().ink !== 'plan.json' && noteOf('s').attachments[0].ink === 'plan.json', JSON.stringify(paper()));
  await side('Drive').locator('.side-link').click();
  await P.locator('.drive-row', { hasText: '사무실' }).waitFor();
  await open();
  await drag(held('스케치'), P.locator('.drive-row', { hasText: '사무실' }));
  await say('복사');
  await until(() => paths('/사무실/').includes('현장 실측 스케치.pdf'));
  const pdf = mock.files.get('/사무실/현장 실측 스케치.pdf')?.data;
  if (pdf) writeFileSync(`${process.argv[2] ?? 'test-shots'}/shelf-plan.pdf`, pdf);
  ok('Drive에는 PDF로 올라간다', String(pdf?.subarray(0, 5)) === '%PDF-', paths('/사무실/').join());
  await clear();
  await side('Inbox').locator('.side-link').click();
  await drag(row('현장 실측'), CORNER);
  await side('Drive').locator('.side-link').click();
  await P.locator('.drive-row', { hasText: '사무실' }).waitFor();
  await open();
  await drag(held('현장 실측'), P.locator('.drive-row', { hasText: '사무실' }));
  await ask.getByText('PDF', { exact: true }).click();
  await say('복사');
  await until(() => paths('/사무실/현장 실측/').length === 2);
  ok('스케치가 든 메모는 스케치 PDF와 함께 폴더에 넣는다', paths('/사무실/현장 실측/').sort().join() === '현장 실측 스케치.pdf,현장 실측.pdf', paths('/사무실/').join());
  const whole = mock.files.get('/사무실/현장 실측/현장 실측.pdf')?.data;
  if (whole) writeFileSync(`${process.argv[2] ?? 'test-shots'}/shelf-plan2.pdf`, whole);
  await clear();
  await side('Inbox').locator('.side-link').click();
});

await step('메모를 Drive로', async () => {
  await drag(row('첨부가 든 메모'), CORNER);
  await side('현장').locator('.side-link').click();
  await drag(row('회의'), CORNER);
  await side('Drive').locator('.side-link').click();
  const dr = (name) => P.locator('.drive-row', { hasText: name });
  await dr('사무실').locator('.drive-open').click();
  await dr('자료').waitFor();
  await open();
  await drag(held('회의'), dr('자료'));
  await ask.waitFor();
  await d.shot('shelf-ask-drive');
  await ask.getByText('글 파일').click();
  await say('복사');
  await until(() => paths('/사무실/자료/').includes('회의.txt'));
  const text = mock.text('/사무실/자료/회의.txt');
  ok('글 파일로 올라간다', text?.startsWith('\ufeff회의\r\n') && text.includes('배수 펌프 점검') && text.includes('2026-12-24 작성'), JSON.stringify(text));
  await until(async () => await count() === 1);
  ok('복사한 메모만 빠진다', await count() === 1);
  await side('현장').locator('.side-link').click();
  await drag(row('회의'), CORNER);
  await side('Drive').locator('.side-link').click();
  await dr('사무실').locator('.drive-open').click();
  await dr('자료').waitFor();
  await open();
  await drag(held('회의'), dr('자료'));
  await ask.getByText('PDF', { exact: true }).click();
  await say('이동');
  await until(() => paths('/사무실/자료/').includes('회의.pdf'));
  const pdf = mock.files.get('/사무실/자료/회의.pdf')?.data;
  if (pdf) writeFileSync(`${process.argv[2] ?? 'test-shots'}/shelf-note.pdf`, pdf);
  ok('PDF로 올라간다', String(pdf?.subarray(0, 5)) === '%PDF-');
  await P.waitForTimeout(500);
  await t.synced(P);
  ok('옮긴 메모는 Deleted에 있다', noteOf('c').trashed === true || !!noteOf('c').trashedAt, JSON.stringify(noteOf('c')));
  await open();
  await drag(held('첨부가 든'), P.locator('.main.drive .rows'), true);
  await P.mouse.move(700, 700);
  await P.mouse.up();
  await say('복사');
  await until(() => paths('/사무실/첨부가 든 메모/').length === 2);
  ok('첨부가 있으면 폴더에 함께 넣는다', paths('/사무실/첨부가 든 메모/').sort().join() === '첨부가 든 메모.pdf,현장 사진.png', paths('/사무실/').join());
  const p2 = mock.files.get('/사무실/첨부가 든 메모/첨부가 든 메모.pdf')?.data;
  if (p2) writeFileSync(`${process.argv[2] ?? 'test-shots'}/shelf-note2.pdf`, p2);
});

await step('긴 메모의 쪽 나누기', async () => {
  await side('Inbox').locator('.side-link').click();
  await side('Drive').scrollIntoViewIfNeeded();
  await drag(row('긴 메모와 표'), side('Drive'));
  await P.getByRole('dialog', { name: '옮길 폴더 고르기' }).getByRole('button', { name: /정하기/ }).click();
  await say('복사');
  await until(() => paths('/').includes('긴 메모와 표.pdf'));
  const pdf = mock.files.get('/긴 메모와 표.pdf')?.data;
  writeFileSync(`${process.argv[2] ?? 'test-shots'}/shelf-long.pdf`, pdf);
  const doc = await PDFDocument.load(pdf);
  ok('목록에서 메뉴의 Drive에 바로 놓아도 되고, 여러 쪽으로 나뉜다', doc.getPageCount() >= 3, String(doc.getPageCount()));
  ok('글꼴은 쓴 글자만 담는다', pdf.length < 120_000, String(pdf.length));
});

await step('다시 열어도 남는다', async () => {
  ok('쓴 것은 모두 빠져 클립보드가 없다', await P.locator('.shelf').count() === 0);
  await drag(row('첨부가 든 메모'), CORNER);
  ok('올려 둔 것이 있다', await count() === 1);
  await P.reload();
  await btn.waitFor();
  ok('새로 고쳐도 그대로다', await count() === 1);
  await open();
  await held('첨부가 든').click();
  ok('누르면 그 메모가 열린다', (await P.locator('.title-input').inputValue()) === '첨부가 든 메모');
});

await step('휴대폰에서 손가락으로', async () => {
  const m = await t.device({ ...devices['Galaxy S9+'], viewport: { width: 384, height: 800 } });
  const Q = m.page;
  await Q.clock.setSystemTime(NOW);
  await t.connect(Q);
  const cdp = await m.ctx.newCDPSession(Q);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const pull = async (from, to) => {
    const [x, y] = await mid(from);
    await touch('touchStart', x, y);
    await Q.waitForTimeout(480);
    const [a, b] = Array.isArray(to) ? to : await mid(to);
    for (let i = 1; i <= 8; i++) await touch('touchMove', x + ((a - x) * i) / 8, y + ((b - y) * i) / 8);
    await Q.waitForTimeout(150);
  };
  await Q.locator('article', { hasText: '받을 메모' }).first().waitFor();
  await pull(Q.locator('article', { hasText: '받을 메모' }).first(), [330, 740]);
  await m.shot('shelf-phone-zone');
  await touch('touchEnd');
  await Q.locator('.shelf-btn').waitFor();
  await Q.waitForTimeout(300);
  const unpick = Q.getByRole('button', { name: '선택 끝내기' });
  if (await unpick.count()) await unpick.first().click();
  await m.shot('shelf-phone-btn');
  const [f, s] = [await Q.locator('.fab').first().boundingBox(), await Q.locator('.shelf-btn').boundingBox()];
  ok('새 메모 단추와 겹치지 않는다', s.y + s.height <= f.y + 1 || s.x + s.width <= f.x, JSON.stringify([f, s]));
  await Q.locator('.shelf-btn').click();
  await m.shot('shelf-phone-panel');
  await pull(Q.locator('.shelf-item').first(), [180, 400]);
  await m.shot('shelf-phone-drag');
  await touch('touchEnd');
  await Q.getByRole('dialog', { name: '이동할지 복사할지 묻기' }).waitFor();
  ok('놓으면 묻는다', true);
  await m.shot('shelf-phone-ask');
});

await t.finish();
