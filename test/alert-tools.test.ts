import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { decodeText, parseAlert } from '../src/core/alerts';
import { startMock } from './mock-dropbox.mjs';

/*
 * 알림을 보내는 스크립트(tools/alert). 드롭박스 주소만 모의 서버로 바꾼 사본으로 시험한다.
 * PowerShell 판은 PWSH에 pwsh의 경로를 줄 때만 돌린다. 윈도우에만 있는 암호화(DPAPI)는 여기서 시험하지 못한다.
 */
let mock: Awaited<ReturnType<typeof startMock>>;
let dir: string;
beforeEach(async () => {
  mock = await startMock();
  dir = mkdtempSync(join(tmpdir(), 'journal-alert-'));
  for (const f of ['journal_alert.py', 'journal-alert.ps1'])
    writeFileSync(join(dir, f), readFileSync(join('tools/alert', f), 'utf8').replace(/https:\/\/(api|content)\.dropboxapi\.com/g, mock.url));
  return () => mock.close();
});
const run = (cmd: string, args: string[], env: Record<string, string> = {}, stdin = '') =>
  new Promise<{ code: number; out: string; err: string }>((ok) => {
    const p = execFile(cmd, args, { cwd: dir, env: { PATH: process.env.PATH!, HOME: dir, LOCALAPPDATA: join(dir, 'local'), DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1', PYTHONDONTWRITEBYTECODE: '1', LANG: 'C.UTF-8', ...env } }, (e, out, err) =>
      ok({ code: e ? Number(e.code) : 0, out, err }));
    p.stdin!.end(stdin);
  });
const KEY = { JOURNAL_ALERT_KEY: 'testkey:refresh-ok' };
const got = () =>
  [...mock.files].filter(([p]) => p.startsWith('/journal/alerts/')).map(([p, f]) => parseAlert(p, p.split('/').pop()!, decodeText(new Uint8Array(f.data)))).sort((a, b) => a.at - b.at);
const py = (args: string[], env = KEY as Record<string, string>, stdin = '') => run('python3', ['journal_alert.py', ...args], env, stdin);

describe('파이썬 판', () => {
  it('제목, 내용, 보낸 곳을 보내고 입력에서도 읽는다', async () => {
    expect(await py(['백업 실패', '디스크가 "가득" 참\n둘째 줄', '--source', '백업'])).toMatchObject({ code: 0, err: '' });
    expect((await py(['점검', '-'], KEY, '입력에서\n읽음')).code).toBe(0);
    expect(got().map((a) => [a.source, a.title, a.body])).toEqual([['백업', '백업 실패', '디스크가 "가득" 참\n둘째 줄'], ['', '점검', '입력에서\n읽음']]);
    expect(Math.abs(got()[0].at - Date.now())).toBeLessThan(60_000);
  });

  it('감싼 명령이 오류로 끝났을 때만 마지막 출력을 보낸다', async () => {
    writeFileSync(join(dir, 'job.py'), 'import sys\nprint("하던 일")\nif len(sys.argv) > 1: sys.exit("원인: 파일 없음")\n');
    const good = await py(['run', '--', 'python3', 'job.py']);
    expect([good.code, good.out.trim()]).toEqual([0, '하던 일']);
    expect(got()).toEqual([]);
    const bad = await py(['run', '--source', '야간 작업', '--', 'python3', 'job.py', 'x']);
    expect(bad.code).toBe(1);
    expect(bad.out).toContain('원인: 파일 없음');
    expect(got()[0]).toMatchObject({ source: '야간 작업', title: '오류로 끝남 (코드 1)' });
    expect(got()[0].body).toMatch(/python3 job\.py x[\s\S]*하던 일[\s\S]*원인: 파일 없음/);
    expect((await py(['run', '--', './없는-명령'])).code).toBe(127);
    expect(got()[1].title).toBe('실행하지 못함');
  });

  it('install을 부른 프로그램이 예외로 죽으면 그 내용을 보낸다', async () => {
    writeFileSync(join(dir, 'app.py'), "import journal_alert, threading\njournal_alert.install('수집기')\nt = threading.Thread(target=lambda: 1 / 0)\nt.start()\nt.join()\nraise ValueError('값이 이상함')\n");
    const r = await run('python3', ['app.py'], KEY);
    expect(r.code).toBe(1);
    expect(r.err).toContain('ValueError: 값이 이상함');
    expect(got().map((a) => [a.source, a.title])).toEqual([['수집기', '오류로 멈춤: ZeroDivisionError'], ['수집기', '오류로 멈춤: ValueError']]);
    expect(got()[1].body).toContain('app.py');
  });

  it('보내지 못한 알림은 두었다가 다음에 함께 보내고, 부른 프로그램을 멈추지 않는다', async () => {
    writeFileSync(join(dir, 'app.py'), "from journal_alert import send\nprint('결과', send('첫째'))\n");
    const r = await run('python3', ['app.py'], { JOURNAL_ALERT_KEY: 'testkey:refresh-bad' });
    expect(r).toMatchObject({ code: 0, out: '결과 False\n' });
    expect(r.err).toContain('다시 연결해 주세요');
    expect((await py(['둘째'], {})).err).toContain('아직 연결하지 않았습니다');
    expect((await py(['셋째'])).code).toBe(0);
    expect(got().map((a) => a.title)).toEqual(['첫째', '둘째', '셋째']);
    expect(readdirSync(join(dir, '.journal-alert/outbox'))).toEqual([]);
  });

  it('서버가 바쁘거나 답이 끊기면 다시 보내고, 두 번 올리지 않는다', async () => {
    mock.state.failNext = 1;
    expect(await py(['바쁨'])).toMatchObject({ code: 0, err: '' });
    let n = 0;
    mock.state.cut = (url) => (url.endsWith('/upload') && !n++ ? 'after' : null);
    expect(await py(['끊김'])).toMatchObject({ code: 0, err: '' });
    expect(n).toBe(2);
    expect(got().map((x) => x.title)).toEqual(['바쁨', '끊김']);
  });

  it('저장해 둔 연결 정보나 드롭박스 프로그램의 파일이 깨져 있어도 알림을 잃지 않는다', async () => {
    mkdirSync(join(dir, '.journal-alert'));
    for (const bad of ['', '{', '[]', '{"app_key":1}', 'null']) {
      writeFileSync(join(dir, '.journal-alert/connection.json'), bad);
      const r = await py(['깨짐'], {});
      expect([bad, r.code]).toEqual([bad, 1]);
      expect(r.err).toContain('연결 정보가 깨졌습니다');
      expect(r.err).not.toContain('Traceback');
    }
    mkdirSync(join(dir, '.dropbox'));
    rmSync(join(dir, '.journal-alert/connection.json'));
    for (const bad of ['', '[]', '{"personal":3}', '{"personal":{"path":null}}']) {
      writeFileSync(join(dir, '.dropbox/info.json'), bad);
      expect((await py(['깨짐'], {})).err).toContain('아직 연결하지 않았습니다');
    }
    expect((await py(['끝'])).code).toBe(0);
    expect(got()).toHaveLength(10);
  });

  it('드롭박스가 아닌 곳이 답하면 까닭을 말하고 두었다가 보낸다', async () => {
    const web = createServer((_, res) => res.end('<html>로그인하세요</html>')).listen(0, '127.0.0.1');
    await once(web, 'listening');
    const src = readFileSync(join(dir, 'journal_alert.py'), 'utf8');
    writeFileSync(join(dir, 'journal_alert.py'), src.replaceAll(mock.url, `http://127.0.0.1:${(web.address() as AddressInfo).port}`));
    expect((await py(['안내 화면'])).err).toContain('드롭박스가 아닌 곳에서 답이 왔습니다');
    web.close();
    writeFileSync(join(dir, 'journal_alert.py'), src);
    expect((await py(['다음'])).code).toBe(0);
    expect(got().map((x) => x.title)).toEqual(['안내 화면', '다음']);
  });

  it('연결하면 다음부터는 저장한 연결로 보낸다', async () => {
    expect((await py(['connect'], { BROWSER: 'true' }, 'testkey\nwrong\n')).err).toContain('연결하지 못했습니다');
    const r = await py(['connect'], { BROWSER: 'true' }, 'testkey\ngood-code\n');
    expect(r.code).toBe(0);
    expect(r.out).toContain('scope=files.content.write');
    expect((await py(['그다음'], {})).code).toBe(0);
    expect(got().map((a) => a.title)).toEqual(['알림 연결됨', '그다음']);
  });

  it('연결하지 않아도 드롭박스 프로그램이 맞춰 둔 폴더가 있으면 거기에 적는다', async () => {
    mkdirSync(join(dir, '.dropbox'));
    mkdirSync(join(dir, 'Dropbox/Journal'), { recursive: true });
    writeFileSync(join(dir, '.dropbox/info.json'), JSON.stringify({ personal: { path: join(dir, 'Dropbox') } }));
    expect((await py(['폴더로'], {})).code).toBe(0);
    const files = readdirSync(join(dir, 'Dropbox/Journal/alerts'));
    expect(files).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(dir, 'Dropbox/Journal/alerts', files[0]), 'utf8')).title).toBe('폴더로');
  });
});

