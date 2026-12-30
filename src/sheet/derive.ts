import type { Attachment, Derived, Note } from '../core/model';
import { getState, hasFile, readAttachment, readInk, setDerived } from '../core/store';
import { emptyInk, inkBounds, inkCount, inkOn, lastUsed, newPaper, pageBox, paintInk, wholeOf, type Box, type InkDoc } from './ink';
import { sheetKind } from './kind';
import { frameOf, modeOf, PAPER, type Look, type Tone } from './look';
import { firstOn, paintPlan, planOn } from './over';
import { smallOf } from './small';
import { openSource, type PageSource } from './source';
import { paintUnder } from './under';
import { quietly } from '../core/errors';
import { have } from '../core/store/have';
import { kindOf } from '../core/keep';
import { calm } from '../core/line';
import { isOffline } from '../core/net';
import { parseInk } from '../core/shape';

export async function loadInk(a: Attachment): Promise<InkDoc> {
  const raw = await readInk(a);
  const kind = sheetKind(a);
  return raw ? parseInk(raw) : kind === 'paper' ? newPaper() : emptyInk();
}

/**
 * 제도로 그린 것 전체를 한 장에 담는다. 글자는 그림의 크기에 맞춘다.
 * @param wide 그림의 폭과 높이(px)는 이 안에 든다
 * @param css 보일 때의 1px을 그림의 몇 점으로 그리는지
 */
function planPicture(ink: InkDoc, [wide, high]: [number, number], css: number, tone: Tone): HTMLCanvasElement {
  const look = (b: Box): Look => ({ px: css / Math.min(wide / (b[2] - b[0]), high / (b[3] - b[1])), tone });
  const first = inkBounds(ink) ?? frameOf(ink);
  // 치수선은 벽에서 화면의 크기만큼 떨어져 있으므로, 어림한 배율로 다시 잰다
  const l = look(first);
  const b = inkBounds(ink, l) ?? first;
  const pad = 14 * l.px;
  const [x0, y0, w, h] = [b[0] - pad, b[1] - pad, b[2] - b[0] + pad * 2, b[3] - b[1] + pad * 2];
  const k = Math.min(wide / w, high / h);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d')!;
  g.fillStyle = PAPER[tone];
  g.fillRect(0, 0, c.width, c.height);
  g.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
  if (ink.under && !ink.under.off) paintUnder(g, ink.under, css / k, tone);
  paintInk(g, wholeOf(ink), undefined, { look: { px: css / k, tone } });
  return c;
}
const planned = (src: PageSource, ink: InkDoc) => src.kind === 'paper' && modeOf(ink) === 'plan';

/** 카드에 보일 작은 그림. 필기가 있으면 처음 필기한 쪽을, 제도면 그린 것 전체를 보여 준다. */
export async function makeThumb(src: PageSource, ink: InkDoc): Promise<string> {
  if (planned(src, ink)) return planPicture(ink, [640, 640], 1.6, 'dark').toDataURL('image/webp', 0.8);
  const inked = firstOn(ink, (i) => !!src.pages[i]);
  const plan = planOn(ink, inked ?? 0);
  const i = inked ?? 0;
  const { w, h } = src.pages[i];
  const b = inked === undefined && src.home ? src.home : pageBox(ink, i, w, h);
  const [bw, bh] = [b[2] - b[0], b[3] - b[1]];
  const wide = src.kind === 'image' ? 900 : 520;
  const k = Math.min(wide / bw, (wide * 1.42) / bh);
  const draw = async (f: number) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bw * k * f));
    c.height = Math.max(1, Math.round(bh * k * f));
    await src.render(i, c, { k: k * f, x: b[0], y: b[1] }, 1, new AbortController().signal);
    const g = c.getContext('2d')!;
    g.setTransform(k * f, 0, 0, k * f, -b[0] * k * f, -b[1] * k * f);
    paintInk(g, inkOn(ink, i));
    if (plan) paintPlan(g, plan, w, 1 / k);
    return c;
  };
  // 두 배로 그려 줄이면 가는 선이 끊기지 않는다
  const big = await draw(2);
  const out = document.createElement('canvas');
  out.width = Math.round(big.width / 2);
  out.height = Math.round(big.height / 2);
  const g = out.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(big, 0, 0, out.width, out.height);
  return out.toDataURL('image/webp', 0.72);
}

/** 종이에 담을 큰 그림. 필기장은 쓴 데까지 모두, 도면과 PDF는 미리보기에 보이는 한 쪽만 만든다. */
export async function bigPages(a: Attachment): Promise<Blob[]> {
  const kind = sheetKind(a)!;
  const ink = await loadInk(a);
  const src = await openSource(kind, kind === 'paper' ? null : await readAttachment(a), ink);
  try {
    if (planned(src, ink)) {
      const c = planPicture(ink, [2400, 2400], 3, 'black');
      const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
      c.width = c.height = 0;
      return b ? [b] : [];
    }
    const first = firstOn(ink, (i) => !!src.pages[i]);
    const list = kind === 'paper' ? Array.from({ length: Math.max(0, lastUsed(ink)) + 1 }, (_, i) => i) : [first ?? 0];
    const out: Blob[] = [];
    for (const i of list) {
      const { w, h } = src.pages[i];
      const [x0, y0, x1, y1] = first === undefined && src.home ? src.home : pageBox(ink, i, w, h);
      const k = Math.min(kind === 'image' ? 1 : Infinity, 1700 / Math.max(1, x1 - x0), 2400 / Math.max(1, y1 - y0));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round((x1 - x0) * k));
      c.height = Math.max(1, Math.round((y1 - y0) * k));
      await src.render(i, c, { k, x: x0, y: y0 }, 2, new AbortController().signal);
      const g = c.getContext('2d')!;
      g.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
      paintInk(g, inkOn(ink, i));
      const plan = planOn(ink, i);
      if (plan) paintPlan(g, plan, w, 2.5 / k);
      const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, kind === 'image' ? 'image/jpeg' : 'image/png', 0.92));
      if (b) out.push(b);
      c.width = c.height = 0;
    }
    return out;
  } finally {
    src.close();
  }
}

