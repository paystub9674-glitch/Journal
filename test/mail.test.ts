import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fillScript, mailNote, mailTitle, plainOf, readMail, words } from '../src/core/mail';
import type { MailBox } from '../src/core/model';
import { startMock } from './mock-dropbox.mjs';

const CODE = readFileSync('tools/mail/journal-mail.gs', 'utf8');
const at = (s: string) => new Date(`${s}+09:00`).getTime();
const raw = (p: object = {}) => ({ v: 1, id: 'aaa111', at: at('2026-12-28T09:05:00'), subject: '견적 보냅니다', from: '홍길동 <a@example.com>', text: '안녕하세요.\r\n견적입니다.\r\n\r\n\r\n\r\n감사합니다.', html: '', pdfs: [{ name: '견적서.pdf', size: 5 }], lost: [], others: [], ...p });
const mail = (p: object = {}) => readMail(JSON.stringify(raw(p)), 'aaa111')!;
const plain = (n: ReturnType<typeof mailNote>) => n.text;

describe('메일을 메모로', () => {
  it('제목은 PDF의 이름이고, 여러 개면 몇 개 더인지 적는다', () => {
    expect(mailTitle(['견적서.pdf'])).toBe('견적서.pdf');
    expect(mailTitle(['견적서.pdf', 'b.pdf', 'c.pdf'])).toBe('견적서.pdf 외 2개');
  });
  it('메일이 무엇인지, PDF, 글의 차례로 적는다', () => {
    const n = mailNote(mail({ others: [{ name: 'logo.png', inline: true }, { name: '내역.xlsx', inline: false }] }));
    expect(n).toMatchObject({ id: 'mail-aaa111', title: '견적서.pdf', came: { from: 'mail', by: '' }, createdAt: at('2026-12-28T09:05:00'), archived: false });
    expect(n.attachments).toEqual([{ id: 'mail-aaa111-0.pdf', name: '견적서.pdf', mime: 'application/pdf', size: 5 }]);
    expect(n.content!.content!.map((b) => b.type)).toEqual(['paragraph', 'sheet', 'paragraph', 'paragraph', 'paragraph']);
    expect(plain(n)).toContain('메일 제목: 견적 보냅니다');
    expect(plain(n)).toContain('보낸 사람: 홍길동 <a@example.com>');
    expect(plain(n)).toContain('그 밖의 첨부: 내역.xlsx');
    expect(plain(n)).not.toContain('logo.png');
    expect(n.content!.content!.at(-1)).toEqual({ type: 'paragraph', content: [{ type: 'text', text: '감사합니다.' }] });
  });
  it('가져오지 못한 PDF는 이름을 적어 알린다', () => {
    const n = mailNote(mail({ pdfs: [], lost: ['도면.pdf'] }));
    expect(n.title).toBe('도면.pdf');
    expect(n.attachments).toEqual([]);
    expect(plain(n)).toContain('PDF를 가져오지 못했습니다');
  });
  it('HTML로만 온 글은 글자만 추린다', () => {
    const html = '<html><head><style>p{color:red}</style></head><body><!-- 숨김 --><p>안녕&nbsp;하세요 &lt;1&gt;</p>\n <div>둘째<br>셋째</div><script>x()</script><img src="https://example.com/t.gif"><a href="https://example.com/x">자세히</a></body></html>';
    expect(plainOf(html).replace(/\n+/g, '\n').trim()).toBe('안녕 하세요 <1>\n둘째\n셋째\n자세히');
    expect(plain(mailNote(mail({ text: ' ', html })))).toContain('둘째\n셋째');
  });
  it('풀리지 않은 이름을 푼다', () => {
    expect(words('=?UTF-8?B?6rKs7KCB7ISc?= =?UTF-8?Q?=2Epdf?=')).toBe('견적서.pdf');
    expect(words('=?EUC-KR?B?sN/Bvbytuw==?=')).not.toContain('=?');
    expect(words('그냥 글 = ? 1')).toBe('그냥 글 = ? 1');
  });
  it('모양이 틀린 것은 받지 않거나 빈 값으로 둔다', () => {
    expect(readMail('null', 'aaa111')).toBeNull();
    expect(readMail('{', 'aaa111')).toBeNull();
    expect(readMail('{"pdfs":[{"name":3},7],"at":"x"}', 'aaa111')).toMatchObject({ subject: '', text: '', pdfs: [{ name: '이름 없음.pdf', size: 0 }] });
  });
});

