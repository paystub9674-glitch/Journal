/* 글자 수를 자세히 보여 주는 작은 창 */
import { useMemo } from 'react';
import { say, tallyOf } from '../core/letters';

export function LetterList({ text }: { text: string }) {
  const t = useMemo(() => tallyOf(text), [text]);
  const rows: [string, string][] = [
    ['띄어쓰기 포함', `${say(t.all)}자`],
    ['띄어쓰기 제외', `${say(t.bare)}자`],
    ['단어', `${say(t.words)}개`],
    ['줄', `${say(t.lines)}줄`],
    ['문단', `${say(t.paras)}개`],
    ['바이트 (한글 2, EUC-KR)', `${say(t.euc)}B`],
    ['바이트 (한글 3, UTF-8)', `${say(t.utf8)}B`],
    ['200자 원고지', `${say(t.sheets)}매`]
  ];
  return (
    <div className="letter-list">
      <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <p className="dim">빈 줄과 줄바꿈은 세지 않습니다. 빈 줄로 나뉜 것을 한 문단으로 봅니다.</p>
    </div>
  );
}
