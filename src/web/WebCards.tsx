import { BookOpen, Download, ExternalLink, Eye, Globe, Images, RotateCw, Save, Trash2 } from 'lucide-react';
import { useEffect, useReducer } from 'react';
import type { Note, WebPage } from '../core/model';
import { dropPage, setWeb, showWeb, unlinked } from '../core/store';
import { isUrlOnly, urlsOf } from '../core/urls';
import { fileSize } from '../editor/nodeViews';
import { PopButton } from '../ui/Popover';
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

/** 본문 아래에 붙는 웹페이지 카드 */
export function WebCards({ note, web, open, pics, drop }: { note: Note; web: Note['web']; open: (url: string) => void; /** 페이지의 이미지를 골라 저장한다 */ pics: (url: string) => void; /** 썸네일을 지울지 묻는다 */ drop: (url: string) => void }) {
  useGrabber();
  const now = useCapturing();
  const all = webOf(note, web).filter(([, w]) => !w?.hide);
  if (!all.length) return null;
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
              <span className="dim web-site">{w?.site ?? hostOf(url)}{w?.file && ` · 저장됨 ${fileSize(w.file.size)}`}</span>
              {say && <span className={w?.error && !busy ? 'error' : 'dim'}>{say}</span>}
            </span>
          </>
        );
        return (
          <div className="web-card" key={url}>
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

/** 메모 맨 위의 웹페이지 메뉴 */
export function WebMenu({ note, web, open, pics, save, drop }: { note: Note; web: Note['web']; open: (url: string) => void; pics: (url: string) => void; save: (url: string, w: WebPage) => void; drop: (url: string) => void }) {
  useGrabber();
  const now = useCapturing();
  const list = webOf(note, web);
  if (!list.length) return null;
  const saved = list.some(([, w]) => w?.file);
  return (
    <PopButton label="웹페이지" className={`icon${saved ? ' on' : ''}`} icon={<Globe size={20} />}>
      {(close) => (
        <div className="menu web-menu">
          {list.map(([url, w]) => {
            const busy = now?.id === note.id && now.url === url;
            const item = (icon: React.ReactNode, label: string, run: () => void, off = false) => (
              <button type="button" className="menu-item" key={label} disabled={off} onClick={() => { close(); run(); }}>{icon} {label}</button>
            );
            return (
              <div key={url} role="group" aria-label={w?.title ?? hostOf(url)}>
                {list.length > 1 && <p className="menu-title">{w?.title ?? hostOf(url)}</p>}
                {w?.file ? (
                  <>
                    {item(<BookOpen size={17} />, '저장한 페이지 보기', () => open(url))}
                    {item(<Download size={17} />, 'MHTML 파일로 받기', () => save(url, w))}
                    {!note.locked && item(<RotateCw size={17} />, '지금 모습으로 다시 저장', () => void askFull(note.id, url), busy)}
                    {!note.locked && item(<Trash2 size={17} />, '저장한 페이지 지우기', () => window.confirm('저장한 페이지를 지울까요? 원래 사이트가 사라졌으면 되돌릴 수 없습니다.') && void dropPage(note.id, url))}
                  </>
                ) : !note.locked ? item(<Save size={17} />, busy ? '저장하는 중…' : w?.want ? '저장을 기다리는 중' : '페이지 전체 저장 (MHTML)', () => void askFull(note.id, url), busy || !!w?.want)
                  : <p className="dim pad">잠금을 해제하면 저장할 수 있습니다</p>}
                {!note.trashed && item(<Images size={17} />, '페이지 이미지 일괄 저장', () => pics(url))}
                {!note.trashed && !note.locked && (w?.hide ? item(<Eye size={17} />, '썸네일 다시 보이기', () => void showWeb(note.id, url).then(() => webSoon(0))) : item(<Trash2 size={17} />, '썸네일 지우기', () => drop(url)))}
              </div>
            );
          })}
        </div>
      )}
    </PopButton>
  );
}
