import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { newSpare } from '../src/core/keys';
import type { Note } from '../src/core/model';
import type { Part } from '../src/core/pair';
import { startMock } from './mock-dropbox.mjs';

/*
 * 암호화한 메모를 쓰는 휴대폰과 태블릿, 1차 로그인한 PC가 함께 쓰고 보관하고 버리고 옮기고 지우고, 허가한 폴더가 바뀌고, 인터넷이 도중에 끊기는 것을 무작위로 되풀이한다.
 * 어떤 순서로 겹쳐도 지켜야 하는 것:
 *   1. Inbox나 허가한 폴더에 들어온 적이 없는 글은 PC에 한 번도 나타나지 않는다.
 *   2. PC에서 쓴 글도 다른 기기에서 쓴 글도, 완전히 지우지 않은 한 원래 메모 어딘가에 남는다.
 *   3. 완전히 지운 메모는 지운 기기가 모르던 글이 있거나 다른 기기에서 되살렸을 때만 다시 나타난다.
 *   4. 끝나면 휴대폰과 태블릿이 같고, PC에는 Inbox와 허가한 폴더의 메모가 똑같이 있고, 첨부도 모두 있다.
 *   5. PC에서만 고쳤으면 인터넷이 끊겨도 겹친 수정본이 생기지 않는다.
 * LENT로 횟수를, SEED로 첫 씨앗을 정한다. 틀린 씨앗은 SEED=그 번호 SAME=1로 되풀이하고, TRACE=1이면 한 일을 모두 보여 준다.
 */
const LENT = Number(process.env.LENT ?? 30);
const SEED = Number(process.env.SEED ?? 1);
const SPARE = newSpare();
const SAFE = '/앱/Journal Safe';
const auth = { appKey: 'k', refreshToken: 'refresh-ok', account: 'dbid:test' };
const app = { appKey: 'SAFE', refreshToken: 'refresh-app', account: 'dbid:test' };

/** 시계를 앞당긴 만큼 */
let ahead = 0;
let mock: Awaited<ReturnType<typeof startMock>>;
interface Device { name: string; store: typeof import('../src/core/store'); db: typeof import('../src/core/db'); pair: typeof import('../src/core/pair'); gone: typeof import('../src/core/gone'); sync: typeof import('../src/core/sync') }

beforeAll(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const slow = crypto.subtle.deriveKey.bind(crypto.subtle);
  crypto.subtle.deriveKey = ((a: Pbkdf2Params, ...x: [CryptoKey, AesKeyGenParams, boolean, KeyUsage[]]) => slow({ ...a, iterations: 1 }, ...x)) as typeof crypto.subtle.deriveKey;
  mock = await startMock();
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  vi.stubEnv('VITE_NET_PACE', '0.1');
  const shelf = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
  vi.stubGlobal('localStorage', shelf());
  vi.stubGlobal('sessionStorage', shelf());
  vi.stubGlobal('BroadcastChannel', undefined);
  const now = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead);
});
afterAll(() => { vi.restoreAllMocks(); mock.close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function device(name: string): Promise<Device> {
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
  const db = await import('../src/core/db');
  const store = await import('../src/core/store');
  const pair = await import('../src/core/pair');
  const gone = await import('../src/core/gone');
  const sync = await import('../src/core/sync');
  await db.db();
  return { name, store, db, pair, gone, sync };
}
const dice = (seed: number) => {
  let a = seed * 2654435761 >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T,>(l: T[]): T => l[Math.floor(next() * l.length)] };
};
const doc = (words: string[], files: string[] = []) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: words.join(' ') || ' ' }] }, ...files.map((id) => ({ type: 'fileChip', attrs: { attId: id, name: 'f' } }))] });
const wordsOf = (n: Note | undefined) => new Set(JSON.stringify(n?.content ?? '').match(/\bw\d+/g) ?? []);

