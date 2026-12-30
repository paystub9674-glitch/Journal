import type { Note, WebPage } from '../core/model';
import { getState, savePage, setWeb } from '../core/store';
import { isUrlOnly, urlsOf } from '../core/urls';
import { line } from '../core/line';
import { canGrab, Denied, get, snap, type Got } from './grab';
import { biggestImage, pageText, parseMhtml, textOf, type Archive } from './mhtml';

/** 아직 쓰고 있는 메모의 주소는 다 적을 때까지 기다린다 */
const TYPING = 5000;
const RETRY = 30 * 60_000;
const TRIES = 3;
/** 사이트가 막으면 몇 시간 뒤, 다음 날에 다시 해 본다 */
const LATER = [3 * 3_600_000, 24 * 3_600_000];
/** 같은 사이트의 페이지를 잇달아 열지 않는다. 막은 적이 있는 사이트는 더 띄운다. */
const GAP = 2000;
const WALL_GAP = 60_000;
/** 9.0 전에 막혀서 그만둔 것. 이제는 다른 방법이 있으므로 한 번 더 해 본다. */
const GAVE_UP = /^사이트가 거절했습니다\(오류 \d+\)$/;

const resting = (w: WebPage, now: number) =>
  !!w.error && !GAVE_UP.test(w.error) && ((w.tries ?? 0) >= TRIES || now - w.at < (w.refused ? LATER[(w.tries ?? 1) - 1] ?? RETRY : RETRY));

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
      if (w?.hide) continue;
      // 썸네일을 추가하지 않기로 한 메모는 직접 시킨 것만 한다
      if (n.noWeb && !w?.want) continue;
      const full = w?.want === true || (!w?.file && (w?.want ?? only));
      const info = !w || (!w.title && !w.site);
      if (!full && !info) continue;
      if (n.editedAt < from && !opened.has(n.id) && !w?.want) continue;
      if (w && resting(w, now)) continue;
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
/** 사람이 연 것이 아니라고 보고 막았다. 429와 430(Shopify)이 많다. */
class Refused extends Error {
  constructor(readonly status?: number) { super('사이트가 막고 있습니다'); }
}
const WALL = /^(security rejection|just a moment|attention required|access denied|pardon our interruption|robot check|request rejected|security check|verify(ing)? (you are|your connection)|are you (a )?(human|robot)|(403|429|430) |잠시만 기다리)/i;
const WALL_TEXT = /^security rejection\b|connection needs to be verified before you can proceed|checking (if the site connection is secure|your browser before)|verify you are (a )?human/i;
/** 페이지 대신 나온 '사람인지 확인하는 중' 화면인지 */
export const isWall = (title: string | undefined, text = '') => text.length < 2000 && (WALL.test(title?.trim() ?? '') || WALL_TEXT.test(text));

