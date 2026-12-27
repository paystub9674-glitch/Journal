import type { PDFFont, PDFImage, PDFPage } from 'pdf-lib';
import { asset } from '../core/net';
import { layPaper, type Paper } from '../ui/printNote';
// 글꼴의 글자마다 4바이트에 맞춘 것이다. 맞추지 않으면 fontkit이 쓴 글자만 추릴 때 글자가 사라진다.
// gzip으로 줄인 것인데 이름을 .gz로 끝내면 안드로이드가 앱을 만들면서 풀고 이름까지 바꾸어 찾지 못한다.
import bold from './NanumSquareRoundB.ttfz?url';
import regular from './NanumSquareRoundR.ttfz?url';

/*
 * 메모 하나를 글자를 찾고 복사할 수 있는 PDF 파일로 만든다. 인쇄 화면을 거치지 않으므로 드롭박스에 바로 올릴 수 있다.
 * 줄을 나누고 표를 그리는 일은 브라우저에 맡긴다. 종이 폭으로 화면 밖에 놓은 다음, 놓인 자리를 읽어 PDF의 같은 자리에 적는다.
 */
/** CSS의 1px은 1/96인치, PDF의 1은 1/72인치 */
const K = 72 / 96;
const [W, H] = [595.28, 841.89];
const EDGE = (16 / 25.4) * 72;
/** 한 쪽에 들어가는 높이(CSS px) */
const ROOM = (H - EDGE * 2) / K;
const FACE = 'NanumSquareRound';
/** 그림은 이보다 크면 줄인다. 원본은 따로 올린다. */
const BIG = 2000;

interface Text { s: string; x: number; top: number; bottom: number; size: number; heavy: boolean; ink: string; line: boolean; cut: boolean; href?: string; right: number }
interface Rect { x: number; y: number; w: number; h: number; fill: string }
interface Pic { x: number; top: number; w: number; h: number; img: HTMLImageElement }

async function face(url: string): Promise<Uint8Array> {
  const { gunzipSync } = await import('fflate');
  const b = await asset(url, 'PDF에 넣을 글꼴을 받지 못했습니다. 인터넷 연결을 확인해 주세요');
  // 서버가 압축을 풀어 보내기도 한다
  return b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b;
}

const units = new Intl.Segmenter('ko', { granularity: 'grapheme' });
const rgbOf = (css: string): [number, number, number, number] => {
  const n = (css.match(/[\d.]+/g) ?? []).map(Number);
  return [(n[0] ?? 0) / 255, (n[1] ?? 0) / 255, (n[2] ?? 0) / 255, n[3] ?? 1];
};

/** 목록의 말머리는 글자가 아니라서 자리를 읽을 수 없다. 글자로 적어 둔다. */
function markLists(box: HTMLElement) {
  for (const li of box.querySelectorAll<HTMLElement>('li:not([data-checked])')) {
    const list = li.parentElement!;
    const nth = [...list.children].indexOf(li);
    const mark = document.createElement('span');
    mark.className = 'mk';
    mark.textContent = list.tagName === 'OL' ? `${(Number(list.getAttribute('start')) || 1) + nth}.` : '•';
    li.prepend(mark);
  }
}

/** 놓인 글자를 줄마다 하나씩 읽는다 */
function textsIn(box: HTMLElement, o: DOMRect): Text[] {
  const out: Text[] = [];
  const range = document.createRange();
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode() as globalThis.Text | null; n; n = walk.nextNode() as globalThis.Text | null) {
    const el = n.parentElement!;
    const css = getComputedStyle(el);
    let [line, cut] = [false, false];
    for (let p: HTMLElement | null = el; p && p !== box; p = p.parentElement) {
      const d = getComputedStyle(p).textDecorationLine;
      line ||= d.includes('underline');
      cut ||= d.includes('line-through');
    }
    const base = { size: parseFloat(css.fontSize), heavy: Number(css.fontWeight) >= 600, ink: css.color, line, cut, href: el.closest('a')?.href };
    let now: Text | null = null;
    for (const { segment, index } of units.segment(n.data)) {
      range.setStart(n, index);
      range.setEnd(n, index + segment.length);
      const r = range.getClientRects()[0];
      // 줄 끝에서 접힌 빈칸
      if (!r || !r.width) continue;
      const [x, top] = [r.left - o.left, r.top - o.top];
      if (now && Math.abs(now.top - top) < 2 && x >= now.right - 2) {
        now.s += segment;
        now.right = r.right - o.left;
      } else out.push((now = { ...base, s: segment, x, top, bottom: r.bottom - o.top, right: r.right - o.left }));
    }
  }
  return out;
}

