import { Backdrop } from './Modal';

/** 드롭박스의 파일을 고치고 닫을 때 어떻게 할지 묻는다 */
export function AskSave({ name, busy, only, save, drop, close }: {
  name: string;
  busy: boolean;
  /** 원본에는 저장할 수 없고 따로 저장하는 것만 되는 까닭 */
  only?: string;
  save: (beside: boolean) => void;
  drop: () => void;
  close: () => void;
}) {
  return (
    <Backdrop close={busy ? () => {} : close}>
      <div className="ask-save" role="dialog" aria-label="저장할지 묻기">
        <h2>고친 것을 저장할까요?</h2>
        <p className="dim">{only ?? `드롭박스의 ‘${name}’에 저장합니다. 원본을 그대로 두려면 따로 저장하세요.`}</p>
        {!only && <button type="button" className="btn" disabled={busy} onClick={() => save(false)}>{busy ? '저장하는 중…' : '이 파일에 저장'}</button>}
        <button type="button" className={only ? 'btn' : 'btn ghost'} disabled={busy} onClick={() => save(true)}>{only && busy ? '저장하는 중…' : '따로 저장'}</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={drop}>저장하지 않기</button>
        <button type="button" className="btn ghost" data-close disabled={busy} onClick={close}>계속 쓰기</button>
      </div>
    </Backdrop>
  );
}
