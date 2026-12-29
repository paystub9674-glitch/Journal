/*
 * 저장한 웹페이지(MHTML)를 앱 안에서 펼친다.
 * 브라우저는 MHTML을 다른 화면 안에 띄우지 못하게 막으므로, 안에 든 파일을 풀어 HTML 하나로 다시 엮는다.
 * 저장한 페이지의 코드는 실행하지 않고, 저장되지 않은 것을 인터넷에서 받아 오지도 않는다.
 */
export interface Part {
  type: string;
  charset: string;
  loc: string;
  cid: string;
  bytes: Uint8Array<ArrayBuffer>;
}
export interface Archive {
  title: string;
  url: string;
  parts: Part[];
  root: Part;
}

const latin1 = new TextDecoder('latin1');

function headers(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of s.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const m = /^([\w-]+):\s*(.*)$/.exec(l);
    if (m) out[m[1].toLowerCase()] = m[2].trim();
  }
  return out;
}
const param = (v: string, name: string) => new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i').exec(v)?.slice(1).find(Boolean) ?? '';

/** 제목 줄의 =?utf-8?Q?…?= 를 읽는다 */
function word(s: string): string {
  return s
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?([\w-]+)\?([QB])\?(.*?)\?=/gi, (all, cs: string, enc: string, t: string) => {
      try {
        const b = enc.toUpperCase() === 'B' ? atob(t) : t.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
        return new TextDecoder(cs).decode(Uint8Array.from(b, (c) => c.charCodeAt(0)));
      } catch {
        return all;
      }
    })
    .trim();
}

const EQ = 61;
const hex = (c: number) => (c >= 48 && c <= 57 ? c - 48 : (c | 32) >= 97 && (c | 32) <= 102 ? (c | 32) - 87 : -1);
function unquote(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    if (b[i] !== EQ) out[n++] = b[i];
    else if (b[i + 1] === 13 && b[i + 2] === 10) i += 2;
    else if (b[i + 1] === 10) i += 1;
    else {
      const [h, l] = [hex(b[i + 1]), hex(b[i + 2])];
      if (h < 0 || l < 0) out[n++] = EQ;
      else {
        out[n++] = h * 16 + l;
        i += 2;
      }
    }
  }
  return out.slice(0, n);
}
function unbase64(s: string): Uint8Array<ArrayBuffer> {
  const t = atob(s.replace(/[^A-Za-z0-9+/=]/g, ''));
  const out = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
  return out;
}

export function parseMhtml(raw: Uint8Array): Archive {
  // 한 바이트가 한 글자라 글자 자리와 바이트 자리가 같다
  const s = latin1.decode(raw);
  const top = /\r?\n\r?\n/.exec(s);
  const head = headers(s.slice(0, top?.index ?? 0));
  const mark = `--${param(head['content-type'] ?? '', 'boundary')}`;
  if (mark === '--') throw new Error('저장한 웹페이지 파일이 아닙니다');
  const parts: Part[] = [];
  for (let at = s.indexOf(mark, top!.index); at >= 0; ) {
    const next = s.indexOf(mark, at + mark.length);
    if (next < 0) break;
    const gap = /\r?\n\r?\n/g;
    gap.lastIndex = at;
    const g = gap.exec(s);
    if (!g || g.index > next) {
      at = next;
      continue;
    }
    const h = headers(s.slice(at + mark.length, g.index));
    const from = g.index + g[0].length;
    const to = next - (s[next - 1] !== '\n' ? 0 : s[next - 2] === '\r' ? 2 : 1);
    const enc = (h['content-transfer-encoding'] ?? '').toLowerCase();
    const type = h['content-type'] ?? '';
    parts.push({
      type: type.split(';')[0].trim().toLowerCase(),
      charset: param(type, 'charset') || 'utf-8',
      loc: h['content-location'] ?? '',
      cid: (h['content-id'] ?? '').replace(/^<|>$/g, ''),
      bytes: enc === 'base64' ? unbase64(s.slice(from, to)) : enc === 'quoted-printable' ? unquote(raw.subarray(from, to)) : raw.slice(from, to)
    });
    at = next;
  }
  const root = parts.find((p) => p.type === 'text/html' || p.type === 'application/xhtml+xml');
  if (!root) throw new Error('저장한 웹페이지에 내용이 없습니다');
  return { title: word(head['subject'] ?? ''), url: head['snapshot-content-location'] ?? root.loc, parts, root };
}

export const textOf = (p: Part) => {
  try {
    return new TextDecoder(p.charset).decode(p.bytes);
  } catch {
    return new TextDecoder().decode(p.bytes);
  }
};
export const parseHtml = (p: Part) => new DOMParser().parseFromString(textOf(p), 'text/html');

