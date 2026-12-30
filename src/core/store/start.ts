/* 앱을 열 때 한 번 하는 일 */
import { file as fileAlert, type Alert } from '../alerts';
import { kvGet, editRecs, allRecs, inMemory, kvSet } from '../db';
import { whenTorn } from '../atrest';
import { allDrafts, dropDraft } from '../draft';
import type { Auth } from '../dropbox';
import { about, report, tell, startFiling, quietly } from '../errors';
import { mark, unbury } from '../gone';
import { loadSafe } from '../keys';
import { calm, watchLine } from '../line';
import { log } from '../log';
import { docText, newNote, isBlank, emptyMeta, type Note, type Meta } from '../model';
import { isNative, isResident, nativeAuth, Native } from '../native';
import { loadMeta, editMeta, loadBad, loadHeld, markSent } from '../sync';
import { saveNote, fixMeta, fixVault, fixSettings } from '../shape';
import { DEFAULTS, set, setSettings, state, toast, type Settings } from './state';
import { findNote, loadFeeds, loadWiki, mutate, reload, rescue, unsent, wake } from './disk';
import { remember, sweepVersions } from './history';
import { addNote, emptyOldTrash, setContent } from './notes';
import { settleAll } from './bells';
import { pushNativeSoon, takeNativeActions, takeNativeFaults } from './phone';
import { readPhone } from './feeds';
import { key, touchVault } from './vault';
import { setBox, setUnfinished, syncNow, syncSoon } from './session';
import { boxFor, showSafe } from './safe';
import { loadKeep } from './keep';

/* ---------- 시작 ---------- */
/** 메모에 옮겨 적기 전에 앱이 꺼졌으면 치던 글을 되살린다 */
export async function restoreDrafts() {
  const back = async () => {
    let later = false;
    for (const d of await allDrafts()) {
      const n = findNote(d.id);
      if (!isNative && Date.now() - d.at < 3000) {
        // 다른 탭에서 지금 치고 있는 글일 수 있다
        later = true;
        continue;
      }
      const typed = { ...(d.title !== undefined ? { title: d.title } : {}), ...(d.content ? { content: d.content, text: docText(d.content) } : {}) };
      if (!n) {
        // 메모가 없어졌으면 치던 글로 다시 만든다
        const note = newNote({ id: d.id, ...typed, editedAt: d.at, updatedAt: Date.now() });
        if (!isBlank(note)) await restored(note);
      } else if (n.locked && d.content) {
        // 치는 사이 다른 기기가 잠근 메모다. 잠금을 풀 때 옮겨 적는다.
        if (!key) continue;
        await setContent(d.id, d.content);
      } else if (d.at > n.editedAt - 3000 && mark({ ...n, ...typed }) !== mark(n)) {
        // 앞 글자를 옮겨 적은 때가 마지막 글자를 친 때보다 조금 늦을 수 있어 몇 초는 너그럽게 본다
        remember(d.id, d.content && docText(d.content).length);
        // 치는 사이 다른 기기가 버린 메모면 글과 함께 되살린다
        await mutate(d.id, (x) => ({ ...x, ...typed, ...(x.trashed ? { trashed: false, trashedAt: null } : {}), editedAt: Math.max(d.at, x.editedAt) }));
      }
      await dropDraft(d.id, d.at);
    }
    return later;
  };
  if (await back()) setTimeout(() => void back(), 3500);
}
/** 없어진 메모에 치던 글을 살린다 */
async function restored(note: Note) {
  await unbury([note.id]);
  await addNote(note);
  await log('kept', [note], '지워진 메모에 쓰던 글이 있어 되살렸습니다');
}
/** 편집 화면이 열린 채 다른 기기가 지운 메모에 쓴 글을 살린다 */
export async function reviveNote(last: Note, typed: Partial<Note>): Promise<void> {
  if (findNote(last.id)) return;
  await restored({ ...last, ...typed, trashed: false, trashedAt: null, editedAt: Date.now(), updatedAt: Date.now() });
  syncSoon();
}

