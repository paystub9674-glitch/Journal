import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { beforeTurn } from './device';

/*
 * 메모 하나를 담는 틀. 기기를 돌리면 메모가 전체 화면과 옆 칸 사이를 오가는데, 그때 편집기를 새로 만들면
 * 커서와 실행 취소 내역을 잃고 펼쳐 둔 도면이 닫힌다. 그래서 편집기는 그대로 두고 틀째 옮긴다.
 */
const host = document.createElement('div');
host.className = 'editor-host';
export const hosted = (editor: ReactNode) => createPortal(editor, host);

/** 글이 굴러가는 곳. 낮은 화면에서는 도구 줄까지 통째로 굴러간다(styles.css). */
const scrollers = () => [...host.querySelectorAll('.editor-scroll, .editor')];

/** 화면을 다시 그리기 바로 전의 커서와 읽던 자리. 옛 자리에서 떼어 내는 순간 잃으므로 미리 적어 둔다. */
let kept: { focus: HTMLElement | null; top: number } | null = null;
beforeTurn(() => {
  const el = document.activeElement as HTMLElement | null;
  kept = { focus: host.contains(el) ? el : null, top: scrollers().reduce((n, s) => n + s.scrollTop, 0) };
  setTimeout(() => (kept = null));
});

/** 편집기 틀을 놓을 자리 */
export function EditorSlot() {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    box.current!.append(host);
    if (!kept) return;
    const { top } = kept;
    for (const s of scrollers()) s.scrollTop = top;
    kept.focus?.focus({ preventScroll: true });
  }, []);
  return <div className="slot" ref={box} />;
}
