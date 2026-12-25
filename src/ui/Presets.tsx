import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { uid, type Feed, type Preset } from '../core/model';
import { accountOf, BELLS, liveFeeds, OWN, presetsOf } from '../core/phonecal';
import { editPresets, useStore } from '../core/store';
import { Backdrop } from './Modal';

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

/** 캘린더 프리셋을 만들고, 계정마다의 캘린더를 어느 프리셋에 넣을지 정하는 창 */
export function Presets({ close }: { close: () => void }) {
  const meta = useStore((s) => s.meta);
  const calOff = useStore((s) => s.settings.calOff);
  const presets = presetsOf(meta, calOff);
  const groups = new Map<string, { id: string; name: string; feed?: Feed }[]>([['Journal', [{ id: BELLS, name: '리마인더' }, { id: OWN, name: '할 일·날짜·일기' }]]]);
  for (const f of liveFeeds(meta.feeds)) {
    const key = accountOf(f);
    groups.set(key, [...(groups.get(key) ?? []), { id: f.id, name: f.name || '이름을 받는 중인 캘린더', feed: f }]);
  }
  const flip = (preset: string, id: string) => void editPresets((l) => l.map((p) => (p.id === preset ? { ...p, has: p.has.includes(id) ? p.has.filter((x) => x !== id) : [...p.has, id] } : p)));
  const add = () => {
    const names = new Set(presets.map((p) => p.name));
    let n = presets.length + 1;
    while (names.has(`프리셋 ${n}`)) n++;
    void editPresets((l) => [...l, { id: uid(), name: `프리셋 ${n}`, has: [], rank: l.length, updatedAt: 0 }]);
  };
  return (
    <Backdrop close={close}>
      <div className="settings presets" role="dialog" aria-label="캘린더 프리셋">
        <div className="editor-top">
          <button type="button" className="icon" data-t="&lt;" onClick={close} aria-label="닫기" title="닫기"><ArrowLeft size={22} /></button>
          <h2 className="grow">캘린더 프리셋</h2>
        </div>
        <div className="settings-scroll">
          <section>
            <h3>프리셋</h3>
            {presets.map((p) => (
              <div className="field-row" key={p.id}>
                <NameField p={p} />
                <span className="dim preset-n">{p.has.filter((x) => x === BELLS || x === OWN || meta.feeds.some((f) => f.id === x && !f.deleted)).length}개</span>
                <button type="button" className="icon" disabled={presets.length < 2} data-t="/삭제" aria-label={`${p.name} 지우기`} title="프리셋 지우기"
                  onClick={() => { if (window.confirm(`프리셋 ‘${p.name}’을 지울까요? 캘린더와 일정은 지워지지 않습니다.`)) void editPresets((l) => l.filter((x) => x.id !== p.id)); }}><Trash2 size={18} /></button>
              </div>
            ))}
            <button type="button" className="btn ghost" onClick={add}><Plus size={17} /> 프리셋 추가</button>
          </section>
          <section>
            <h3>캘린더마다 넣을 프리셋</h3>
            <p className="dim">이름을 눌러 넣거나 뺍니다. 한 캘린더를 여러 프리셋에 넣어도 되고, 어디에도 넣지 않은 캘린더는 달력에 보이지 않습니다.</p>
            {[...groups].map(([name, list]) => (
              <div className="preset-group" key={name} role="group" aria-label={name}>
                <h4>{name}</h4>
                {list.map((c) => {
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
          </section>
        </div>
      </div>
    </Backdrop>
  );
}
