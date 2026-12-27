import type { Attachment, Derived, Note } from '../core/model';
import { getState, hasFile, readAttachment, readInk, setDerived } from '../core/store';
import { emptyInk, inkCount, inkOn, lastUsed, newPaper, pageBox, paintInk, type InkDoc } from './ink';
import { sheetKind } from './kind';
import { openSource, type PageSource } from './source';

export async function loadInk(a: Attachment): Promise<InkDoc> {
  const raw = await readInk(a);
  const kind = sheetKind(a);
  return raw ? (JSON.parse(raw) as InkDoc) : kind === 'paper' ? newPaper() : emptyInk();
}

/** 카드에 보일 작은 그림. 필기가 있으면 처음 필기한 쪽을 보여 준다. */
export async function makeThumb(src: PageSource, ink: InkDoc): Promise<string> {
  const inked = Object.keys(ink.pages).map(Number).filter((i) => src.pages[i]).sort((a, b) => a - b)[0];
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
    const first = Object.keys(ink.pages).map(Number).filter((i) => src.pages[i] && ink.pages[i]?.length).sort((x, y) => x - y)[0];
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
      p.pages = kind === 'paper' ? Math.max(1, lastUsed(ink) + 1) : src.pages.length;
      if (kind !== 'image' && kind !== 'paper' && note.derived?.[a.id]?.text === undefined) {
        const t = await src.text();
        p.text = t.text;
        if (t.scan) p.scan = true;
      }
    }
  } catch (e) {
    console.warn(a.name, e, (e as Error).cause);
    // 인터넷이 끊겨 뷰어나 파일을 받지 못했다. 다음에 다시 한다.
    if (e instanceof TypeError) return;
    // 읽지 못한 파일을 동기화할 때마다 다시 시도하지 않는다
    p.thumb = '';
  }
  src?.close();
  await setDerived(note.id, a.id, p);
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
      await afterDerive();
    } while (more);
  })().finally(() => (busy = null));
  return busy;
}

/** 휴대폰에서는 이어서 글자를 인식한다 */
let afterDerive: () => Promise<void> = async () => {};
export const setAfterDerive = (f: typeof afterDerive) => (afterDerive = f);
