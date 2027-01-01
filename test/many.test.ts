import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { newSpare } from '../src/core/keys';
import type { Note } from '../src/core/model';
import { keysOf, unseal } from '../src/core/safe';
import { fromB64 } from '../src/core/vault';
import { startMock } from './mock-dropbox.mjs';

/*
 * 기기 세 대가 같은 메모를 제멋대로 쓰고 버리고 지우고, 연결을 끊었다 잇고, 인터넷이 도중에 끊기는 것을 무작위로 되풀이한다.
 * 어떤 순서로 겹쳐도 지켜야 하는 것:
 *   1. 사람이 쓴 글은, 그 글을 본 사람이 완전히 지우지 않은 한 어딘가에 남는다.
 *   2. 완전히 지운 메모는, 지운 기기가 모르던 글이 있거나 다른 기기에서 되살린 때가 아니면 다시 나타나지 않는다.
 *   3. 버린 메모도 같은 까닭이 없으면 Deleted 밖으로 나오지 않는다.
 *   4. 끝나면 모든 기기와 드롭박스의 내용이 같고, 메모의 첨부가 모두 드롭박스에 있다.
 *   5. 한 기기에서만 고쳤으면 인터넷이 끊겨도 겹친 수정본이 생기지 않는다.
 *   6. 암호화한 뒤에는 옛 자리에 암호화하지 않은 메모가 남지 않는다.
 *   7. 암호화를 끈 뒤에는 암호화한 폴더에 아무것도 남지 않고, 모든 기기가 묻지 않고 원래 자리로 돌아온다.
 *   8. 앱이 아닌 곳에서 메모 파일을 지우면, 어느 기기도 말없이 지우지 않고 묻는다. 남기기로 하면 모두 돌아온다.
 *   9. 앱에서 지운 것만으로는 묻지 않는다.
 * 넷 가운데 하나는 처음부터 암호화한 채로, 하나는 도중에 어느 기기가 암호화하면서, 하나는 암호화한 것을 도중에 끄면서 한다. 다른 기기는 제멋대로 늦게 암호를 넣는다.
 * MANY로 횟수를, SEED로 첫 씨앗을 정한다. 틀린 씨앗은 SEED=그 번호 SAME=1로 되풀이할 수 있다. TRACE=1이면 한 일을 모두 보여 준다.
 */
const MANY = Number(process.env.MANY ?? 60);
const SEED = Number(process.env.SEED ?? 1);

let mock: Awaited<ReturnType<typeof startMock>>;
type Store = typeof import('../src/core/store');
type Device = { name: string; store: Store; db: typeof import('../src/core/db'); gone: typeof import('../src/core/gone'); sync: typeof import('../src/core/sync'); on: boolean };
const devices: Device[] = [];
const SPARE = newSpare();
const SAFE = '/앱/Journal Safe';
const auth = { appKey: 'k', refreshToken: 'refresh-ok', account: 'dbid:test' };

beforeAll(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // 암호를 수십만 번 늘이는 것은 safe.test.ts에서 확인한다
  const slow = crypto.subtle.deriveKey.bind(crypto.subtle);
  crypto.subtle.deriveKey = ((a: Pbkdf2Params, ...x: [CryptoKey, AesKeyGenParams, boolean, KeyUsage[]]) => slow({ ...a, iterations: 1 }, ...x)) as typeof crypto.subtle.deriveKey;
  mock = await startMock();
  vi.stubEnv('VITE_DBX_API', mock.url);
  vi.stubEnv('VITE_DBX_CONTENT', mock.url);
  // 끊겼을 때 다시 하기 전에 쉬는 시간을 줄인다
  vi.stubEnv('VITE_NET_PACE', '0.1');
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
    for (const s of ['notes', 'files', 'kv', 'versions', 'wiki', 'drive', 'turns'] as const) await x.clear(s);
    await d.store.addNotes([]);
    await d.store.setSettings({ webFrom: Date.now() });
    d.on = false;
  }
  mock.reset();
}

