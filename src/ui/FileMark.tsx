/* 첨부가 이 기기에 없거나 받는 중일 때만 크기 옆에 보이는 표시 */
import { Cloud, CloudOff, CloudUpload } from 'lucide-react';
import { fileIdsOf, PAPER, type Attachment } from '../core/model';
import { sendNow, useWhere } from '../core/store';

export const fileSize = (n: number) =>
  n < 1024 ? `${n}B` : n < 1048576 ? `${Math.round(n / 1024)}KB` : `${(n / 1048576).toFixed(1)}MB`;

/** 받은 만큼 채워지는 작은 원 */
const Pie = ({ at }: { at: number }) => <span className="pie" style={{ '--at': `${at}%` } as React.CSSProperties} aria-hidden />;

/** @param size 크기를 적지 않을 때는 빈 글 */
export function Whereis({ ids, size }: { ids: readonly string[]; size: string }) {
  const where = useWhere(ids);
  if (typeof where === 'number') return <span className="file-size file-at" role="status" title="받는 중"><Pie at={where} />{where}%</span>;
  if (where === 'none') return <span className="file-size file-at" title="이 기기에 아직 없습니다. 누르면 받습니다"><Cloud size={14} aria-label="이 기기에 없음" />{size}</span>;
  if (where === 'absent') return <span className="file-size file-at" title="붙인 기기가 Wi-Fi에 연결되면 올라옵니다"><CloudOff size={14} />아직 올라오지 않음</span>;
  if (where === 'held')
    return (
      <span className="file-size file-at" title="셀룰러 데이터를 아끼려고 Wi-Fi를 기다립니다">
        {size}<CloudUpload size={14} />Wi-Fi에서 올림
        <button type="button" className="send-now" contentEditable={false} onClick={(e) => { e.stopPropagation(); sendNow([...ids]); }}>지금 올리기</button>
      </span>
    );
  return size ? <span className="file-size">{size}</span> : null;
}
export const FileMark = ({ a }: { a: Attachment }) => <Whereis ids={fileIdsOf(a)} size={a.mime === PAPER ? '' : fileSize(a.size)} />;
