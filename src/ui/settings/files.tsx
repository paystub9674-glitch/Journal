/* 설정: 첨부를 이 기기에 받아 두는 기준, 종류별 저장 공간, 통신과 배터리 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { tell } from '../../core/errors';
import { choices, FIRST, KINDS, type Place, type When } from '../../core/keep';
import { line, placeOf, useLine } from '../../core/line';
import { isNative, Power, type Spent, type Worked } from '../../core/native';
import { clearSlot, keepUp, resetRules, resting, rulesAt, setRule, SLOTS, toast, toFetch, usage, useCount, useStore, type Slot, type Use } from '../../core/store';
import { size } from '../BackupPart';

const SAY: Record<When, string> = { auto: '저절로', new: '새것만', open: '메모 열 때', tap: '누를 때' };
const PLACES: [Place, string][] = isNative ? [['cell', '셀룰러'], ['wifi', 'Wi-Fi']] : [[placeOf('wifi'), '이 브라우저']];

/** 지금 받고 있는지, 아니면 왜 쉬는지 */
function status(): string {
  const why = resting();
  const left = toFetch();
  const all = `${left.length}개${left.some((p) => p.size) ? ` (${size(left.reduce((n, p) => n + (p.size ?? 0), 0))})` : ''}`;
  if (why === 'saver') return '절전 모드라 쉬고 있습니다. 눌러서 여는 것은 받습니다.';
  if (why === 'net') return line().net === 'roam' ? '로밍 중이라 글만 받습니다. 눌러서 여는 것은 받습니다.' : '인터넷에 연결되면 이어서 받습니다.';
  if (why === 'space') return `기기의 빈 공간이 5GB보다 적어 멈췄습니다. 받을 것이 ${all} 남았습니다. 눌러서 여는 것은 받습니다.`;
  if (why === 'full') return `이 앱이 쓸 수 있는 공간이 가득 차 멈췄습니다. 받을 것이 ${all} 남았습니다. 아래의 저장 공간에서 비우면 이어서 받습니다.`;
  if (why === 'off') return '드롭박스에 연결되면 기준대로 받습니다.';
  return left.length ? `받는 중입니다. ${all} 남았습니다.` : '기준대로 모두 받아 두었습니다.';
}