interface Seen { id: string; words: Set<string>; what: 'erase' | 'trash' }
type Seal = 'never' | 'before' | 'during' | 'undo';
async function play(seed: number, o: { steps: number; solo: boolean; seal: Seal; thief: boolean }) {
  const r = dice(seed);
  await clean();
  mock.state.pageSize = 3 + r.int(40);
  mock.state.box = SAFE;
  const [written, killed] = [new Set<string>(), new Set<string>()];
  const events: Seen[] = [];
  const restored = new Set<string>();
  const trace: string[] = [];
  const shown = (d: Device) => d.store.getState().notes;
  /** 앱이 아닌 곳에서 지운 메모 파일의 수와, 까닭 없이 물은 기기 */
  let stolen = 0;
  const asked = new Set<string>();
  const settle = async () => {
    for (const d of devices) if ((await d.sync.loadHeld())?.ids.length) {
      if (!stolen) asked.add(`${d.name}: ${(await d.sync.loadHeld())!.ids.map((x) => x.slice(0, 4)).join(' ')}`);
      trace.push(`${d.name} 남기기로 답함`);
      await d.store.settleHeld('keep').catch(() => {});
    }
  };
  let n = 0;
  const word = () => `w${++n}`;
  if (process.env.TRACE) mock.state.trace = (l: string) => void trace.push(`  ${l}`);
  for (const d of devices) await d.store.connect({ ...auth, appKey: ['PC', 'PHONE', 'TAB'][devices.indexOf(d)] }), (d.on = true);

  /** 암호화를 시작한 기기 */
  let sealer: Device | null = null;
  const safeOf = (d: Device) => d.store.getState().safe;
  const move = async (d: Device) => {
    trace.push(`${d.name} 암호화`);
    sealer = d;
    try {
      if (!safeOf(d).next) await d.store.prepareSafe({ appKey: 'SAFE', refreshToken: 'refresh-app', account: 'dbid:test' }, SPARE);
      await d.store.startSafe();
      trace.push(`${d.name} 암호화 끝`);
    } catch (e) {
      trace.push(`${d.name} 암호화 멈춤: ${(e as Error).message}`);
      if (!mock.state.cut && !d.on) return;
      if (!mock.state.cut && !/동기화|연결/.test((e as Error).message)) throw e;
    }
  };
  const enter = async (d: Device) => {
    trace.push(`${d.name} 복구 열쇠 넣기`);
    await d.store.openSafe(SPARE).then((ok) => { if (!ok && safeOf(d).need) throw new Error('복구 열쇠가 맞지 않다'); }, (e) => { trace.push(`${d.name} 복구 열쇠 넣기 실패: ${e.message}`); if (!mock.state.cut) throw e; });
  };
  if (o.seal === 'before' || o.seal === 'undo') await move(r.pick(devices));
  /** 암호화를 끄기 시작한 기기. 끄다가 멈추면 이어서 하거나, 그만두고 다른 기기가 처음부터 하기도 한다 */
  let opener: Device | null = null;
  let undone = false;
  const undo = async (d: Device) => {
    trace.push(`${d.name} 암호화 끄기`);
    opener = d;
    try {
      if (safeOf(d).undo === 'mine' && r.next() < 0.3) {
        await d.store.stopUndo();
        trace.push(`${d.name} 끄기를 그만둠`);
        opener = null;
        return;
      }
      await d.store.startUndo();
      trace.push(`${d.name} 암호화 끄기 끝`);
    } catch (e) {
      trace.push(`${d.name} 암호화 끄기 멈춤: ${(e as Error).message}`);
      if (!mock.state.cut && d.on && !/동기화|연결|기기/.test((e as Error).message)) throw e;
    }
  };
  const when = o.seal === 'during' || o.seal === 'undo' ? r.int(o.steps) : -1;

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
      // 글이 아닌 것만 바꾼다
      const x = r.pick(live);
      const how = r.pick(['색', '고정', '보관']);
      say(`${how} 바꾸기 ${x.id.slice(0, 4)}`);
      if (how === '색') await d.store.setColor([x.id], r.pick(['red', 'blue', 'default']));
      else if (how === '고정') await d.store.setPinned([x.id], !x.pinned);
      else await (x.archived ? d.store.takeOut([x.id]) : d.store.putAway([x.id]));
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
    if (o.seal === 'undo') {
      const can = devices.filter((d) => d.on && safeOf(d).on);
      if (can.length && (i === when || (i > when && r.next() < 0.4))) jobs.push(undo(can.find((d) => safeOf(d).undo === 'mine') ?? (opener && can.includes(opener) ? opener : r.pick(can))));
    } else if (i === when) jobs.push(move(o.solo ? devices[0] : r.pick(devices.filter((d) => d.on).concat(devices.every((d) => !d.on) ? devices : []))));
    else if (sealer && !safeOf(sealer).on && !safeOf(sealer).need && (sealer as Device).on && r.next() < 0.5) jobs.push(move(sealer));
    for (const d of devices) if (safeOf(d).need && r.next() < 0.4) jobs.push(enter(d));
    for (let k = 0; k <= r.int(3); k++) {
      const d = r.pick(devices);
      if (r.next() < 0.4) {
        trace.push(`${d.name} 동기화${bad ? ' (끊김)' : ''}`);
        jobs.push(d.store.syncNow());
        if (r.next() < 0.5) await new Promise((q) => setTimeout(q, r.int(6)));
      } else await act(d);
    }
    // 끊어 둔 기기가 있을 때나 모두 지웠을 때는 새 계정에 이은 것과 가릴 수 없다
    if (o.thief && r.next() < 0.25 && devices.every((d) => d.on && !safeOf(d).need)) {
      const files = [...mock.files.keys()].filter((k) => /\/notes\/[^/]+$/.test(k)).slice(1);
      for (const k of files.filter(() => r.next() < 0.5)) {
        trace.push(`밖에서 지움 ${k.split('/').pop()!.slice(0, 4)}`);
        mock.removePath(k);
        stolen++;
      }
    }
    await Promise.all(jobs);
    if (!o.thief || r.next() < 0.3) await settle();
  }
  mock.state.cut = undefined;
  for (const d of devices) if (!d.on) await d.store.connect({ ...auth, appKey: ['PC', 'PHONE', 'TAB'][devices.indexOf(d)] }), (d.on = true);
  if (o.seal === 'undo') {
    for (let i = 0; i < 12 && !undone; i++) {
      for (const d of devices) await d.store.syncNow();
      for (const d of devices) if (safeOf(d).need) await enter(d);
      // 끄다가 만 기기가 있으면 그 기기가 끝낸다. 다른 기기는 30분 뒤에야 이어받는다
      const d = devices.find((x) => safeOf(x).undo === 'mine') ?? devices.find((x) => safeOf(x).on);
      if (d) await undo(d);
      undone = devices.every((x) => !safeOf(x).on && !safeOf(x).need);
    }
    sealer = null;
  }
  if (sealer && !safeOf(sealer).on && !safeOf(sealer).need) { await (sealer as Device).store.syncNow(); if (!safeOf(sealer).need) await move(sealer); }
  if (sealer) for (const d of devices) { if (!safeOf(d).on) await d.store.syncNow(); if (safeOf(d).need) await enter(d); }
  // 서로 주고받은 것이 가라앉을 때까지
  for (let i = 0; i < 4; i++) { for (const d of devices) await d.store.syncNow(); await settle(); }
  if (o.thief) for (let i = 0; i < 2; i++) for (const d of devices) await d.store.syncNow();

  const fail: string[] = [];
  for (const x of asked) fail.push(`앱에서 지웠을 뿐인데 묻는다 ${x}`);
  for (const d of devices) if ((await d.sync.loadHeld())?.ids.length) fail.push(`${d.name}이(가) 답한 뒤에도 묻는다`);
  const root = sealer ? SAFE.toLowerCase() : '/journal';
  const keys = sealer && keysOf(fromB64((await devices[0].db.kvGet<{ raw: string }>('safe'))!.raw));
  const inside = [...mock.files.values()].filter((f) => f.path.toLowerCase().startsWith(`${root}/notes/`));
  const json = await Promise.all(inside.map(async (f) => JSON.parse(keys ? await (await unseal(keys, 'notes', new Blob([f.data]))).text() : f.data.toString()) as Note));
  if (sealer) {
    const bare = [...mock.files.keys()].filter((k) => /^\/journal\/(?!claude\/|alerts\/|app\/|where\.json$|(notes|files|history)$)/.test(k));
    if (bare.length) fail.push(`옛 자리에 암호화하지 않은 것이 남았다: ${bare.slice(0, 5).join(', ')}`);
    for (const d of devices) if (!safeOf(d).on) fail.push(`${d.name}이(가) 암호화한 폴더를 쓰지 않는다`);
  }
  if (o.seal === 'undo') {
    if (!undone) fail.push(`암호화를 끄지 못했다: ${devices.map((d) => `${d.name} ${safeOf(d).on} ${safeOf(d).need?.state} ${d.store.getState().sync.message}`).join(', ')}`);
    const rest = [...mock.files.keys()].filter((k) => k.startsWith(`${SAFE.toLowerCase()}/`));
    if (rest.length) fail.push(`암호화한 폴더에 남은 것이 있다: ${rest.slice(0, 5).join(', ')}`);
    for (const d of devices) if (safeOf(d).rest) fail.push(`${d.name}이(가) 아직 비우는 중이라고 한다`);
  }
  const plain = (l: Note[]) => JSON.stringify(l.map((x) => [x.id, x.title, x.content, x.trashed, x.color, x.pinned, x.archived, x.autoKeywords, x.attachments]).sort((a, b) => (a[0] as string).localeCompare(b[0] as string)));
  for (const d of devices) {
    if (d.store.getState().sync.status !== 'idle') fail.push(`${d.name}: ${d.store.getState().sync.message}`);
    const recs = await d.db.allRecs();
    const other = [...recs.map((x) => x.note), ...json].filter((x, i, l) => l.findIndex((y) => y.id === x.id) === i).filter((x) => plain(recs.map((y) => y.note).filter((y) => y.id === x.id)) !== plain(json.filter((y) => y.id === x.id)));
    if (other.length) fail.push(`${d.name}의 메모가 드롭박스와 다르다: ${other.map((x) => `${x.id.slice(0, 4)} ${plain(recs.map((y) => y.note).filter((y) => y.id === x.id))} ↔ ${plain(json.filter((y) => y.id === x.id))}`).join(', ')}`);
    if (plain(shown(d)) !== plain(recs.map((x) => x.note))) fail.push(`${d.name}의 화면이 저장소와 다르다`);
    if (recs.some((x) => x.dirty)) fail.push(`${d.name}에 올리지 못한 메모가 남았다`);
    if (Object.keys(await d.gone.loadGraves()).length) fail.push(`${d.name}에 지우지 못한 메모가 남았다`);
    if (Object.keys(await d.sync.loadBad()).length) fail.push(`${d.name}에 건너뛴 파일이 있다`);
  }
  const all = new Set(json.flatMap((x) => [...wordsOf(x)]));
  // 한 기기가 완전히 지우는 바로 그때 밖에서도 지워지면 덮어쓴 글인지 가릴 수 없다. 그래도 '사라진 메모 찾기'에는 남아 있어야 한다
  if (o.thief) for (const d of devices) for (const l of await d.gone.allLost()) for (const w of wordsOf(l.note)) all.add(w);
  for (const w of written) if (!all.has(w) && !killed.has(w)) fail.push(`글 ${w}이(가) 사라졌다`);
  for (const e of events) {
    const x = json.find((y) => y.id === e.id);
    if (!x || (e.what === 'trash' && x.trashed) || restored.has(e.id)) continue;
    if (![...partsOf(x)].some((w) => !e.words.has(w))) fail.push(`${e.what === 'erase' ? '지운' : '버린'} 메모 ${e.id.slice(0, 4)}이(가) 다시 나타났다`);
  }
  // 암호화한 폴더에만 있던 첨부를 완전히 지웠고, 그 메모를 살린 기기는 연결을 끊었다 이어 열쇠를 갖고 있지 않으면 첨부까지 되찾지는 못한다
  const unread = (id: string) => o.seal === 'undo' && trace.some((t) => t.endsWith('연결 끊기')) && events.some((e) => e.what === 'erase' && e.words.has(id));
  for (const x of json) for (const a of x.attachments) if (!mock.files.has(`${root}/files/${a.id}`) && !unread(a.id)) fail.push(`${x.id.slice(0, 4)}의 첨부가 드롭박스에 없다`);
  if (o.solo && json.some((x) => x.title.includes('겹친 수정본'))) fail.push('한 기기에서만 고쳤는데 사본이 생겼다');
  if (fail.length && process.env.TRACE) for (const l of await devices[0].store.allLogs()) for (const x of l.list) trace.push(`기록 ${x.at % 1e6} ${l.name}/${l.device} ${x.what} ${x.id.slice(0, 4)} ${x.title} ${x.why ?? ''}`);
  if (fail.length && process.env.TRACE) trace.push(JSON.stringify(json.map((x) => [x.id.slice(0, 4), [...wordsOf(x)], x.trashed, x.title])));
  if (process.env.COUNT) console.log(['암호화 끝', '암호화 멈춤', '복구 열쇠 넣기', '넣기 실패', '끄기 끝', '끄기 멈춤', '끄기를 그만둠'].map((w) => `${w} ${trace.filter((t) => t.includes(w)).length}`).join(', '), sealer && !devices.every((d) => safeOf(d).on) ? '덜 됨' : '');
  return { fail, trace, count: json.length, stolen };
}

