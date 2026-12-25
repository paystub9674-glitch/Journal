import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

/* 기기를 점검하는 스크립트(tools/tablet). 가짜 adb로 시험한다. PWSH에 pwsh의 경로를 줄 때만 돌린다. */
let file: string;
const version = JSON.parse(readFileSync('package.json', 'utf8')).version as string;
const put = (o: object) => writeFileSync(file, JSON.stringify({ devices: ['R54X\tdevice'], version, rot: 0, auto: 1, lying: false, front: 'home', notes: ['내 메모'], pane: 900, busy: 0, signed: true, log: [], ...o }));
const now = () => JSON.parse(readFileSync(file, 'utf8'));
beforeEach(() => {
  file = join(mkdtempSync(join(tmpdir(), 'journal-tablet-')), 'device.json');
  put({});
});
const run = (...args: string[]) =>
  new Promise<{ code: number; out: string }>((ok) =>
    execFile(process.env.PWSH!, ['-NoProfile', '-File', 'tools/tablet/tablet.ps1', ...args], { env: { ...process.env, DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1', ADB: resolve('test/fixtures/fake-adb.mjs'), FAKE_ADB: file } }, (e, out, err) =>
      ok({ code: e ? Number(e.code) : 0, out: out + err })));

describe.skipIf(!process.env.PWSH)('기기 점검 스크립트', { timeout: 60_000 }, () => {
  it('살피기만 하는 점검은 기기를 건드리지 않는다', async () => {
    const r = await run('check');
    expect(r.out).toContain(`통과  설치된 버전 ${version}`);
    expect(r.out).toContain('통과  맡겨 둔 알람 1 개');
    expect(r.out).toContain('확인  결제 알림을 읽을 수 있다');
    expect(r).toMatchObject({ code: 0 });
    expect(now().log.filter((l: string) => /input |settings put|am start|install|rm /.test(l))).toEqual([]);
    put({ version: '5.2.0', crash: true });
    const old = await run('check');
    expect(old.code).toBe(1);
    expect(old.out).toContain('실패  설치된 버전 5.2.0');
    expect(old.out).toContain('java.lang.Boom');
  });

  it('직접 해 보고 화면 방향을 처음대로 되돌린다', async () => {
    put({ busy: 2 });
    const r = await run('try');
    expect(r.out, r.out).not.toMatch(/실패|확인 {2}/);
    expect(r.code).toBe(0);
    const d = now();
    expect(d.notes).toHaveLength(3);
    expect(d.notes[0]).toMatch(/^\[점검\] 공유 \d+$/);
    expect([d.auto, d.rot, d.keep]).toEqual([1, 0, undefined]);
    put({ pane: 700 });
    expect((await run('try')).out).toMatch(/실패 {2}메모가 화면의 3분의 1/);
  });

  it('똑바로 선 방향이 가로인 태블릿도 눕히고 세운다', async () => {
    put({ lying: true, auto: 0, rot: 1 });
    await run('turn', 'landscape');
    expect(now().rot).toBe(0);
    await run('turn', 'portrait');
    expect(now().rot).toBe(1);
    await run('turn', 'landscape');
    await run('turn', 'auto');
    expect([now().auto, now().rot]).toEqual([0, 1]);
  });

  it('이름으로 누르고, 한글과 따옴표를 그대로 넘긴다', async () => {
    put({ front: 'app', notes: ['내 메모 둘', '내 메모'] });
    expect((await run('ui', '내 메모')).out.trim().split('\n')).toHaveLength(2);
    await run('tap', '내 메모');
    expect(now().log.at(-1)).toBe('shell input tap 590 265');
    await run('drag', '내 메모', '10,20');
    expect(now().log.at(-1)).toMatch(/^shell input motionevent DOWN 590 265; sleep 0\.8; .*input motionevent UP 10 20$/);
    await run('share', "it's 회의");
    expect(now().log.at(-1)).toContain("--es android.intent.extra.TEXT 'it'\\''s 회의'");
    const none = await run('tap', '없는 것');
    expect(none.code).toBe(1);
  });

  it('기기가 없거나 여러 대이거나 서명이 다르면 무엇을 할지 알린다', async () => {
    put({ devices: [] });
    expect((await run('check')).out).toContain('연결된 기기가 없습니다');
    put({ devices: ['A\tdevice', 'B\tdevice'] });
    expect((await run('check')).out).toContain('-Device');
    expect((await run('check', '-Device', 'B')).code).toBe(0);
    put({ devices: ['A\tunauthorized'] });
    expect((await run('check')).out).toContain('USB 디버깅 허용');
    put({ signed: false });
    const r = await run('install', 'package.json');
    expect(r.code).toBe(1);
    expect(r.out).toContain('지우지 말고');
    expect((await run('help')).out).toContain('tablet.cmd check');
  });
});
