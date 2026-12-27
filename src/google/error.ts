/**
 * cancel: 사용자가 그만두었다. login: 다시 로그인해야 한다. full: 드라이브가 가득 찼다. net: 인터넷이 끊겼거나 구글이 답하지 않는다.
 * setup: 구글 쪽 준비가 덜 되었다. limit: 하루 한도를 넘었다. bad: 이 파일 하나의 문제.
 */
export type Trouble = 'cancel' | 'login' | 'full' | 'net' | 'setup' | 'limit' | 'bad';
export class GoogleError extends Error {
  constructor(readonly kind: Trouble, message: string, readonly status = 0) {
    super(message);
  }
}
