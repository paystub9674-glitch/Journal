import { ChevronDown, ChevronRight, Download, ExternalLink, Images, Maximize2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { WebPage } from '../core/model';
import { readPage, useStore } from '../core/store';
import { saveBlob } from '../ui/files';
import { openMhtml, parseMhtml } from './mhtml';
import { tell } from '../core/errors';

/** 저장한 페이지를 iframe에 넣을 주소로 바꾼다. @param on 아직 펼치지 않았으면 읽지 않는다 */
function usePage(page: WebPage, on = true) {
  const [src, setSrc] = useState('');
  const [err, setErr] = useState('');
  const synced = useStore((s) => s.sync.at);
  const retry = err ? synced : 0;
  const id = page.file?.id;
  useEffect(() => {
    if (!on) return;
    let live = true;
    let close = () => {};
    void (async () => {
      try {
        const raw = new Uint8Array(await (await readPage(page)).arrayBuffer());
        if (!live) return;
        const v = openMhtml(parseMhtml(raw));
        close = v.close;
        setSrc(v.src);
        setErr('');
      } catch (e) {
        if (live) setErr(tell(e, '저장한 페이지 열기', '인터넷에 연결되면 열 수 있습니다'));
      }
    })();
    return () => {
      live = false;
      close();
      // 없앤 주소를 다시 열면 페이지가 빈 채로 멈춘다
      setSrc('');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, retry, on]);
  return { src, err, setErr };
}

/** 저장한 페이지의 링크는 새 창에서 연다 */
const openLinks = (d: Document, url: string) =>
  d.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href]');
    const href = a?.getAttribute('href');
    if (!href || href.startsWith('#')) return;
    e.preventDefault();
    try {
      const u = new URL(href, url);
      if (/^https?:$/.test(u.protocol)) window.open(u.href, '_blank', 'noopener,noreferrer');
    } catch {
      /* 열 수 없는 주소 */
    }
  });

const nameOf = (url: string, page: WebPage) => page.title ?? page.site ?? url;
const savedAt = (page: WebPage) => <span className="dim">{page.site}{page.file && ` · ${new Date(page.file.at).toLocaleDateString('ko-KR')} 저장`}</span>;
const download = (url: string, page: WebPage, fail: (m: string) => void) => void readPage(page).then((b) => saveBlob(b, `${nameOf(url, page)}.mhtml`), (e: Error) => fail(e.message));

/**
 * 저장한 웹페이지를 메모 위에 펼친다.
 * sandbox에 allow-scripts가 없어 페이지의 코드는 실행되지 않는다. allow-same-origin은 링크를 새 창으로 열어 주려고
 * 이 화면에서 안쪽 글을 볼 수 있게 한 것이다.
 */
