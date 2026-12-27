import type { Stroke } from '../src/sheet/ink';
export function random(seed: number): { u: () => number; n: () => number };
export function writer(seed: number, habit?: number): (text: string, o?: { seed?: number; wobble?: number; size?: number; x?: number; y?: number; at?: number; id?: string }) => Stroke[];
