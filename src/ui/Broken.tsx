import { useState } from 'react';
import { copyOf } from '../core/errors';

/** 이 기기의 저장소를 열지 못했다. 메모가 없는 것처럼 빈 화면을 보이지 않고 까닭과 할 일을 알린다. */
export function Broken({ error, text }: { error: unknown; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const all = copyOf(error, 'Journal 열기');
    try {
      await navigator.clipboard.writeText(all);
    } catch {
      window.prompt('아래 내용을 복사해 주세요', all);
    }
    setCopied(true);
  };
  return (
    <div className="fence whole" role="alert">
      <p><b>메모를 열지 못했습니다</b></p>
      <p>{text}</p>
      <p className="dim">메모가 지워진 것은 아닙니다. 드롭박스에 연결했다면 올려 둔 메모도 그대로 있습니다. 다른 탭이나 창에 열린 Journal을 모두 닫고 다시 시도해 주세요. 사생활 보호 창에서는 저장소를 쓸 수 없는 브라우저도 있습니다.</p>
      <div className="fence-row">
        <button type="button" className="btn" onClick={() => location.reload()}>다시 시도</button>
        <button type="button" className="btn ghost" onClick={() => void copy()}>{copied ? '복사했습니다' : '오류 내용 복사'}</button>
      </div>
    </div>
  );
}
