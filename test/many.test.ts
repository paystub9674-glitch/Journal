import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Note } from '../src/core/model';
import { startMock } from './mock-dropbox.mjs';

/*
 * 기기 세 대가 같은 메모를 제멋대로 쓰고 버리고 지우고, 연결을 끊었다 잇고, 인터넷이 도중에 끊기는 것을 무작위로 되풀이한다.
 * 어떤 순서로 겹쳐도 지켜야 하는 것:
 *   1. 사람이 쓴 글은, 그 글을 본 사람이 완전히 지우지 않은 한 어딘가에 남는다.
 *   2. 완전히 지운 메모는, 지운 기기가 모르던 글이 있거나 다른 기기에서 되살린 때가 아니면 다시 나타나지 않는다.
 *   3. 버린 메모도 같은 까닭이 없으면 Deleted 밖으로 나오지 않는다.
 *   4. 끝나면 모든 기기와 드롭박스의 내용이 같고, 메모의 첨부가 모두 드롭박스에 있다.
 *   5. 한 기기에서만 고쳤으면 인터넷이 끊겨도 겹친 수정본이 생기지 않는다.
 * MANY로 횟수를, SEED로 첫 씨앗을 정한다. 틀린 씨앗은 SEED=그 번호 MANY=1로 되풀이할 수 있다.
 */
const MANY = Number(process.env.MANY ?? 60);
const SEED = Number(process.env.SEED ?? 1);

let mock: Awaited<ReturnType<typeof startMock>>;
type Store = typeof import('../src/core/store');
type Device = { name: string; store: Store; db: typeof import('../src/core/db'); gone: typeof import('../src/core/gone'); sync: typeof import('../src/core/sync'); on: boolean };
const devices: Device[] = [];
const auth = { appKey: 'k', refreshToken: 'refresh-ok', account: 'dbid:test' };

beforeAll(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  mock = await startMock();
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  for (const name of ['PC', '휴대폰', '태블릿']) {
    vi.resetModules();
    globalThis.indexedDB = new IDBFactory();
    const db = await import('../src/core/db');
    const store = await import('../src/core/store');
    const gone = await import('../src/core/gone');
    const sync = await import('../src/core/sync');
    await db.db();
    devices.push({ name, store, db, gone, sync, on: false });
  }
}, 60_000);
afterAll(() => { mock.close(); vi.unstubAllEnvs(); });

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
/** 글과 첨부 모두 */
const partsOf = (n: Note) => new Set([...wordsOf(n), ...n.attachments.map((a) => a.id)]);

async function clean() {
  mock.state.cut = undefined;
  mock.state.delay = 0;
  for (const d of devices) {
    await d.store.disconnect();
    const x = await d.db.db();
    for (const s of ['notes', 'files', 'kv', 'versions', 'wiki', 'drive'] as const) await x.clear(s);
    await d.store.addNotes([]);
    await d.store.setSettings({ webFrom: Date.now() });
    d.on = false;
  }
  mock.reset();
}