describe.skipIf(!process.env.PWSH)('PowerShell 판', () => {
  const ps = (args: string[], env = KEY as Record<string, string>, input = '') => run(process.env.PWSH!, ['-NoProfile', '-File', 'journal-alert.ps1', ...args], env, input);
  it('제목, 내용, 기록 파일의 끝을 보낸다', async () => {
    expect(await ps(['백업 실패', '디스크가 "가득" 참', '-Source', '백업'])).toMatchObject({ code: 0, err: '' });
    writeFileSync(join(dir, 'log.txt'), `${'긴 줄입니다 '.repeat(20)}\n`.repeat(3000) + '마지막 원인');
    expect((await ps(['기록', '-Log', 'log.txt'])).err).toBe('');
    writeFileSync(join(dir, 'u16.txt'), Buffer.from('\ufeff유니코드 기록', 'utf16le'));
    expect((await ps(['유니코드', '-Log', 'u16.txt'])).err).toBe('');
    const l = got();
    expect(l.map((a) => [a.source, a.title])).toEqual([['백업', '백업 실패'], ['', '기록'], ['', '유니코드']]);
    expect(l[0].body).toBe('디스크가 "가득" 참');
    expect(l[1].body.endsWith('마지막 원인')).toBe(true);
    expect(l[1].body).not.toContain('\ufffd');
    expect(l[2].body).toBe('유니코드 기록');
    expect(Math.abs(l[0].at - Date.now())).toBeLessThan(60_000);
  }, 30_000);
  it('보내지 못하면 두었다가 다음에 함께 보낸다', async () => {
    const r = await ps(['첫째'], { JOURNAL_ALERT_KEY: 'testkey:refresh-bad' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('보내지 못했습니다');
    expect((await ps(['둘째'], {})).err).toContain('아직 연결하지 않았습니다');
    expect((await ps(['셋째'])).code).toBe(0);
    expect(got().map((a) => a.title)).toEqual(['첫째', '둘째', '셋째']);
    expect((await ps([])).code).toBe(2);
  }, 30_000);
  it('다른 곳에 넣을 연결 값은 보여 주기만 하고 이 컴퓨터에 남기지 않는다', async () => {
    const r = await ps(['-Connect', '-Show'], {}, 'testkey\ngood-code\n');
    expect(r.code).toBe(0);
    const key = r.out.trim().split('\n').at(-1)!.trim();
    expect(key).toMatch(/^testkey:\S+$/);
    expect(existsSync(join(dir, '.journal-alert/connection.json'))).toBe(false);
    expect(got()).toEqual([]);
    expect((await ps(['다른 곳에서'], { JOURNAL_ALERT_KEY: key })).code).toBe(0);
    expect(got().map((a) => a.title)).toEqual(['다른 곳에서']);
  }, 30_000);
});
