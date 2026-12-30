import { backupLate } from '../core/model';
import { useStore } from '../core/store';

/** 어느 기기에서도 한 달 넘게 백업하지 않았으면 메뉴에 보일 말. 아직 다른 기기의 소식을 받는 중이면 기다린다 */
export const useBackupLate = () => useStore((s) => {
  if (!s.ready || s.safe.room || s.first || (s.auth && !s.sync.at && s.sync.status === 'busy')) return '';
  const late = backupLate(s.meta, s.notes);
  return !late ? '' : late.never ? '아직 안 함' : `${late.days}일 전`;
});
