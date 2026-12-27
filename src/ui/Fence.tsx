import { Component, type ErrorInfo, type ReactNode } from 'react';
import { copyOf, report } from '../core/errors';
import { isOffline } from '../core/net';

interface Props {
  /** 화면의 어느 부분인지. 오류 기록에 적힌다 */
  where: string;
  children: ReactNode;
  /** 닫을 수 있는 창이면 닫는 일 */
  close?: () => void;
  /** 이 값이 바뀌면 다시 그려 본다. 다른 메모로 옮겨 갔을 때 앞 메모의 오류가 남지 않게 한다 */
  of?: unknown;
  /** close가 있어도 화면을 덮지 않고 제자리에 보인다 */
  inline?: boolean;
  /** 카드 하나처럼 작은 자리 */
  small?: boolean;
  /** 없어도 되는 자리. 오류가 나면 아무것도 보이지 않는다 */
  hide?: boolean;
  /** 앱 전체. 다시 여는 대신 새로 고친다 */
  whole?: boolean;
}
interface State { error: unknown; bad: boolean; parts: string; copied: boolean }
const fine: State = { error: null, bad: false, parts: '', copied: false };

/** 화면의 한 부분에서 오류가 나도 나머지는 그대로 쓸 수 있게 막는다 */
export class Fence extends Component<Props, State> {
  override state = fine;
  static getDerivedStateFromError = (error: unknown): Partial<State> => ({ error, bad: true });
  override componentDidCatch(error: unknown, info: ErrorInfo) {
    this.setState({ parts: info.componentStack ?? '' });
    report(error, `화면 그리기: ${this.props.where}`, info.componentStack ?? '');
  }
  override componentDidUpdate(old: Props) {
    if (this.state.bad && old.of !== this.props.of) this.setState(fine);
  }
  copy = async () => {
    const text = copyOf(this.state.error, `화면 그리기: ${this.props.where}`, this.state.parts);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // 클립보드를 쓸 수 없는 브라우저에서는 글을 골라 직접 복사한다
      window.prompt('아래 내용을 복사해 주세요', text);
    }
    this.setState({ copied: true });
  };
  override render() {
    if (!this.state.bad) return this.props.children;
    const { small, whole, close, hide, inline } = this.props;
    if (hide) return null;
    const off = isOffline(this.state.error);
    const again = () => (whole ? location.reload() : this.setState(fine));
    if (small) return <button type="button" className="fence small" onClick={(e) => { e.stopPropagation(); again(); }}>보여 주지 못했습니다. 눌러서 다시 열기</button>;
    return (
      <div className={`fence${whole ? ' whole' : close && !inline ? ' over' : ''}`} role="alert">
        <p><b>{off ? '인터넷이 끊겨 화면을 받지 못했습니다' : '이 부분을 보여 주지 못했습니다'}</b></p>
        <p className="dim">{off ? '연결된 뒤 다시 열어 주세요.' : '적어 둔 메모는 그대로 있습니다. 오류 내용은 Inbox의 메모에도 적어 둡니다.'}</p>
        <div className="fence-row">
          <button type="button" className="btn" onClick={again}>{whole ? 'Journal 다시 시작' : '다시 열기'}</button>
          {!off && <button type="button" className="btn ghost" onClick={() => void this.copy()}>{this.state.copied ? '복사했습니다' : '오류 내용 복사'}</button>}
          {close && <button type="button" className="btn ghost" onClick={close}>닫기</button>}
        </div>
      </div>
    );
  }
}
