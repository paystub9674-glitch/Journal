import { useRef, type CSSProperties, type RefObject } from 'react';
import { setSettings, type Settings } from '../core/store';

/*
 * 칸의 너비를 끌어서 바꾸는 손잡이. 정한 너비는 이 기기에만 남는다(Settings의 sideW, listW, noteW, oneW).
 * 왼쪽 메뉴의 너비는 하나뿐이라 카드형, 목록형, 계층형, 캘린더와 그 밖의 화면이 모두 같은 값을 쓴다.
 */

/** 왼쪽 메뉴를 이보다 좁게 줄이지 않는다(px) */
export const SIDE_MIN = 132;
/** 이보다 좁게 끌면 이름을 빼고 아이콘만 남긴다 */
export const SIDE_ICONS = 60;
export const onlyIcons = (w?: number) => !!w && w < (SIDE_MIN + SIDE_ICONS) / 2;
const LIST_MIN = 180;
const NOTE_MIN = 300;

/** 목록을 아무리 넓혀도 메모가 쓸 자리는 남긴다. 창을 좁혔을 때도 마찬가지다. */
const listCss = (w: number) => `min(${w}px, max(${LIST_MIN}px, 100vw - var(--side-w) - ${NOTE_MIN}px))`;
const px = (w: number) => `${w}px`;

/** 정해 둔 너비를 화면에 알려 준다 */
export const widths = (s: Settings, term: boolean) => ({
  ...(s.sideW ? { '--side-user': px(term ? Math.max(SIDE_MIN, s.sideW) : s.sideW) } : {}),
  ...(s.listW ? { '--list-user': listCss(s.listW) } : {}),
  ...(s.noteW ? { '--note-user': px(s.noteW) } : {}),
  ...(s.oneW ? { '--one-user': px(s.oneW) } : {})
}) as CSSProperties;

interface GripProps {
  cls: string;
  label: string;
  hint: string;
  now: () => number;
  put: (w: number) => void;
  keep: () => void;
  reset: () => void;
  /** 끈 거리의 몇 배만큼 너비가 바뀌는지. 가운데에 놓인 칸은 양쪽으로 함께 늘어나므로 2, 왼쪽 끝의 손잡이는 -2 */
  by?: number;
  /** 화살표로 바꿀 너비 */
  step?: (d: number) => number;
}
function Grip({ cls, label, hint, now, put, keep, reset, by = 1, step }: GripProps) {
  const from = useRef<{ x: number; w: number; id: number } | null>(null);
  const end = (e: React.PointerEvent) => {
    if (from.current?.id !== e.pointerId) return;
    from.current = null;
    e.currentTarget.classList.remove('on');
    keep();
  };
  return (
    <div className={`grip ${cls}`} role="separator" aria-orientation="vertical" aria-label={label} title={hint} tabIndex={0}
      onPointerDown={(e) => {
        // 목록에서 영역을 고르거나 창 바깥을 눌러 닫는 일이 함께 일어나지 않게 한다
        e.stopPropagation();
        if (e.button) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.classList.add('on');
        from.current = { x: e.clientX, w: now(), id: e.pointerId };
      }}
      onPointerMove={(e) => { if (from.current?.id === e.pointerId && e.clientX !== from.current.x) put(from.current.w + (e.clientX - from.current.x) * by); }}
      onPointerUp={end} onPointerCancel={end}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={reset}
      onKeyDown={(e) => {
        const d = { ArrowLeft: -12, ArrowRight: 12 }[e.key];
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        put(step ? step(d) : now() + d);
        keep();
      }} />
  );
}

type Frame = RefObject<HTMLDivElement | null>;

/** 왼쪽 메뉴의 오른쪽 끝. 가장 좁히면 아이콘만 남는다. */
export function SideGrip({ frame, icons, setIcons, least }: { frame: Frame; icons: boolean; setIcons: (on: boolean) => void; least: number }) {
  const now = () => frame.current!.querySelector<HTMLElement>('.side')!.getBoundingClientRect().width;
  return (
    <Grip cls="side-grip" label="왼쪽 메뉴 너비" hint="끌어서 메뉴 너비 바꾸기 (두 번 누르면 처음 너비)" now={now}
      put={(w) => {
        const small = least < SIDE_MIN && onlyIcons(w);
        frame.current!.style.setProperty('--side-user', `${small ? SIDE_ICONS : Math.round(Math.max(SIDE_MIN, w))}px`);
        setIcons(small);
      }}
      // 화면이 좁아 메뉴가 덜 넓어졌으면 보이는 너비를 적어 둔다
      keep={() => void setSettings({ sideW: Math.round(now()) })}
      reset={() => { frame.current!.style.removeProperty('--side-user'); void setSettings({ sideW: undefined }); setIcons(false); }}
      // 가장 좁은 너비와 아이콘만 남은 너비 사이는 건너뛴다
      step={(d) => (d < 0 && now() <= SIDE_MIN ? SIDE_ICONS : icons && d > 0 ? SIDE_MIN : now() + d)} />
  );
}

/** 계층형에서 목록과 메모 사이 */
export function ListGrip({ frame }: { frame: Frame }) {
  const now = () => frame.current!.querySelector<HTMLElement>('.main.split > :first-child')!.getBoundingClientRect().width;
  return (
    <Grip cls="list-grip" label="메모 목록 너비" hint="끌어서 목록 너비 바꾸기 (두 번 누르면 처음 너비)" now={now}
      put={(w) => frame.current!.style.setProperty('--list-user', listCss(Math.round(Math.max(LIST_MIN, w))))}
      keep={() => void setSettings({ listW: Math.round(now()) })}
      reset={() => { frame.current!.style.removeProperty('--list-user'); void setSettings({ listW: undefined }); }} />
  );
}

/** 메모 본문의 끝. 계층형에서는 오른쪽 끝에 하나, 떠오르는 창에서는 양쪽 끝에 하나씩 있다. */
export function NoteGrip({ frame, side }: { frame: Frame; side: 'split' | 'left' | 'right' }) {
  const now = () => (frame.current!.querySelector<HTMLElement>(side === 'split' ? '.main.split > .edit-pane' : '.modal .editor') ?? frame.current!).getBoundingClientRect().width;
  return (
    <Grip cls={`note-grip ${side}`} label="메모 본문 너비" hint="끌어서 메모 너비 바꾸기 (두 번 누르면 처음 너비)" now={now} by={side === 'split' ? 1 : side === 'left' ? -2 : 2}
      put={(w) => frame.current!.style.setProperty('--note-user', `${Math.round(Math.max(NOTE_MIN, w))}px`)}
      keep={() => void setSettings({ noteW: Math.round(now()) })}
      reset={() => { frame.current!.style.removeProperty('--note-user'); void setSettings({ noteW: undefined }); }} />
  );
}

/** 목록형에서 한 줄에 하나씩 놓인 카드의 오른쪽 끝 */
export function OneGrip({ frame }: { frame: Frame }) {
  const now = () => (frame.current!.querySelector<HTMLElement>('.notes.one > *') ?? frame.current!).getBoundingClientRect().width;
  return (
    <Grip cls="one-grip" label="목록형 너비" hint="끌어서 목록 너비 바꾸기 (두 번 누르면 처음 너비)" now={now} by={2}
      put={(w) => frame.current!.style.setProperty('--one-user', `${Math.round(Math.max(NOTE_MIN, w))}px`)}
      keep={() => void setSettings({ oneW: Math.round(now()) })}
      reset={() => { frame.current!.style.removeProperty('--one-user'); void setSettings({ oneW: undefined }); }} />
  );
}
