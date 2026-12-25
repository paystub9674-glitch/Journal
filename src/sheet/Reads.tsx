import { X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isNative } from '../core/native';
import { toast, useStore } from '../core/store';
import { Backdrop } from '../ui/Modal';
import { boxOf, paintInk, type InkDoc, type Stroke } from './ink';
import { correct, inkSheets, known, rowsOf, type Row } from './learn';

const HIGH = 46;
/** 필기한 그대로의 한 줄 */
function Written({ strokes }: { strokes: Stroke[] }) {
  const c = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = c.current?.getContext('2d');
    if (!g) return;
    const b = strokes.map(boxOf);
    const [x0, y0, x1, y1] = [Math.min(...b.map((q) => q[0])), Math.min(...b.map((q) => q[1])), Math.max(...b.map((q) => q[2])), Math.max(...b.map((q) => q[3]))];
    const k = Math.min(HIGH / (y1 - y0), 520 / (x1 - x0), 2);
    const dpr = Math.min(3, devicePixelRatio || 1);
    const [w, h] = [(x1 - x0) * k, (y1 - y0) * k];
    Object.assign(c.current!, { width: Math.ceil(w * dpr), height: Math.ceil(h * dpr) });
    c.current!.style.aspectRatio = `${w} / ${h}`;
    c.current!.style.width = `${w}px`;
    g.setTransform(k * dpr, 0, 0, k * dpr, -x0 * k * dpr, -y0 * k * dpr);
    paintInk(g, strokes);
  }, [strokes]);
  return <canvas className="read-ink" ref={c} role="img" aria-label="필기한 줄" />;
}

/** 필기에서 읽은 글을 줄마다 보여 주고 고친다. 고친 것은 다음부터 비슷한 글씨를 읽을 때 쓴다. */
export function Reads({ noteId, attId, doc, close }: { noteId: string; attId: string; doc: InkDoc; close: () => void }) {
  const note = useStore((s) => s.notes.find((n) => n.id === noteId));
  const a = note?.attachments.find((x) => x.id === attId);
  const d = note?.derived?.[attId];
  const rows = useMemo(() => rowsOf(inkSheets(doc)), [doc]);
  const lines = useMemo(() => known(d), [d]);
  const hand = rows.filter((r) => r.typed === undefined);
  const unread = hand.filter((r) => !lines.has(r.k)).length;
  const [reading, setReading] = useState(isNative && unread > 0 && !d?.later);
  const busy = useRef(Promise.resolve());
  useEffect(() => {
    if (!reading || !a) return;
    void import('./read').then((m) => m.readSaved(noteId, a))
      .catch((e) => toast(e instanceof Error ? e.message : '글씨를 읽지 못했습니다'))
      .finally(() => setReading(false));
    // 열 때 한 번만 읽는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!a) return null;
  const fix = (row: Row, text: string) => {
    if (text === (lines.get(row.k)?.t ?? '') && (lines.has(row.k) || !text)) return;
    // 이어서 고쳐도 차례대로 적는다
    busy.current = busy.current.then(() => correct(noteId, a, rows, row, text)).catch((e) => toast(e instanceof Error ? e.message : '고친 글을 적지 못했습니다'));
  };
  return (
    <Backdrop close={close}>
      <div className="reads" role="dialog" aria-label="읽은 글">
        <div className="reads-head">
          <h2>읽은 글</h2>
          <button type="button" className="icon" data-close onClick={close} aria-label="읽은 글 닫기" title="닫기"><X size={20} /></button>
        </div>
        <p className="dim">잘못 읽은 글자를 고치면 기억해 두었다가 다음부터 비슷한 글씨를 그렇게 읽습니다.</p>
        {d?.later && <p role="status">읽은 글을 받는 중…</p>}
        {!hand.length && <p className="dim">아직 손글씨가 없습니다.</p>}
        {reading ? <p>글씨를 읽는 중…</p> : unread > 0 && !isNative && <p className="dim">글씨는 휴대폰이나 태블릿 앱이 읽습니다. 아직 읽지 않은 줄에 직접 적어도 배웁니다.</p>}
        <ul hidden={!!d?.later}>
          {hand.map((r, i) => {
            const l = lines.get(r.k);
            const others = [...new Set(l?.r ?? [])].filter((t) => t && t !== l?.t).slice(0, 3);
            return (
              <li key={r.k}>
                <Written strokes={r.strokes} />
                <ReadLine key={l?.t ?? ''} text={l?.t ?? ''} label={`${i + 1}번째 줄`} done={(t) => fix(r, t)} />
                {others.length > 0 && <div className="read-more">{others.map((t) => <button type="button" className="btn ghost" key={t} onClick={() => fix(r, t)}>{t}</button>)}</div>}
              </li>
            );
          })}
        </ul>
      </div>
    </Backdrop>
  );
}

function ReadLine({ text, label, done }: { text: string; label: string; done: (t: string) => void }) {
  const [v, setV] = useState(text);
  const last = useRef(v);
  last.current = v;
  const send = useRef(done);
  send.current = done;
  // 창을 바로 닫아도 고친 것이 남게 한다
  useEffect(() => () => { if (last.current.trim() !== text) send.current(last.current.trim()); }, [text]);
  return (
    <input type="text" aria-label={label} value={v} placeholder="아직 읽지 않았습니다" autoComplete="off" spellCheck={false}
      onChange={(e) => setV(e.target.value)} onBlur={() => done(v.trim())}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }} />
  );
}
