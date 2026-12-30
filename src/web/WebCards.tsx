import { BookOpen, Copy, Download, ExternalLink, Eye, Globe, Images, RotateCw, Save, Trash2 } from 'lucide-react';
import { useEffect, useReducer } from 'react';
import type { Note, WebPage } from '../core/model';
import { dropPage, setWeb, showWeb, toast, unlinked } from '../core/store';
import { isUrlOnly, urlsOf } from '../core/urls';
import { fileSize, Whereis } from '../ui/FileMark';
import { PopButton } from '../ui/Popover';
import { openSpot, rightClick } from '../ui/spot';
import { askFull, capturing, onCapture, webSoon } from './capture';
import { canGrab, useGrabber } from './grab';
import { InlinePage } from './PageView';

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** 이 메모에서 보여 줄 주소: 본문에 있는 것과, 예전에 본문에서는 뺐지만 저장해 둔 것 */
export const webOf = (note: Note, web: Note['web']): [string, WebPage | undefined][] => {
  const urls = new Set([...urlsOf(note), ...Object.entries(web ?? {}).filter(([u, w]) => (w.file || note.locked) && !unlinked(note.id, u)).map(([u]) => u)]);
  return [...urls].map((u) => [u, web?.[u]]);
};

/** 본문 아래에 카드로 보일 것인지. 썸네일을 추가하지 않기로 한 메모에서는 이미 가져온 것과 직접 시킨 것만 보인다 */
const shown = (note: Note, w: WebPage | undefined) => !w?.hide && (!note.noWeb || !!w && !!(w.title || w.thumb || w.file || w.want));
export const cardsOf = (note: Note, web: Note['web']) => webOf(note, web).filter(([, w]) => shown(note, w));

function useCapturing() {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onCapture(tick), []);
  return capturing();
}

function stateText(note: Note, w: WebPage | undefined, busy: boolean): string {
  if (busy) return '가져오는 중…';
  if (w?.error) return w.error;
  if (w?.want || (!w && !note.locked)) {
    if (canGrab()) return w?.want || isUrlOnly(note) ? '곧 페이지를 저장합니다' : '곧 제목과 그림을 가져옵니다';
    return w?.want ? '휴대폰 앱이나 PC 확장 프로그램이 저장합니다' : '제목과 그림은 휴대폰 앱이나 PC 확장 프로그램이 가져옵니다';
  }
  return '';
}

interface Doing {
  open: (url: string) => void;
  /** 페이지의 이미지를 골라 저장한다 */
  pics: (url: string) => void;
  /** 저장한 페이지를 파일로 받는다 */
  save: (url: string, w: WebPage) => void;
  /** 썸네일을 지울지 묻는다 */
  drop: (url: string) => void;
}

/** 본문 아래에 붙는 웹페이지 카드 */
export function WebCards({ note, web, ...doing }: Doing & { note: Note; web: Note['web'] }) {
  const { open, pics, drop } = doing;
  useGrabber();
  const now = useCapturing();
  const all = cardsOf(note, web);
  if (!all.length) return null;
  // 마우스로 우클릭하면 카드의 단추에 없는 일까지 모두 보인다. 손가락으로 길게 누른 것은 브라우저에 맡긴다
  const menu = (e: React.MouseEvent, url: string, w: WebPage | undefined) => {
    if ((e.nativeEvent as PointerEvent).pointerType !== 'mouse') return;
    const m = rightClick(e);
    if (m) openSpot(m.at, w?.title ?? hostOf(url), (close) => <div className="menu"><WebItems note={note} url={url} w={w} {...doing} close={close} link /></div>, m.keyboard);
  };
  // 본문이 주소뿐이면 저장한 페이지가 곧 본문이다. 첨부처럼 따로 열지 않고 바로 펼쳐 보인다.
  const pages = isUrlOnly(note) ? all.filter(([, w]) => w?.file) : [];
  const list = all.filter(([, w]) => !pages.length || !w?.file);
  return (
    <div className="web-cards">
      {pages.map(([url, w], i) => <InlinePage key={url} url={url} page={w!} first={!i} full={() => open(url)} pics={() => pics(url)} />)}
      {list.map(([url, w]) => {
        const busy = now?.id === note.id && now.url === url;
        const say = stateText(note, w, busy);
        const main = (
          <>
            {w?.thumb ? <img src={w.thumb} alt="" draggable={false} /> : <span className="web-blank"><Globe size={22} /></span>}
            <span className="web-text">
              <b>{w?.title ?? hostOf(url)}</b>
              {w?.desc && <span className="dim web-desc">{w.desc}</span>}
              <span className="dim web-site">{w?.site ?? hostOf(url)}{w?.file && <> · 저장됨 {fileSize(w.file.size)} <Whereis ids={[w.file.id]} size="" /></>}</span>
              {say && <span className={w?.error && !busy ? 'error' : 'dim'}>{say}</span>}
            </span>
          </>
        );
        return (
          <div className="web-card" key={url} onContextMenu={(e) => menu(e, url, w)}>
            {w?.file ? <button type="button" className="web-main" onClick={() => open(url)} aria-label={`${w.title ?? hostOf(url)} 저장한 페이지 보기`}>{main}</button>
              : <a className="web-main" href={url} target="_blank" rel="noopener noreferrer">{main}</a>}
            <span className="web-tools">
            {w?.error && !busy && !note.trashed && canGrab() && <button type="button" className="icon small" onClick={() => void setWeb(note.id, url, { error: undefined, tries: undefined, refused: undefined }).then(() => webSoon(0))} aria-label="다시 가져오기" title="다시 가져오기"><RotateCw size={17} /></button>}
            {!note.trashed && !note.locked && !w?.file && !w?.want && (
              <button type="button" className="icon small" onClick={() => void askFull(note.id, url)} disabled={busy} aria-label="페이지 저장" title="페이지 전체 저장 (MHTML)"><Save size={17} /></button>
            )}
            {w?.file && <a className="icon small" href={url} target="_blank" rel="noopener noreferrer" aria-label="인터넷에서 열기" title="인터넷에서 열기"><ExternalLink size={17} /></a>}
            {!note.trashed && <button type="button" className="icon small" onClick={() => pics(url)} aria-label="페이지 이미지 일괄 저장" title="페이지에 있는 이미지를 골라 한꺼번에 저장"><Images size={17} /></button>}
            {!note.trashed && !note.locked && <button type="button" className="icon small" onClick={() => drop(url)} aria-label="썸네일 지우기" title="썸네일 지우기"><Trash2 size={17} /></button>}
            </span>
          </div>
        );
      })}
    </div>
  );
}


