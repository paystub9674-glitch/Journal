import type { Buffer } from 'node:buffer';
export interface MockFile { path: string; id: string; rev: string; at: string; data: Buffer<ArrayBuffer> }
export interface MockState {
  failNext: number;
  pageSize: number;
  token: string;
  revoked: number;
  /** 인터넷이 끊긴 것. before: 닿기 전에, after: 드롭박스는 처리했지만 답을 받지 못했다 */
  cut?: (url: string) => 'before' | 'after' | string | null | undefined;
  before?: (url: string, arg: never, body: Buffer) => unknown;
  delay?: number | ((url: string, arg: string) => number);
  box?: string;
  relayDown?: boolean | string;
  appLost?: boolean;
  trace?: (line: string) => void;
  realRevoke?: boolean;
  noRev?: boolean;
  [more: string]: unknown;
}
export interface Mock {
  url: string;
  files: Map<string, MockFile>;
  calls: string[];
  state: MockState;
  relay: Map<string, unknown>;
  put(path: string, body: string | Uint8Array, id?: string): MockFile;
  move(from: string, to: string): unknown;
  /** @param onlyTop 폴더째 지우면 드롭박스는 안의 것을 따로 알리지 않는다 */
  removePath(path: string, onlyTop?: boolean): boolean;
  reset(): void;
  text(path: string): string;
  // 시험마다 다른 모양을 읽으므로 타입을 정하지 않는다
  json(path: string): any;
  close(): void;
}
export const contentHash: (b: Uint8Array) => string;
export function startMock(port?: number): Promise<Mock>;