describe('무작위로 겹친 동기화', () => {
  it(`여러 기기가 함께 고쳐도 글을 잃지 않고 지운 것이 되살아나지 않는다 (${MANY}번)`, async () => {
    const wrong: string[] = [];
    let [notes, stolen] = [0, 0];
    for (let i = 0; i < MANY && wrong.length < 3; i++) {
      const seed = process.env.SAME ? SEED : SEED + i;
      const seal = (process.env.SEAL as Seal | undefined) ?? (['never', 'before', 'during', 'undo'] as const)[seed % 4];
      const got = await play(seed, { steps: 12 + (seed % 20), solo: seed % 5 === 0, seal, thief: seed % 3 === 0 && (seal === 'never' || seal === 'before') });
      const { fail, trace, count } = got;
      notes += count;
      stolen += got.stolen;
      if (fail.length) wrong.push(`씨앗 ${seed}\n  ${[...new Set(fail)].slice(0, 8).join('\n  ')}\n  ${process.env.TRACE ? trace.join('\n  ') : ''}`);
    }
    expect(wrong.join('\n')).toBe('');
    // 시험이 헛돌지 않았는지
    expect(notes).toBeGreaterThan(MANY);
    if (MANY >= 60) expect(stolen).toBeGreaterThan(5);
  }, 3_600_000);
});
