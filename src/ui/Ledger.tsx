import { ChevronLeft, ChevronRight, Download, Plus } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { categories, CATEGORIES, guessCategory, INCOMES, ledgerCsv, LEDGER_KIND, money, monthLedger, signed, totals, type LedgerNote } from '../core/diary';
import { dayKey, dayOf } from '../core/dates';
import type { Ledger, Note } from '../core/model';
import { putLedger, setTrashed, toast, useStore } from '../core/store';
import { DateField } from './DateField';
import { saveBlob } from './files';
import { Popover } from './Popover';

const ETC = '직접 입력…';
const plain = (n: Note) => (n.content?.content ?? []).every((b) => b.type === 'paragraph' && (b.content ?? []).every((t) => t.type === 'text' && !t.marks?.length));

/** 가계부 한 줄을 적거나 고치는 창 */
export function LedgerForm({ note, close, open, inNote }: { note?: Note; close: () => void; /** 노트로 연다 */ open?: (id: string) => void; /** 이미 노트 안에서 연 것 */ inNote?: boolean }) {
  const notes = useStore((s) => s.notes);
  const was = note?.ledger;
  const now = new Date();
  const category = useMemo(() => categories(notes), [notes]);
  const [l, setL] = useState<Ledger>(was ?? { date: dayKey(now), time: now.toTimeString().slice(0, 5), kind: 'out', amount: 0, shop: '' });
  const [amount, setAmount] = useState(was ? was.amount.toLocaleString('ko-KR', { maximumFractionDigits: 2 }) : '');
  const [own, setOwn] = useState(false);
  // 노트에서 글이나 사진을 넣은 것은 노트에서 고친다
  const simple = !inNote && (!note || plain(note));
  const [memo, setMemo] = useState(note?.text ?? '');
  const put = (p: Partial<Ledger>) => setL((x) => ({ ...x, ...p }));
  const value = Number(amount.replace(/[^\d.]/g, ''));
  const shown = l.category ?? (l.shop ? category(l) : l.kind === 'in' ? guessCategory(l) : '');
  const used = [...new Set(notes.flatMap((n) => (n.ledger?.category && (n.ledger.kind === 'in') === (l.kind === 'in') ? [n.ledger.category] : [])))];
  const list = [...new Set([...(l.kind === 'in' ? INCOMES : CATEGORIES), ...used, ...(shown ? [shown] : [])])];
  const methods = [...new Set(notes.flatMap((n) => (n.ledger?.method ? [n.ledger.method] : [])))].slice(0, 30);
  const save = async () => {
    close();
    await putLedger(note?.id ?? null, { ...l, amount: value, shop: l.shop.trim(), method: l.method?.trim() || undefined }, simple ? memo.trim() : undefined);
  };
  return (
    <form className="ledger-form" onSubmit={(e) => { e.preventDefault(); if (value) void save(); }}>
      <div className="seg" role="group" aria-label="구분">
        {(Object.keys(LEDGER_KIND) as Ledger['kind'][]).map((k) => <button type="button" key={k} className={l.kind === k ? 'on' : ''} aria-pressed={l.kind === k} onClick={() => put({ kind: k, ...((k === 'in') !== (l.kind === 'in') ? { category: undefined } : {}) })}>{LEDGER_KIND[k]}</button>)}
      </div>
      <label><span>금액</span><input autoFocus={!note} inputMode="decimal" value={amount} placeholder="0" aria-label="금액" onChange={(e) => setAmount(e.target.value)}
        onBlur={() => value && setAmount(value.toLocaleString('ko-KR', { maximumFractionDigits: 2 }))} /><b>{l.cur ?? '원'}</b></label>
      <label><span>내용</span><input value={l.shop} placeholder={l.kind === 'in' ? '보낸 사람이나 까닭' : '가게나 쓴 곳'} aria-label="내용" onChange={(e) => put({ shop: e.target.value })} /></label>
      <label><span>분류</span>
        {own ? <input autoFocus value={l.category ?? ''} aria-label="분류 직접 입력" placeholder="새 분류" onChange={(e) => put({ category: e.target.value.trim() || undefined })} /> : (
          <select value={shown} aria-label="분류" onChange={(e) => { if (e.target.value === ETC) { setOwn(true); put({ category: undefined }); } else put({ category: e.target.value || undefined }); }}>
            {!shown && <option value="">내용을 적으면 짐작합니다</option>}
            {list.map((c) => <option key={c}>{c}</option>)}
            <option>{ETC}</option>
          </select>
        )}
      </label>
      <label><span>수단</span><input value={l.method ?? ''} list="ledger-methods" placeholder="카드, 통장, 현금" aria-label="수단" onChange={(e) => put({ method: e.target.value })} /></label>
      <datalist id="ledger-methods">{methods.map((m) => <option key={m} value={m} />)}</datalist>
      <div className="field-row">
        <DateField value={l.date} onChange={(date) => put({ date })} label="날짜" />
        <input type="time" value={l.time ?? ''} onChange={(e) => put({ time: e.target.value || undefined })} aria-label="시각" />
      </div>
      {simple && <textarea value={memo} rows={2} placeholder="메모" aria-label="메모" onChange={(e) => setMemo(e.target.value)} />}
      <div className="field-row end">
        {note && !inNote && <button type="button" className="btn ghost danger" onClick={() => { close(); void setTrashed([note.id], true); }}>지우기</button>}
        {note && open && <button type="button" className="btn ghost" onClick={() => { close(); open(note.id); }}>노트로 열기</button>}
        <button type="submit" className="btn" disabled={!value}>저장</button>
      </div>
    </form>
  );
}

