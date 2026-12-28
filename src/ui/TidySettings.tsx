import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { WEEKDAYS } from '../core/dates';
import { isNative, Native } from '../core/native';
import { canFire, CLOUD, cycleText, followTidy, loadRoutine, routinePage, storeRoutine, type Cycle, type Routine } from '../core/routine';
import { setTidy, toast, useStore } from '../core/store';
import { isPending } from '../core/wiki';
import { useGrabber } from '../web/grab';
import { TidyBar } from './Wiki';

/** 업무위키 정리: 주기, 지금 하기, 예약 작업 토큰 */
export function TidySettings() {
  const found = useStore((s) => s.wiki.found);
  const waiting = useStore((s) => s.wiki.files.filter((f) => isPending(f.path)).length);
  const tidy = useStore((s) => s.meta.tidy);
  const via = useGrabber();
  /** 저장이 끝나기 전에 이어서 눌러도 앞에서 고른 것을 잃지 않게 화면의 값을 따로 둔다 */
  const [cycle, setCycle] = useState<Cycle>(tidy ?? CLOUD);
  useEffect(() => setCycle(tidy ?? CLOUD), [tidy]);
  const [time, setTime] = useState(cycle.time);
  useEffect(() => setTime(cycle.time), [cycle.time]);
  const [r, setR] = useState<Routine>({ url: '', token: '' });
  const [saved, setSaved] = useState(true);
  const [last, setLast] = useState<{ done: number; error: string } | null>(null);
  useEffect(() => {
    // 불러오는 사이에 적기 시작한 것을 지우지 않는다
    void loadRoutine().then((x) => setR((was) => (was.url || was.token ? was : x)));
    if (isNative) void Native.tidyState().then(setLast);
  }, []);

  const change = async (p: Partial<Cycle>) => {
    const c = { mode: cycle.mode, days: cycle.days, time: cycle.time, ...p };
    setCycle(c);
    await setTidy({ ...c, phone: tidy?.phone ?? false });
    await followTidy();
  };
  // 월요일부터 보여 주고, 저장할 때는 일요일을 0으로 센다
  const day = (i: number) => (i + 1) % 7;
  const flip = (d: number) => {
    const days = cycle.days.includes(d) ? cycle.days.filter((x) => x !== d) : [...cycle.days, d];
    if (days.length) void change({ days });
    else toast('요일을 하나는 골라야 합니다');
  };
  const edit = (p: Partial<Routine>) => { setR((was) => ({ ...was, ...p })); setSaved(false); };
  const save = async () => {
    const next = { url: r.url.trim(), token: r.token.trim() };
    await storeRoutine(next);
    // 이 휴대폰이 맡던 일을 그만두면 예약 작업이 다시 스스로 실행된다
    if (isNative && !canFire(next) && tidy?.phone) await setTidy({ mode: tidy.mode, days: tidy.days, time: tidy.time, phone: false });
    await followTidy();
    setSaved(true);
    toast(canFire(next) || (!next.url && !next.token) ? '저장했습니다' : '저장했습니다. 예약 작업 주소와 토큰을 모두 넣어야 바로 시작할 수 있습니다');
  };
  const direct = isNative || via === 'extension';
  return (
    <section>
      <h3>업무위키 정리</h3>
      <p>잠겨진 메모를 뺀 모든 메모, 일기, 가계부가 한곳에 모이고, Claude가 정해 둔 때에 위키로 정리합니다. 개인 기록은 위키의 ‘개인’에 따로 모으고, 매뉴얼, 체크리스트, 인수인계서에는 업무 내용만 넣습니다. 메모에 비슷한 키워드를 붙이고 제안을 찾는 일도 이때 함께 합니다.</p>
      {found === false && <p className="warn">드롭박스에서 업무위키 폴더를 찾지 못했습니다. 앱 키를 Full Dropbox로 만들었는지 확인해 주세요.</p>}
      <div className="cycle">
        <div className="seg" role="group" aria-label="정리 주기">
          {([['daily', '매일'], ['weekly', '매주']] as const).map(([m, l]) => (
            <button type="button" key={m} className={cycle.mode === m ? 'on' : ''} aria-pressed={cycle.mode === m} onClick={() => void change({ mode: m })}>{l}</button>
          ))}
        </div>
        {cycle.mode === 'weekly' && (
          <div className="weekdays" role="group" aria-label="요일">
            {WEEKDAYS.map((w, i) => (
              <button type="button" key={w} className={cycle.days.includes(day(i)) ? 'on' : ''} aria-pressed={cycle.days.includes(day(i))} aria-label={`${w}요일`} onClick={() => flip(day(i))}>{w}</button>
            ))}
          </div>
        )}
        <input type="time" value={time} aria-label="정리 시각" onChange={(e) => setTime(e.target.value)} onBlur={() => { if (time && time !== cycle.time) void change({ time }); else setTime(cycle.time); }} />
      </div>
      {tidy?.phone ? (
        <p><Check size={16} className="inline-ok" /> {cycleText(cycle)}에 휴대폰이나 태블릿이 정리를 시작합니다. 앱을 닫아 두어도 되고, 기기가 꺼져 있었으면 켜진 뒤에 시작합니다.</p>
      ) : (
        <p className="warn">아직 이 주기를 맡을 휴대폰이 없어 {cycleText(CLOUD)}에 실행됩니다. {isNative ? '아래에 예약 작업 주소와 토큰을 넣어 주세요.' : '휴대폰이나 태블릿 앱의 설정에서 예약 작업 주소와 토큰을 넣어 주세요.'}</p>
      )}
      {!!last?.done && <p className="dim">이 기기가 마지막으로 처리한 때: {new Date(last.done).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })}</p>}
      {last?.error && <p className="error">{last.error}</p>}
      <TidyBar count={waiting} />
      {direct ? (
        <>
          <details open={!canFire(r) && isNative}>
            <summary>{isNative ? '이 기기가 정리를 시작하게 하려면' : '‘지금 정리’를 이 PC에서 바로 시작하려면'}</summary>
            <ol>
              <li><a href={routinePage(r)} target="_blank" rel="noopener noreferrer">Claude 예약 작업</a>에서 <b>업무위키 정리</b>를 엽니다.</li>
              <li>이름 옆 메뉴의 <b>Edit</b>에서 Trigger 줄의 <b>+</b>를 누르고 <b>API</b>를 고릅니다.</li>
              <li>나온 주소를 복사해 아래에 넣고, <b>Generate token</b>으로 만든 토큰도 넣습니다. 토큰은 한 번만 보입니다.</li>
            </ol>
            <p className="dim">토큰은 이 기기에만 저장하며 드롭박스로 보내지 않습니다. 예약 작업은 끄지 말고 켜 두어야 합니다.</p>
          </details>
          <div className="field-row"><input value={r.url} onChange={(e) => edit({ url: e.target.value })} placeholder="예약 작업 주소" aria-label="예약 작업 주소" autoCapitalize="off" autoCorrect="off" spellCheck={false} /></div>
          <div className="field-row">
            <input type="password" value={r.token} onChange={(e) => edit({ token: e.target.value })} placeholder="토큰" aria-label="예약 작업 토큰" autoComplete="off" />
            <button type="button" className="btn" disabled={saved} onClick={() => void save()}>저장</button>
          </div>
        </>
      ) : (
        <p className="dim">확장 프로그램이 없는 브라우저에서 ‘지금 정리’를 누르면 기록을 모두 보낸 뒤 예약 작업 화면을 엽니다. 휴대폰 앱이나 확장 프로그램을 설치한 PC에서는 토큰을 넣어 버튼 한 번으로 시작할 수 있습니다.</p>
      )}
    </section>
  );
}
