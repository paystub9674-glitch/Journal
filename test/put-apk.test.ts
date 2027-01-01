import { execFile } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { startMock } from './mock-dropbox.mjs';

/*
 * GitHub가 만든 APK에 서명해 드롭박스에 넣는 스크립트(tools/apk). 드롭박스 주소는 모의 서버로 바꾸고,
 * 안드로이드의 도구(aapt2, apksigner)는 받은 것을 적어 두는 가짜로 바꾼 사본으로 시험한다.
 */
let mock: Awaited<ReturnType<typeof startMock>>;
let dir: string;
const SIGNER = readFileSync('tools/apk/signer.txt', 'utf8').trim();
const V = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;
const NAME = `/journal/app/journal-${V}.apk`;
const tool = (name: string, body: string, v = '36.0.0') => {
  const d = join(dir, 'sdk/build-tools', v);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(d, name), 0o755);
};
const badging = (name: string, v: string, more = '') => tool('aapt2', `echo "package: name='${name}' versionCode='45' versionName='${v}' platformBuildVersionName='16'"\n${more}`);
/** 서명한 것은 앞에 '서명:'을 붙인다. 열쇠 파일의 권한과 받은 환경 변수를 적어 둔다 */
const signer = (print: string) => tool('apksigner', `if [ "$1" = verify ]; then echo "Signer #1 certificate SHA-1 digest: ${print}"; exit 0; fi
echo "$@" > '${dir}/args'; env > '${dir}/env'
while [ $# -gt 1 ]; do case "$1" in --ks) cp "$2" '${dir}/ks'; stat -c %a "$2" > '${dir}/mode'; echo "$2" > '${dir}/where';; --out) out=$2;; esac; shift; done
{ printf '서명:'; cat "$1"; } > "$out"`);
const zip = (files: Record<string, string>) => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))).toString('base64');
const PROPS = 'storeFile=app/journal.keystore\nstorePassword=pw-store\nkeyAlias=me\nkeyPassword=pw=key\n';
const ENV = { JOURNAL_KEY_ZIP: zip({ 'journal.keystore': 'KEYSTORE', 'keystore.properties': PROPS }), JOURNAL_DROPBOX: 'testkey:refresh-ok' };
const put = (env: Record<string, string> = ENV) =>
  new Promise<{ code: number; out: string }>((ok) => {
    execFile('python3', [join(dir, 'tools/apk/put_apk.py'), join(dir, 'plain.apk')], { env: { PATH: process.env.PATH!, HOME: dir, TMPDIR: join(dir, 'tmp'), ANDROID_HOME: join(dir, 'sdk'), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8', ...env } }, (e, out, err) =>
      ok({ code: e ? Number(e.code) : 0, out: out + err }));
  });
const read = (f: string) => readFileSync(join(dir, f), 'utf8').trim();

beforeEach(async () => {
  mock = await startMock();
  dir = mkdtempSync(join(tmpdir(), 'journal-put-'));
  for (const f of ['tools/apk', 'tools/alert']) cpSync(f, join(dir, f), { recursive: true });
  const py = join(dir, 'tools/alert/journal_alert.py');
  writeFileSync(py, readFileSync(py, 'utf8').replace(/https:\/\/(api|content)\.dropboxapi\.com/g, mock.url));
  cpSync('package.json', join(dir, 'package.json'));
  mkdirSync(join(dir, 'tmp'));
  writeFileSync(join(dir, 'plain.apk'), 'APK'.repeat(2_000_000));
  badging('app.journal.personal', V);
  signer(SIGNER);
  return () => { mock.close(); rmSync(dir, { recursive: true, force: true }); };
});

describe('서명해 드롭박스에 넣기', () => {
  it('앱이 찾는 이름으로 넣고, 비밀값과 열쇠를 남기지 않는다', async () => {
    tool('apksigner', 'exit 9', '9.0.0'); // 글자로 견주면 36보다 뒤에 온다
    const r = await put();
    expect(r).toMatchObject({ code: 0 });
    expect(Buffer.from(mock.files.get(NAME)!.data).toString()).toBe(`서명:${'APK'.repeat(2_000_000)}`);
    expect([...mock.files.keys()].filter((p) => p.startsWith('/journal/'))).toEqual([NAME]);
    expect([read('ks'), read('mode')]).toEqual(['KEYSTORE', '600']);
    expect(read('env')).toMatch(/^KP=pw=key$/m);
    expect(read('env')).not.toMatch(/JOURNAL_|refresh-ok/);
    expect(read('args') + r.out).not.toMatch(/pw-store|pw=key|refresh-ok/);
    expect(existsSync(read('where'))).toBe(false);
    expect(readdirSync(join(dir, 'tmp'))).toEqual([]);
  });
  it('같은 버전을 다시 만들면 바꾸고 다른 파일은 그대로 둔다', async () => {
    mock.put(NAME, 'old');
    mock.put('/Journal/app/journal-0.0.1.apk', 'keep');
    expect((await put()).code).toBe(0);
    expect(mock.files.get(NAME)!.data.length).toBeGreaterThan(1000);
    expect(Buffer.from(mock.files.get('/journal/app/journal-0.0.1.apk')!.data).toString()).toBe('keep');
  });
  it.each([
    ['서명이 다르면', () => signer('0'.repeat(40)), ENV, '서명이 설치된 앱과 다릅니다'],
    ['다른 앱이면', () => badging('com.example.other', V), ENV, '설치 파일이 아닙니다'],
    ['버전이 다르면', () => badging('app.journal.personal', '0.0.1'), ENV, '설치 파일이 아닙니다'],
    ['살펴보는 용도로 만든 것이면', () => badging('app.journal.personal', V, 'echo application-debuggable'), ENV, '설치 파일이 아닙니다'],
    ['비밀값이 없으면', () => {}, { ...ENV, JOURNAL_KEY_ZIP: '' }, 'JOURNAL_KEY_ZIP이 비어 있습니다'],
    ['연결 값이 없으면', () => {}, { ...ENV, JOURNAL_DROPBOX: '' }, 'JOURNAL_DROPBOX이 비어 있습니다'],
    ['열쇠가 zip이 아니면', () => {}, { ...ENV, JOURNAL_KEY_ZIP: 'c2VjcmV0LXRleHQ=' }, 'JOURNAL_KEY_ZIP을 읽지 못했습니다'],
    ['열쇠에 빠진 것이 있으면', () => {}, { ...ENV, JOURNAL_KEY_ZIP: zip({ 'journal.keystore': 'K', 'keystore.properties': 'keyAlias=me\n' }) }, '빠진 것이 있습니다'],
    ['연결 값의 모양이 다르면', () => {}, { ...ENV, JOURNAL_DROPBOX: 'only-this' }, 'JOURNAL_DROPBOX의 모양이 다릅니다'],
    ['연결이 끊겼으면', () => {}, { ...ENV, JOURNAL_DROPBOX: 'testkey:refresh-bad' }, '드롭박스에 넣지 못했습니다'],
  ])('%s 넣지 않고 까닭을 알린다', async (_, set, env, why) => {
    set();
    const r = await put(env);
    expect(r.code).toBe(1);
    expect(r.out).toContain(why);
    expect(r.out).toContain('::error::');
    expect(r.out).not.toMatch(/Traceback|pw-store|pw=key|refresh-ok|secret-text|only-this/);
    expect(mock.files.has(NAME)).toBe(false);
  });
});
