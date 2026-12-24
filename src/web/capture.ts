import type { Note, WebPage } from '../core/model';
import { getState, savePage, setWeb } from '../core/store';
import { isUrlOnly, urlsOf } from '../core/urls';
import { canGrab, get, snap, type Got } from './grab';
import { biggestImage, pageText, parseMhtml, type Archive } from './mhtml';

/** 아직 쓰고 있는 메모의 주소는 다 적을 때까지 기다린다 */
const TYPING = 5000;
const RETRY = 30 * 60_000;
const TRIES = 3;

export interface Job {
  id: string;
  url: string;
  /** 통째로 저장할지 */
  full: boolean;
}

/**
 * 가져올 주소를 고른다. 본문이 주소뿐인 메모는 페이지를 통째로 저장하고, 나머지는 제목과 그림만 가져온다.
 * @param from 이보다 전에 쓴 메모는 열어 봤거나 직접 시킨 것만 한다
 */
export function pickJobs(notes: Note[], now: number, from: number, opened: Set<string>): { jobs: Job[]; wait: boolean } {
  const jobs: Job[] = [];
  let wait = false;
  for (const n of notes) {
    if (n.locked || n.trashed) continue;
    const urls = new Set([...urlsOf(n), ...Object.entries(n.web ?? {}).filter(([, w]) => w.want).map(([u]) => u)]);
    if (!urls.size) continue;
    const only = isUrlOnly(n);
    for (const url of urls) {
      const w = n.web?.[url];
      const full = w?.want === true || (!w?.file && (w?.want ?? only));
      const info = !w || (!w.title && !w.site);
      if (!full && !info) continue;
      if (n.editedAt < from && !opened.has(n.id) && !w?.want) continue;
      if (w?.error && ((w.tries ?? 0) >= TRIES || now - w.at < RETRY)) continue;
      if (now - n.editedAt < TYPING && !w?.want) {
        wait = true;
        continue;
      }
      jobs.push({ id: n.id, url, full });
    }
  }
  return { jobs, wait };
}

/* ---------- 제목과 그림 ---------- */
const HTML_MAX = 3_000_000;
const IMAGE_MAX = 12_000_000;

/** 옛 한글 사이트는 EUC-KR을 쓴다 */
export async function decodeHtml(g: Pick<Got, 'type' | 'body'>): Promise<string> {
  const b = new Uint8Array(await g.body.arrayBuffer());
  const head = new TextDecoder('latin1').decode(b.subarray(0, 4096));
  const cs = /charset\s*=\s*["']?([\w-]+)/i.exec(g.type)?.[1] ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(cs).decode(b);
  } catch {
    return new TextDecoder().decode(b);
  }
}

export function readInfo(html: string, url: string): Partial<WebPage> & { image?: string } {
  const d = new DOMParser().parseFromString(html, 'text/html');
  const meta = (...names: string[]) => {
    for (const n of names) {
      const v = d.querySelector(`meta[property="${n}" i],meta[name="${n}" i]`)?.getAttribute('content')?.replace(/\s+/g, ' ').trim();
      if (v) return v;
    }
  };
  const image = meta('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src') ?? d.querySelector('link[rel="image_src"]')?.getAttribute('href') ?? undefined;
  const abs = (u: string) => {
    try {
      const x = new URL(u, url);
      return /^https?:$/.test(x.protocol) ? x.href : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    title: (meta('og:title', 'twitter:title') ?? d.title.replace(/\s+/g, ' ').trim()).slice(0, 200) || undefined,
    desc: meta('og:description', 'description', 'twitter:description')?.slice(0, 300),
    site: meta('og:site_name')?.slice(0, 80) ?? new URL(url).hostname.replace(/^www\./, ''),
    image: image && abs(image)
  };
}

async function shrink(b: Blob, wide = 480): Promise<string | undefined> {
  const url = URL.createObjectURL(b);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    // 점 하나짜리 통계용 그림은 뺀다
    if (img.naturalWidth < 40 || img.naturalHeight < 40) return;
    const k = Math.min(1, wide / img.naturalWidth);
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.min(Math.round(img.naturalHeight * k), wide * 1.5);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, Math.round(img.naturalHeight * k));
    return c.toDataURL('image/webp', 0.72);
  } catch {
    return;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const fileName = (url: string) => {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '') || undefined;
  } catch {
    return undefined;
  }
};

