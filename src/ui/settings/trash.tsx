/* 지운 메모를 Deleted에 두는 기간 */
import { keepDays, KEEPS, keepText, trashExpired } from '../../core/model';
import { getState, setKeep, toast, useStore } from '../../core/store';

export function TrashPart() {
  const days = useStore((s) => keepDays(s.meta));
  const pick = async (to: number) => {
    // 기간을 줄이면 이미 그보다 오래된 메모는 그 자리에서 지워진다
    const gone = getState().notes.filter((n) => trashExpired(n, to)).length;
    if (gone && !window.confirm(`Deleted에 넣은 지 ${keepText(to)}이 넘은 메모가 ${gone}개 있습니다. 기간을 바꾸면 바로 완전히 지워지고 되살릴 수 없습니다. 바꿀까요?`)) return;
    await setKeep(to);
    toast(to ? `지운 메모를 ${keepText(to)} 동안 둡니다` : '지운 메모를 직접 비울 때까지 둡니다');
  };
  return (
    <section>
      <h3>삭제한 메모</h3>
      <div className="check-row">
        <span className="grow">Deleted에 두는 기간</span>
        <select value={days} aria-label="Deleted에 두는 기간" onChange={(e) => void pick(Number(e.target.value))}>
          {(KEEPS.some(([d]) => d === days) ? KEEPS : [...KEEPS, [days, keepText(days)] as [number, string]]).map(([d, t]) => <option key={d} value={d}>{t}</option>)}
        </select>
      </div>
      <p className="dim">지운 날부터 셉니다. 드롭박스로 이어진 모든 기기에 똑같이 적용됩니다.</p>
    </section>
  );
}