/** 이전 버전에 딸린 첨부의 미리보기. 메모에 적어 두지 않고 볼 때마다 만든다. */
export async function thumbFor(a: Attachment): Promise<string> {
  const kind = sheetKind(a);
  if (!kind) return '';
  const ink = await loadInk(a);
  const src = await openSource(kind, kind === 'paper' ? null : await readAttachment(a), ink);
  try {
    return await makeThumb(src, ink);
  } finally {
    src.close();
  }
}

const needsThumb = (a: Attachment, d: Derived | undefined) => {
  const kind = sheetKind(a);
  // 다른 기기가 만든 것을 아직 받지 않았을 뿐이다
  if (!kind || d?.later) return false;
  if ((d?.thumbOf ?? '') !== (a.ink ?? '')) return true;
  return kind !== 'image' && d?.thumb === undefined;
};

async function derive(note: Note, a: Attachment) {
  const kind = sheetKind(a)!;
  const p: Partial<Derived> = { thumbOf: a.ink ?? '' };
  let src: PageSource | null = null;
  try {
    const ink = await loadInk(a);
    if (kind === 'image' && !inkCount(ink)) p.thumb = '';
    else {
      src = await openSource(kind, kind === 'paper' ? null : await readAttachment(a), ink);
      p.thumb = await makeThumb(src, ink);
      p.pages = planned(src, ink) ? 1 : kind === 'paper' ? Math.max(1, lastUsed(ink) + 1) : src.pages.length;
      if (kind !== 'image' && kind !== 'paper' && note.derived?.[a.id]?.text === undefined) {
        const t = await src.text();
        p.text = t.text;
        if (t.scan) p.scan = true;
      }
    }
  } catch (e) {
    quietly('첨부의 미리보기 만들기')(e);
    // 인터넷이 끊겨 뷰어나 파일을 받지 못했다. 다음에 다시 한다.
    if (isOffline(e)) return;
    // 읽지 못한 파일을 동기화할 때마다 다시 시도하지 않는다
    p.thumb = '';
  }
  src?.close();
  await setDerived(note.id, a.id, p);
}

/** 필기가 없는 사진에는 작은 그림을 만든다. 필기가 있으면 함께 그린 thumb이 그 일을 한다 */
const needsSmall = (a: Attachment, d: Derived | undefined) => kindOf(a) === 'image' && !a.ink && !d?.later && d?.small === undefined;
/** 있던 사진은 1분에 이만큼씩만 만든다. 메모가 다시 올라가므로 한꺼번에 몰리지 않게 한다 */
const SOME = 20;
const LATELY = 86_400_000;
let left = SOME;
let refill = false;
async function shrinkPhotos() {
  const list = getState().notes.filter((n) => !n.locked && !n.trashed && n.attachments.some((a) => needsSmall(a, n.derived?.[a.id]))).sort((a, b) => b.editedAt - a.editedAt);
  for (const { id, editedAt } of list) {
    const late = Date.now() - editedAt > LATELY;
    if (late && (left <= 0 || calm() || getState().safe.room)) return;
    for (const a of getState().notes.find((n) => n.id === id)?.attachments ?? []) {
      const d = getState().notes.find((n) => n.id === id)?.derived?.[a.id];
      if (!needsSmall(a, d) || !have.has(a.id)) continue;
      await setDerived(id, a.id, { thumbOf: d?.thumbOf ?? '', ...(await smallOf(await readAttachment(a))) });
      if (!late) continue;
      left--;
      if (!refill) {
        refill = true;
        setTimeout(() => { refill = false; left = SOME; void deriveAll(); }, 60_000);
      }
    }
  }
}

let busy: Promise<void> | null = null;
let more = false;

/** 미리보기나 글자가 없는 첨부를 하나씩 처리한다. 이 기기에 파일이 있는 것만 한다. */
export function deriveAll(): Promise<void> {
  if (busy) {
    more = true;
    return busy;
  }
  busy = (async () => {
    do {
      more = false;
      for (const { id } of getState().notes.filter((x) => !x.locked && x.attachments.some((a) => needsThumb(a, x.derived?.[a.id])))) {
        // 앞의 것을 만드는 사이 바뀌었을 수 있다
        const n = getState().notes.find((x) => x.id === id);
        if (!n || n.locked) continue;
        for (const a of n.attachments) {
          if (!needsThumb(a, n.derived?.[a.id])) continue;
          const parts = [...(sheetKind(a) === 'paper' ? [] : [a.id]), ...(a.ink ? [a.ink] : [])];
          if (!(await Promise.all(parts.map(hasFile))).every(Boolean)) continue;
          await derive(n, a);
        }
      }
      await shrinkPhotos();
      await afterDerive();
    } while (more);
  })().finally(() => (busy = null));
  return busy;
}

/** 휴대폰에서는 이어서 글자를 인식한다 */
let afterDerive: () => Promise<void> = async () => {};
export const setAfterDerive = (f: typeof afterDerive) => (afterDerive = f);
