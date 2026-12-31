import { strToU8, zipSync } from 'fflate';
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Entry } from '../src/core/dropbox';
import { mergeMeta } from '../src/core/merge';
import { emptyMeta, sortOf, type Meta } from '../src/core/model';
import * as store from '../src/core/store';
import { apkVersion, newest, noFile, NotApk, VERSION } from '../src/core/update';
import { newer } from '../src/core/version';

const noteOf = (id: string) => store.getState().notes.find((n) => n.id === id)!;
const text = async (id: string) => (await store.readAttachment(noteOf(id).attachments.at(-1)!)).text();

describe('첨부를 다른 메모로', () => {
  const make = async (title: string) => (await store.addNote({ title })).id;

  it('파일을 새로 만들어 원래 메모에서 지워도 남고, 필기도 함께 간다', async () => {
    const [from, to] = [await make('보낸 메모'), await make('받은 메모')];
    const a = await store.attach(from, new Blob(['내용'], { type: 'text/plain' }), '견적.txt');
    await store.saveInk(from, a.id, new Blob(['{"필기":1}'], { type: 'application/json' }));
    const b = await store.giveAttachment(from, a.id, to);
    expect([b.id === a.id, b.name, !!b.ink, b.ink === noteOf(from).attachments[0].ink]).toEqual([false, '견적.txt', true, false]);
    await store.deleteForever([from]);
    expect(await text(to)).toBe('내용');
    expect(await store.readInk(noteOf(to).attachments[0])).toBe('{"필기":1}');
  });

  it('잠겨진 메모로 가면 암호화하고, 잠기지 않은 메모로 오면 푼다', async () => {
    await store.setupVault('비밀번호 1234');
    const [open, shut, last] = [await make('열린 메모'), await make('잠글 메모'), await make('돌려받을 메모')];
    await store.setLocked(shut, true);
    const a = await store.attach(open, new Blob(['비밀'], { type: 'text/plain' }), '비밀.txt');
    const b = await store.giveAttachment(open, a.id, shut);
    expect(b.enc).toBe(true);
    expect(await text(shut)).toBe('비밀');
    const c = await store.giveAttachment(shut, b.id, last);
    expect(c.enc).toBeUndefined();
    expect(await text(last)).toBe('비밀');
    store.lockNow();
    await expect(store.giveAttachment(open, a.id, shut)).rejects.toThrow('잠금');
    expect(noteOf(shut).attachments).toHaveLength(1);
  });

  it('메모를 달력에 놓으면 리마인더를 걸고, 있던 것은 바꾼다', async () => {
    const [x, y] = [await make('하나'), await make('둘')];
    const at = new Date(2030, 0, 5, 8).getTime();
    await store.setReminder(x, { start: at - 86_400_000, at: at - 86_400_000, repeat: 'daily' });
    await store.remindNotes([x, y, '없는 메모'], at);
    for (const id of [x, y]) expect(noteOf(id).reminder).toMatchObject({ at, repeat: 'none' });
  });
});

describe('정렬을 모든 기기에서 나눈다', () => {
  const meta = (...sorts: NonNullable<Meta['sorts']>): Meta => ({ ...emptyMeta(), sorts });
  it('자리마다 나중에 고른 것이 남고, 어느 쪽에서 합쳐도 같다', () => {
    const phone = meta({ id: 'folder:f1', by: 'manual', updatedAt: 20 }, { id: 'inbox', by: 'title', updatedAt: 5 });
    const pc = meta({ id: 'folder:f1', by: 'edited', updatedAt: 10 }, { id: 'inbox', by: 'edited', updatedAt: 9 }, { id: '*', by: 'title', updatedAt: 1 });
    for (const m of [mergeMeta(phone, pc), mergeMeta(pc, phone)])
      expect(['folder:f1', 'inbox', 'folder:f2'].map((p) => sortOf(m, p))).toEqual(['manual', 'edited', 'title']);
  });
  it('고른 적이 없으면 만든 순서다', () => expect(sortOf(emptyMeta(), 'inbox')).toBe('created'));
});

describe('새 버전', () => {
  const file = (name: string, tag: Entry['.tag'] = 'file') => ({ '.tag': tag, name, path_lower: `/journal/app/${name}`, size: 5 }) as Entry;
  it('숫자로 견준다', () => {
    expect([newer('7.10.0', '7.9.9'), newer('7.3.0', '7.3.0'), newer('7.2.9', '7.3.0'), newer('8.0.0', '7.9.9'), newer('x', '7.3.0')]).toEqual([true, false, false, true, false]);
  });
  it('폴더에서 가장 새 설치 파일만 고른다', () => {
    const list = [file('journal-7.3.0.apk'), file('journal-7.10.1.apk'), file('journal-7.9.0.apk'), file('journal-9.0.0.apk', 'folder'), file('journal-8.0.0.apk.tmp'), file('다른 파일.apk')];
    expect(newest(list, '7.3.0')).toEqual({ version: '7.10.1', path: '/Journal/app/journal-7.10.1.apk', size: 5 });
    expect(newest(list, '7.10.1')).toBeNull();
  });
  it('설치 파일 안에 적힌 버전을 읽고, 다른 파일은 가려낸다', async () => {
    const pack = (o: Record<string, string>) => new Blob([zipSync(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, strToU8(v)])))]);
    const at = 'assets/public/version.json';
    expect(await apkVersion(pack({ 'AndroidManifest.xml': 'x', [at]: '{"version":"9.5.0"}' }))).toBe('9.5.0');
    for (const bad of [new Blob(['글']), pack({ [at]: '{"version":"9.5.0"}' }), pack({ 'AndroidManifest.xml': 'x' }), pack({ 'AndroidManifest.xml': 'x', [at]: '{"version":"../x"}' }), pack({ 'AndroidManifest.xml': 'x', [at]: '깨짐' })])
      await expect(apkVersion(bad)).rejects.toBeInstanceOf(NotApk);
  });
  it('설치 파일이 없을 때 최신인 것과 아직 넣지 않은 것을 나눠 말한다', () => {
    expect(noFile('9.4.2', '9.3.0')).toContain('journal-9.4.2.apk');
    expect([noFile('9.4.2', '9.4.2'), noFile('9.4.1', '9.4.2')]).toEqual(['최신 버전을 쓰고 있습니다', '최신 버전을 쓰고 있습니다']);
    expect(noFile(null, '9.4.2')).toContain('확인하지 못했습니다');
  });
  it('웹과 안드로이드의 버전이 같다', () => {
    expect(readFileSync('android/app/build.gradle', 'utf8')).toContain(`versionName "${VERSION}"`);
  });
});
