import { Bell, CalendarDays, ClipboardList, File, FileText, Folder, Image, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNotes } from '../core/store';
import type { Form } from '../pdf/noteFiles';
import { clickSuppressed, useDrag, type Drag } from './dnd';
import { Backdrop } from './Modal';
import { carryItems, closeAsk, faceOf, openShelf, unshelve, useAsk, useShelf, type Item } from './shelf';

const TAKES: Drag['kind'][] = ['note', 'bell', 'file', 'drive'];
/** 화면 오른쪽 아래에 이만큼 다가가면 놓을 자리가 커진다 */
const NEAR = { x: 300, y: 260 };
const near = (d: Drag) => d.x > innerWidth - Math.min(NEAR.x, innerWidth * 0.6) && d.y > innerHeight - Math.min(NEAR.y, innerHeight * 0.4);

const iconOf = (i: Item) => (i.k === 'note' ? (i.bell ? Bell : FileText) : i.k === 'event' ? CalendarDays : i.k === 'drive' && i.item.folder ? Folder : /\.(jpe?g|png|gif|webp|bmp|avif|heic)$/i.test(faceOf(i)?.name ?? '') ? Image : File);

/** 단축키로 클립보드를 열고 닫는다. 올려 둔 것이 없으면 false */
export const shelfKey: { current: (() => boolean) | null } = { current: null };

/** 오른쪽 아래의 클립보드. 무엇을 끌면 놓을 자리가, 올려 둔 것이 있으면 단추가 나온다. */
export function Shelf({ open: visit, phone }: { open: (i: Item) => void; phone: boolean }) {
  const all = useShelf();
  // 이름이 바뀌거나 지워진 것을 따라간다
  const notes = useNotes();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const items = useMemo(() => all.flatMap((i) => { const face = faceOf(i); return face ? [{ i, face }] : []; }), [all, notes]);
  const taking = useDrag((d) => (!d || !TAKES.includes(d.kind) ? 0 : near(d) ? 2 : 1));
  const over = useDrag((d) => d?.over === 'shelf');
  const away = useDrag((d) => d?.kind === 'shelf');
  const [open, setOpen] = useState(false);
  useEffect(() => void openShelf(), []);
  useEffect(() => { if (!items.length) setOpen(false); }, [items.length]);
  shelfKey.current = () => { if (items.length) setOpen(!open); return items.length > 0; };
  useEffect(() => () => { shelfKey.current = null; }, []);
  if (taking)
    return (
      <div className={`shelf-zone${taking === 2 ? ' near' : ''}${over ? ' over' : ''}`} data-drop="shelf">
        <ClipboardList size={taking === 2 ? 28 : 22} />
        <b>클립보드</b>
        {taking === 2 && <small>놓으면 잠시 올려 둡니다</small>}
      </div>
    );
  if (!items.length) return null;
  const list = items.map((x) => x.i);
  const drag = (e: React.PointerEvent, what: Item[]) => carryItems(e, 'shelf', () => what, { onEnd: () => { if (phone) setOpen(false); } });
  return (
    <div className={`shelf${away ? ' away' : ''}`}>
      {open && (
        <section className="shelf-panel" role="dialog" aria-label="클립보드">
          <div className="shelf-head">
            <button type="button" className="shelf-all" data-drag-ok onPointerDown={(e) => drag(e, list)} onContextMenu={(e) => e.preventDefault()} title="끌면 모두 함께 놓습니다"><b>클립보드</b><span className="dim">{items.length}개</span></button>
            <button type="button" className="btn ghost quiet" onClick={() => unshelve(all.map((i) => i.key))}>모두 치우기</button>
            <button type="button" className="icon small" data-close onClick={() => setOpen(false)} aria-label="클립보드 접기" title="접기"><X size={18} /></button>
          </div>
          <div className="shelf-list">
            {items.map(({ i, face }) => {
              const I = iconOf(i);
              return (
                <div className="shelf-row" key={i.key} data-key={i.key}>
                  <button type="button" className="shelf-item" data-drag-ok onPointerDown={(e) => drag(e, [i])} onContextMenu={(e) => e.preventDefault()} onClick={() => { if (!clickSuppressed()) { setOpen(false); visit(i); } }}>
                    <I size={19} /><span className="grow"><b>{face.name}</b><small className="dim">{face.from}</small></span>
                  </button>
                  <button type="button" className="icon small" onClick={() => unshelve([i.key])} aria-label={`${face.name} 클립보드에서 치우기`} title="클립보드에서 치우기"><X size={16} /></button>
                </div>
              );
            })}
          </div>
          <p className="dim">놓을 곳을 연 다음 여기에서 끌어다 놓으세요</p>
        </section>
      )}
      <button type="button" className="shelf-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`클립보드, ${items.length}개`} title="클립보드 (Alt+V)"><ClipboardList size={22} /><span className="shelf-count">{items.length}</span></button>
    </div>
  );
}

const FORMS: [Form, string, string][] = [['pdf', 'PDF', '서식과 사진까지 그대로'], ['text', '글 파일', '글만, 메모장에서 고칠 수 있음']];

/** 옮길지 복사할지 묻는 창 */
export function ShelfAsk() {
  const ask = useAsk();
  const [form, setForm] = useState<Form>('pdf');
  if (!ask) return null;
  return (
    <Backdrop close={closeAsk} late>
      <div className="ask-save shelf-ask" role="dialog" aria-label="이동할지 복사할지 묻기">
        <h2>{ask.title}</h2>
        {ask.text.map((t) => <p className="dim" key={t}>{t}</p>)}
        {ask.form && (
          <div className="shelf-form" role="radiogroup" aria-label="파일 형식">
            {FORMS.map(([k, name, more]) => <label key={k} className={form === k ? 'on' : ''}><input type="radio" name="form" checked={form === k} onChange={() => setForm(k)} /><b>{name}</b><small className="dim">{more}</small></label>)}
          </div>
        )}
        {ask.go.map((g, i) => <button type="button" key={g.label} className={i ? 'btn ghost' : 'btn'} autoFocus={!i} onClick={() => { closeAsk(); g.run(form); }}>{g.label}</button>)}
        <button type="button" className="btn ghost" data-close onClick={closeAsk}>취소</button>
      </div>
    </Backdrop>
  );
}
