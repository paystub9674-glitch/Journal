/* 리마인더 */
import { isHidden } from '../hide';
import type { Reminder, Repeat, Rule, Note } from '../model';
import { onceAt, longWhen, fromTodos } from '../bells';
import { nameOf } from '../calendar';
import { makeReminder, moveRest, moveOnce, formatWhen, nextDue, settle } from '../reminders';
import { state, toast } from './state';
import { findNote, mutate, revs } from './disk';
import { patchNotes } from './notes';
import { keep } from './asked';
import { unfinished } from './session';

/* ---------- 알림 ---------- */
/** 이 기기를 켠 뒤 사람이 알림을 건 메모 */
export const belled = new Set<string>();
export const setReminder = (id: string, reminder: Reminder) => (belled.add(id), mutate(id, (n) => ({ ...n, reminder, snoozeAt: null, firedAt: null })));
/** Claude가 시킨 알림. 시각이 지났거나 규칙에 맞는 때가 더 없으면 적힌 시각에 울린 것으로 본다. */
export const bellFor = (o: { at?: number | null; repeat: Repeat; rule?: Rule }): Reminder | null =>
  o.at ? (makeReminder(o.at, o.repeat, o.rule, Date.now()) ?? { start: o.at, at: o.at, repeat: 'none' }) : null;
/** 메모를 달력의 날짜에 놓았다. 걸어 둔 리마인더가 있으면 바꾼다. */
export async function remindNotes(ids: string[], at: number) {
  const before = ids.flatMap((id) => { const n = findNote(id); return n && !n.trashed ? [{ id, was: keep(n, 'reminder', 'snoozeAt', 'firedAt') }] : []; });
  if (!before.length) return;
  await Promise.all(before.map(({ id }) => setReminder(id, onceAt(at))));
  toast(`${before.length > 1 ? `메모 ${before.length}개의` : `‘${nameOf(findNote(before[0].id)!)}’의`} 리마인더를 ${longWhen(at)}으로 정했습니다`, {
    label: '되돌리기',
    run: () => before.forEach(({ id, was }) => void patchNotes([id], was))
  });
}
export const clearReminder = (id: string) => mutate(id, (n) => ({ ...n, reminder: null, snoozeAt: null, firedAt: null }));
export const acknowledge = (id: string) => mutate(id, (n) => ({ ...n, firedAt: null }));
export const snooze = (id: string, at: number) => mutate(id, (n) => ({ ...n, firedAt: null, snoozeAt: at }));

/** 달력에서 알림을 다른 날로 옮긴다. 반복 알림이면 rest에 따라 이번 것만, 또는 이후 것을 모두 옮긴다. */
export async function moveBell(id: string, bell: { at: number; kind: 'fired' | 'snooze' | 'next' }, to: number, rest = false) {
  const n = findNote(id);
  if (!n) return;
  const once: Reminder = { start: to, at: to, repeat: 'none' };
  const r = n.reminder;
  const p: Partial<Note> =
    bell.kind === 'next' && r ? { reminder: r.repeat === 'none' ? once : (rest ? moveRest : moveOnce)(r, bell.at, to, Date.now()) }
    : bell.kind === 'fired' && !r ? { reminder: once, firedAt: null }
    : { snoozeAt: to, ...(bell.kind === 'fired' ? { firedAt: null } : {}) };
  const was = keep(n, 'reminder', 'snoozeAt', 'firedAt');
  await mutate(id, (x) => ({ ...x, ...p }));
  toast(`알림을 ${formatWhen(to)}으로 옮겼습니다`, { label: '되돌리기', run: () => void patchNotes([id], was) });
}

let timer: ReturnType<typeof setTimeout> | undefined;
export function armTimer() {
  clearTimeout(timer);
  const due = Math.min(...ringable().map((n) => nextDue(n) ?? Infinity));
  if (due === Infinity) return;
  // 절전에서 깨어났을 때 늦지 않도록 최대 30초마다 다시 확인한다
  timer = setTimeout(() => void settleAll(), Math.min(Math.max(due - Date.now(), 0), 30_000));
}

let onFired: (notes: Note[]) => void = () => {};
export const setFiredHandler = (f: typeof onFired) => (onFired = f);

/** 묶음에서 받은 메모는 조금 옛것일 수 있다. 다른 기기에서 이미 확인한 알림을 다시 울리지 않게, 다 받을 때까지는 이 기기에서 쓴 메모만 울린다. */
const ringable = () => (unfinished ? state.notes.filter((n) => !revs.get(n.id)) : state.notes);
/** 7.2까지 있던 할 일 날짜를 리마인더로 바꾼다. 메모를 끝까지 받은 뒤에만 한다. */
async function dropTodos() {
  if (unfinished) return;
  for (const n of state.notes) if (fromTodos(n)) await mutate(n.id, (x) => fromTodos(x) ?? x, false);
}
export async function settleAll() {
  await dropTodos();
  const now = Date.now();
  const due = ringable().filter((n) => settle(n, now));
  for (const n of due) await mutate(n.id, (x) => settle(x, now) ?? x, false);
  armTimer();
  const loud = due.map((n) => findNote(n.id)).filter((n) => !!n && !isHidden(n, state.hide, state.dark)) as Note[];
  if (loud.length) onFired(loud);
}