function rectsIn(box: HTMLElement, o: DOMRect): Rect[] {
  const out: Rect[] = [];
  const put = (r: DOMRect, fill: string) => { if (rgbOf(fill)[3] > 0 && r.width > 0 && r.height > 0) out.push({ x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height, fill }); };
  for (const el of box.querySelectorAll<HTMLElement>('mark, pre, td, th, blockquote, hr, code')) {
    const css = getComputedStyle(el);
    const inline = css.display === 'inline';
    for (const r of inline ? el.getClientRects() : [el.getBoundingClientRect()]) {
      put(r, css.backgroundColor);
      if (inline) continue;
      const [t, rt, b, l] = [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth].map(parseFloat);
      if (t) put(new DOMRect(r.left, r.top, r.width, t), css.borderTopColor);
      if (b) put(new DOMRect(r.left, r.bottom - b, r.width, b), css.borderBottomColor);
      if (l) put(new DOMRect(r.left, r.top, l, r.height), css.borderLeftColor);
      if (rt) put(new DOMRect(r.right - rt, r.top, rt, r.height), css.borderRightColor);
    }
  }
  return out;
}

/** 쪽을 나눌 자리. 글줄과 그림, 한 쪽에 들어가는 표의 줄은 가운데를 자르지 않는다. */
function pagesOf(box: HTMLElement, o: DOMRect, texts: Text[], pics: Pic[]): number[] {
  const whole: [number, number][] = [...texts.map((t): [number, number] => [t.top, t.bottom]), ...pics.map((p): [number, number] => [p.top, p.top + p.h])];
  for (const el of box.querySelectorAll('tr')) {
    const r = el.getBoundingClientRect();
    if (r.height < ROOM) whole.push([r.top - o.top, r.bottom - o.top]);
  }
  // 제목만 쪽 끝에 남지 않게 한다
  for (const el of box.querySelectorAll('h1, h2, h3')) {
    const r = el.getBoundingClientRect();
    whole.push([r.top - o.top, r.bottom - o.top + 30]);
  }
  whole.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const pages = [0];
  for (const [top, bottom] of whole) if (bottom - pages.at(-1)! > ROOM && top > pages.at(-1)! + 1) pages.push(top);
  return pages;
}

const pngOf = (c: HTMLCanvasElement, type: string) => new Promise<Uint8Array>((ok, no) => c.toBlob((b) => (b ? void b.arrayBuffer().then((x) => ok(new Uint8Array(x))) : no(new Error('그림을 만들지 못했습니다'))), type, 0.9));