export function PageView({ url, page, onClose }: { url: string; page: WebPage; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const { src, err, setErr } = usePage(page);
  const loaded = () => {
    const d = frame.current?.contentDocument;
    if (d) openLinks(d, url);
    // 안쪽을 누른 뒤에도 Esc로 닫힌다
    d?.addEventListener('keydown', (e) => e.key === 'Escape' && onClose());
  };
  const name = nameOf(url, page);
  return (
    <div className="sheet pageview" role="dialog" aria-label="저장한 웹페이지">
      <div className="sheet-bar">
        <button type="button" className="icon" onClick={onClose} aria-label="페이지 닫기" title="페이지 닫기"><X size={20} /></button>
        <div className="page-name">
          <b>{name}</b>
          {savedAt(page)}
        </div>
        <a className="icon" href={url} target="_blank" rel="noopener noreferrer" aria-label="인터넷에서 열기" title="인터넷에서 열기"><ExternalLink size={19} /></a>
        <button type="button" className="icon" onClick={() => download(url, page, setErr)} aria-label="MHTML 파일로 받기" title="MHTML 파일로 받기"><Download size={19} /></button>
      </div>
      {src ? <iframe ref={frame} src={src} onLoad={loaded} sandbox="allow-same-origin" referrerPolicy="no-referrer" title={name} /> : <p className="edit-empty">{err || '페이지를 여는 중…'}</p>}
    </div>
  );
}

/** 본문 안에 펼치는 높이의 끝. 이보다 긴 페이지는 그 안에서 더 내린다. */
const TALL = 24000;

/** 본문이 주소뿐인 메모에서 저장한 페이지를 본문 바로 아래에 펼친다. 메모를 내리면 페이지도 함께 내려간다. */
export function InlinePage({ url, page, first, full, pics }: { url: string; page: WebPage; /** 처음부터 펼칠지 */ first: boolean; full: () => void; pics: () => void }) {
  const [on, setOn] = useState(first);
  const { src, err, setErr } = usePage(page, on);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const name = nameOf(url, page);

  /** 페이지의 폭과 높이에 맞춘다. 좁은 화면에서 줄어들지 않는 페이지는 통째로 줄여 보인다. */
  const fit = () => {
    const f = frame.current;
    const d = f?.contentDocument;
    const w = box.current?.clientWidth;
    if (!f || !d?.body || !w) return;
    // 화면 높이를 따라 커지는 부분이 있어, 잴 때마다 같은 높이에서 시작한다
    f.style.cssText = `width: ${w}px; height: 700px`;
    const wide = Math.min(d.documentElement.scrollWidth, 1600);
    const k = wide > w + 4 ? w / wide : 1;
    if (k < 1) f.style.width = `${wide}px`;
    const h = Math.min(TALL, Math.max(d.documentElement.scrollHeight, d.body.scrollHeight));
    f.style.height = `${h}px`;
    if (k < 1) f.style.transform = `scale(${k})`;
    box.current!.style.height = `${Math.ceil(h * k)}px`;
  };
  useEffect(() => {
    if (!src) return;
    let w = 0;
    const o = new ResizeObserver(([e]) => {
      if (Math.abs(e.contentRect.width - w) < 1) return;
      w = e.contentRect.width;
      fit();
    });
    o.observe(box.current!);
    return () => o.disconnect();
  }, [src]);

  const loaded = () => {
    const d = frame.current?.contentDocument;
    if (!d) return;
    openLinks(d, url);
    // 페이지를 누른 뒤에도 메모의 단축키가 듣는다
    d.addEventListener('keydown', (e) => {
      const copy = Object.assign(new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey, bubbles: true, cancelable: true }), { fromPage: true });
      if (!frame.current?.dispatchEvent(copy)) e.preventDefault();
    });
    fit();
  };
  return (
    <section className="web-inline" aria-label={`저장한 페이지: ${name}`}>
      <div className="web-inline-bar">
        <button type="button" className="web-fold" aria-expanded={on} onClick={() => setOn(!on)} title={on ? '접기' : '펼치기'}>
          {on ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
          <span className="page-name"><b>{name}</b>{savedAt(page)}</span>
        </button>
        <button type="button" className="icon small" onClick={full} aria-label="크게 보기" title="크게 보기"><Maximize2 size={16} /></button>
        <button type="button" className="icon small" onClick={() => download(url, page, setErr)} aria-label="MHTML 파일로 받기" title="MHTML 파일로 받기"><Download size={17} /></button>
        <button type="button" className="icon small" onClick={pics} aria-label="페이지 이미지 일괄 저장" title="페이지에 있는 이미지를 골라 한꺼번에 저장"><Images size={17} /></button>
        <a className="icon small" href={url} target="_blank" rel="noopener noreferrer" aria-label="인터넷에서 열기" title="인터넷에서 열기"><ExternalLink size={17} /></a>
      </div>
      {on && (src ? <div className="web-inline-page" ref={box}><iframe ref={frame} src={src} onLoad={loaded} sandbox="allow-same-origin" referrerPolicy="no-referrer" title={name} /></div> : <p className="dim web-inline-wait" role="status">{err || '페이지를 여는 중…'}</p>)}
    </section>
  );
}
