import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { uid, type Feed, type Preset } from '../core/model';
import { accountOf, BELLS, liveFeeds, OWN, phoneAccounts, presetsOf } from '../core/phonecal';
import { editPresets, showAccount, toast, useStore } from '../core/store';
import { Wide } from './Wide';

/** 프리셋의 이름을 고치는 칸. 다 쓰고 나갈 때 저장한다. */
function NameField({ p }: { p: Preset }) {
  const [text, setText] = useState<string | null>(null);
  const done = () => {
    const name = text?.trim();
    setText(null);
    if (name && name !== p.name) void editPresets((l) => l.map((x) => (x.id === p.id ? { ...x, name } : x)));
  };
  return <input className="grow" value={text ?? p.name} onChange={(e) => setText(e.target.value)} onBlur={done} aria-label={`${p.name} 이름`} maxLength={40} autoComplete="off"
    onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }} />;
}

export const AWAY = '모든 기기에서 감추었습니다. 휴대폰이 이 계정의 일정을 읽지 않고, 드롭박스에 둔 사본도 지웠습니다. 구글에 있는 일정은 그대로이고, 다시 켜면 돌아옵니다.';
/** 휴대폰에 동기화된 계정 하나의 캘린더를 모든 기기에서 보이거나 감춘다 */
export function AccountSwitch({ id, on }: { id: string; on: boolean }) {
  const [busy, setBusy] = useState(false);
  const flip = async (to: boolean) => {
    setBusy(true);
    try {
      await showAccount(id, to);
      toast(to ? `‘${id}’의 캘린더를 다시 보입니다. 일정은 휴대폰이 보내는 대로 나타납니다` : `‘${id}’의 캘린더를 모든 기기에서 감추었습니다`, to ? undefined : { label: '되돌리기', run: () => void showAccount(id, true) });
    } finally {
      setBusy(false);
    }
  };
  return <input type="checkbox" className="switch" role="switch" checked={on} disabled={busy} aria-label={`${id} 캘린더 보이기`} title={on ? '이 계정의 캘린더 감추기' : '이 계정의 캘린더 보이기'} onChange={(e) => void flip(e.target.checked)} />;
}

/** 캘린더 프리셋을 만들고, 계정마다의 캘린더를 어느 프리셋에 넣을지 정하고, 쓰지 않는 계정을 감추는 창 */
export function Presets({ close }: { close: () => void }) {
  const meta = useStore((s) => s.meta);
  const calOff = useStore((s) => s.settings.calOff);
  const presets = presetsOf(meta, calOff);
  /** 1차 로그인한 화면에는 계정을 알리지 않는다 */
  const room = useStore((s) => !!s.safe.room);
  const accounts = new Map(room ? [] : phoneAccounts(meta).map((a) => [a.id, a.on] as const));
  const groups = new Map<string, { id: string; name: string; feed?: Feed }[]>([['Journal', [{ id: BELLS, name: '리마인더' }, { id: OWN, name: '일기' }]]]);
  for (const f of liveFeeds(meta.feeds)) {
    const key = accountOf(f);
    groups.set(key, [...(groups.get(key) ?? []), { id: f.id, name: f.name || '이름을 받는 중인 캘린더', feed: f }]);
  }
  for (const [id, on] of accounts) if (!on && !groups.has(id)) groups.set(id, []);
  const flip = (preset: string, id: string) => void editPresets((l) => l.map((p) => (p.id === preset ? { ...p, has: p.has.includes(id) ? p.has.filter((x) => x !== id) : [...p.has, id] } : p)));
  const add = () => {
    const names = new Set(presets.map((p) => p.name));
    let n = presets.length + 1;
    while (names.has(`프리셋 ${n}`)) n++;
    void editPresets((l) => [...l, { id: uid(), name: `프리셋 ${n}`, has: [], rank: l.length, updatedAt: 0 }]);
  };
  return (
    <Wide title="캘린더 프리셋과 계정" name="presets" close={close}>
      <section>
        <h3>프리셋</h3>
        <p className="dim">함께 켜고 끌 캘린더의 묶음입니다. 왼쪽 메뉴에서 켜고 끕니다.</p>
        <div className="preset-list">
          {presets.map((p) => (
            <div className="field-row" key={p.id}>
              <NameField p={p} />
              <span className="dim preset-n">{p.has.filter((x) => x === BELLS || x === OWN || meta.feeds.some((f) => f.id === x && !f.deleted)).length}개</span>
              <button type="button" className="icon" disabled={presets.length < 2} aria-label={`${p.name} 지우기`} title="프리셋 지우기"
                onClick={() => { if (window.confirm(`프리셋 ‘${p.name}’을 지울까요? 캘린더와 일정은 지워지지 않습니다.`)) void editPresets((l) => l.filter((x) => x.id !== p.id)); }}><Trash2 size={18} /></button>
            </div>
          ))}
          <button type="button" className="btn ghost" onClick={add}><Plus size={17} /> 프리셋 추가</button>
        </div>
      </section>
      <section>
        <h3>계정과 캘린더</h3>
        <p className="dim">프리셋의 이름을 눌러 캘린더를 넣거나 뺍니다. 어디에도 넣지 않은 캘린더는 달력에 보이지 않습니다.{accounts.size > 0 && ' 쓰지 않는 계정은 스위치를 꺼서 모든 기기에서 통째로 감춥니다.'}</p>
        <div className="preset-groups">
          {[...groups].map(([name, list]) => (
            <div className="preset-group" key={name} role="group" aria-label={name}>
              <div className="preset-top"><h4>{name}</h4>{accounts.has(name) && <AccountSwitch id={name} on={accounts.get(name)!} />}</div>
              {accounts.get(name) === false ? <p className="dim">{AWAY}</p> : list.map((c) => {
                const color = c.feed?.color ?? '';
                return (
                  <div className="preset-cal" key={c.id} role="group" aria-label={c.name}>
                    <i className={`feed-dot ${color.startsWith('#') ? '' : color ? `feed-${color}` : 'tone-own'}`} style={color.startsWith('#') ? ({ '--kd': color } as React.CSSProperties) : undefined} />
                    <span className="preset-name">{c.name}</span>
                    <span className="preset-chips">{presets.map((p) => <button type="button" key={p.id} aria-pressed={p.has.includes(c.id)} onClick={() => flip(p.id, c.id)}>{p.name}</button>)}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </section>
    </Wide>
  );
}