async function info(url: string): Promise<Partial<WebPage> & { html: boolean }> {
  const g = await get(url, HTML_MAX);
  if (g.status === 404 || g.status === 410) throw new Gone('없는 페이지입니다');
  if (g.status >= 400) throw new Refused(g.status);
  const site = new URL(g.url).hostname.replace(/^www\./, '');
  if (/^image\//.test(g.type)) return { title: fileName(g.url), site, thumb: await shrink(g.body), html: false };
  if (g.type && !/html|xml/i.test(g.type)) return { title: fileName(g.url), site, html: false };
  const { image, ...x } = readInfo(await decodeHtml(g), g.url);
  if (isWall(x.title)) throw new Refused();
  const pic = image && (await get(image, IMAGE_MAX).catch(() => null));
  return { ...x, thumb: pic && pic.status < 400 ? await shrink(pic.body) : undefined, html: true };
}

/** 막은 적이 있는 사이트. 다음부터는 바로 브라우저로 연다. */
const tough = new Set<string>();
/** 사이트마다 다음에 열어도 되는 때 */
const free = new Map<string, number>();
const hostAt = (url: string) => new URL(url).hostname;

/** 통째로 받은 페이지에서 제목과 그림을 읽는다. 막은 적이 있는 사이트(walled)가 제목도 없이 몇 마디만 보냈으면 또 막은 것이다. */
async function infoIn(a: Archive, url: string, pictured: boolean, walled: boolean): Promise<Partial<WebPage>> {
  const { image, ...x } = readInfo(textOf(a.root), a.url && /^https?:/.test(a.url) ? a.url : url);
  const text = pageText(a, 2000);
  if (isWall(x.title ?? a.title, text) || (walled && !x.title && text.length < 100)) throw new Refused();
  if (pictured) return x;
  const own = image && a.parts.find((p) => p.loc === image && /^image\//.test(p.type));
  const pic = own ? new Blob([own.bytes], { type: own.type }) : image && (await get(image, IMAGE_MAX).then((g) => (g.status < 400 ? g.body : null), () => null));
  const big = pic ? null : biggestImage(a);
  return { ...x, title: x.title ?? (a.title || undefined), thumb: (pic && (await shrink(pic))) || (big ? await shrink(big) : undefined) };
}

/** 주소 하나를 가져와 메모에 적는다. 사이트가 막으면 사람이 여는 것과 같은 브라우저 화면으로 다시 연다. */
export async function grabOne({ id, url, full }: Job): Promise<void> {
  const noteNow = () => getState().notes.find((n) => n.id === id);
  const had = noteNow()?.web?.[url];
  // 가져오는 사이에 썸네일을 추가하지 않기로 했으면 더 접속하지 않고, 가져온 것도 적지 않는다
  const off = () => !had?.want && !!noteNow()?.noWeb;
  const host = hostAt(url);
  const clean = { error: undefined, tries: undefined, refused: undefined };
  let status: number | undefined;
  try {
    const x = tough.has(host) ? null : await info(url).catch((e: Error) => {
      if (e instanceof Refused) {
        tough.add(host);
        status = e.status;
        return null;
      }
      // 로그인해야 보이는 페이지는 제목을 따로 읽지 못해도 통째로는 저장할 수 있다
      if (full && !(e instanceof Gone)) return { html: true } as Awaited<ReturnType<typeof info>>;
      throw e;
    });
    if (off()) return;
    const { html, ...found } = x ?? { html: true };
    if (full && !html) return await setWeb(id, url, { ...found, ...clean, want: false });
    if (!full && x) return await setWeb(id, url, { ...found, ...clean });
    const page = await snap(url).catch((e: Error) => {
      if (!(e instanceof Denied)) throw e;
      if (e.status === 404 || e.status === 410) throw new Gone('없는 페이지입니다');
      tough.add(host);
      throw new Refused(e.status);
    });
    if (off()) return;
    const a = parseMhtml(new Uint8Array(await page.arrayBuffer()));
    const inside = await infoIn(a, url, !!found.thumb, tough.has(host));
    const all = { ...inside, ...Object.fromEntries(Object.entries(found).filter(([, v]) => v)), site: found.site ?? inside.site ?? host.replace(/^www\./, '') };
    if (!full) return await setWeb(id, url, { ...all, ...clean });
    await savePage(id, url, page, { ...all, refused: undefined, text: pageText(a) });
  } catch (e) {
    if (off()) return;
    const tries = (had?.tries ?? 0) + 1;
    if (e instanceof Refused) status ??= e.status;
    const refused = e instanceof Refused || status !== undefined || tough.has(host);
    const why = !refused ? (e as Error).message || '가져오지 못했습니다' : `사이트가 막고 있습니다${status ? `(${status})` : ''}. ${['몇 시간 뒤에 다시 해 봅니다', '내일 다시 해 봅니다'][tries - 1] ?? '여러 번 해 보았지만 가져오지 못했습니다'}`;
    await setWeb(id, url, { error: why, tries, refused: refused || undefined });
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
/** 절전 모드이거나 로밍 중이면 직접 시킨 '페이지 저장'만 한다 */
const onlyAsked = () => line().saver || line().net === 'roam';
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
  await setWeb(id, url, { want: true, hide: undefined, error: undefined, tries: undefined, refused: undefined });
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
      const { jobs: every, wait } = pickJobs(getState().notes, Date.now(), everything ? 0 : getState().settings.webFrom, opened);
      const jobs = onlyAsked() ? every.filter((j) => j.full && getState().notes.find((n) => n.id === j.id)?.web?.[j.url]?.want) : every;
      if (wait) webSoon();
      if (!jobs.length) {
        if (again) continue;
        return;
      }
      const now = Date.now();
      const job = jobs.find((j) => j.full && getState().notes.find((n) => n.id === j.id)?.web?.[j.url]?.want) ?? jobs.find((j) => (free.get(hostAt(j.url)) ?? 0) <= now);
      if (!job) return webSoon(Math.max(300, Math.min(...jobs.map((j) => free.get(hostAt(j.url)) ?? 0)) - now));
      current = job;
      subs.forEach((f) => f());
      // 다른 탭과 같은 페이지를 두 번 저장하지 않는다
      const one = () => (pickJobs(getState().notes, Date.now(), 0, opened).jobs.some((j) => j.id === job.id && j.url === job.url) ? grabOne(job) : Promise.resolve());
      await (navigator.locks ? navigator.locks.request('journal-web', one) : one());
      const host = hostAt(job.url);
      free.set(host, Date.now() + (tough.has(host) ? WALL_GAP : GAP));
    }
  } finally {
    busy = false;
    current = null;
    subs.forEach((f) => f());
  }
}
