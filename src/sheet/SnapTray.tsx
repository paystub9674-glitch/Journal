import { createLucideIcon } from 'lucide-react';
import { useState } from 'react';
import { SNAP_NAMES, type Snaps, type Track } from './osnap';
import type { CutOptions } from './trim';

const DOTS = { strokeDasharray: '2.2 2.6' };
/** 벽을 다른 선까지 자르고, 늘이고, 모서리로 잇는 그림. 자를 데와 새로 이어질 데는 점선이다. */
export const TrimIcon = createLucideIcon('trim', [['path', { d: 'M8 3v18', key: 'a' }], ['path', { d: 'M8 12H2', key: 'b' }], ['path', { d: 'M11 12h4', ...DOTS, key: 'c' }], ['path', { d: 'm16 8 6 8', key: 'd' }], ['path', { d: 'm22 8-6 8', key: 'e' }]]);
export const ExtendIcon = createLucideIcon('extend', [['path', { d: 'M21 3v18', key: 'a' }], ['path', { d: 'M2 12h6', key: 'b' }], ['path', { d: 'M10 12h7', ...DOTS, key: 'c' }], ['path', { d: 'm14 8 4 4-4 4', key: 'd' }]]);
export const FilletIcon = createLucideIcon('fillet', [['path', { d: 'M4 21v-6A11 11 0 0 1 15 4h6', key: 'a' }], ['path', { d: 'M4 11V4h7', ...DOTS, key: 'b' }]]);
export const OsnapIcon = createLucideIcon('osnap', [['path', { d: 'M3 21 14.5 9.5', key: 'a' }], ['rect', { x: 13, y: 3, width: 8, height: 8, rx: 1, key: 'b' }]]);
export const OtrackIcon = createLucideIcon('otrack', [['path', { d: 'M4 17V3', ...DOTS, key: 'a' }], ['path', { d: 'M7 20h14', ...DOTS, key: 'b' }], ['path', { d: 'M4 17.5v5M1.5 20h5', key: 'c' }], ['path', { d: 'm13 8 6 6M19 8l-6 6', key: 'd' }]]);

const Check = ({ on, name, set }: { on: boolean; name: string; set: (on: boolean) => void }) => (
  <label className="tray-check"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> {name}</label>
);

export function SnapTray({ now, set, under }: { now: Snaps; set: (s: Snaps) => void; /** 밑에 깐 도면이 있다 */ under: boolean }) {
  return (
    <>
      <b>달라붙을 점</b>
      <div className="tray-checks">{SNAP_NAMES.map(([k, name]) => <Check key={k} on={now[k]} name={name} set={(on) => set({ ...now, on: true, [k]: on })} />)}
        {under && <Check on={!now.bare} name="밑 도면의 선" set={(on) => set({ ...now, on: true, bare: !on })} />}</div>
      <p className="dim">연장선은 끝점 위에 펜을 잠깐 띄워 두었다가 그 방향으로 옮기면 따라갑니다. 켜 둔 동안 벽 위에는 늘 붙습니다.</p>
    </>
  );
}
export function TrackTray({ now, set }: { now: Track; set: (t: Track) => void }) {
  return (
    <>
      <b>따라갈 방향</b>
      <div className="tray-row">
        {([[false, '가로세로'], [true, '45도까지']] as const).map(([all, name]) => <button type="button" key={name} className={`btn ghost${now.all === all ? ' on' : ''}`} aria-pressed={now.all === all} onClick={() => set({ on: true, all })}>{name}</button>)}
      </div>
      <p className="dim">점 위에 펜을 잠깐 띄워 두면 작은 십자가 생기고, 그 점과 나란한 자리에 달라붙습니다. 다시 띄워 두면 풀립니다.</p>
    </>
  );
}
export function CutTray({ now, set, extend }: { now: CutOptions; set: (o: CutOptions) => void; extend: boolean }) {
  return (
    <>
      <b>{extend ? '늘일 경계' : '자를 경계'}</b>
      <Check on={now.edge} name="닿지 않는 벽도 늘여서 경계로 보기" set={(edge) => set({ ...now, edge })} />
      <Check on={now.body} name="블록의 둘레도 경계로 보기" set={(body) => set({ ...now, body })} />
      <p className="dim">{extend ? '늘일 쪽의 끝 가까이를 누르세요. 여러 벽을 가로질러 그으면 한꺼번에 늘입니다.' : '없앨 토막을 누르세요. 여러 벽을 가로질러 그으면 한꺼번에 자릅니다.'} 적힌 치수는 새 길이로 바뀌어 노랗게 적힙니다.</p>
    </>
  );
}
const ROUNDS = [0, 100, 300, 500, 1000];
export function FilletTray({ now, only, set }: { now: number; only: boolean; set: (o: { round?: number; roundOnly?: boolean }) => void }) {
  const [text, setText] = useState('');
  const own = !ROUNDS.includes(now);
  return (
    <>
      <b>모서리의 반지름</b>
      <div className="tray-checks">
        {ROUNDS.map((mm) => <button type="button" key={mm} className={`btn ghost${now === mm ? ' on' : ''}`} aria-pressed={now === mm} onClick={() => set({ round: mm })}>{mm ? mm.toLocaleString('ko-KR') : '뾰족하게'}</button>)}
      </div>
      <form className="tray-write" onSubmit={(e) => { e.preventDefault(); const mm = Math.round(+text); if (mm > 0) { set({ round: Math.min(mm, 99999) }); setText(''); } }}>
        <input inputMode="numeric" aria-label="반지름 직접 적기" placeholder={own ? `${now.toLocaleString('ko-KR')} mm` : '직접 적기(mm)'} value={text} onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, 5))} />
        <button type="submit" className="btn" disabled={!+text}>정하기</button>
      </form>
      {now > 0 && <Check on={!only} name="원래 선의 모서리는 자르기" set={(cut) => set({ roundOnly: !cut })} />}
      <p className="dim">이을 두 벽을 차례로 누르세요. 누른 쪽이 남습니다.</p>
    </>
  );
}