interface Seen { id: string; words: Set<string>; what: 'erase' | 'trash' }
async function play(seed: number, o: { steps: number; solo: boolean }) {
  const r = dice(seed);
  await clean();
  mock.state.pageSize = 3 + r.int(40);
  const [written, killed] = [new Set<string>(), new Set<string>()];
  const events: Seen[] = [];
  const restored = new Set<string>();
  const trace: string[] = [];
  const shown = (d: Device) => d.store.getState().notes;
  let n = 0;
  const word = () => `w${++n}`;
  if (process.env.TRACE) mock.state.trace = (l: string) => void trace.push(`  ${l}`);
  for (const d of devices) await d.store.connect({ ...auth, appKey: ['PC', 'PHONE', 'TAB'][devices.indexOf(d)] }), (d.on = true);

  const act = async (d: Device) => {
    const [live, bin] = [shown(d).filter((x) => !x.trashed), shown(d).filter((x) => x.trashed)];
    const p = r.next();
    // 한 기기에서만 고치는 판에서는 나머지 기기가 받기와 자동 변경만 한다
    const reader = o.solo && d !== devices[0];
    const say = (s: string) => trace.push(`${d.name} ${s}`);
    if (reader ? p < 0.3 : p < 0.08) {
      if (!live.length) return;
      const x = r.pick(live);
      say(`자동 변경 ${x.id.slice(0, 4)}`);
      await d.db.updateRec(x.id, (q) => q && { ...q, note: { ...q.note, autoKeywords: [`k${r.int(5)}`] }, dirty: true });
      await d.store.addNotes([]);
    } else if (reader) return;
    else if (p < 0.25 || !live.length) {
      const w = word();
      written.add(w);
      const x = await d.store.addNote({ title: '', content: doc([w]), text: w });
      say(`새 메모 ${x.id.slice(0, 4)} ${w}`);
    } else if (p < 0.55) {
      const x = r.pick(live);
      const w = word();
      written.add(w);
      say(`이어 쓰기 ${x.id.slice(0, 4)} ${w}`);
      // 화면을 연 채 다른 일이 끼어들 수 있게 기다리지 않을 때도 있다
      const words = [...wordsOf(x), w];
      const go = d.store.setContent(x.id, doc(words, x.attachments.map((a) => a.id)));
      if (r.next() < 0.8) await go;
    } else if (p < 0.6) {
      const x = r.pick(live);
      say(`파일 넣기 ${x.id.slice(0, 4)}`);
      const a = await d.store.attach(x.id, new Blob([`file ${seed} ${n}`]), 'a.txt').catch(() => null);
      const now = shown(d).find((y) => y.id === x.id);
      if (a && now) await d.store.setContent(x.id, doc([...wordsOf(now)], now.attachments.map((y) => y.id)));
    } else if (p < 0.66) {
      say('색 바꾸기');
      await d.store.setColor([r.pick(live).id], r.pick(['red', 'blue', 'default']));
    } else if (p < 0.78) {
      const x = r.pick(live);
      say(`버리기 ${x.id.slice(0, 4)}`);
      events.push({ id: x.id, words: partsOf(x), what: 'trash' });
      await d.store.setTrashed([x.id], true);
    } else if (p < 0.82 && bin.length) {
      const x = r.pick(bin);
      say(`되살리기 ${x.id.slice(0, 4)}`);
      restored.add(x.id);
      await d.store.setTrashed([x.id], false);
    } else if (p < 0.94) {
      const x = r.pick(bin.length && r.next() < 0.8 ? bin : shown(d));
      say(`완전히 지우기 ${x.id.slice(0, 4)}`);
      events.push({ id: x.id, words: partsOf(x), what: 'erase' });
      for (const w of wordsOf(x)) killed.add(w);
      await d.store.deleteForever([x.id]);
    } else if (p < 0.97) {
      const x = await d.store.addNote({});
      say(`빈 메모 ${x.id.slice(0, 4)}`);
      if (r.next() < 0.5) await d.store.syncNow();
      await d.store.finishEditing(x.id, true);
    } else {
      say(d.on ? '연결 끊기' : '다시 연결');
      if (d.on) await d.store.disconnect();
      else await d.store.connect({ ...auth, appKey: ['PC', 'PHONE', 'TAB'][devices.indexOf(d)] });
      d.on = !d.on;
    }
  };

  for (let i = 0; i < o.steps; i++) {
    // 가끔 인터넷이 나쁘다
    const bad = r.next() < 0.25 ? 0.02 + r.next() * 0.2 : 0;
    mock.state.cut = bad ? (url: string) => (url.includes('oauth2') || url.includes('revoke') ? null : r.next() < bad ? (r.next() < 0.5 ? 'before' : 'after') : null) : undefined;
    const jobs: Promise<unknown>[] = [];
    for (let k = 0; k <= r.int(3); k++) {
      const d = r.pick(devices);
      if (r.next() < 0.4) {
        trace.push(`${d.name} 동기화${bad ? ' (끊김)' : ''}`);
        jobs.push(d.store.syncNow());
        if (r.next() < 0.5) await new Promise((q) => setTimeout(q, r.int(6)));
      } else await act(d);
    }
    await Promise.all(jobs);
  }
  mock.state.cut = undefined;
  for (const d of devices) if (!d.on) await d.store.connect({ ...auth, appKey: ['PC', 'PHONE', 'TAB'][devices.indexOf(d)] }), (d.on = true);
  // 서로 주고받은 것이 가라앉을 때까지
  for (let i = 0; i < 4; i++) for (const d of devices) await d.store.syncNow();

  const fail: string[] = [];
  const json = [...mock.files.values()].filter((f) => f.path.toLowerCase().startsWith('/journal/notes/')).map((f) => JSON.parse(f.data.toString()) as Note);
  const plain = (l: Note[]) => JSON.stringify(l.map((x) => [x.id, x.title, x.content, x.trashed, x.color, x.autoKeywords, x.attachments]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  for (const d of devices) {
    if (d.store.getState().sync.status !== 'idle') fail.push(`${d.name}: ${d.store.getState().sync.message}`);
    const recs = await d.db.allRecs();
    if (plain(recs.map((x) => x.note)) !== plain(json)) fail.push(`${d.name}의 메모가 드롭박스와 다르다`);
    if (plain(shown(d)) !== plain(recs.map((x) => x.note))) fail.push(`${d.name}의 화면이 저장소와 다르다`);
    if (recs.some((x) => x.dirty)) fail.push(`${d.name}에 올리지 못한 메모가 남았다`);
    if (Object.keys(await d.gone.loadGraves()).length) fail.push(`${d.name}에 지우지 못한 메모가 남았다`);
    if (Object.keys(await d.sync.loadBad()).length) fail.push(`${d.name}에 건너뛴 파일이 있다`);
  }
  const all = new Set(json.flatMap((x) => [...wordsOf(x)]));
  for (const w of written) if (!all.has(w) && !killed.has(w)) fail.push(`글 ${w}이(가) 사라졌다`);
  for (const e of events) {
    const x = json.find((y) => y.id === e.id);
    if (!x || (e.what === 'trash' && x.trashed) || restored.has(e.id)) continue;
    if (![...partsOf(x)].some((w) => !e.words.has(w))) fail.push(`${e.what === 'erase' ? '지운' : '버린'} 메모 ${e.id.slice(0, 4)}이(가) 다시 나타났다`);
  }
  for (const x of json) for (const a of x.attachments) if (!mock.files.has(`/journal/files/${a.id}`)) fail.push(`${x.id.slice(0, 4)}의 첨부가 드롭박스에 없다`);
  if (o.solo && json.some((x) => x.title.includes('겹친 수정본'))) fail.push('한 기기에서만 고쳤는데 사본이 생겼다');
  if (fail.length && process.env.TRACE) for (const l of await devices[0].store.allLogs()) for (const x of l.list) trace.push(`기록 ${x.at % 1e6} ${l.name}/${l.device} ${x.what} ${x.id.slice(0, 4)} ${x.title} ${x.why ?? ''}`);
  if (fail.length && process.env.TRACE) trace.push(JSON.stringify(json.map((x) => [x.id.slice(0, 4), [...wordsOf(x)], x.trashed, x.title])));
  return { fail, trace, count: json.length };
}

describe('무작위로 겹친 동기화', () => {
  it(`여러 기기가 함께 고쳐도 글을 잃지 않고 지운 것이 되살아나지 않는다 (${MANY}번)`, async () => {
    const wrong: string[] = [];
    let notes = 0;
    for (let i = 0; i < MANY && wrong.length < 3; i++) {
      const seed = SEED + i;
      const { fail, trace, count } = await play(seed, { steps: 12 + (seed % 20), solo: seed % 5 === 0 });
      notes += count;
      if (fail.length) wrong.push(`씨앗 ${seed}\n  ${[...new Set(fail)].slice(0, 8).join('\n  ')}\n  ${process.env.TRACE ? trace.join('\n  ') : ''}`);
    }
    expect(wrong.join('\n')).toBe('');
    // 시험이 헛돌지 않았는지
    expect(notes).toBeGreaterThan(MANY);
  }, 3_600_000);
});