let mock: Awaited<ReturnType<typeof startMock>>;
beforeEach(async () => {
  mock = await startMock();
  mock.state.box = '/앱/Journal Mail';
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  return () => mock.close();
});
beforeAll(() => vi.useRealTimers());
afterAll(() => vi.unstubAllEnvs());

/** 저장소가 따로 있는 기기 하나 */
async function device() {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  const db = await import('../src/core/db');
  const sync = await import('../src/core/sync');
  const m = await import('../src/core/mail');
  const { Dropbox } = await import('../src/core/dropbox');
  await db.db();
  const dbx = new Dropbox({ appKey: 'k', refreshToken: 'refresh-ok', account: 'dbid:test' });
  return {
    db, sync, dbx,
    take: (box: MailBox) => m.takeMail(dbx, box, true),
    clear: (l: Awaited<ReturnType<typeof m.takeMail>>) => m.clearMail(dbx, l),
    find: (refreshToken = 'refresh-app') => m.findBox(dbx, { appKey: 'k', refreshToken, account: 'dbid:test' }),
    run: () => sync.syncOnce(dbx),
    note: async (id: string) => (await db.getRec(id))?.note
  };
}
const drop = (id = 'aaa111', p: object = {}, body = '%PDF-') => {
  mock.put(`/앱/Journal Mail/${id}/0.pdf`, body);
  mock.put(`/앱/Journal Mail/${id}/mail.json`, JSON.stringify(raw({ id, ...p })));
};
const left = () => [...mock.files.keys()].filter((k) => k.startsWith('/앱/journal mail/') && !k.endsWith('journal-mail.json'));

