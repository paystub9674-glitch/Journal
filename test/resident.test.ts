import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { docText } from '../src/core/model';
import { backupDue, backupName, oldOnes, troubles, untold, type Beacon, type Facts, type Own } from '../src/core/resident';
import { fixBeacon, fixOwn } from '../src/core/shape';
import { newer } from '../src/core/version';
import { startMock } from './mock-dropbox.mjs';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-28T03:00:00+09:00');
const kept = (at: number) => ({ at, size: 1000, card: true, missing: 0 });
const own = (o: Partial<Own> = {}): Own => ({ since: 0, days: 7, ...o });

describe('백업할 때', () => {
  it('처음이면 바로, 그 뒤로는 주기가 되는 새벽에 한다', () => {
    expect(backupDue(own(), NOW, 14)).toBe(true);
    expect(backupDue(own({ backup: kept(NOW - 6 * DAY) }), NOW, 3)).toBe(false);
    expect(backupDue(own({ backup: kept(NOW - 7 * DAY) }), NOW, 3)).toBe(true);
    // 낮에는 다음 새벽까지 기다린다
    expect(backupDue(own({ backup: kept(NOW - 7 * DAY - HOUR) }), NOW, 14)).toBe(false);
    expect(backupDue(own({ backup: kept(NOW - 7 * DAY - HOUR) }), NOW, 0)).toBe(false);
    // 새벽마다 조금씩 늦어지다가 한 번을 거르지 않게 조금 일러도 한다
    expect(backupDue(own({ backup: kept(NOW - 7 * DAY + 5 * HOUR) }), NOW, 2)).toBe(true);
    // 새벽마다 Wi-Fi가 없었으면 아무 때나 한다
    expect(backupDue(own({ backup: kept(NOW - 8 * DAY) }), NOW, 14)).toBe(true);
  });
  it('매일로 정하면 새벽마다 한 번씩만 한다', () => {
    let o = own({ days: 1 });
    const made: number[] = [];
    for (let t = NOW; t < NOW + 10 * DAY; t += 5 * 60_000) if (backupDue(o, t, new Date(t + 9 * HOUR).getUTCHours())) { made.push(t); o = { ...o, backup: kept(t) }; }
    const days = made.map((t) => new Date(t + 9 * HOUR).toISOString().slice(0, 10));
    expect(new Set(days).size).toBe(days.length);
    expect(days).toHaveLength(11);
  });
  it('하지 않음으로 정하면 하지 않고, 실패하면 1시간, 3시간, 12시간 뒤에 다시 한다', () => {
    expect(backupDue(own({ days: 0 }), NOW, 3)).toBe(false);
    for (const [fails, h] of [[1, 1], [2, 3], [3, 12], [9, 12]]) {
      expect(backupDue(own({ fails, tried: NOW - h * HOUR + 60_000 }), NOW, 3)).toBe(false);
      expect(backupDue(own({ fails, tried: NOW - h * HOUR }), NOW, 3)).toBe(true);
    }
  });
  it('기기의 시계가 뒤로 갔으면 다시 한다', () => {
    expect(backupDue(own({ backup: kept(NOW + 3 * DAY) }), NOW, 14)).toBe(true);
  });
  it('이름에 날짜가 들어간다', () => expect(backupName(new Date(2026, 11, 5, 3).getTime())).toBe('Journal-auto-2026-12-05.zip'));
});

const facts = (p: Partial<Facts> = {}): Facts => ({
  now: NOW, app: '9.0.0', agent: 'Android 15', own: own({ backup: kept(NOW - DAY), synced: NOW - HOUR }),
  place: { path: '백업', card: true, ok: true, files: [] }, sync: { status: 'idle', message: '', at: NOW }, need: false,
  bad: [], lost: { files: 0, notes: 0 }, gone: { count: 0, since: NOW - HOUR, by: [] }, held: 0, thaws: { count: 0, last: 0 }, old: [], ...p
});
const keys = (p: Partial<Facts>) => troubles(facts(p)).map((t) => t.key);

