import { loadHand, type Sample } from '../core/hand';
import { keepFixed } from '../core/merge';
import { lineText, type Attachment, type Derived, type InkLine, type Note } from '../core/model';
import { hash } from '../core/records';
import { getState, learnHand, setDerived } from '../core/store';
import { loadInk } from './derive';
import { inkLines, place, type InkDoc, type Stroke } from './ink';
import { lessons, teacher, words, type Teacher } from './teach';
import { quietly } from '../core/errors';

/** 필기에서 읽은 글을 줄마다 보고 고친다. 인식은 휴대 기기에서만 하지만 고치고 배우는 것은 PC에서도 한다. */

/** 함께 읽을 획의 묶음. 종이는 쪽이 이어져 있어 경계에 걸친 줄이 나뉘지 않게 한 장으로 본다. */
export function inkSheets(doc: InkDoc): Stroke[][] {
  const pages = Object.keys(doc.pages).map(Number).sort((x, y) => x - y);
  if (!doc.size) return pages.map((i) => doc.pages[i]);
  return [pages.flatMap((i) => (i ? doc.pages[i].map((s) => place(s, 1, 0, i * doc.size![1])) : doc.pages[i]))];
}

const keyOf = (line: readonly Stroke[]) => hash(line.map((s) => s.id).join());
export interface Row {
  k: string;
  strokes: Stroke[];
  /** 이미 글자로 바꾼 것이면 그 글 */
  typed?: string;
}
/** 필기에 있는 모든 줄. 글자로 바꾼 것은 그 쪽의 맨 뒤에 둔다. */
export const rowsOf = (sheets: readonly (readonly Stroke[])[]): Row[] =>
  sheets.flatMap((list) => [
    ...inkLines(list).map((strokes) => ({ k: keyOf(strokes), strokes })),
    ...list.flatMap((s) => (s.x ? [{ k: `=${s.id}`, strokes: [s], typed: s.x.s }] : []))
  ]);

export const known = (d: Derived | undefined) => new Map(d?.inkLines?.map((l) => [l.k, l]));

/** 자판으로 친 적이 있는 낱말들 */
function typedWords() {
  const all = new Set<string>();
  for (const n of getState().notes) if (!n.locked) for (const w of words(`${n.title} ${n.text}`)) all.add(w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''));
  return all;
}
export async function loadTeacher(): Promise<Teacher> {
  const { samples } = (await loadHand()).hand;
  if (!samples.length) return teacher([]);
  const typed = typedWords();
  return teacher(samples, (w) => typed.has(w));
}

const pause = () => new Promise((r) => setTimeout(r));
/**
 * 줄마다 읽는다. 전에 읽은 줄은 인식기에 다시 묻지 않고, 그 사이 배운 것만 새로 적용한다.
 * @param ask 인식기에 묻는다. 없으면(PC) 아직 읽지 않은 줄은 건너뛴다.
 */
export async function readRows(rows: readonly Row[], was: ReadonlyMap<string, InkLine>, T: Teacher, ask?: (line: Stroke[], before: string) => Promise<string[]>): Promise<InkLine[]> {
  const out: InkLine[] = [];
  for (const { k, strokes, typed } of rows) {
    if (typed !== undefined) {
      out.push({ k, t: typed });
      continue;
    }
    const old = was.get(k);
    if (old?.fixed) {
      out.push(old);
      continue;
    }
    const r = old?.r ?? (await ask?.(strokes, (out[out.length - 1]?.t ?? '').slice(-20)));
    if (!r) continue;
    out.push({ k, t: T.fix(strokes, r), r });
    await pause();
  }
  return out;
}

/** 읽은 줄을 적는다. 읽는 사이 사용자가 고친 줄은 지킨다. */
export async function writeLines(noteId: string, a: Attachment, lines: InkLine[], whole: boolean) {
  await setDerived(noteId, a.id, (d) => {
    const kept = keepFixed(lines, d?.inkLines);
    return { inkLines: kept, inkText: lineText(kept), ...(whole ? { inkOf: a.ink } : {}) };
  });
}

