import { tallyOf } from '../core/backup';
import type { WebPage } from '../core/model';
import { readPage } from '../core/store';
import { decodeHtml } from './capture';
import { canGrab, get, snap } from './grab';
import { parseHtml, parseMhtml, type Archive } from './mhtml';

export interface Pic {
  blob: Blob;
  w: number;
  h: number;
  /** 사이트에 적힌 이름. 확장자는 내용을 보고 붙인다. */
  name: string;
}
/** 처음에는 가로와 세로가 모두 이만큼은 되는 것만 보인다. 아이콘과 띠 광고는 대개 여기서 걸러진다. */
export const PIC_MIN = 400;
export const fitting = (list: Pic[], min: number) => list.filter((p) => p.w >= min && p.h >= min);

/** 이름이나 사이트가 알려 준 종류는 틀릴 때가 있어 내용의 첫머리를 본다 */
export function kindOf(b: Uint8Array): { ext: string; mime: string } | null {
  const s = String.fromCharCode(...b.subarray(0, 16));
  if (s.startsWith('\xff\xd8\xff')) return { ext: 'jpg', mime: 'image/jpeg' };
  if (s.startsWith('\x89PNG')) return { ext: 'png', mime: 'image/png' };
  if (s.startsWith('GIF8')) return { ext: 'gif', mime: 'image/gif' };
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (s.slice(4, 8) === 'ftyp' && /^avi[fs]/.test(s.slice(8))) return { ext: 'avif', mime: 'image/avif' };
  if (s.startsWith('BM')) return { ext: 'bmp', mime: 'image/bmp' };
  return null;
}

const IMAGE = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;
const full = (ref: string | null | undefined, base: string) => {
  if (!ref || /^(data|blob|javascript):/i.test(ref.trim())) return '';
  try {
    const u = new URL(ref.trim(), base);
    u.hash = '';
    return /^https?:$/.test(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
};
/** 여러 크기 가운데 가장 큰 것 */
const biggest = (srcset: string | null | undefined) =>
  (srcset ?? '').split(/,\s+|,(?=https?:)/).map((x) => x.trim().split(/\s+/)).filter(([u]) => u).map(([u, d]) => ({ u, n: parseFloat(d ?? '1') || 1 })).sort((a, b) => b.n - a.n)[0]?.u;

/** 페이지에 적힌 그림. big은 눌러서 보는 원래 그림처럼 더 클 듯한 주소다. */
export function refsOf(d: Document, base: string): { src: string; big: string }[] {
  const out: { src: string; big: string }[] = [];
  for (const i of d.querySelectorAll('img')) {
    const link = full(i.closest('a')?.getAttribute('href'), base);
    const box = i.closest('picture')?.querySelector('source');
    const later = [i.dataset.original, i.dataset.src, i.dataset.lazySrc].map((x) => full(x, base)).find(Boolean) ?? '';
    const src = full(i.getAttribute('src'), base) || later;
    const big = [link && IMAGE.test(new URL(link).pathname) ? link : '', full(biggest(i.getAttribute('srcset') ?? i.dataset.srcset ?? box?.getAttribute('srcset')), base), later].find((x) => x && x !== src) ?? '';
    if (src || big) out.push({ src: src || big, big });
  }
  const og = full(d.querySelector('meta[property="og:image"]')?.getAttribute('content'), base);
  if (og && !out.some((x) => x.src === og || x.big === og)) out.push({ src: og, big: '' });
  return out;
}

const nameFrom = (loc: string) => {
  try {
    return decodeURIComponent(new URL(loc).pathname.split('/').pop() ?? '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 60);
  } catch {
    return '';
  }
};
/** 크기를 잰다. 그림이 아니거나 깨졌으면 null */
async function measure(bytes: Uint8Array<ArrayBuffer>, loc: string): Promise<Pic | null> {
  const kind = kindOf(bytes);
  if (!kind) return null;
  const blob = new Blob([bytes], { type: kind.mime });
  const url = URL.createObjectURL(blob);
  try {
    const i = new Image();
    await new Promise((ok, no) => { i.onload = ok; i.onerror = no; i.src = url; });
    return { blob, w: i.naturalWidth, h: i.naturalHeight, name: nameFrom(loc) };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const PIC_MAX = 25_000_000;
const fetchPic = async (url: string) => {
  const r = await get(url, PIC_MAX).catch(() => null);
  return r && r.status < 400 && r.body.size < PIC_MAX ? measure(new Uint8Array(await r.body.arrayBuffer()), url) : null;
};
/** 차례를 지키며 넷씩 함께 한다 */
async function each<T, R>(list: T[], f: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(list.length);
  let at = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (at < list.length) { const i = at++; out[i] = await f(list[i], i); } }));
  return out;
}

const inline = (d: Document) => [...d.querySelectorAll('img')].flatMap((i) => {
  const m = /^data:image\/[\w.+-]+;base64,(.+)$/s.exec(i.getAttribute('src') ?? '');
  try {
    return m && m[1].length > 8000 ? [Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))] : [];
  } catch {
    return [];
  }
});