export function RulesPart() {
  const keep = useStore((s) => s.settings.keep);
  useStore((s) => s.notes);
  useStore((s) => s.sync.status);
  useCount();
  useLine();
  const pick = (at: Place, k: (typeof KINDS)[number][0], w: When) => void setRule(at, k, w).then(keepUp);
  const changed = PLACES.some(([at]) => KINDS.some(([k]) => rulesAt(at)[k] !== FIRST[at][k]));
  return (
    <section>
      <h3>이 기기에 받아 두기</h3>
      <p>글은 언제나 모두 받아 둡니다. 첨부는 종류마다 언제 받을지 이 기기에서만 따로 정합니다. 받아 두지 않은 것도 누르면 받아서 엽니다.</p>
      <table className="rules">
        <thead><tr><th scope="col">종류</th>{PLACES.map(([at, l]) => <th scope="col" key={at}>{l}</th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">글</th>{PLACES.map(([at]) => <td key={at}><span className="dim">저절로</span></td>)}</tr>
          {KINDS.map(([k, name]) => (
            <tr key={k}>
              <th scope="row">{name}</th>
              {PLACES.map(([at, l]) => (
                <td key={at}>
                  <select value={keep?.[at]?.[k] ?? FIRST[at][k]} onChange={(e) => pick(at, k, e.target.value as When)} aria-label={`${name}, ${l}`}>
                    {choices(at, k).map((w) => <option key={w} value={w}>{SAY[w]}</option>)}
                  </select>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="check-row"><span className="grow" role="status">{status()}</span>{changed && <button type="button" className="btn ghost" onClick={() => void resetRules().then(keepUp)}>처음 값으로</button>}</div>
      {isNative ? (
        <ul className="dim">
          <li>저절로 받는 것은 앱을 켜 둔 동안 합니다. 상주 기기는 화면이 꺼져 있어도 받습니다.</li>
          <li>셀룰러에서 20MB가 넘는 것은 Wi-Fi를 기다립니다. 휴대폰 핫스팟처럼 요금이 드는 Wi-Fi도 셀룰러로 봅니다.</li>
          <li>셀룰러에서 올리는 것은 사진과 PDF는 20MB, 필기는 1MB까지입니다. 나머지는 Wi-Fi에서 올리고, 급하면 첨부의 ‘지금 올리기’를 누릅니다.</li>
        </ul>
      ) : <p className="dim">저절로 받지 않는 종류는 30일 동안 열지 않으면 이 브라우저에서만 비웁니다.</p>}
    </section>
  );
}

export function SpacePart() {
  const count = useCount();
  const counted = useRef(false);
  const [use, setUse] = useState<Record<Slot, Use> | null>(null);
  const [room, setRoom] = useState('');
  const [busy, setBusy] = useState<Slot | null>(null);
  const [msg, setMsg] = useState('');
  const free = useLine().free;
  const linked = useStore((s) => !!s.auth);
  const look = useCallback(async () => {
    setUse(await usage());
    if (isNative) return;
    const { usage: used = 0, quota = 0 } = (await navigator.storage?.estimate?.()) ?? {};
    if (quota) setRoom(`이 브라우저가 Journal에 허락한 공간 ${size(quota)} 가운데 ${size(used)}를 쓰고 있습니다. 80%를 넘으면 오래 열지 않은 사진부터 비웁니다.`);
  }, []);
  useEffect(() => {
    // 받는 동안에는 파일마다 다시 세지 않는다
    const t = setTimeout(() => { counted.current = true; void look().catch((e) => setMsg(tell(e, '저장 공간 세기'))); }, counted.current ? 700 : 0);
    return () => clearTimeout(t);
  }, [count, look]);
  const clear = async (k: Slot, name: string) => {
    if (!window.confirm(`이 기기에서 ‘${name}’을(를) 비울까요? 드롭박스에는 그대로 있고, 비운 파일은 직접 열 때 다시 받습니다.`)) return;
    setBusy(k);
    setMsg('');
    try {
      const { done, left } = await clearSlot(k);
      toast(left ? `${done}개를 비웠습니다. ${left}개는 드롭박스에 있는지 확인하지 못해 남겼습니다` : `${done}개를 비웠습니다`);
      await look();
    } catch (e) {
      setMsg(tell(e, '저장 공간 비우기', '인터넷에 연결되어 있어야 비울 수 있습니다'));
    } finally {
      setBusy(null);
    }
  };
  const rows = use ? SLOTS.filter(([k]) => use[k].n > 0) : [];
  const total = use ? Object.values(use).reduce((n, u) => n + u.bytes, 0) : 0;
  return (
    <section>
      <h3>저장 공간</h3>
      {!use && !msg && <p className="dim">세는 중…</p>}
      {use && <p>이 기기에 둔 첨부는 모두 {size(total)}입니다.{free !== null && ` 기기의 빈 공간은 ${size(free)}입니다.`}</p>}
      {rows.map(([k, name]) => (
        <div className="check-row" key={k}>
          <span className="grow">{name} <span className="dim">{use![k].n}개, {size(use![k].bytes)}{use![k].waits > 0 && `, 올리지 않은 것 ${use![k].waits}개`}</span></span>
          <button type="button" className="btn ghost" disabled={!linked || !!busy || use![k].waits === use![k].n} onClick={() => void clear(k, name)} aria-label={`${name} 비우기`}>{busy === k ? '비우는 중…' : '비우기'}</button>
        </div>
      ))}
      {msg && <p className="error">{msg}</p>}
      <p className="dim">드롭박스에 같은 파일이 있는 것을 확인한 다음에만 비웁니다.{room && ` ${room}`}</p>
    </section>
  );
}

const startOf = (d: Date, months = 0) => new Date(d.getFullYear(), d.getMonth() + months, 1).getTime();
export function SpentPart() {
  const [net, setNet] = useState<Spent[] | null>(null);
  const [work, setWork] = useState<Worked | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    const look = () => {
      if (document.visibilityState !== 'visible') return;
      const d = new Date();
      const today = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      Power.usage({ spans: [[today, d.getTime()], [startOf(d), d.getTime()], [startOf(d, -1), startOf(d)]] }).then((r) => setNet(r.list), () => setMsg('이 기기에서는 통신 사용량을 읽을 수 없습니다'));
      Power.worked().then(setWork, () => {});
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  const mins = work ? Math.round(work.ms / 60_000) : 0;
  return (
    <section>
      <h3>통신과 배터리</h3>
      {net && (
        <table className="rules">
          <thead><tr><th scope="col">쓴 데이터</th><th scope="col">셀룰러</th><th scope="col">Wi-Fi</th></tr></thead>
          <tbody>{['오늘', '이번 달', '지난달'].map((l, i) => <tr key={l}><th scope="row">{l}</th><td>{size0(net[i]?.cell)}</td><td>{size0(net[i]?.wifi)}</td></tr>)}</tbody>
        </table>
      )}
      {msg && <p className="error">{msg}</p>}
      {work && (
        <p>
          {work.count ? `마지막으로 충전한 뒤 화면 뒤에서 ${work.count}번 동기화했고, 모두 ${mins ? `${mins}분` : '1분이 안 되게'} 걸렸습니다.` : '마지막으로 충전한 뒤 화면 뒤에서 동기화한 적이 없습니다.'}
          {work.mah >= 0.1 && ` 화면을 켜고 쓴 것까지 안드로이드가 어림한 Journal의 배터리 사용량은 ${work.mah.toFixed(1)}mAh입니다.`}
        </p>
      )}
      <div className="check-row">
        <span className="grow">가장 정확한 숫자는 휴대폰의 배터리 화면에 있습니다</span>
        <button type="button" className="btn ghost" onClick={() => void Power.openBattery().catch(() => setMsg('배터리 화면을 열지 못했습니다'))}>배터리 화면 열기</button>
      </div>
      <p className="dim">Wi-Fi에서는 15분마다, 셀룰러와 절전 모드에서는 1시간마다 화면 뒤에서 알림과 일정을 가져옵니다. 절전 모드에서는 첨부 받기, 글자 인식, 웹 썸네일, 상주 기기의 일을 쉽니다.</p>
    </section>
  );
}
const size0 = (n: number | undefined) => (n ? size(n) : '0 KB');
