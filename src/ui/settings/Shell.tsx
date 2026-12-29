/* 설정 창의 틀과 탭 */
import { Palette, Cloud, NotebookPen, CalendarDays, Bell, LockKeyhole, FileSearch, Archive, MessageCircleQuestion, Smartphone, Keyboard, ArrowLeft, X, type LucideIcon } from 'lucide-react';
import { useCallback, useState, useEffect, useRef } from 'react';
import { isNative } from '../../core/native';
import { useStore, setSettings, type Theme } from '../../core/store';
import { BackupPart } from '../BackupPart';
import { useDevice } from '../device';
import { TwinPart, LostPart, LogPart } from '../FindPart';
import { TrashPart } from './trash';
import { FingerPart } from '../FingerPart';
import { FeedSettings } from '../FeedSettings';
import { KEY_GROUPS } from '../keys';
import { TidySettings } from '../TidySettings';
import { Backdrop } from '../Modal';
import { GooglePart } from '../GooglePart';
import { SafePart } from '../SafePart';
import { VersionPart } from '../UpdatePart';
import { WebLockPart } from '../WebLockSettings';
import { BadPart, ClaudePart, DevicePart, DropboxPart } from './sync';
import { AlertPart, HeardPart, NotifyPart } from './bells';
import { FinderPart, QuickPart, WidgetPart } from './phone';
import { KeepPart, ReadPart, SamsungPart, WebPart } from './notes';
import { VaultPart } from './vault';

export type SettingPart = 'keys' | 'cal' | 'sync' | 'safe' | 'find';
type Tab = 'look' | 'sync' | 'notes' | 'cal' | 'bell' | 'safe' | 'find' | 'backup' | 'claude' | 'phone' | 'keys';
const TABS: [Tab, string, LucideIcon, string][] = [
  ['look', '일반', Palette, '화면 테마, 버전'],
  ['sync', '동기화', Cloud, '드롭박스, 이 기기의 이름'],
  ['notes', '메모', NotebookPen, '웹페이지 저장, 글자 인식'],
  ['cal', '캘린더', CalendarDays, '보여 줄 캘린더와 구독'],
  ['bell', '알림', Bell, '알림 허용, 프로그램 알림'],
  ['safe', '잠금과 암호화', LockKeyhole, '드롭박스 암호화, 메모와 앱 잠금'],
  ['find', '찾기와 복구', FileSearch, '중복 메모, 사라진 메모, 삭제한 메모'],
  ['backup', '백업과 가져오기', Archive, 'zip과 구글 드라이브, 구글 킵, 삼성 노트'],
  ['claude', 'Claude', MessageCircleQuestion, '업무위키 정리, 묻기'],
  ...(isNative ? [['phone', '휴대폰', Smartphone, '빠른 메모, 위젯, Finder'] as [Tab, string, LucideIcon, string]] : []),
  ['keys', '단축키', Keyboard, '자판으로 쓰는 법']
];

/**
 * 비슷한 것끼리 탭으로 나눈 설정. 넓은 화면은 왼쪽에 탭을 두고, 휴대폰은 목록에서 골라 들어간다.
 * @param part 바로 열 탭
 * @param inner 휴대폰의 뒤로 가기가 먼저 부른다. 목록으로 돌아갔으면 true
 */