describe('드롭박스에서 가져오기', () => {
  it('앱 폴더가 실제로 어디인지 표지로 찾는다', async () => {
    const pc = await device();
    expect(await pc.find()).toMatchObject({ root: '/앱/Journal Mail', file: expect.stringMatching(/^id:/) });
  });
  it('드롭박스 전체를 보는 앱이면 쓰지 않고 표지도 치운다', async () => {
    const pc = await device();
    await expect(pc.find('refresh-ok')).rejects.toThrow('App folder');
    expect(mock.files.size).toBe(0);
  });
  it('메모와 PDF가 올라간 다음에만 놓인 것을 지운다', async () => {
    const pc = await device();
    const box = await pc.find();
    drop();
    const got = await pc.take(box);
    expect(got).toMatchObject([{ id: 'aaa111', fresh: true }]);
    expect(await pc.note('mail-aaa111')).toMatchObject({ title: '견적서.pdf' });
    expect(await (await pc.db.getFile('mail-aaa111-0.pdf'))!.blob.text()).toBe('%PDF-');
    await pc.clear(got);
    expect(left()).toHaveLength(2);
    await pc.run();
    await pc.clear(await pc.take(box));
    expect(left()).toHaveLength(0);
    expect(mock.files.has('/journal/notes/mail-aaa111.json')).toBe(true);
  });
  it('다 놓이지 않은 메일은 기다린다', async () => {
    const pc = await device();
    const box = await pc.find();
    mock.put('/앱/Journal Mail/bbb222/0.pdf', 'x');
    expect(await pc.take(box)).toEqual([]);
    expect(left()).toEqual(['/앱/journal mail/bbb222/0.pdf']);
  });
  it('다른 기기가 맡은 것은 건드리지 않다가, 한 시간이 지나도 그대로면 이어받는다', async () => {
    const pc = await device();
    const box = await pc.find();
    drop();
    const files = () => mock.files;
    mock.move('/앱/Journal Mail/aaa111/0.pdf', `/앱/Journal Mail/taken.abcdef.${Date.now().toString(36)}.aaa111/0.pdf`);
    mock.move('/앱/Journal Mail/aaa111/mail.json', left()[1].replace('0.pdf', 'mail.json'));
    expect(left().every((k) => k.includes('taken.abcdef.'))).toBe(true);
    expect(await pc.take(box)).toEqual([]);
    const old = `taken.abcdef.${(Date.now() - 2 * 3600_000).toString(36)}.aaa111`;
    for (const k of left()) mock.move(k, k.replace(/taken\.abcdef\.\w+\.aaa111/, old));
    expect(await pc.take(box)).toMatchObject([{ id: 'aaa111', fresh: true }]);
    expect([...files().keys()].some((k) => k.includes(old))).toBe(false);
  });
  it('두 기기가 같은 메일을 만들어도 메모는 하나다', async () => {
    const pc = await device();
    const phone = await device();
    const box = await pc.find();
    drop();
    await pc.take(box);
    await pc.run();
    for (const k of left()) mock.move(k, k.replace(/taken\.[^/]+/, 'aaa111'));
    await phone.run();
    const again = await phone.take(box);
    expect(again).toMatchObject([{ id: 'aaa111', fresh: false }]);
    await phone.clear(again);
    expect(left()).toHaveLength(0);
    expect([...mock.files.keys()].filter((k) => k.startsWith('/journal/notes/'))).toHaveLength(1);
  });
  it('크기가 다른 PDF는 메모로 만들지 않고 드롭박스에 그대로 둔다', async () => {
    const pc = await device();
    const box = await pc.find();
    drop('aaa111', {}, '%PDF');
    await expect(pc.take(box)).rejects.toThrow('끝까지');
    expect(await pc.note('mail-aaa111')).toBeUndefined();
    expect(left()).toHaveLength(2);
  });
  it('폴더의 이름을 바꿔도 표지로 찾는다', async () => {
    const pc = await device();
    const box = await pc.find();
    drop();
    for (const k of [...mock.files.keys()].filter((x) => x.startsWith('/앱/'))) mock.move(k, k.replace('/앱/journal mail', '/앱/메일함'));
    expect(await pc.take(box)).toMatchObject([{ fresh: true }]);
  });
  it('폴더가 아예 없거나 그만 받기로 했으면 아무것도 하지 않는다', async () => {
    const pc = await device();
    const box = await pc.find();
    drop();
    expect(await pc.take({ ...box, off: true })).toEqual([]);
    mock.removePath('/앱/Journal Mail');
    expect(await pc.take(box)).toEqual([]);
  });
});

/* ---------- 구글 스크립트 ---------- */
interface Part { mimeType: string; filename?: string; headers?: { name: string; value: string }[]; body?: { data?: unknown; attachmentId?: string }; parts?: Part[] }
const b64 = (s: string) => Buffer.from(s).toString('base64url');
const message = (id: string, when: number, o: { to?: string; pdfs?: string[]; more?: Part[]; via?: string } = {}) => ({
  id, internalDate: String(when),
  payload: {
    mimeType: 'multipart/mixed',
    headers: [{ name: 'Subject', value: `메일 ${id}` }, { name: 'From', value: 'b@example.org' }, { name: 'To', value: o.to ?? 'Me <me@work.example.com>' }, ...(o.via ? [{ name: 'X-Forwarded-To', value: o.via }] : [])],
    parts: [
      { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: b64('본문입니다') } }, { mimeType: 'text/html', body: { data: b64('<p>본문</p>') } }] },
      ...(o.pdfs ?? ['가.pdf']).map((filename) => ({ mimeType: 'application/pdf', filename, body: { attachmentId: `${id}/${filename}` } })),
      ...(o.more ?? [])
    ]
  } as Part
});

