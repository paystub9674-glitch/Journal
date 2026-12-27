/* 설정: 휴대폰에만 있는 것(Finder, 빠른 메모, 위젯) */
import { Check } from 'lucide-react';
import { useState, useEffect } from 'react';
import { Native, type FinderState } from '../../core/native';
import { useStore, setFinder } from '../../core/store';

/** 갤럭시의 Finder에서 메모를 찾게 한다 */
export function FinderPart() {
  const on = useStore((s) => s.settings.finder);
  const [st, setSt] = useState<FinderState | null>(null);
  useEffect(() => {
    const f = () => void Native.finderState().then(setSt);
    f();
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [on]);
  return (
    <section>
      <h3>휴대폰 검색(Finder)</h3>
      <p>갤럭시 앱 서랍의 검색창(Finder)에서 메모의 제목, 본문, 키워드, 첨부에서 읽은 글자를 찾습니다. 잠겨진 메모와 Deleted에 있는 메모는 나오지 않습니다.</p>
      <label className="check-row"><input type="checkbox" checked={on} onChange={(e) => void setFinder(e.target.checked).then(() => Native.finderState().then(setSt))} /><span className="grow">Finder에서 메모 찾기</span></label>
      {on && st && (
        <>
          <p className="dim">{st.asked ? <><Check size={16} className="inline-ok" /> 메모 {Object.keys(st.marks).length}개를 넣어 두었고, Finder가 {new Date(st.asked).toLocaleString('ko-KR')}에 찾아보았습니다</> : `메모 ${Object.keys(st.marks).length}개를 넣어 두었습니다. Finder가 아직 찾아보지 않았습니다.`}</p>
          {!st.asked && <p className="dim">나오지 않으면 Finder를 열고 오른쪽 위 메뉴의 <b>설정</b>에서 검색할 앱 목록의 <b>Journal</b>을 켜 주세요.</p>}
        </>
      )}
    </section>
  );
}

export function QuickPart() {
  const [msg, setMsg] = useState('');
  return (
    <section>
      <h3>빠른 메모</h3>
      <p className="dim">쓰던 앱 위에 작은 입력창과 자판이 바로 뜨고, 저장하면 Inbox에 넣은 뒤 쓰던 앱으로 돌아갑니다. 앱 잠금을 켜 두었어도 적기만은 묻지 않고 됩니다. One Hand Operation +에서는 동작에 ‘앱 실행’을 고르고 앱 목록에서 ‘빠른 메모’를 고르세요.</p>
      <div className="check-row">
        <span className="grow"><b>바로가기</b> <span className="dim">Journal 아이콘을 길게 눌러도 나옵니다</span></span>
        <button type="button" className="btn ghost" aria-label="빠른 메모 바로가기 놓기" onClick={() => void Native.pinQuick().then((r) => setMsg(r.ok ? '' : 'Journal 아이콘을 길게 누르고 ‘빠른 메모’를 끌어서 홈 화면에 놓아 주세요'))}>홈 화면에 놓기</button>
      </div>
      {msg && <p>{msg}</p>}
    </section>
  );
}

const WIDGETS = [
  ['all', '한눈에', '오늘 알림과 일정, 앞으로 2주 일정, 고정 메모'],
  ['today', '오늘', '오늘 알림과 일정, 아직 확인하지 않은 알림'],
  ['plan', '일정', '오늘부터 2주 동안의 일정'],
  ['pins', '고정 메모', 'Inbox 맨 위에 고정한 메모']
] as const;
export function WidgetPart() {
  const [msg, setMsg] = useState('');
  const pin = async (kind: (typeof WIDGETS)[number][0]) =>
    setMsg((await Native.pinWidget({ kind })).ok ? '' : '홈 화면의 빈 곳을 길게 누르고 위젯에서 Journal을 골라 주세요');
  return (
    <section>
      <h3>홈 화면 위젯</h3>
      <p className="dim">어느 위젯에나 새 메모, 스케치, 사진 단추가 있습니다. 잠겨진 메모는 제목만 보입니다.</p>
      {WIDGETS.map(([kind, name, what]) => (
        <div className="check-row" key={kind}>
          <span className="grow"><b>{name}</b> <span className="dim">{what}</span></span>
          <button type="button" className="btn ghost" aria-label={`${name} 위젯 놓기`} onClick={() => void pin(kind)}>홈 화면에 놓기</button>
        </div>
      ))}
      {msg && <p>{msg}</p>}
    </section>
  );
}