describe('이상 감시', () => {
  it('잘 돌고 있으면 아무것도 적지 않는다', () => {
    expect(keys({})).toEqual([]);
    // 폴더를 아직 고르지 않은 것은 설정 화면이 알려 준다
    expect(keys({ place: { path: '', card: false, ok: false, files: [] } })).toEqual([]);
  });
  it('문제마다 사용자에게 할 말과 Claude에게 넘길 것을 나눠 적는다', () => {
    const at = NOW - 2 * DAY;
    const all: [string, Partial<Facts>][] = [
      ['folder', { place: { path: '백업', card: true, ok: false, files: [] } }],
      ['backup', { own: own({ fails: 2, tried: NOW, why: '공간이 부족합니다' }) }],
      ['missing', { own: own({ backup: { ...kept(NOW), missing: 3 } }) }],
      ['auth', { sync: { status: 'lost', message: '', at } }],
      ['key', { need: true }],
      ['sync', { sync: { status: 'error', message: '서버가 답하지 않습니다', at }, own: own({ synced: at }) }],
      ['bad', { bad: [{ path: '/journal/notes/a.json', at, why: '읽을 수 없는 파일' }] }],
      ['lost', { lost: { files: 2, notes: 1 } }],
      ['held', { held: 12 }],
      ['frozen', { thaws: { count: 6, last: NOW - HOUR } }],
      ['gone', { gone: { count: 11, since: NOW - HOUR, by: [{ name: '크롬', count: 11 }] } }],
      ['old', { old: [{ name: '태블릿', app: '8.7.2', seen: NOW }] }]
    ];
    for (const [key, p] of all) {
      const [t, ...rest] = troubles(facts(p));
      expect(rest).toEqual([]);
      expect(t.key).toBe(key);
      expect(t.plain).toMatch(/(니다|세요)\.?( |$)/);
      expect(t.plain).not.toMatch(/\.ts|\.java|undefined|NaN/);
      // 같은 문제가 메모 하나에 모이게 제목에는 수가 없다
      expect(t.title).not.toMatch(/\d/);
      const detail = t.detail.join('\n');
      expect(detail).toContain('Journal 9.0.0');
      expect(detail).toMatch(/볼 곳: \S+\.(ts|java)/);
      expect(detail).not.toMatch(/undefined|NaN|null/);
    }
  });
  it('잠깐 있는 일은 알리지 않는다', () => {
    expect(keys({ own: own({ fails: 1, tried: NOW }) })).toEqual([]);
    expect(keys({ sync: { status: 'error', message: 'x', at: NOW } })).toEqual([]);
    expect(keys({ bad: [{ path: 'x', at: NOW - HOUR, why: '' }] })).toEqual([]);
    expect(keys({ thaws: { count: 5, last: NOW } })).toEqual([]);
    expect(keys({ gone: { count: 10, since: NOW - HOUR, by: [] } })).toEqual([]);
  });
  it('볼 곳에 적은 파일이 모두 있다', async () => {
    const { existsSync, readFileSync } = await import('node:fs');
    const text = readFileSync('src/core/resident.ts', 'utf8') + readFileSync('src/core/store/resident.ts', 'utf8');
    const files = [...new Set(text.match(/(?:src|android)\/[\w/.-]+\.(?:ts|java)/g))];
    expect(files.length).toBeGreaterThan(10);
    expect(files.filter((f) => !existsSync(f))).toEqual([]);
  });
  it('같은 문제는 이레 동안 다시 알리지 않는다', () => {
    const list = troubles(facts({ need: true, lost: { files: 1, notes: 1 } }));
    expect(untold(list, undefined, NOW)).toHaveLength(2);
    expect(untold(list, { key: NOW - 6 * DAY }, NOW).map((t) => t.key)).toEqual(['lost']);
    expect(untold(list, { key: NOW - 7 * DAY, lost: NOW + DAY }, NOW)).toHaveLength(2);
  });
  it('요즘 쓴 옛 버전만 고른다', () => {
    const logs = [{ name: '가', app: '8.7.2', seen: NOW - DAY }, { name: '나', app: '9.0.0', seen: NOW }, { name: '다', seen: NOW }, { name: '라', app: '8.0.0', seen: NOW - 20 * DAY }, { name: '마', app: '9.1.3', seen: NOW }];
    expect(oldOnes(logs, '9.1.0', NOW).map((d) => d.name)).toEqual(['가', '다']);
    expect(newer('9.0.0', '10.0.0')).toBe(false);
  });
});