/** 구글의 서비스를 흉내 내어 스크립트를 그대로 돌린다 */
function google(mails: ReturnType<typeof message>[], start: number) {
  const env = {
    now: start, mails, props: new Map<string, string>(), triggers: [] as string[], up: new Map<string, string>(), log: [] as string[],
    fail: null as null | ((path: string) => number | null), token: 200, ics: '', icsHits: 0
  };
  class Now extends Date {
    constructor(...a: [] | [number | string]) { super(...((a.length ? a : [env.now]) as [number])); }
    static now() { return env.now; }
  }
  const part = (d: Date, k: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(d).find((p) => p.type === k)!.value;
  const blob = (v: string | number[]) => { const b = Buffer.from(v as string); return { getBytes: () => [...b], getDataAsString: (set: string) => new TextDecoder(set).decode(b) }; };
  const answer = (code: number, text = '{}') => ({ getResponseCode: () => code, getContentText: () => text });
  const props = {
    getProperty: (k: string) => env.props.get(k) ?? null, getProperties: () => Object.fromEntries(env.props), deleteAllProperties: () => env.props.clear(),
    setProperty: (k: string, v: string) => { if (v.length > 9000) throw new Error('너무 긴 값'); env.props.set(k, v); }, deleteProperty: (k: string) => void env.props.delete(k)
  };
  const box = createContext({
    Date: Now, console: { log: (s: string) => env.log.push(s), warn: (s: string) => env.log.push(s) },
    PropertiesService: { getScriptProperties: () => props },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    ScriptApp: {
      getProjectTriggers: () => env.triggers.map((t) => ({ getHandlerFunction: () => t })), deleteTrigger: () => env.triggers.pop(),
      newTrigger: (fn: string) => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => env.triggers.push(fn) }) }) })
    },
    Utilities: {
      sleep: () => {}, newBlob: blob, base64DecodeWebSafe: (s: string) => [...Buffer.from(s, 'base64url')],
      formatDate: (d: Date, _tz: string, f: string) => f.replace(/yyyy|MM|dd|HH|mm|u|H|m/g, (k) => ({
        yyyy: part(d, 'year'), MM: part(d, 'month'), dd: part(d, 'day'), HH: part(d, 'hour'), mm: part(d, 'minute'),
        H: String(Number(part(d, 'hour'))), m: String(Number(part(d, 'minute'))), u: String(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(part(d, 'weekday')) + 1)
      })[k]!)
    },
    Gmail: { Users: {
      getProfile: () => ({}),
      Messages: {
        list: (_me: string, o: { q: string; maxResults: number; pageToken?: string }) => {
          const after = Number(/after:(\d+)/.exec(o.q)![1]) * 1000;
          const all = env.mails.filter((m) => Number(m.internalDate) >= after).sort((a, b) => Number(b.internalDate) - Number(a.internalDate));
          const from = Number(o.pageToken ?? 0);
          return { messages: all.slice(from, from + o.maxResults).map((m) => ({ id: m.id })), nextPageToken: all.length > from + o.maxResults ? String(from + o.maxResults) : undefined };
        },
        get: (_me: string, id: string) => env.mails.find((m) => m.id === id),
        Attachments: { get: (_me: string, id: string, a: string) => ({ data: [...Buffer.from(`%PDF ${id} ${a}`)] }) }
      }
    } },
    UrlFetchApp: {
      fetch: (url: string, o: { headers?: Record<string, string>; payload?: number[] }) => {
        if (url.includes('calendar.google.com')) { env.icsHits++; return env.ics ? answer(200, env.ics) : answer(500); }
        if (url.endsWith('/oauth2/token')) return answer(env.token, JSON.stringify({ access_token: 't' }));
        const { path } = JSON.parse(o.headers!['Dropbox-API-Arg']) as { path: string };
        const bad = env.fail?.(path);
        if (bad) return answer(bad, 'path/..');
        env.up.set(path, Buffer.from(o.payload!).toString());
        return answer(200);
      }
    }
  });
  runInContext(fillScript(CODE, ' Me@Work.example.com ', { appKey: 'key', refreshToken: 'ref:resh$&' }), box);
  const run = (fn: string) => runInContext(`${fn}()`, box) as unknown;
  return { env, run, box, at: (s: string) => { env.now = at(s); return run('check'); }, json: (id: string) => JSON.parse(env.up.get(`/${id}/mail.json`)!) as Record<string, unknown> };
}