async function play(seed: number, o: { steps: number; solo: boolean }) {
  const r = dice(seed);
  mock.state.cut = undefined;
  mock.state.trace = undefined;
  mock.reset();
  mock.state.box = SAFE;
  mock.state.pageSize = 3 + r.int(40);
  const trace: string[] = [];
  const fail: string[] = [];
  const [written, killed, shared] = [new Set<string>(), new Set<string>(), new Set<string>()];
  const erased: { id: string; words: Set<string> }[] = [];
  const risen = new Set<string>();
  const [phone, tablet] = [await device('휴대폰'), await device('태블릿')];
  let pc = await device('PC');
  const full = [phone, tablet];
  const shown = (d: Device) => d.store.getState().notes;
  let n = 0;
  const word = (d: Device) => { const w = `w${++n}`; written.add(w); if (d === pc) shared.add(w); return w; };

  await phone.store.connect(auth);
  const work = await phone.store.addFolder('공사', null);
  const inner = await phone.store.addFolder('2층', work);
  const other = await phone.store.addFolder('입찰', null);
  const secret = await phone.store.addFolder('집', null);
  await phone.store.prepareSafe(app, SPARE);
  await phone.store.startSafe();
  await tablet.store.connect(auth);
  if (!(await tablet.store.openSafe(SPARE))) throw new Error('복구 열쇠가 맞지 않다');
  await tablet.store.syncNow();
  /** 지금 허가한 폴더 */
  let chosen: string[] = [];
  const inside = () => new Set(chosen.flatMap((f) => (f === work ? [work, inner] : [f])));
  const seen = (x: Note) => (x.folderId ? inside().has(x.folderId) : !x.archived);
  /** Inbox와 허가한 폴더에 들어와 있는 글은 PC에 나타나도 된다 */
  const learn = () => { for (const d of full) for (const x of shown(d)) if (seen(x)) for (const w of wordsOf(x)) shared.add(w); };
  const peek = () => { for (const x of shown(pc)) for (const w of wordsOf(x)) if (!shared.has(w)) fail.push(`볼 수 없는 글 ${w}이(가) PC에 나타났다`); };
  /** 허가한 폴더를 바꾼다. 열려 있는 화면에는 다음에 동기화할 때 비친다 */
  const allow = async (folders: string[]) => {
    mock.state.cut = undefined;
    trace.push(`${folders.map((f) => ({ [work]: '공사', [other]: '입찰', [inner]: '2층' })[f]).join(', ') || '아무 폴더도 안'} 허가`);
    const d = r.pick(full);
    await d.store.syncNow();
    const off = [work, other, inner].filter((f) => !folders.includes(f));
    // 새로 허가한 것은 바로 보일 수 있다
    const was = chosen;
    chosen = [...was, ...folders];
    learn();
    if (folders.length) await d.store.allowFolders(folders, true);
    await d.store.allowFolders(off, false);
    for (const x of [d, ...full]) await x.store.syncNow();
    chosen = folders;
    learn();
  };
  const open = async (folders: string[]) => {
    await allow(folders);
    // 오래 쓴 방이면 새로 만든다
    if (r.next() < 0.3) ahead += 31 * 86_400_000;
    trace.push('QR로 로그인');
    const w = await pc.pair.wait('code', 'c'.repeat(43));
    const ask = (await pc.pair.readAsk(w.text))!;
    await r.pick(full).store.letIn(ask);
    const got = (await w.open([...mock.files.entries()].find(([k]) => k.endsWith(`/in/${ask.id}`))![1].data.toString())) as Part;
    if (/refresh-/.test(JSON.stringify(got))) fail.push('오래가는 연결을 건넸다');
    await pc.store.enter(got);
  };

  const act = async (d: Device) => {
    const say = (s: string) => trace.push(`${d.name} ${s}`);
    const [live, bin] = [shown(d).filter((x) => !x.trashed), shown(d).filter((x) => x.trashed)];
    const p = r.next();
    const homes = d === pc ? [...inside(), null] : [work, inner, other, secret, null];
    if (o.solo && d !== pc) return;
    if (p < 0.25 || !live.length) {
      const w = word(d);
      const folderId = r.pick(homes);
      const x = await d.store.addNote({ title: '', content: doc([w]), text: w, folderId });
      say(`새 메모 ${x.id.slice(0, 4)} ${w} (${folderId === secret ? '밖' : folderId ? '폴더' : 'Inbox'})`);
    } else if (p < 0.58) {
      const x = r.pick(live);
      const w = word(d);
      say(`이어 쓰기 ${x.id.slice(0, 4)} ${w}`);
      const go = d.store.setContent(x.id, doc([...wordsOf(x), w], x.attachments.map((a) => a.id)));
      if (r.next() < 0.8) await go;
    } else if (p < 0.64) {
      const x = r.pick(live);
      say(`파일 넣기 ${x.id.slice(0, 4)}`);
      const a = await d.store.attach(x.id, new Blob([`file ${seed} ${n} ${d.name}`]), 'a.txt').catch(() => null);
      const now = shown(d).find((y) => y.id === x.id);
      if (a && now) await d.store.setContent(x.id, doc([...wordsOf(now)], now.attachments.map((y) => y.id)));
    } else if (p < 0.7) {
      say('색 바꾸기');
      await d.store.setColor([r.pick(live).id], r.pick(['red', 'blue', 'default']));
    } else if (p < 0.8) {
      const x = r.pick(live);
      if (!x.folderId && r.next() < 0.4) {
        say(`${x.archived ? '꺼내기' : '보관하기'} ${x.id.slice(0, 4)}`);
        await d.store.putAway([x.id], !x.archived);
      } else {
        const to = r.pick(homes);
        say(`옮기기 ${x.id.slice(0, 4)} ${to === secret ? '밖으로' : to ? '폴더로' : 'Inbox로'}`);
        await d.store.moveToFolder([x.id], to);
      }
    } else if (p < 0.88) {
      const x = r.pick(live);
      say(`버리기 ${x.id.slice(0, 4)}`);
      await d.store.setTrashed([x.id], true);
    } else if (p < 0.92 && bin.length) {
      const x = r.pick(bin);
      say(`되살리기 ${x.id.slice(0, 4)}`);
      risen.add(x.id);
      await d.store.setTrashed([x.id], false);
    } else if (d !== pc) {
      const x = r.pick(bin.length && r.next() < 0.8 ? bin : shown(d));
      say(`완전히 지우기 ${x.id.slice(0, 4)}`);
      erased.push({ id: x.id, words: wordsOf(x) });
      for (const w of wordsOf(x)) killed.add(w);
      await d.store.deleteForever([x.id]);
    }
    learn();
  };

  for (let i = 0; i < 4 && !o.solo; i++) await act(phone);
  await open([work]);
  if (process.env.TRACE) mock.state.trace = (l: string) => void trace.push(`  ${l}`);
  for (let i = 0; i < o.steps; i++) {
    const bad = r.next() < 0.3 ? 0.02 + r.next() * 0.2 : 0;
    mock.state.cut = bad ? (url: string) => (url.includes('oauth2') ? null : r.next() < bad ? (r.next() < 0.5 ? 'before' : 'after') : null) : undefined;
    ahead += r.int(60_000);
    if (r.next() < 0.1) await r.pick([allow, open])(r.pick([[work], [other], [work, other], [inner], []]));
    const jobs: Promise<unknown>[] = [];
    for (let k = 0; k <= r.int(3); k++) {
      const d = r.next() < 0.45 ? pc : r.pick(full);
      if (r.next() < 0.45) {
        trace.push(`${d.name} 동기화${bad ? ' (끊김)' : ''}`);
        jobs.push(d.store.syncNow().then(learn));
        if (r.next() < 0.5) await new Promise((q) => setTimeout(q, r.int(6)));
      } else await act(d);
      peek();
    }
    await Promise.all(jobs);
    learn();
    peek();
  }
  mock.state.cut = undefined;
  for (let i = 0; i < 6; i++) {
    for (const d of [pc, ...full]) await d.store.syncNow();
    // 닫은 방은 조금 지난 다음에 지운다
    if (i === 2) ahead += 3 * 60_000;
  }
  learn();
  peek();

  const plain = (l: Note[], room = false) => JSON.stringify(l.map((x) => [x.id, x.title, x.content, x.trashed, x.color, x.folderId, x.attachments, room ? 0 : x.autoKeywords]).sort((a, b) => (a[0] as string).localeCompare(b[0] as string)));
  const all = shown(phone);
  if (plain(all) !== plain(shown(tablet))) fail.push('휴대폰과 태블릿이 다르다');
  for (const d of [pc, ...full]) {
    if (d.store.getState().sync.status !== 'idle') fail.push(`${d.name}: ${d.store.getState().sync.message}`);
    const recs = await d.db.allRecs();
    if (plain(shown(d)) !== plain(recs.map((x) => x.note))) fail.push(`${d.name}의 화면이 저장소와 다르다`);
    if (recs.some((x) => x.dirty)) fail.push(`${d.name}에 올리지 못한 메모가 남았다`);
    if (Object.keys(await d.gone.loadGraves()).length) fail.push(`${d.name}에 지우지 못한 메모가 남았다`);
    if (Object.keys(await d.sync.loadBad()).length) fail.push(`${d.name}에 건너뛴 파일이 있다`);
  }
  const mine = shown(pc);
  const want = all.filter((x) => seen(x) && !x.trashed);
  if (plain(mine, true) !== plain(want, true)) fail.push(`PC의 메모가 볼 수 있는 메모와 다르다\n    PC ${plain(mine, true)}\n    폴더 ${plain(want, true)}`);
  const words = new Set(all.flatMap((x) => [...wordsOf(x)]));
  for (const w of written) if (!words.has(w) && !killed.has(w)) fail.push(`글 ${w}이(가) 사라졌다`);
  for (const e of erased) {
    const x = all.find((y) => y.id === e.id);
    if (x && !risen.has(x.id) && ![...wordsOf(x)].some((w) => !e.words.has(w)) && !x.attachments.length) fail.push(`지운 메모 ${e.id.slice(0, 4)}이(가) 다시 나타났다`);
  }
  const has = (k: string) => mock.files.has(`${SAFE.toLowerCase()}${k}`);
  for (const x of all) for (const a of x.attachments) if (!has(`/files/${a.id}`)) fail.push(`${x.id.slice(0, 4)}의 첨부가 원래 자리에 없다`);
  const rooms = new Set([...mock.files.keys()].flatMap((k) => /\/rooms\/([^/]+)/.exec(k)?.[1] ?? []));
  if (rooms.size !== 1) fail.push(`방이 ${rooms.size}개 남았다`);
  for (const x of mine) for (const a of x.attachments) if (!has(`/rooms/${[...rooms][0]}/files/${a.id}`)) fail.push(`${x.id.slice(0, 4)}의 첨부가 방에 없다`);
  if (o.solo && all.some((x) => x.title.includes('겹친 수정본') || x.id.startsWith('copy-'))) fail.push('PC에서만 고쳤는데 사본이 생겼다');
  if (fail.length && process.env.TRACE) for (const d of [phone, pc]) trace.push(`${d.name} ${JSON.stringify(shown(d).map((x) => [x.id.slice(0, 9), [...wordsOf(x)], x.trashed, x.title, x.folderId === work ? '공사' : x.folderId === inner ? '2층' : x.folderId === other ? '입찰' : x.folderId ? '집' : x.archived ? 'Archive' : 'Inbox']))}`);
  for (const d of [pc, ...full]) await (d === pc ? d.store.logout(true) : d.store.disconnect()).catch(() => {});
  pc = null as never;
  return { fail, trace, count: mine.length };
}

describe('1차 로그인한 PC와 무작위로 겹친 동기화', () => {
  it(`글을 잃지 않고, 볼 수 없는 글이 나타나지 않는다 (${LENT}번)`, async () => {
    vi.stubGlobal('location', { reload: () => {}, protocol: 'file:' });
    const wrong: string[] = [];
    let notes = 0;
    for (let i = 0; i < LENT && wrong.length < 3; i++) {
      const seed = process.env.SAME ? SEED : SEED + i;
      const { fail, trace, count } = await play(seed, { steps: 12 + (seed % 20), solo: seed % 5 === 0 });
      notes += count;
      if (fail.length) wrong.push(`씨앗 ${seed}\n  ${[...new Set(fail)].slice(0, 8).join('\n  ')}\n  ${process.env.TRACE ? trace.join('\n  ') : ''}`);
    }
    expect(wrong.join('\n')).toBe('');
    // 시험이 헛돌지 않았는지
    if (LENT > 9 && !process.env.SAME) expect(notes).toBeGreaterThan(LENT);
  }, 3_600_000);
});
