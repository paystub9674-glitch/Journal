import { Download, ExternalLink, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { WebPage } from '../core/model';
import { readPage, useStore } from '../core/store';
import { saveBlob } from '../ui/files';
import { openMhtml, parseMhtml } from './mhtml';

/**
 * 저장한 웹페이지를 메모 위에 펼친다.
 * sandbox에 allow-scripts가 없어 페이지의 코드는 실행되지 않는다. allow-same-origin은 링크를 새 창으로 열어 주려고
 * 이 화면에서 안쪽 글을 볼 수 있게 한 것이다.
 */
export function PageView({ url, page, onClose }: { url: string; page: WebPage; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState('');
  const [err, setErr] = useState('');
  const synced = useStore((s) => s.sync.at);
  const retry = err ? synced : 0;
  const id = page.file?.id;
  useEffect(() => {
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
        if (live) setErr(e instanceof TypeError ? '인터넷에 연결되면 열 수 있습니다' : (e as Error).message);
      }
    })();
    return () => {
      live = false;
      close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, retry]);

  const loaded = () => {
    const d = frame.current?.contentDocument;
    d?.addEventListener('click', (e) => {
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
    // 안쪽을 누른 뒤에도 Esc로 닫힌다
    d?.addEventListener('keydown', (e) => e.key === 'Escape' && onClose());
  };
  const name = page.title ?? page.site ?? url;
  return (
    <div className="sheet pageview" role="dialog" aria-label="저장한 웹페이지">
      <div className="sheet-bar">
        <button type="button" className="icon" onClick={onClose} aria-label="페이지 닫기" title="페이지 닫기"><X size={20} /></button>
        <div className="page-name">
          <b>{name}</b>
          <span className="dim">{page.site}{page.file && ` · ${new Date(page.file.at).toLocaleDateString('ko-KR')} 저장`}</span>
        </div>
        <a className="icon" href={url} target="_blank" rel="noopener noreferrer" aria-label="인터넷에서 열기" title="인터넷에서 열기"><ExternalLink size={19} /></a>
        <button type="button" className="icon" onClick={() => void readPage(page).then((b) => saveBlob(b, `${name}.mhtml`), (e: Error) => setErr(e.message))} aria-label="MHTML 파일로 받기" title="MHTML 파일로 받기"><Download size={19} /></button>
      </div>
      {src ? <iframe ref={frame} src={src} onLoad={loaded} sandbox="allow-same-origin" referrerPolicy="no-referrer" title={name} /> : <p className="edit-empty">{err || '페이지를 여는 중…'}</p>}
    </div>
  );
}