/** 없는 페이지. 통째로 저장해도 안내 화면만 남으므로 저장하지 않는다. */
class Gone extends Error {}

async function info(url: string): Promise<Partial<WebPage> & { html: boolean }> {
  const g = await get(url, HTML_MAX);
  if (g.status === 404 || g.status === 410) throw new Gone('없는 페이지입니다');
  if (g.status >= 400) throw new Error(`사이트가 거절했습니다(오류 ${g.status})`);
  const site = new URL(g.url).hostname.replace(/^www\./, '');
  if (/^image\//.test(g.type)) return { title: fileName(g.url), site, thumb: await shrink(g.body), html: false };
  if (g.type && !/html|xml/i.test(g.type)) return { title: fileName(g.url), site, html: false };
  const { image, ...x } = readInfo(await decodeHtml(g), g.url);
  const pic = image && (await get(image, IMAGE_MAX).catch(() => null));
  return { ...x, thumb: pic && pic.status < 400 ? await shrink(pic.body) : undefined, html: true };
}

/** 주소 하나를 가져와 메모에 적는다 */
export async function grabOne({ id, url, full }: Job): Promise<void> {
  const had = getState().notes.find((n) => n.id === id)?.web?.[url];
  try {
    // 로그인해야 보이는 페이지는 제목을 따로 읽지 못해도 통째로는 저장할 수 있다
    const x = await info(url).catch((e: Error) => {
      if (full && !(e instanceof Gone)) return { html: true } as Awaited<ReturnType<typeof info>>;
      throw e;
    });
    const { html, ...found } = x;
    if (full && !html) return await setWeb(id, url, { ...found, want: false, error: undefined });
    if (!full) return await setWeb(id, url, { ...found, error: undefined, tries: undefined });
    const page = await snap(url);
    const a: Archive = parseMhtml(new Uint8Array(await page.arrayBuffer()));
    const big = found.thumb ? null : biggestImage(a);
    await savePage(id, url, page, {
      ...found,
      title: found.title ?? (a.title || undefined),
      site: found.site ?? new URL(url).hostname.replace(/^www\./, ''),
      ...(big ? { thumb: await shrink(big) } : {}),
      text: pageText(a)
    });
  } catch (e) {
    await setWeb(id, url, { error: (e as Error).message || '가져오지 못했습니다', tries: (had?.tries ?? 0) + 1 });
  }
}

/* ---------- 차례대로 하기 ---------- */
const opened = new Set<string>();
/** 예전 메모까지 모두 할지 */
let everything = false;
let busy = false;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let current: Job | null = null;
const subs = new Set<() => void>();
export const onCapture = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const capturing = () => current;

export function webSoon(ms = TYPING + 300) {
  if (!canGrab()) return;
  clearTimeout(timer);
  timer = setTimeout(() => void run(), ms);
}
/** 메모를 열면 예전 것이라도 카드를 만든다 */
export function openedNote(id: string) {
  if (opened.has(id)) return;
  opened.add(id);
  webSoon(400);
}
export function captureAll() {
  everything = true;
  webSoon(0);
}
export async function askFull(id: string, url: string) {
  await setWeb(id, url, { want: true, error: undefined, tries: undefined });
  webSoon(0);
}

export const leftOver = (notes: Note[]) => pickJobs(notes, Date.now(), 0, new Set()).jobs.length;

async function run() {
  if (busy) {
    again = true;
    return;
  }
  busy = true;
  try {
    for (;;) {
      again = false;
      if (!canGrab() || !navigator.onLine) return;
      const { jobs, wait } = pickJobs(getState().notes, Date.now(), everything ? 0 : getState().settings.webFrom, opened);
      if (wait) webSoon();
      if (!jobs.length) {
        if (again) continue;
        return;
      }
      current = jobs[0];
      subs.forEach((f) => f());
      // 다른 탭과 같은 페이지를 두 번 저장하지 않는다
      const one = () => (pickJobs(getState().notes, Date.now(), 0, opened).jobs.some((j) => j.id === jobs[0].id && j.url === jobs[0].url) ? grabOne(jobs[0]) : Promise.resolve());
      await (navigator.locks ? navigator.locks.request('journal-web', one) : one());
    }
  } finally {
    busy = false;
    current = null;
    subs.forEach((f) => f());
  }
}
