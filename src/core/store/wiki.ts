/* 업무위키 */
import type { WikiFile } from '../db';
import { fetchWiki, saveWiki } from '../wiki';
import { channel, loadWiki } from './disk';
import { online, syncSoon } from './session';

export async function openWiki(f: WikiFile): Promise<string> {
  const text = await (f.text !== null ? f.text : fetchWiki(online(), f));
  if (f.text === null) await loadWiki();
  return text;
}
export async function editWiki(f: WikiFile, text: string) {
  await saveWiki(online(), f, text);
  await loadWiki();
  channel?.postMessage('wiki');
  syncSoon();
}
