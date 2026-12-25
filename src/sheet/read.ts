import { registerPlugin } from '@capacitor/core';
import type { Attachment, Derived, Note } from '../core/model';
import { isNative } from '../core/native';
import { getState, hasFile, readAttachment, setDerived } from '../core/store';
import { deriveAll, loadInk, setAfterDerive } from './derive';
import { inkLines, place, type InkDoc, type Stroke } from './ink';
import { sheetKind } from './kind';
import { openSource, TEXT_LIMIT } from './source';

/** 글자 인식은 안드로이드 앱에서만 한다. 읽은 글자는 메모와 함께 동기화되어 PC에서도 찾을 수 있다. */
interface ReaderPlugin {
  status(): Promise<ReaderStatus>;
  prepare(): Promise<void>;
  ink(o: { strokes: number[][]; w: number; h: number; before: string }): Promise<{ text: string }>;
  image(o: { data: string }): Promise<{ text: string }>;
}
export interface ReaderStatus {
  /** 손글씨 인식 자료를 받아 두었는지 */
  ink: boolean;
  /** 데이터 요금이 드는 연결인지 */
  metered: boolean;
}
export const Reader = registerPlugin<ReaderPlugin>('Reader');

/** 스캔본에서 글자를 읽을 쪽 수의 한도 */
const PAGES = 100;

const inkWaits = (a: Attachment, d?: Derived) => !!a.ink && d?.inkOf !== a.ink;
const textWaits = (a: Attachment, d?: Derived) => (sheetKind(a) === 'image' ? d?.text === undefined : !!d?.scan);

export function waiting(notes: readonly Note[]): { ink: number; text: number } {
  const n = { ink: 0, text: 0 };
  for (const x of notes)
    if (!x.locked && !x.trashed)
      for (const a of x.attachments) {
        if (inkWaits(a, x.derived?.[a.id])) n.ink++;
        if (textWaits(a, x.derived?.[a.id])) n.text++;
      }
  return n;
}

/** 획을 왼쪽 위가 0이 되게 옮기고 점마다 시각을 붙인다 */
export function lineInput(line: readonly Stroke[]) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { p } of line)
    for (let i = 0; i < p.length; i += 3) {
      x0 = Math.min(x0, p[i]);
      y0 = Math.min(y0, p[i + 1]);
      x1 = Math.max(x1, p[i]);
      y1 = Math.max(y1, p[i + 1]);
    }
  let t = 0;
  const strokes = line.map((s, i) => {
    // 나중에 덧쓴 획이 있어도 획 사이가 1초를 넘지 않게 한다
    if (i) t += Math.min(1000, Math.max(50, s.at - line[i - 1].at - line[i - 1].ms));
    const n = s.p.length / 3;
    const out: number[] = [];
    for (let k = 0; k < n; k++) out.push(s.p[k * 3] - x0, s.p[k * 3 + 1] - y0, Math.round(t + (n > 1 ? (s.ms * k) / (n - 1) : 0)));
    t += s.ms;
    return out;
  });
  return { strokes, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/** 줄마다 읽어 이어 붙인다. 이미 글자로 바꾼 것은 그대로 넣는다. */
async function readStrokes(list: readonly Stroke[]): Promise<string> {
  const out: string[] = [];
  for (const line of inkLines(list)) {
    const { text } = await Reader.ink({ ...lineInput(line), before: (out[out.length - 1] ?? '').slice(-20) });
    if (text.trim()) out.push(text.trim());
  }
  return [...out, ...list.flatMap((s) => (s.x ? [s.x.s] : []))].join('\n');
}

/** 함께 읽을 획의 묶음. 종이는 쪽이 이어져 있어 경계에 걸친 줄이 나뉘지 않게 한 장으로 본다. */
export function inkSheets(doc: InkDoc): Stroke[][] {
  const pages = Object.keys(doc.pages).map(Number).sort((x, y) => x - y);
  if (!doc.size) return pages.map((i) => doc.pages[i]);
  return [pages.flatMap((i) => (i ? doc.pages[i].map((s) => place(s, 1, 0, i * doc.size![1])) : doc.pages[i]))];
}

async function readInk(a: Attachment): Promise<string> {
  const pages: string[] = [];
  for (const list of inkSheets(await loadInk(a))) {
    const text = await readStrokes(list);
    if (text) pages.push(text);
  }
  return pages.join('\n').slice(0, TEXT_LIMIT);
}

/** 올가미로 고른 필기를 지금 읽는다. 인식 자료가 없으면 먼저 받는다. */
export async function readNow(list: readonly Stroke[]): Promise<string> {
  const st = await Reader.status();
  if (!st.ink) {
    if (st.metered) throw new Error('손글씨 인식 자료가 없습니다. 와이파이에서 다시 하거나 설정에서 받아 주세요');
    await Reader.prepare();
  }
  return readStrokes(list);
}

async function readPages(a: Attachment): Promise<string> {
  const src = await openSource(sheetKind(a)!, await readAttachment(a), { v: 1, pages: {} });
  try {
    const out: string[] = [];
    const c = document.createElement('canvas');
    for (const [i, { w, h }] of src.pages.slice(0, PAGES).entries()) {
      const k = 2200 / Math.max(w, h);
      c.width = Math.max(32, Math.round(w * k));
      c.height = Math.max(32, Math.round(h * k));
      await src.render(i, c, { k, x: 0, y: 0 }, 1, new AbortController().signal);
      const { text } = await Reader.image({ data: c.toDataURL('image/jpeg', 0.85).split(',')[1] });
      if (text.trim()) out.push(text.trim());
    }
    return out.join('\n').slice(0, TEXT_LIMIT);
  } finally {
    src.close();
  }
}

/** 아직 읽지 않은 필기와 사진, 스캔본을 하나씩 읽는다 */
export async function readAll(): Promise<void> {
  if (!waiting(getState().notes).ink && !waiting(getState().notes).text) return;
  const st = await Reader.status();
  if (!st.ink && !st.metered && waiting(getState().notes).ink) {
    await Reader.prepare();
    st.ink = true;
  }
  for (const { id } of getState().notes) {
    const now = () => getState().notes.find((x) => x.id === id);
    for (const a of now()?.attachments ?? []) {
      const n = now();
      if (!n || n.locked || n.trashed) break;
      const d = n.derived?.[a.id];
      if (st.ink && inkWaits(a, d)) await attempt(a, async () => setDerived(id, a.id, { inkText: await readInk(a), inkOf: a.ink }));
      // 이 기기에 없는 큰 파일은 요금이 들지 않는 연결에서만 받는다
      if (textWaits(a, d) && (!st.metered || (await hasFile(a.id))))
        await attempt(
          a,
          async () => setDerived(id, a.id, { text: [d?.text, await readPages(a)].filter(Boolean).join('\n'), scan: false }),
          () => setDerived(id, a.id, { text: d?.text ?? '', scan: false })
        );
    }
  }
}

/** 인터넷이 끊겨 못 읽은 것은 다음에 다시 하고, 읽을 수 없는 파일은 다시 시도하지 않는다 */
async function attempt(a: Attachment, run: () => Promise<void>, giveUp?: () => Promise<void>) {
  try {
    await run();
  } catch (e) {
    console.warn(a.name, e);
    if (giveUp && (await hasFile(a.id))) await giveUp();
  }
}

if (isNative) setAfterDerive(() => readAll().catch((e) => console.warn(e)));

/** 데이터 연결에서도 지금 바로 받아 읽는다 */
export async function prepareNow() {
  await Reader.prepare();
  await deriveAll();
}