export function Settings({ part, inner, open, close }: { part?: SettingPart; inner: React.RefObject<(() => boolean) | null>; open: (id: string) => void; close: () => void }) {
  const theme = useStore((s) => s.settings.theme);
  const off = useStore((s) => s.sync.status === 'off' || s.sync.status === 'lost');
  const bad = useStore((s) => s.bad.length > 0 || s.sync.status === 'error' || s.sync.status === 'lost');
  const { phone } = useDevice();
  /** 암호화한 메모만 연결한 기기에는 메모 전체를 다루는 것과 Claude에 관한 것이 없다 */
  const lite = useStore((s) => s.safe.lite);
  const room = useStore((s) => !!s.safe.room);
  const tabs = room ? TABS.filter(([k]) => ['look', 'sync', 'keys'].includes(k)) : lite ? TABS.filter(([k]) => !['find', 'backup', 'claude'].includes(k)) : TABS;
  /** 고른 폴더만 연 화면에 없는 탭은 동기화로 연다 */
  const allow = useCallback((k: Tab): Tab => (room && !['look', 'sync', 'keys'].includes(k) ? 'sync' : k), [room]);
  const [tab, setTab] = useState<Tab | null>((part && allow(part)) ?? (off ? 'sync' : null));
  useEffect(() => { if (part) setTab(allow(part)); }, [part, allow]);
  const at = tab ?? (phone ? null : 'look');
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => { scroll.current?.scrollTo(0, 0); }, [at]);
  useEffect(() => {
    inner.current = () => { if (!phone || !tab) return false; setTab(null); return true; };
    return () => { inner.current = null; };
  });
  const name = TABS.find(([k]) => k === at)?.[1];
  const move = (e: React.KeyboardEvent) => {
    const to = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!to) return;
    e.preventDefault();
    const i = (tabs.findIndex(([k]) => k === at) + to + tabs.length) % tabs.length;
    setTab(tabs[i][0]);
    (e.currentTarget.children[i] as HTMLElement).focus();
  };
  return (
    <Backdrop close={close}>
      <div className="settings tabs" role="dialog" aria-label="Setting" data-at={at ?? undefined}>
        <div className="editor-top">
          {phone && at && <button type="button" className="icon" onClick={() => setTab(null)} aria-label="설정 목록" title="설정 목록"><ArrowLeft size={20} /></button>}
          <h2 className="grow">{phone && name ? name : 'Setting'}</h2>
          <button type="button" className="icon" onClick={close} aria-label="닫기"><X size={20} /></button>
        </div>
        <div className="settings-body">
          {(!phone || !at) && (
            <div className="settings-tabs" role={phone ? undefined : 'tablist'} aria-orientation={phone ? undefined : 'vertical'} aria-label="설정 갈래" onKeyDown={phone ? undefined : move}>
              {tabs.map(([k, l, Icon, what]) => (
                <button type="button" key={k} role={phone ? undefined : 'tab'} aria-selected={phone ? undefined : at === k} tabIndex={phone || at === k ? 0 : -1} className={at === k ? 'on' : ''} onClick={() => setTab(k)}>
                  <Icon size={18} /><span className="grow">{l}{phone && <small className="dim">{what}</small>}</span>{k === 'sync' && bad && <i className="dot-bad" aria-label="확인할 것이 있습니다" />}
                </button>
              ))}
            </div>
          )}
          {at && (
            <div className="settings-scroll" ref={scroll} role={phone ? undefined : 'tabpanel'} aria-label={name}>
              {at === 'look' && (
                <>
                  <section>
                    <h3>화면</h3>
                    <div className="seg themes" role="group" aria-label="화면 테마">
                      {([['system', '기기 설정대로'], ['light', '밝게'], ['dark', '어둡게']] as [Theme, string][]).map(([t, l]) => (
                        <button type="button" key={t} className={theme === t ? 'on' : ''} aria-pressed={theme === t} onClick={() => void setSettings({ theme: t })}>{l}</button>
                      ))}
                    </div>
                  </section>
                  <VersionPart />
                </>
              )}
              {at === 'sync' && <><DropboxPart /><BadPart />{!room && <DevicePart />}</>}
              {at === 'notes' && <><WebPart /><ReadPart /></>}
              {at === 'cal' && <FeedSettings />}
              {at === 'bell' && <><NotifyPart />{isNative && <HeardPart />}{!lite && <AlertPart />}</>}
              {at === 'safe' && <><SafePart toBackup={() => setTab('backup')} /><VaultPart />{!isNative && <WebLockPart />}{isNative && <FingerPart />}</>}
              {at === 'find' && <><TrashPart /><TwinPart open={open} /><LostPart open={open} /><LogPart open={open} /></>}
              {at === 'backup' && <><BackupPart /><GooglePart /><KeepPart /><SamsungPart /></>}
              {at === 'claude' && <><TidySettings /><ClaudePart /></>}
              {at === 'phone' && <><QuickPart /><WidgetPart /><FinderPart /></>}
              {at === 'keys' && <KeysPart />}
            </div>
          )}
        </div>
      </div>
    </Backdrop>
  );
}

/** 단축키 소개. Ctrl+/로도 연다. */
const KeysPart = () => KEY_GROUPS.map((g) => (
  <section key={g.title} className="key-group">
    <h3>{g.title}</h3>
    <dl className="keys">{g.keys.map(([k, what]) => <div key={k}><dt>{k}</dt><dd>{what}</dd></div>)}</dl>
  </section>
));