describe('구글 스크립트', () => {
  const start = at('2026-12-28T09:00:00'); // 월요일
  it('복사할 때 두 값이 채워지고, 저장소의 것은 비어 있다', () => {
    expect(CODE).toContain("const COMPANY = '';");
    expect(CODE).toContain("const DROPBOX = '';");
    const s = fillScript(CODE, 'me@work.example.com', { appKey: 'k', refreshToken: 'r$&' });
    expect(s).toContain('const COMPANY = "me@work.example.com";');
    expect(s).toContain('const DROPBOX = "k:r$&";');
  });
  it('값이 비어 있으면 설치하지 않는다', () => {
    const g = google([], start);
    expect(() => runInContext(`(() => { ${CODE.replace(/^const /gm, 'var ')}; install(); })()`, g.box)).toThrow('스크립트 복사');
  });
  it('설치한 뒤에 회사에서 온 PDF 메일만 한 번씩 보낸다', () => {
    const g = google([message('old1', start - 1000)], start);
    g.run('install');
    g.run('install');
    expect(g.env.triggers).toEqual(['check']);
    g.env.mails.push(message('work1', start + 60_000, { pdfs: ['가.pdf', '나.PDF'] }), message('mine1', start + 61_000, { to: 'x@example.net' }), message('nopdf', start + 62_000, { pdfs: [] }), message('via1', start + 63_000, { to: 'x@example.net', via: 'me@work.example.com' }));
    g.at('2026-12-28T09:05:00');
    expect([...g.env.up.keys()]).toEqual(['/work1/0.pdf', '/work1/1.pdf', '/work1/mail.json', '/via1/0.pdf', '/via1/mail.json']);
    expect(g.json('work1')).toMatchObject({ id: 'work1', at: start + 60_000, subject: '메일 work1', from: 'b@example.org', text: '본문입니다', html: '<p>본문</p>', lost: [], pdfs: [{ name: '가.pdf', size: Buffer.byteLength(g.env.up.get('/work1/0.pdf')!) }, { name: '나.PDF' }] });
    g.env.up.clear();
    g.at('2026-12-28T09:10:00');
    g.at('2026-12-31T09:10:00');
    expect(g.env.up.size).toBe(0);
  });
  it('첨부로 붙은 메일 안의 PDF도 찾고, 그 글은 본문으로 보지 않는다', () => {
    const inner: Part = { mimeType: 'message/rfc822', filename: 'fwd.eml', parts: [{ mimeType: 'text/plain', body: { data: b64('안쪽') } }, { mimeType: 'application/pdf', filename: '안.pdf', body: { attachmentId: 'z' } }] };
    const g = google([], start);
    g.run('install');
    const m = message('fwd1', start + 1000, { pdfs: [], more: [inner, { mimeType: 'image/png', filename: 'logo.png', headers: [{ name: 'Content-ID', value: '<1>' }] }] });
    g.env.mails.push(m);
    g.at('2026-12-28T09:05:00');
    expect(g.json('fwd1')).toMatchObject({ text: '본문입니다', pdfs: [{ name: '안.pdf' }], others: [{ name: 'fwd.eml', inline: false }, { name: 'logo.png', inline: true }] });
  });
  it('정한 시간에만 확인한다', () => {
    const g = google([], start);
    g.env.ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20270101\r\nDESCRIPTION:공휴일\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20270104\r\nDESCRIPTION:기념일\\n숨기려면\r\n 설정\r\nEND:VEVENT\r\n';
    const open = (s: string) => { g.env.now = at(s); return runInContext('open_(new Date())', g.box) as boolean; };
    // 평일
    expect([open('2026-12-28T07:59:00'), open('2026-12-28T08:00:00'), open('2026-12-28T17:59:00'), open('2026-12-28T18:04:00'), open('2026-12-28T18:05:00'), open('2026-12-28T23:00:00')]).toEqual([false, true, true, true, false, false]);
    // 토요일, 일요일
    expect([open('2027-01-02T08:00:00'), open('2027-01-02T15:04:00'), open('2027-01-02T15:05:00'), open('2027-01-03T14:00:00'), open('2027-01-03T16:00:00')]).toEqual([true, true, false, true, false]);
    // 공휴일인 금요일과, 쉬지 않는 기념일인 월요일
    expect([open('2027-01-01T14:59:00'), open('2027-01-01T16:00:00'), open('2027-01-04T16:00:00')]).toEqual([true, false, true]);
    expect(g.env.icsHits).toBeLessThanOrEqual(2);
  });
  it('공휴일을 받지 못하면 평일로 보고, 하루 뒤에 다시 받는다', () => {
    const g = google([], start);
    const open = (s: string) => { g.env.now = at(s); return runInContext('open_(new Date())', g.box) as boolean; };
    expect([open('2027-01-01T16:00:00'), open('2027-01-01T16:05:00')]).toEqual([true, true]);
    expect(g.env.icsHits).toBe(1);
    open('2027-01-04T16:30:00');
    expect(g.env.icsHits).toBe(2);
  });
  it('밤과 주말에 온 메일은 다음 확인 때 들어온다', () => {
    const g = google([], start);
    g.run('install');
    g.env.mails.push(message('night', at('2026-12-28T22:00:00')));
    g.at('2026-12-28T22:05:00');
    expect(g.env.up.size).toBe(0);
    g.at('2026-12-29T08:00:00');
    expect(g.env.up.has('/night/mail.json')).toBe(true);
  });
  it('한 메일이 잘못되어도 나머지는 보내고, 거듭 안 되면 이름만 보낸다', () => {
    const g = google([], start);
    g.run('install');
    g.env.mails.push(message('bad1', start + 1000), message('good1', start + 2000));
    g.env.fail = (p) => (p === '/bad1/0.pdf' ? 409 : null);
    g.at('2026-12-28T09:05:00');
    expect([...g.env.up.keys()]).toEqual(['/good1/0.pdf', '/good1/mail.json']);
    for (const m of ['10', '15', '20']) g.at(`2026-12-28T09:${m}:00`);
    expect(g.json('bad1')).toMatchObject({ pdfs: [], lost: ['가.pdf'] });
    expect([...g.env.props.keys()].some((k) => k.startsWith('f:'))).toBe(false);
  });
  it('잠깐 안 되는 것은 조용히 넘기고, 30분 넘게 이어지면 실패로 알린다. 고치면 밀린 것까지 보낸다', () => {
    const g = google([], start);
    g.run('install');
    g.env.mails.push(message('wait1', start + 1000));
    g.env.token = 401;
    for (const m of ['05', '10', '15', '20', '25', '30']) expect(() => g.at(`2026-12-28T09:${m}:00`)).not.toThrow();
    expect(() => g.at('2026-12-28T09:35:00')).toThrow('드롭박스 오류 401');
    g.env.token = 200;
    // 열흘 뒤에 고쳐도 빠지지 않는다
    g.at('2027-01-07T09:00:00');
    expect(g.env.up.has('/wait1/mail.json')).toBe(true);
    expect(g.env.props.has('bad')).toBe(false);
  });
  it('끝낸 메일의 기록이 한 칸을 넘지 않고, 오래된 기록은 지운다', () => {
    const g = google([], start);
    g.run('install');
    g.env.mails.push(...Array.from({ length: 900 }, (_, i) => message(`none${String(i).padStart(12, '0')}`, start + 1000 + i, { pdfs: [] })));
    g.at('2026-12-28T09:05:00');
    expect([...g.env.props.keys()].filter((k) => k.startsWith('d:')).length).toBeGreaterThan(1);
    g.env.mails.length = 0;
    g.at('2027-01-20T09:00:00');
    g.at('2027-01-21T09:00:00');
    expect([...g.env.props.keys()].filter((k) => k.startsWith('d:'))).toEqual([]);
  });
  it('미리 보기는 아무것도 올리지 않고, 그만두면 모두 지운다', () => {
    const g = google([message('p1', start - 5000), message('p2', start - 6000, { to: 'x@example.net' })], start);
    g.run('preview');
    expect(g.env.up.size).toBe(0);
    expect(g.env.log.filter((l) => /^[OX] /.test(l)).map((l) => l[0])).toEqual(['O', 'X']);
    g.run('install');
    g.run('stop');
    expect([g.env.triggers.length, g.env.props.size]).toEqual([0, 0]);
  });
});
