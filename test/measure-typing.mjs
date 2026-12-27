/*
 * 긴 메모에서 글자를 칠 때 화면에 나오기까지 걸리는 시간을 잰다. 통과나 실패를 가리지 않으며, 고치기 전과 뒤를 견줄 때 쓴다.
 *   node test/measure-typing.mjs <결과 폴더> [prof]
 *   SIZES=1000,60000  글자 수   NOTES=2000  다른 메모의 수   ONE=1  한 문단으로   RATE=4  기기를 늦추는 배수   PORT=9301
 */
import { writeFileSync } from 'node:fs';
import { seed, start } from './e2e-lib.mjs';
const [, , out = 'test-shots', prof] = process.argv;
const { NOTES = 0, ONE, RATE = 4, SIZES = '1000,20000,60000,150000', PORT = 9301, KEYS = 40, NAME = 'typing' } = process.env;
const { device, finish, mock, connect } = await start(NAME, Number(PORT));
const LINE = '배수 펌프 두 대를 자동으로 돌려 보고 수위를 적었다. 다음 점검은 2월에 한다. 현장에서 확인한 내용을 이어서 적는다. ';
if (+NOTES) seed(mock, Array.from({ length: +NOTES }, (_, i) => ({ title: `메모 ${i}`, body: `배수 펌프 점검 ${i}\n`.repeat(12), at: new Date(1.75e12 + i * 6e5).toISOString() })));
const { page: p } = await device({ viewport: { width: 1200, height: 800 } });
if (+NOTES) {
  await connect(p);
  await p.locator('article').first().waitFor({ timeout: 60000 });
  await p.waitForTimeout(9000);
}
const cdp = await p.context().newCDPSession(p);
const throttle = (rate) => cdp.send('Emulation.setCPUThrottlingRate', { rate });
for (const size of SIZES.split(',').map(Number)) {
  await p.getByRole('button', { name: /새 메모/ }).first().click();
  const body = p.locator('.ProseMirror').last();
  await body.click();
  await p.evaluate(({ t }) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, { t: Array.from({ length: Math.ceil(size / LINE.length) }, () => LINE).join(ONE ? '' : '\n') });
  await p.waitForTimeout(2500);
  await p.keyboard.press('Control+End');
  await throttle(+RATE);
  await p.evaluate(() => {
    window.waits = [];
    window.tasks = [];
    window.onKey = (e) => requestAnimationFrame(() => {
      const c = new MessageChannel();
      c.port1.onmessage = () => window.waits.push(performance.now() - e.timeStamp);
      c.port2.postMessage(0);
    });
    addEventListener('keydown', window.onKey, true);
    window.seer = new PerformanceObserver((l) => window.tasks.push(...l.getEntries().map((x) => x.duration)));
    window.seer.observe({ entryTypes: ['longtask'] });
  });
  if (prof) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 400 });
    await cdp.send('Profiler.start');
  }
  for (let i = 0; i < +KEYS; i++) {
    await p.keyboard.press('abcdefgh'[i % 8]);
    // 이어서 치다가 가끔 쉰다. 쉬는 동안 저장과 동기화가 시작된다.
    await p.waitForTimeout(i % 10 === 9 ? 1300 : 80);
  }
  await p.waitForTimeout(1500);
  if (prof) {
    const { profile } = await cdp.send('Profiler.stop');
    const [self, total, parent] = [new Map(), new Map(), new Map()];
    const by = new Map(profile.nodes.map((x) => [x.id, x]));
    for (const x of profile.nodes) for (const c of x.children ?? []) parent.set(c, x.id);
    const nameOf = (id) => { const f = by.get(id).callFrame; return `${f.functionName || '(anon)'}:${f.lineNumber + 1}`; };
    profile.samples.forEach((id, i) => {
      const dt = profile.timeDeltas[i] / 1000;
      self.set(nameOf(id), (self.get(nameOf(id)) ?? 0) + dt);
      const seen = new Set();
      for (let j = id; j; j = parent.get(j)) if (!seen.has(nameOf(j))) { seen.add(nameOf(j)); total.set(nameOf(j), (total.get(nameOf(j)) ?? 0) + dt); }
    });
    const top = (m, k) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([a, b]) => `${b.toFixed(0).padStart(7)}ms ${a}`).join('\n');
    writeFileSync(`${out}/typing-${NOTES}-${ONE ? 'one-' : ''}${size}.txt`, `SELF\n${top(self, 40)}\n\nTOTAL\n${top(total, 110)}`);
  }
  const { waits, tasks } = await p.evaluate(() => { removeEventListener('keydown', window.onKey, true); window.seer.disconnect(); return { waits: window.waits.sort((a, b) => a - b), tasks: window.tasks }; });
  await throttle(1);
  const at = (q) => waits[Math.min(waits.length - 1, Math.floor(waits.length * q))]?.toFixed(0);
  console.log(`메모 ${NOTES}개, ${size}자${ONE ? ' 한 문단' : ''}: 가운데값 ${at(0.5)}ms, 느린 10% ${at(0.9)}ms, 가장 느림 ${waits.at(-1)?.toFixed(0)}ms, 50ms 넘게 멈춘 시간 모두 ${tasks.reduce((a, b) => a + b, 0).toFixed(0)}ms(${tasks.length}번, 가장 긴 것 ${Math.max(0, ...tasks).toFixed(0)}ms)`);
  await p.goto(p.url().split('#')[0]);
  await p.reload();
  await p.waitForTimeout(+NOTES ? 5000 : 1000);
}
await finish();