it('적어 둔 것과 올린 소식이 깨져 있어도 쓸 수 있는 것만 남긴다', () => {
  expect(fixOwn('x')).toBeNull();
  expect(fixOwn({ since: 'x', days: 'y', backup: { at: 1 }, told: { a: 'b' }, lost: [1], fails: 2 })).toMatchObject({ since: expect.any(Number), days: 7, fails: 2 });
  const o = fixOwn({ since: 1, days: 3, backup: { at: 1 }, told: { a: 'b' }, lost: [1] })!;
  expect([o.backup, o.told, o.lost]).toEqual([undefined, undefined, undefined]);
  expect(fixBeacon({ v: 1, device: 'a', since: 1, at: 2 })).toMatchObject({ name: '다른 기기', app: '', days: 7 });
  expect(fixBeacon({ v: 2, device: 'a', since: 1, at: 2 })).toBeNull();
  expect(fixBeacon({ v: 1, device: '', since: 1, at: 2 })).toBeNull();
});

describe('다른 기기에서 보기', () => {
  let mock: Awaited<ReturnType<typeof startMock>>;
  beforeEach(async () => {
    mock = await startMock();
    mock.state.pageSize = 100;
    vi.stubEnv('VITE_DBX_API', mock.url);
    vi.stubEnv('VITE_DBX_CONTENT', mock.url);
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    return () => mock.close();
  });
  afterEach(() => vi.useRealTimers());
  afterAll(() => vi.unstubAllEnvs());
  const PATH = '/Journal/resident.json';
  const there = (): Beacon | null => { const f = mock.files.get(PATH.toLowerCase()); return f ? JSON.parse(f.data.toString('utf8')) : null; };
  const beacon = (p: Partial<Beacon> = {}): Beacon => ({ v: 1, device: 'other-device', name: '거실 휴대폰', app: '9.0.0', since: 1, at: NOW, days: 7, ...p });
  async function device() {
    vi.resetModules();
    globalThis.indexedDB = new IDBFactory();
    await (await import('../src/core/db')).db();
    const store = await import('../src/core/store');
    const resident = await import('../src/core/store/resident');
    await store.connect({ appKey: 'k', refreshToken: 'refresh-ok', account: 'a' });
    await store.syncNow();
    return { store, resident, alerts: () => store.getState().notes.filter((n) => n.alert) };
  }

  it('사흘 넘게 소식이 없으면 먼저 본 기기 하나만 메모를 남긴다', async () => {
    mock.put(PATH, JSON.stringify(beacon({ at: NOW - 4 * DAY, synced: NOW - 4 * DAY })));
    const a = await device();
    await a.resident.followResident(NOW);
    const [n, ...rest] = a.alerts();
    expect(rest).toEqual([]);
    expect(n).toMatchObject({ pinned: true, folderId: null });
    const text = docText(n.content);
    expect(text.indexOf('거실 휴대폰')).toBeLessThan(text.indexOf('Claude에게'));
    expect(there()).toMatchObject({ told: NOW, device: 'other-device' });
    await a.store.syncNow();
    // 다른 기기는 이미 적은 것을 보고 적지 않는다
    const b = await device();
    await b.resident.followResident(NOW);
    expect(b.alerts()).toHaveLength(1);
    // 하루에 한 번만 본다
    await a.resident.followResident(NOW + HOUR);
    expect(there()).toMatchObject({ told: NOW });
  });
  it('잘 돌고 있거나 상주 기기가 없으면 아무것도 하지 않는다', async () => {
    const a = await device();
    await a.resident.followResident(NOW);
    expect(await a.resident.residentNow()).toBeNull();
    mock.put(PATH, JSON.stringify(beacon({ at: NOW - DAY + HOUR })));
    await a.resident.followResident(NOW + 2 * DAY);
    expect(a.alerts()).toEqual([]);
    expect(await a.resident.residentNow()).toMatchObject({ name: '거실 휴대폰' });
    await a.resident.forgetResident();
    expect(there()).toBeNull();
  });
  it('같은 문제는 메모 하나에 모이고, 이레 안에는 다시 적지 않는다', async () => {
    const a = await device();
    const list = (n: number) => troubles(facts({ now: Date.now(), lost: { files: n, notes: n } }));
    expect(await a.resident.raiseNew(list(1), NOW)).toBe(1);
    expect(await a.resident.raiseNew(list(2), NOW + DAY)).toBe(0);
    vi.setSystemTime(NOW + 8 * DAY);
    expect(await a.resident.raiseNew(list(3), NOW + 8 * DAY)).toBe(1);
    const [n, ...rest] = a.alerts();
    expect(rest).toEqual([]);
    expect(n.alert).toMatchObject({ count: 2, brief: expect.stringContaining('파일 3개') });
    // 지난 것은 사용자에게 한 말만 남긴다
    expect(docText(n.content).match(/아래는 Claude에게/g)).toHaveLength(1);
    expect(docText(n.content)).toContain('파일 1개');
  });
});
