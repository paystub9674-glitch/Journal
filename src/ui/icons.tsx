import { Archive } from 'lucide-react';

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