/** 저장한 페이지에 든 그림. 인터넷에 닿으면 더 큰 원래 그림이 있는지도 본다. */
async function fromArchive(a: Archive, url: string, say: (s: string) => void): Promise<(Pic | null)[]> {
  const docs = a.parts.filter((p) => /html/.test(p.type)).map((p) => ({ d: parseHtml(p), base: /^https?:/.test(p.loc) ? p.loc : a.url }));
  const parts = docs.map((x) => x.d);
  // 저장한 페이지에는 여러 크기를 적어 둔 것(srcset)이 빠지므로 원래 페이지의 글도 본다
  const now = canGrab() ? await get(url, 5_000_000).catch(() => null) : null;
  if (now?.status && now.status < 400) docs.push({ d: new DOMParser().parseFromString(await decodeHtml(now), 'text/html'), base: now.url || url });
  const refs = docs.flatMap(({ d, base }) => refsOf(d, base));
  const order = new Map<string, number>();
  refs.forEach((r, i) => { if (!order.has(r.src)) order.set(r.src, i); });
  const big = new Map(refs.filter((r) => r.big).map((r) => [r.src, r.big] as const));
  const found = await each(a.parts.filter((p) => kindOf(p.bytes)), async (p) => ({ loc: p.loc.replace(/#.*$/, ''), pic: await measure(p.bytes, p.loc) }));
  // 저장한 파일에는 차례가 뒤섞여 있어 페이지에 나온 차례대로 늘어놓는다. 배경 그림처럼 자리를 모르는 것은 뒤로 보낸다.
  found.sort((x, y) => (order.get(x.loc) ?? 1e9) - (order.get(y.loc) ?? 1e9));
  const more = await each(parts.flatMap(inline), (b) => measure(b, ''));
  const tries = canGrab() ? found.filter((x) => x.pic && big.has(x.loc)).slice(0, 80) : [];
  let n = 0;
  await each(tries, async (x) => {
    say(`큰 그림이 있는지 보는 중 ${++n}/${tries.length}`);
    const b = await fetchPic(big.get(x.loc)!);
    if (b && b.w * b.h > x.pic!.w * x.pic!.h) x.pic = b;
  });
  return [...found.map((x) => x.pic), ...more];
}

/** 페이지가 너무 커서 통째로 담지 못하면 적힌 주소만 읽어 하나씩 받는다 */
async function fromHtml(url: string, say: (s: string) => void): Promise<(Pic | null)[]> {
  const g = await get(url, 5_000_000);
  if (g.status >= 400) throw new Error('페이지를 열지 못했습니다');
  const d = new DOMParser().parseFromString(await decodeHtml(g), 'text/html');
  const refs = [...new Map(refsOf(d, g.url || url).map((r) => [r.src, r])).values()].slice(0, 200);
  let n = 0;
  return each(refs, async (r) => {
    say(`그림을 받는 중 ${++n}/${refs.length}`);
    return (r.big && (await fetchPic(r.big))) || fetchPic(r.src);
  });
}

/** 그 페이지에 있는 그림을 모두 모은다. 저장해 둔 페이지가 있으면 거기에서 꺼낸다. */
export async function pageImages(url: string, page: WebPage | undefined, say: (s: string) => void): Promise<Pic[]> {
  let got: (Pic | null)[];
  if (page?.file) {
    say('저장한 페이지를 읽는 중');
    got = await fromArchive(parseMhtml(new Uint8Array(await (await readPage(page)).arrayBuffer())), url, say);
  } else if (!canGrab()) throw new Error('이미지는 휴대폰 앱이나 PC 확장 프로그램이 가져옵니다. 확장 프로그램은 설정의 ‘메모’에서 받을 수 있습니다');
  else {
    say('페이지를 여는 중');
    const raw = await snap(url).catch(() => null);
    got = raw ? await fromArchive(parseMhtml(new Uint8Array(await raw.arrayBuffer())), url, say) : await fromHtml(url, say);
  }
  // 같은 그림이 여러 번 나오면 하나만 둔다
  const seen = new Set<string>();
  const out: Pic[] = [];
  for (const p of got) {
    if (!p?.w) continue;
    const key = `${p.blob.size}:${(await tallyOf(p.blob)).crc}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

/** 저장할 이름. 페이지에 나온 차례대로 번호를 붙여 이름이 겹치지 않는다. */
export const picName = (p: Pic, i: number, all: number) =>
  `${String(i + 1).padStart(String(all).length > 2 ? 3 : 2, '0')}${p.name ? `_${p.name}` : ''}.${p.blob.type === 'image/jpeg' ? 'jpg' : p.blob.type.slice(6)}`;