/** Journal을 연다. 메모를 읽지 못하면 화면에 알리고(broken), 읽은 뒤의 일이 잘못되면 적어 두고 계속한다. */
export async function init(): Promise<boolean> {
  about.state = facts;
  try {
    await begin();
    return true;
  } catch (e) {
    report(e, 'Journal 열기');
    if (!state.ready) set({ broken: { error: e, text: tell(e, 'Journal 열기') } });
    return state.ready;
  }
}
/** 오류 기록에 적을 지금의 모습. 메모의 제목이나 글을 넣지 않는다 */
const facts = (): string[] => [
  `메모: ${state.notes.length}개, 폴더 ${state.meta.folders.filter((f) => !f.deleted).length}개`,
  `동기화: ${state.auth ? state.sync.status : '연결 안 함'}${state.sync.at ? `, 마지막 ${Math.round((Date.now() - state.sync.at) / 1000)}초 전` : ''}, 암호화 ${state.safe.on ? (state.safe.room ? '1차 로그인' : '켬') : '끔'}, 잠금 ${state.unlocked ? '풀림' : '잠김'}`
];
/** 오류를 Inbox의 고정한 메모에 적는다 */
const fileFault = async (a: Alert, first: boolean) => {
  // 1차 로그인한 화면에는 보이는 메모만 둔다
  if (inMemory()) return;
  await fileAlert(a, new Set(state.meta.folders.filter((f) => !f.deleted).map((f) => f.id)));
  await reload();
  syncSoon();
  if (first) toast('프로그램 오류가 있어 Inbox에 적어 두었습니다');
};
/** 되지 않아도 메모를 보고 쓰는 데는 지장이 없는 일 */
const soft = (where: string, fn: () => Promise<unknown>): Promise<unknown> => fn().catch((e: unknown) => report(e, `Journal 열기: ${where}`));

/** 8.5까지는 깨진 메모도 받은 그대로 저장했다. 한 번만 살펴 고친다. 그 뒤로는 받을 때마다 살핀다. */
async function checkStored() {
  if ((await kvGet<number>('shaped')) === 1) return;
  let n = 0;
  await editRecs((await allRecs()).map((r) => r.id), (r) => {
    const [note, base] = [saveNote(r.note), r.base && saveNote(r.base)];
    if (!note || (note === r.note && base === r.base)) return undefined;
    n++;
    return { ...r, note, base };
  });
  const { meta } = await loadMeta();
  const good = fixMeta(meta) ?? { ...emptyMeta(), vault: fixVault((meta as Partial<Meta> | null)?.vault) };
  if (good !== meta) await editMeta(() => good);
  await kvSet('shaped', 1);
  if (n) console.info(`모양이 다른 메모 ${n}개를 고쳤습니다`);
}

