/* 문제 있는 파일. 하나가 깨졌다고 나머지까지 멈추지 않게 따로 적어 둔다 */
import { kvGet, kvUpdate } from '../db';
import { DbxError } from '../dropbox';
import { PAPER, type Note } from '../model';
import { SealError } from '../safe';
import { Broken, fixNote } from '../shape';

/* ---------- 문제 있는 파일 ---------- */
export interface Bad {
  /** 드롭박스 안의 경로나 하던 일의 이름 */
  path: string;
  at: number;
  why: string;
}
export const loadBad = async () => (await kvGet<Record<string, Bad>>('bad')) ?? {};
export const markBad = async (path: string, e: unknown) => {
  const why = e instanceof Error ? e.message : String(e);
  console.warn(path, e);
  if ((await loadBad())[path]?.why === why) return;
  await kvUpdate<Record<string, Bad>>('bad', {}, (b) => ({ ...b, [path]: { path, at: Date.now(), why } }));
};
const clearBad = async (path: string) => {
  if ((await loadBad())[path]) await kvUpdate<Record<string, Bad>>('bad', {}, ({ [path]: _, ...rest }) => rest);
};
/** 그 파일만의 문제인지. 인터넷이 끊겼거나 저장 공간이 없는 것처럼 다른 파일도 마찬가지면 아니다. */
export const onlyThis = (e: unknown) => e instanceof Broken || e instanceof SealError || (e instanceof DbxError && (e.status === 409 || e.status === 413) && !/insufficient_space|too_many/.test(e.summary));
/** 파일 하나나 일 하나가 잘못되어도 나머지는 계속한다. 다음에 잘 되면 표시를 지운다. */
export async function apart(path: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
    await clearBad(path);
  } catch (e) {
    if (!onlyThis(e)) throw e;
    await markBad(path, e);
  }
}

/** 3.0까지는 필기만 한 종이를 다른 이름으로 적었다 */
export const parse = async (b: Blob): Promise<unknown> => {
  const text = (await b.text()).replaceAll('application/x-rememo-paper', PAPER);
  try {
    return JSON.parse(text);
  } catch {
    throw new Broken('파일의 내용이 깨져 있어 읽을 수 없습니다');
  }
};
export const parseNote = async (b: Blob): Promise<Note> => fixNote(await parse(b));