/** 주소 하나에 하는 일 */
function WebItems({ note, url, w, open, pics, save, drop, close, link }: Doing & { note: Note; url: string; w: WebPage | undefined; close: () => void; /** 주소를 열고 복사하는 것도 넣을지 */ link?: boolean }) {
  const now = useCapturing();
  const busy = now?.id === note.id && now.url === url;
  const item = (icon: React.ReactNode, label: string, run: () => void, off = false) => (
    <button type="button" className="menu-item" key={label} disabled={off} onClick={() => { close(); run(); }}>{icon} {label}</button>
  );
  return (
    <>
      {link && item(<ExternalLink size={17} />, '인터넷에서 열기', () => void window.open(url, '_blank', 'noopener,noreferrer'))}
      {link && item(<Copy size={17} />, '주소 복사', () => void navigator.clipboard.writeText(url).then(() => toast('주소를 복사했습니다'), () => toast('주소를 복사하지 못했습니다')))}
      {w?.file ? (
        <>
          {item(<BookOpen size={17} />, '저장한 페이지 보기', () => open(url))}
          {item(<Download size={17} />, 'MHTML 파일로 받기', () => save(url, w))}
          {!note.locked && item(<RotateCw size={17} />, '지금 모습으로 다시 저장', () => void askFull(note.id, url), busy)}
          {!note.locked && item(<Trash2 size={17} />, '저장한 페이지 지우기', () => window.confirm('저장한 페이지를 지울까요? 원래 사이트가 사라졌으면 되돌릴 수 없습니다.') && void dropPage(note.id, url))}
        </>
      ) : note.trashed && link ? null : !note.locked ? item(<Save size={17} />, busy ? '저장하는 중…' : w?.want ? '저장을 기다리는 중' : '페이지 전체 저장 (MHTML)', () => void askFull(note.id, url), busy || !!w?.want)
        : <p className="dim pad">잠금을 해제하면 저장할 수 있습니다</p>}
      {!note.trashed && item(<Images size={17} />, '페이지 이미지 일괄 저장', () => pics(url))}
      {!note.trashed && !note.locked && (w?.hide ? item(<Eye size={17} />, '썸네일 다시 보이기', () => void showWeb(note.id, url).then(() => webSoon(0))) : shown(note, w) && item(<Trash2 size={17} />, '썸네일 지우기', () => drop(url)))}
    </>
  );
}

/** 메모 맨 위의 웹페이지 메뉴 */
export function WebMenu({ note, web, ...doing }: Doing & { note: Note; web: Note['web'] }) {
  useGrabber();
  const list = webOf(note, web);
  if (!list.length) return null;
  const saved = list.some(([, w]) => w?.file);
  return (
    <PopButton label="웹페이지" className={`icon${saved ? ' on' : ''}`} icon={<Globe size={20} />}>
      {(close) => (
        <div className="menu web-menu">
          {list.map(([url, w]) => (
            <div key={url} role="group" aria-label={w?.title ?? hostOf(url)}>
              {list.length > 1 && <p className="menu-title">{w?.title ?? hostOf(url)}</p>}
              <WebItems note={note} url={url} w={w} {...doing} close={close} />
            </div>
          ))}
        </div>
      )}
    </PopButton>
  );
}