async function begin() {
  wake();
  whenTorn((e, k) => report(new Error(`이 기기에 저장한 것 ${k}개를 풀지 못해 건너뛰었습니다`, { cause: e }), 'Journal 열기: 저장한 메모'));
  await showSafe();
  const [settings, auth] = await Promise.all([kvGet<Settings>('settings'), kvGet<Auth>('auth')]);
  // 메모를 먼저 보여 주고 동기화는 그 뒤에 시작한다. 그 사이에 연결하지 않은 것처럼 로그인 단추가 스치지 않게 한다
  set({ settings: fixSettings(settings, DEFAULTS), auth: auth ?? null, ...(auth ? { sync: { status: 'busy', at: null, message: '' } } : {}) });
  setUnfinished(!!auth && !(await kvGet('cursor')));
  // 7.0까지는 '최근 수정순'이 처음 값이었다. 한 번만 '최근 작성순'으로 바꾸고, 그 뒤에 직접 고른 것은 그대로 둔다.
  if (settings && !(await kvGet('sort71')) && settings.sort === 'edited') await setSettings({ sort: 'created' });
  await kvSet('sort71', true);
  // 7.2까지는 정렬이 기기마다 하나였다. 이 기기에서 바꿔 둔 것이 있으면 아직 따로 고르지 않은 자리의 정렬로 삼는다.
  if (!(await kvGet('sort73'))) {
    const by = state.settings.sort;
    if (by && by !== 'created') await editMeta((m) => (m.sorts?.some((x) => x.id === '*') ? m : { ...m, sorts: [...(m.sorts ?? []), { id: '*', by, updatedAt: 1 }] }));
    await kvSet('sort73', true);
  }
  if (!state.settings.webFrom) await setSettings({ webFrom: Date.now() });
  await soft('저장한 메모 살피기', checkStored);
  await Promise.all([reload(), soft('업무위키', loadWiki), soft('구독하는 달력', loadFeeds)]);
  // 상주 기기의 페이지는 앱 화면에서 지금 치고 있는 글을 건드리지 않는다
  if (!isResident) await soft('치던 글 되살리기', restoreDrafts);
  await soft('건너뛴 파일', async () => set({ bad: Object.values(await loadBad()), held: await loadHeld() }));
  // 지난번에 창을 닫으면서 올렸을 수 있는 메모
  if (auth) await soft('올린 메모 표시', async () => markSent((await allRecs()).filter((r) => r.dirty).map((r) => r.note)));
  await soft('알림', settleAll);
  if (!isResident) await soft('휴대폰에서 온 일', takeNativeActions);
  if (!auth) await soft('오래된 것 비우기', async () => { await emptyOldTrash(); await sweepVersions(); });
  await soft('이 기기에 있는 첨부', loadKeep);
  set({ ready: true });
  startFiling({ file: fileFault, full: toast });
  if (isNative) void takeNativeFaults().catch(quietly('화면 뒤의 오류 가져오기'));
  void navigator.storage?.persist?.();
  await watchLine();
  if (auth) {
    setBox(await boxFor(auth));
    if (isNative) await soft('뒤쪽 동기화에 연결 넘기기', async () => nativeAuth(auth, await loadSafe()));
    void syncNow();
  }
  pushNativeSoon();
  // 언제 동기화할지는 상주 기기가 스스로 정한다
  if (isResident) return;

  // 창을 닫으면 pagehide 다음에 visibilitychange가 온다. 편집기가 마지막 글자를 넘긴 뒤에 보내도록 두 번 살핀다.
  let leaving = false;
  window.addEventListener('pagehide', () => { leaving = true; rescue(); });
  window.addEventListener('pageshow', (e) => {
    leaving = false;
    // 1차 로그인한 화면을 떠났다가 뒤로 가기로 돌아왔다. 창을 닫은 것과 같게 로그아웃된 화면으로 연다
    if (e.persisted && inMemory()) location.reload();
  });
  // 메모리에만 있는 글은 창을 닫으면 되찾을 수 없다
  window.addEventListener('beforeunload', (e) => { if (inMemory() && unsent.size) e.preventDefault(); });
  const visible = () => document.visibilityState === 'visible';
  document.addEventListener('visibilitychange', () => {
    if (leaving) return rescue();
    if (visible()) {
      void settleAll();
      void takeNativeActions();
      void readPhone();
      if (isNative) void takeNativeFaults().catch(quietly('화면 뒤의 오류 가져오기'));
    }
    // 화면을 떠날 때도 남은 변경을 바로 올린다
    void syncNow();
  });
  window.addEventListener('online', () => void syncNow());
  // PC에서는 다른 창을 보고 있어도 프로그램이 보낸 알림을 받게 1분마다 확인한다. 앱은 화면을 떠나면 SyncWorker가 맡는다.
  // 셀룰러이거나 절전 모드면 2분에 한 번만 한다. 글을 쓰거나 앱을 열거나 당겨서 새로 고치면 바로 한다.
  const quiet = () => Date.now() - (state.sync.at ?? 0) > (calm() ? 115_000 : isNative || visible() ? 0 : 50_000);
  setInterval(() => (visible() || !isNative) && quiet() && void syncNow(), 25_000);
  if (isNative) await Native.addListener('wake', () => { void takeNativeActions(); void syncNow(); });
  if (isNative) {
    await Native.addListener('calendar', () => void readPhone());
    void readPhone();
  }
  for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, touchVault, { passive: true });
}
