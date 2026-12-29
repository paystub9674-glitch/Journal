import type { Tool } from './board';

/* 필기장의 글쇠. 제도의 명령은 AutoCAD의 단축 명령과 같은 글자이고, 친 다음 Space나 Enter로 실행한다. */

/** 고른 것에 하는 일. 고른 것이 없으면 먼저 고르게 한다 */
export type Verb = 'erase' | 'move' | 'copy' | 'turn' | 'flip';
export type Command = { tool: Tool } | { verb: Verb } | { view: 'all' };

const COMMANDS: Record<string, Command> = {
  L: { tool: 'line' }, C: { tool: 'circle' }, DLI: { tool: 'dim' }, I: { tool: 'sym' },
  TR: { tool: 'trim' }, EX: { tool: 'extend' }, F: { tool: 'fillet' },
  DI: { tool: 'dist' }, AA: { tool: 'space' }, P: { tool: 'hand' },
  E: { verb: 'erase' }, M: { verb: 'move' }, CO: { verb: 'copy' }, RO: { verb: 'turn' }, MI: { verb: 'flip' },
  ZE: { view: 'all' }
};
/** 친 글자의 명령. 없으면 null */
export const commandFor = (typed: string): Command | null => COMMANDS[typed.toUpperCase()] ?? null;

/** 고를 것을 묻는 말 */
export const VERBS: Record<Verb, string> = { erase: '지울', move: '옮길', copy: '복사할', turn: '돌릴', flip: '뒤집을' };

/** 필기에서 한 글자로 고르는 도구 */
export const PEN_KEYS: Partial<Record<string, Tool>> = { KeyP: 'pen', KeyH: 'mark', KeyE: 'erase', KeyS: 'lasso' };

/** 누른 글쇠의 영문자. 한글 자판이어도 같은 자리의 글자로 읽는다 */
export const letterOf = (e: { code: string }) => /^Key([A-Z])$/.exec(e.code)?.[1] ?? null;