/** 찾기에 쓸 글 */
export function pageText(a: Archive, max = 8000): string {
  const d = parseHtml(a.root);
  d.querySelectorAll('script,style,noscript,template,svg,nav,footer').forEach((e) => e.remove());
  // 줄이 붙어 두 낱말이 한 낱말이 되지 않게 한다
  d.body?.querySelectorAll('p,div,li,br,td,th,h1,h2,h3,h4,h5,h6,tr,section,article').forEach((e) => e.append(' '));
  return (d.body?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** 대표 그림이 없을 때 쓸, 가장 큰 그림 */
export function biggestImage(a: Archive): Blob | null {
  const p = a.parts.filter((x) => /^image\/(jpe?g|png|webp|avif)$/.test(x.type)).sort((x, y) => y.bytes.length - x.bytes.length)[0];
  return p && p.bytes.length > 12_000 ? new Blob([p.bytes], { type: p.type }) : null;
}

/** 화면에 띄울 주소를 만든다. 다 쓴 뒤 close로 치운다. */
export function openMhtml(a: Archive): { src: string; close: () => void } {
  const byName = new Map<string, Part>();
  for (const p of a.parts) {
    if (p.loc && !byName.has(p.loc)) byName.set(p.loc, p);
    if (p.cid) byName.set(`cid:${p.cid}`, p);
  }
  const made: string[] = [];
  const urls = new Map<Part, string>();
  const blobUrl = (p: Part, body: BlobPart = p.bytes, type = p.type) => {
    let u = urls.get(p);
    if (!u) {
      urls.set(p, (u = URL.createObjectURL(new Blob([body], { type }))));
      made.push(u);
    }
    return u;
  };
  const find = (ref: string | null, base: string): Part | undefined => {
    if (!ref) return;
    const direct = byName.get(ref);
    if (direct) return direct;
    try {
      const u = new URL(ref, base || undefined);
      return byName.get(u.href) ?? byName.get(u.href.replace(/#.*$/, ''));
    } catch {
      return;
    }
  };
  const css = (t: string, base: string, depth = 0): string =>
    t
      .replace(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?([^;]*);/gi, (_, _q, u: string, media: string) => {
        const p = depth < 5 ? find(u, base) : undefined;
        if (!p) return '';
        const inner = css(textOf(p), p.loc || base, depth + 1);
        return media.trim() ? `@media ${media.trim()}{${inner}}` : inner;
      })
      .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi, (all, x: string, y: string, z: string) => {
        const u = (x ?? y ?? z ?? '').trim();
        if (/^(data:|#)/i.test(u)) return all;
        const p = find(u, base);
        return `url("${p ? blobUrl(p) : 'data:,'}")`;
      });

  const doing = new Set<Part>();
  const page = (p: Part): string => {
    doing.add(p);
    const d = parseHtml(p);
    const fix = (root: Document | DocumentFragment) => {
      root.querySelectorAll('script,noscript,object,embed,applet,base,meta[http-equiv],portal,fencedframe').forEach((e) => e.remove());
      for (const l of root.querySelectorAll('link')) {
        const q = /\bstylesheet\b/i.test(l.rel) && !l.disabled ? find(l.getAttribute('href'), p.loc) : undefined;
        if (!q) {
          l.remove();
          continue;
        }
        const st = d.createElement('style');
        if (l.media) st.media = l.media;
        st.textContent = css(textOf(q), /^https?:/.test(q.loc) ? q.loc : p.loc);
        l.replaceWith(st);
      }
      for (const e of root.querySelectorAll('style')) if (/url\(|@import/i.test(e.textContent)) e.textContent = css(e.textContent, p.loc);
      for (const e of root.querySelectorAll('*')) {
        for (const at of [...e.attributes]) if (/^on|^(ping|srcset|imagesrcset|srcdoc|nonce|integrity|manifest)$/i.test(at.name)) e.removeAttribute(at.name);
        if (/^\s*(javascript|vbscript|data):/i.test(e.getAttribute('href') ?? '') && !e.namespaceURI?.endsWith('/svg')) e.removeAttribute('href');
        const st = e.getAttribute('style');
        if (st && /url\(/i.test(st)) e.setAttribute('style', css(st, p.loc));
        const tag = e.localName;
        if (tag === 'iframe' || tag === 'frame') {
          const q = find(e.getAttribute('src'), p.loc);
          if (q && /html/.test(q.type) && !doing.has(q)) e.setAttribute('src', blobUrl(q, page(q), 'text/html;charset=utf-8'));
          else e.remove();
        } else if (tag === 'template') {
          const mode = e.getAttribute('shadowmode');
          if (mode) e.setAttribute('shadowrootmode', mode);
          fix((e as HTMLTemplateElement).content);
        } else
          for (const name of ['src', 'poster', 'background', ...(e.namespaceURI?.endsWith('/svg') && tag !== 'a' ? ['href', 'xlink:href'] : [])]) {
            const v = e.getAttribute(name);
            if (v === null || /^(data:|#)/i.test(v)) continue;
            const q = find(v, p.loc);
            if (q) e.setAttribute(name, blobUrl(q));
            else e.removeAttribute(name);
          }
      }
    };
    fix(d);
    doing.delete(p);
    return `<!doctype html><meta charset="utf-8">${d.documentElement.outerHTML}`;
  };
  return { src: blobUrl(a.root, page(a.root), 'text/html;charset=utf-8'), close: () => made.forEach((u) => URL.revokeObjectURL(u)) };
}
