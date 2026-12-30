/* 한 바퀴 돌기와 연결을 끊은 뒤의 정리 */
import { allRecs, kvGet, kvSet, updateRec, clearWiki, kvUpdate, allFeeds, editFeed, editRecs } from '../db';
import { pushClaude, type OrderFile } from '../claude';
import { Dropbox } from '../dropbox';
import { sweepLost, updateGone } from '../gone';
import { adoptTune } from '../hand';
import { pushVersions, forgetVersions } from '../history';
import { pushLog, forgetLog } from '../log';
import { takeSealed } from '../back';
import { takeLate } from '../move';
import { keepPacks } from '../pack';
import { SafeBox } from '../safe';
import { bridge } from '../room/bridge';
import { isRoom } from '../room/info';
import { pushLook } from '../room/look';
import { withPast } from '../room/stamp';
import { fill } from '../thin';
import { syncWiki, exportRecords } from '../wiki';
import { META } from './paths';
import { loadMeta, noMeta, pushMeta, type MetaRec } from './meta';
import { apart } from './bad';
import { moveHome, pushFiles, pushNotes } from './notes';
import { pushDeletes, pushGone, pushGraves } from './gone';
import { SHARED, checkShared, pushFeeds } from './shared';
import { pushEdits } from './events';
import { pull, silent, type Follow } from './pull';
import { clearMail, takeMail, type Mailed } from '../mail';

/**
 * 받기 → 올리기. 첨부를 메모보다 먼저 올려 다른 기기에서 빈 사진이 보이지 않게 한다.
 * now: 방금 고친 메모도 기다리지 않고 업무 기록으로 내보낸다.
 * @returns wiki: 업무위키 문서가 바뀌었는지, alerted: 프로그램이 보낸 알림이 적힌 메모, orders: AI가 넣은 메모와 시킨 일, mailed: 메일로 만든 메모의 수
 */
export async function syncOnce(dbx: Dropbox, now = false, on = silent): Promise<{ wiki: boolean; alerted: string[]; orders: OrderFile[]; mailed: number }> {
  if (isRoom(dbx)) return roomRound(dbx, on);
  await moveHome(dbx);
  const { alerted, orders } = await pull(dbx, on);
  const lite = dbx instanceof SafeBox && dbx.place.only;
  let tidyUp: (() => Promise<void>) | null = null;
  if (dbx instanceof SafeBox) await apart('암호화하기 전의 파일', async () => (tidyUp = await takeLate(dbx)));
  else await apart('암호화한 폴더에 남은 파일', async () => (tidyUp = await takeSealed(dbx)));
  await apart(META, () => pushMeta(dbx));
  let mails: Mailed[] = [];
  if (!lite) await apart('메일의 PDF', async () => (mails = await takeMail(dbx, (await loadMeta()).meta.mail, now)));
  await adoptTune();
  for (const x of SHARED) await apart(x.path, () => checkShared(dbx, x));
  await apart('캘린더', () => pushFeeds(dbx));
  await apart('일정 올리기', () => pushEdits(dbx));
  await pushFiles(dbx);
  // 다른 기기가 고친 메모를 받았을 때 고치기 전의 내용도 이미 있게 한다
  await apart('이전 버전', () => pushVersions(dbx));
  // 지웠다는 기록이 메모 파일보다 먼저 가야, 파일이 없어진 것을 본 기기가 까닭을 알 수 있다
  await pushGone(dbx);
  await pushNotes(dbx);
  await pushGone(dbx);
  await pushGraves(dbx);
  await pushGone(dbx);
  await pushDeletes(dbx);
  if (mails.length) await apart('메일의 PDF 치우기', () => clearMail(dbx, mails));
  if (dbx instanceof SafeBox && !lite) await apart('1차 로그인', () => bridge(dbx));
  if (tidyUp) await apart('암호화하기 전의 파일', tidyUp);
  let changed = false;
  if (!lite) await apart('업무위키', async () => {
    changed = await syncWiki(dbx);
    if (await exportRecords(dbx, (await loadMeta()).meta, now)) {
      changed = true;
      await pushNotes(dbx);
    }
  });
  const recs = await allRecs();
  await apart('글 묶음', () => keepPacks(dbx, recs));
  if (!lite) await apart('AI용 사본', async () => pushClaude(dbx, recs.map((r) => r.note), (await loadMeta()).meta, now));
  await apart('메모 기록', () => pushLog(dbx));
  await sweepLost();
  return { wiki: changed, alerted, orders, mailed: mails.filter((m) => m.fresh).length };
}

/** 1차 로그인한 화면은 메모와 파일, 고친 일정만 주고받는다. 폴더 목록이나 지우는 일은 원래 열쇠가 있는 기기의 몫이다 */
async function roomRound(dbx: SafeBox, on: Follow) {
  const got = await pull(dbx, on);
  await apart('일정 올리기', () => pushEdits(dbx));
  await apart('보기 설정', () => pushLook(dbx));
  await pushFiles(dbx);
  await editRecs((await allRecs()).filter((r) => r.dirty).map((r) => r.id), (r) => { const note = withPast(r.note, r.base ?? r.was ?? null); return note === r.note ? undefined : { ...r, note }; });
  await pushNotes(dbx);
  return { wiki: false, mailed: 0, ...got };
}

/** 연결할 때 부른다. 전에 쓰던 계정과 다르면 그 계정에서 하던 일은 잊고, 같으면 끊어 둔 사이 지워진 메모를 가려낼 수 있게 한다. */
export async function moveIn(account: string): Promise<void> {
  const was = await kvGet<string>('account');
  await kvSet('account', account);
  await kvSet('home', !!was && was === account);
  if (!was || was === account) return;
  await kvSet('deletes', []);
  await kvSet('graves', {});
  await kvSet('gone', null);
  for (const r of await allRecs()) if (r.was || r.sent) await updateRec(r.id, (x) => x && { id: x.id, note: x.note, base: x.base, rev: x.rev, dirty: x.dirty });
}

/** 다른 계정에 연결해도 이 기기의 메모가 '지워진 메모'로 취급되지 않도록 동기화 기록을 비운다. 지운 메모의 기록과 지울 차례는 남겨 다시 연결해도 되살아나지 않게 한다. */
export async function forgetRemote() {
  await kvSet('cursor', null);
  await kvSet('wikiCursor', null);
  await kvSet('wikiFound', null);
  await clearWiki();
  await updateGone((r) => ({ ...r, rev: null, dirty: Object.keys(r.gone).length > 0 }));
  await kvSet('bad', {});
  await kvSet('held', null);
  await kvSet('wiped', []);
  await forgetLog();
  await kvSet('claudeSeen', {});
  await kvSet('packs', null);
  await kvSet('claudeAt', null);
  await forgetVersions();
  await kvUpdate<MetaRec>('meta', noMeta(), (r) => ({ ...r, rev: null, dirty: true }));
  for (const x of SHARED) {
    await x.lost();
    await kvSet(x.seen, null);
  }
  for (const f of await allFeeds()) await editFeed(f.id, (r) => ({ ...r, rev: null, dirty: !!r.text }));
  for (const r of await allRecs()) await updateRec(r.id, (x) => x && { ...x, note: fill(x.note, null), base: null, rev: null, dirty: true, lent: undefined, ...(x.base ? { was: x.base } : {}) });
}