const monthName = (m: string) => `${m.slice(0, 4)}년 ${Number(m.slice(5))}월`;
const shift = (m: string, n: number) => dayKey(new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + n, 1)).slice(0, 7);

export function LedgerView({ openNote, heading }: { openNote: (id: string) => void; heading: ReactNode }) {
  const notes = useStore((s) => s.notes);
  const [month, setMonth] = useState(() => dayKey(new Date()).slice(0, 7));
  const [only, setOnly] = useState<string | null>(null);
  const [form, setForm] = useState<{ at: HTMLElement; note?: Note } | null>(null);
  const category = useMemo(() => categories(notes), [notes]);
  const list = useMemo(() => monthLedger(notes, month), [notes, month]);
  const sum = useMemo(() => totals(list, category), [list, category]);
  const before = useMemo(() => totals(monthLedger(notes, shift(month, -1)), category).out, [notes, month, category]);
  const shown = only ? list.filter((n) => category(n.ledger) === only) : list;
  const days = new Map<string, LedgerNote[]>();
  for (const n of shown) days.set(n.ledger.date, [...(days.get(n.ledger.date) ?? []), n]);
  const top = Math.max(1, ...sum.by.map(([, n]) => n));
  const move = (n: number) => { setMonth(shift(month, n)); setOnly(null); };
  const csv = () => void saveBlob(new Blob([ledgerCsv(list, category)], { type: 'text/csv;charset=utf-8' }), `가계부 ${month}.csv`).catch((e: Error) => toast(e.message));
  return (
    <main className="main ledger">
      <div className="ledger-main">
        <div className="head">
          <h1>{heading}</h1>
          <button type="button" className="icon" onClick={() => move(-1)} aria-label="이전 달" title="이전 달" data-t="&lt;"><ChevronLeft size={20} /></button>
          <b className="ledger-month">{monthName(month)}</b>
          <button type="button" className="icon" onClick={() => move(1)} aria-label="다음 달" title="다음 달" data-t="&gt;"><ChevronRight size={20} /></button>
          <span className="grow" />
          {list.length > 0 && <button type="button" className="icon" onClick={csv} aria-label="엑셀용 CSV로 저장" title="엑셀용 CSV로 저장" data-t="/CSV"><Download size={19} /></button>}
          <button type="button" className="btn" data-t="/내역 추가" aria-label="내역 추가" onClick={(e) => setForm({ at: e.currentTarget })}><Plus size={18} /><span className="wide">내역 추가</span></button>
        </div>
        <div className="ledger-list">
          {only && <div className="filter-row"><button type="button" className="chip word" onClick={() => setOnly(null)}>{only}만 보는 중 · 모두 보기</button></div>}
          {[...days].map(([d, rows]) => (
            <section key={d} aria-label={d}>
              <h2><span>{dayOf(d).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' })}</span><span className="dim">{money(totals(rows, category).out)}</span></h2>
              {rows.map((n) => (
                <button type="button" key={n.id} data-id={n.id} className={`ledger-row ${n.ledger.kind}`} onClick={(e) => setForm({ at: e.currentTarget, note: n })}>
                  <time>{n.ledger.time ?? ''}</time>
                  <span className="grow"><b>{n.ledger.shop || LEDGER_KIND[n.ledger.kind]}</b><span className="dim">{[n.ledger.kind === 'cancel' && '취소', category(n.ledger), n.ledger.method].filter(Boolean).join(' · ')}</span></span>
                  <strong>{signed(n.ledger)}</strong>
                </button>
              ))}
            </section>
          ))}
          {!list.length && <p className="empty">{monthName(month)}에 적은 내역이 없습니다. 휴대폰 앱의 Setting에서 다른 앱 알림 받기를 켜면 카드 결제와 이체가 저절로 적힙니다</p>}
        </div>
      </div>
      <section className="ledger-side" aria-label="이달 합계">
        <dl className="ledger-sum">
          <div><dt>지출</dt><dd>{money(sum.out)}</dd>{before > 0 && <dd className="dim">지난달 {money(before)}</dd>}</div>
          <div><dt>수입</dt><dd>{money(sum.in)}</dd></div>
        </dl>
        {sum.foreign.length > 0 && <p className="dim">외화 {sum.foreign.map(([c, n]) => money(n, c)).join(', ')} (합계에 넣지 않음)</p>}
        {sum.by.length > 0 && (
          <div className="ledger-by" role="group" aria-label="분류별 지출">
            {sum.by.map(([c, n]) => (
              <button type="button" key={c} className={only === c ? 'on' : ''} aria-pressed={only === c} onClick={() => setOnly(only === c ? null : c)} title={`${c} ${money(n)}${sum.out > 0 ? `, 지출의 ${Math.round((n / sum.out) * 100)}%` : ''}`}>
                <span>{c}</span><span className="num">{money(n)}</span>
                <i><i style={{ width: `${Math.max(0, (n / top) * 100)}%` }} /></i>
              </button>
            ))}
          </div>
        )}
      </section>
      {form && <Popover anchor={form.at} label={form.note ? '가계부 내역 고치기' : '가계부 내역 추가'} onClose={() => setForm(null)}><LedgerForm key={form.note?.id ?? 'new'} note={form.note} close={() => setForm(null)} open={openNote} /></Popover>}
    </main>
  );
}
