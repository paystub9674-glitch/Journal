import { Archive } from 'lucide-react';

/** 밀 때 뒤에 드러나는 그림. 보관함과, 보관함에서 꺼내기 */
export const SLIDES = {
  away: ['M4 3h16a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z', 'M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8', 'M10 12h4'],
  out: ['M4 3h16a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z', 'M4 8v11a2 2 0 0 0 2 2h2', 'M20 8v11a2 2 0 0 1-2 2h-2', 'm9 15 3-3 3 3', 'M12 12v9']
};

/**
 * 보관함. 보관하기 전은 다른 단추처럼 선으로 그리고, 보관한 뒤에는 안을 채우되 뚜껑의 틈과 손잡이는 뚫어 바탕이 비친다.
 * 다 채우면 무슨 그림인지 알아보기 어렵다.
 */
export function ArchiveIcon({ size, on }: { size: number; on?: boolean }) {
  if (!on) return <Archive size={size} />;
  return (
    <svg className="lucide lucide-archive" xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="1" y="2" width="22" height="7" rx="2" fill="currentColor" />
      <path fill="currentColor" fillRule="evenodd" d="M4 10.2h16a1 1 0 0 1 1 1V19a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-7.8a1 1 0 0 1 1-1ZM9.6 13.3a1.1 1.1 0 0 0 0 2.2h4.8a1.1 1.1 0 0 0 0-2.2Z" />
    </svg>
  );
}