export async function notePdf(paper: Paper): Promise<Blob> {
  const [lib, { default: fontkit }, raw] = await Promise.all([import('pdf-lib'), import('@pdf-lib/fontkit'), Promise.all([regular, bold].map(face))]);
  const { box, close } = await layPaper(paper);
  try {
    markLists(box);
    box.classList.add('off');
    document.body.append(box);
    await Promise.all([document.fonts.load(`400 15px ${FACE}`, '가A'), document.fonts.load(`700 15px ${FACE}`, '가A')]);
    const o = box.getBoundingClientRect();
    const texts = textsIn(box, o);
    const rects = rectsIn(box, o);
    const pics = [...box.querySelectorAll('img')].flatMap((img): Pic[] => {
      const r = img.getBoundingClientRect();
      return img.naturalWidth && r.width ? [{ x: r.left - o.left, top: r.top - o.top, w: r.width, h: r.height, img }] : [];
    });
    const starts = pagesOf(box, o, texts, pics);

    const doc = await lib.PDFDocument.create();
    doc.registerFontkit(fontkit);
    doc.setTitle(paper.title || '메모');
    doc.setProducer('Journal');
    const fonts = await Promise.all(raw.map((b) => doc.embedFont(b, { subset: true })));
    const sets = fonts.map((f) => new Set(f.getCharacterSet()));
    const pages = starts.map(() => doc.addPage([W, H]));
    const at = (y: number) => { let i = starts.length - 1; while (i && starts[i] > y + 0.5) i--; return i; };
    const X = (x: number) => EDGE + x * K;
    const Y = (y: number, i: number) => H - EDGE - (y - starts[i]) * K;
    const color = (css: string) => { const [r, g, b] = rgbOf(css); return lib.rgb(r, g, b); };

    for (const r of rects)
      for (let i = at(r.y); i < pages.length && starts[i] < r.y + r.h; i++) {
        const [a, b] = [Math.max(r.y, starts[i]), Math.min(r.y + r.h, starts[i + 1] ?? Infinity)];
        if (b > a) pages[i].drawRectangle({ x: X(r.x), y: Y(b, i), width: r.w * K, height: (b - a) * K, color: color(r.fill), opacity: rgbOf(r.fill)[3] });
      }

    for (const p of pics) {
      const k = Math.min(1, BIG / Math.max(p.img.naturalWidth, p.img.naturalHeight));
      const c = document.createElement('canvas');
      [c.width, c.height] = [Math.max(1, Math.round(p.img.naturalWidth * k)), Math.max(1, Math.round(p.img.naturalHeight * k))];
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(p.img, 0, 0, c.width, c.height);
      const i = at(p.top);
      pages[i].drawImage(await doc.embedJpg(await pngOf(c, 'image/jpeg')), { x: X(p.x), y: Y(p.top + p.h, i), width: p.w * K, height: p.h * K });
      c.width = c.height = 0;
    }

    const pen = document.createElement('canvas').getContext('2d')!;
    const rise = [400, 700].map((w) => { pen.font = `${w} 100px ${FACE}`; return pen.measureText('가').fontBoundingBoxAscent / 100; });
    /** 글꼴에 없는 글자(한자, 그림 문자, 네모 칸)는 화면에 보이는 모양 그대로 그림으로 넣는다 */
    const odd = new Map<string, { img: PDFImage; w: number }>();
    const oddOf = async (s: string, t: Text) => {
      const key = `${s}|${t.size}|${t.heavy}|${t.ink}`;
      const have = odd.get(key);
      if (have) return have;
      const c = document.createElement('canvas');
      const g = c.getContext('2d')!;
      const css = `${t.heavy ? 700 : 400} ${t.size}px ${getComputedStyle(box).fontFamily}`;
      g.font = css;
      const w = g.measureText(s).width;
      [c.width, c.height] = [Math.max(1, Math.ceil(w * 4)), Math.ceil(t.size * 1.6 * 4)];
      g.font = css;
      g.scale(4, 4);
      g.font = css;
      g.fillStyle = t.ink;
      g.fillText(s, 0, t.size * 1.2);
      const got = { img: await doc.embedPng(await pngOf(c, 'image/png')), w };
      odd.set(key, got);
      return got;
    };
    const say = (page: PDFPage, font: PDFFont, s: string, x: number, y: number, t: Text) => s && page.drawText(s, { x: X(x), y, size: t.size * K, font, color: color(t.ink) });

    for (const t of texts) {
      const i = at(t.top);
      const f = t.heavy ? 1 : 0;
      const [font, has] = [fonts[f], sets[f]];
      const base = Y(t.top + rise[f] * t.size, i);
      let x = t.x;
      let run = '';
      const flush = () => { say(pages[i], font, run, x, base, t); x += font.widthOfTextAtSize(run, t.size); run = ''; };
      for (const { segment } of units.segment(t.s.replace(/\u00a0|\t/g, ' '))) {
        if ([...segment].every((c) => has.has(c.codePointAt(0)!))) { run += segment; continue; }
        flush();
        const g = await oddOf(segment, t);
        // 그림이지만 찾고 복사할 때는 원래 글자로 읽힌다
        pages[i].pushOperators(lib.PDFOperator.of('BDC' as never, [lib.PDFName.of('Span'), `<</ActualText ${lib.PDFHexString.fromText(segment)}>>`]));
        pages[i].drawImage(g.img, { x: X(x), y: base - t.size * 0.4 * K, width: (g.img.width / 4) * K, height: t.size * 1.6 * K });
        pages[i].drawText(' ', { x: X(x), y: base, size: t.size * K, font });
        pages[i].pushOperators(lib.PDFOperator.of('EMC' as never));
        x += g.w;
      }
      flush();
      const bar = (y: number) => pages[i].drawRectangle({ x: X(t.x), y, width: (t.right - t.x) * K, height: Math.max(0.5, t.size * 0.06 * K), color: color(t.ink) });
      if (t.line) bar(base - t.size * 0.14 * K);
      if (t.cut) bar(base + t.size * 0.3 * K);
      if (t.href && /^(https?|mailto):/.test(t.href)) {
        const link = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [X(t.x), Y(t.bottom, i), X(t.right), Y(t.top, i)], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: lib.PDFString.of(t.href.replace(/[\\()]/g, '\\$&')) } }));
        pages[i].node.addAnnot(link);
      }
    }
    return new Blob([(await doc.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
  } finally {
    close();
  }
}
