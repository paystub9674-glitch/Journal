import { registerPlugin } from '@capacitor/core';
import { TEXT_LIMIT, type Attachment, type Derived, type Note } from '../core/model';
import { isNative } from '../core/native';
import { getState, hasFile, readAttachment, setDerived } from '../core/store';
import { deriveAll, loadInk, setAfterDerive } from './derive';
import type { Stroke } from './ink';
import { sheetKind } from './kind';
import { inkSheets, known, loadTeacher, readRows, rowsOf, writeLines } from './learn';
import { openSource } from './source';
import { quietly } from '../core/errors';
import { line } from '../core/line';

/** 글자 인식은 안드로이드 앱에서만 한다. 읽은 글자는 메모와 함께 동기화되어 PC에서도 찾을 수 있다. */
interface ReaderPlugin {
  status(): Promise<ReaderStatus>;
  prepare(): Promise<void>;
  ink(o: { strokes: number[][]; w: number; h: number; before: string }): Promise<{ text: string; more?: string[] }>;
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

/** 줄을 나누어 적지 않던 6.1까지의 글은 한 번 다시 읽는다 */
const inkWaits = (a: Attachment, d?: Derived) => !!a.ink && !d?.later && (d?.inkOf !== a.ink || !d.inkLines);
const textWaits = (a: Attachment, d?: Derived) => !d?.later && (sheetKind(a) === 'image' ? d?.text === undefined : !!d?.scan);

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

async function ask(line: Stroke[], before: string): Promise<string[]> {
  const { text, more } = await Reader.ink({ ...lineInput(line), before });
  return [...new Set([text, ...(more ?? [])].map((t) => t.trim()))].slice(0, 5);
}

/** 필기를 읽어 적는다. 전에 읽은 줄은 다시 읽지 않는다. */
async function readInk(noteId: string, a: Attachment) {
  const rows = rowsOf(inkSheets(await loadInk(a)));
  const was = known(getState().notes.find((n) => n.id === noteId)?.derived?.[a.id]);
  await writeLines(noteId, a, await readRows(rows, was, await loadTeacher(), ask), true);
}

async function ready() {
  const st = await Reader.status();
  if (st.ink) return;
  if (st.metered) throw new Error('손글씨 인식 자료가 없습니다. 와이파이에서 다시 하거나 설정에서 받아 주세요');
  await Reader.prepare();
}
/** 올가미로 고른 필기를 지금 읽는다. 인식 자료가 없으면 먼저 받는다. */
export async function readNow(list: readonly Stroke[]) {
  await ready();
  const rows = rowsOf([list]);
  const lines = await readRows(rows, new Map(), await loadTeacher(), ask);
  return lines.map((l, i) => ({ strokes: rows[i].strokes, r: l.r ?? [], t: l.t })).filter((l) => l.t);
}
/** 저장한 필기를 지금 읽는다 */
export async function readSaved(noteId: string, a: Attachment) {
  await ready();
  await readInk(noteId, a);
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

/** 배터리를 아끼려고 화면을 보고 있거나 충전 중일 때만 읽는다. 절전 모드에서는 쉰다 */
const mayRead = () => !line().saver && (line().plugged || document.visibilityState === 'visible');

/** '지금 받기'를 눌렀다. 이 기기에 없는 필기도 받아 읽는다 */
let eager = false;
/** 아직 읽지 않은 필기와 사진, 스캔본을 하나씩 읽는다. 이 기기에 있는 것만 읽고, 받는 것은 store/keep.ts에 맡긴다 */
export async function readAll(): Promise<void> {
  if (!mayRead()) return;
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
      if (!mayRead()) return;
      if (st.ink && inkWaits(a, d) && (eager || (await hasFile(a.ink!)))) await attempt(a, () => readInk(id, a));
      if (textWaits(a, d) && (await hasFile(a.id)))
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
    quietly('글자 읽기')(e);
    if (giveUp && (await hasFile(a.id))) await giveUp();
  }
}

if (isNative) setAfterDerive(() => readAll().catch(quietly('글자 읽기')));

/** 데이터 연결에서도 지금 바로 받아 읽는다 */
export async function prepareNow() {
  await Reader.prepare();
  eager = true;
  try {
    await deriveAll();
  } finally {
    eager = false;
  }
}
