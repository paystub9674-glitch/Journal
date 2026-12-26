import type { LucideIcon } from 'lucide-react';
import { useHold } from '../ui/hold';

/** 도구줄의 단추 하나. 길게 누르면 그 도구의 설정이 펼쳐진다. */
export function KitKey({ label, name = label, icon: I, on, lit, tint, open, tap, hold }: {
  /** 보조 기술이 읽는 이름 */
  label: string;
  /** 단추에 보이는 이름 */
  name?: string;
  icon: LucideIcon;
  /** 지금 쓰는 도구 */
  on?: boolean;
  /** 도구가 아니라 켜고 끄는 것이면 켜져 있는지 */
  lit?: boolean;
  /** 지금 쓰는 색 */
  tint?: string;
  /** 설정이 펼쳐져 있다 */
  open?: boolean;
  tap: () => void;
  hold: () => void;
}) {
  return (
    <button type="button" className={[on && 'on', lit !== undefined && 'flip', lit && 'lit'].filter(Boolean).join(' ')} aria-label={label} aria-pressed={!!(on || lit)} title={label} data-close={open ? '' : undefined} {...useHold(tap, hold)}>
      <I size={23} /><span>{name}</span>{tint && <i style={{ background: tint }} />}
    </button>
  );
}