const same = (a: readonly InkLine[], b: readonly InkLine[] | undefined) => JSON.stringify(a) === JSON.stringify(b ?? []);
/** 읽어 둔 글에 새로 배운 것을 적용한다 */
async function again(n: Note, a: Attachment, T: Teacher) {
  const d = n.derived?.[a.id];
  if (!d?.inkLines) return;
  const doc = await loadInk(a);
  const rows = rowsOf(inkSheets(doc));
  const lines = await readRows(rows, known(d), T);
  // 아직 읽지 않은 필기가 있으면 휴대 기기가 읽으면서 적용한다
  if (d.inkOf === a.ink && lines.length === rows.length && !same(lines, d.inkLines)) await writeLines(n.id, a, lines, true);
}

/** 배운 것과 같은 말로 읽힌 다른 필기도 고친다 */
async function spread(samples: readonly Sample[], T: Teacher) {
  const reads = [...new Set(samples.map((s) => s.read).filter((r) => r.length > 1))];
  if (!reads.length) return;
  for (const n of getState().notes) {
    if (n.locked || n.trashed) continue;
    for (const a of n.attachments) {
      const lines = n.derived?.[a.id]?.inkLines;
      if (a.ink && lines?.some((l) => !l.fixed && reads.some((r) => l.r?.[0].includes(r)))) await again(n, a, T).catch(quietly('필기 다시 읽기'));
    }
  }
}

/** 한 줄을 고쳐 적고 배운다. 잠겨진 메모의 필기는 남기지 않는다. */
export async function correct(noteId: string, a: Attachment, rows: readonly Row[], row: Row, text: string) {
  const n = getState().notes.find((x) => x.id === noteId);
  if (!n || n.locked) return;
  const d = n.derived?.[a.id];
  const now = known(d);
  const old = now.get(row.k);
  now.set(row.k, { k: row.k, t: text, ...(old?.r ? { r: old.r } : {}), fixed: true });
  const samples = text ? lessons(row.strokes, old?.r?.[0] ?? '', text) : [];
  const save = async (list: InkLine[]) => {
    const have = new Set(list.map((l) => l.k));
    // 다 읽지 않은 필기면 휴대 기기가 나머지를 읽을 때까지 전에 읽은 글로도 찾을 수 있게 둔다
    const whole = rows.every((r) => have.has(r.k));
    const text = lineText(whole || d?.inkLines || !d?.inkText ? list : [{ k: '', t: d.inkText }, ...list]);
    await setDerived(noteId, a.id, { inkLines: list, inkText: text, ...(whole ? { inkOf: a.ink } : {}) });
  };
  await save(rows.flatMap((r) => now.get(r.k) ?? (r.typed !== undefined ? [{ k: r.k, t: r.typed }] : [])));
  if (!samples.length) return;
  await learnHand(samples);
  const T = await loadTeacher();
  await save(await readRows(rows, now, T));
  void spread(samples, T);
}

/** 올가미로 골라 읽은 글을 고쳤으면 배운다 */
export async function learnFrom(rows: readonly { strokes: Stroke[]; r: string[]; t: string }[], text: string) {
  const lines = text.split('\n');
  // 줄을 합치거나 나눴으면 어느 글씨를 고친 것인지 알 수 없다. 이미 글자로 바꾼 것(r이 빈 것)은 글씨가 아니다.
  if (lines.length !== rows.length) return;
  const samples = rows.flatMap((q, i) => (q.r.length && lines[i].trim() && lines[i].trim() !== q.t ? lessons(q.strokes, q.r[0] ?? '', lines[i].trim()) : []));
  if (!samples.length) return;
  await learnHand(samples);
  void spread(samples, await loadTeacher());
}
