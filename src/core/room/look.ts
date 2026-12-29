/* 1차 로그인한 화면의 보기 설정. 그 화면은 닫을 때 모두 지우므로 방에 적어 두었다가 다음에 다시 쓴다 */
import { kvGet, kvSet } from '../db';
import type { SafeBox } from '../safe';
import { fixSettings, isObj, readJson } from '../shape';
import type { Settings } from '../store/state';
import { LOOK } from './info';

type Look = Pick<Settings, 'calView' | 'calOff' | 'presetOff'>;
const textOf = ({ calView, calOff, presetOff }: Look) => JSON.stringify({ calView, calOff, presetOff });
/** 방을 열 때 지난번 설정을 얹고, 지금의 것을 적어 두어 바뀌었을 때만 올린다 */
export async function wearLook(settings: Settings, text: string | null): Promise<Settings> {
  const { calView, calOff, presetOff } = fixSettings({ ...settings, ...readJson(text, (v) => (isObj(v) ? v : null)) }, settings);
  const next = { ...settings, calView, calOff, presetOff };
  await kvSet('look', textOf(next));
  return next;
}
/** 바뀐 보기 설정을 방에 적는다. 두 화면에서 바꾸면 나중 것이 남는다 */
export async function pushLook(far: SafeBox): Promise<void> {
  const now = await kvGet<Settings>('settings');
  const text = now && textOf(now);
  if (!text || (await kvGet<string>('look')) === text) return;
  await far.put(LOOK, text, { mode: 'overwrite' });
  await kvSet('look', text);
}
