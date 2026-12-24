import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { Auth } from './dropbox';
import type { Note } from './model';
import { nextDue } from './reminders';

export interface NativeItem {
  id: string;
  title: string;
  body: string;
  start: number;
  at: number;
  repeat: string;
  snoozeAt: number;
  firedAt: number;
}
export interface NativeAction {
  id: string;
  type: 'done' | 'snooze';
  /** snooze: 다시 울릴 시각, done: 누른 시각 */
  at: number;
}
export interface NativeStatus {
  notifications: boolean;
  exactAlarm: boolean;
  batteryFree: boolean;
}

interface RemindersPlugin {
  /** dirty: 아직 올리지 못한 메모, cursor: 드롭박스에서 어디까지 받았는지 */
  setAll(o: { items: NativeItem[]; dirty: string[]; cursor: string | null }): Promise<void>;
  setAuth(o: { appKey: string; refreshToken: string }): Promise<void>;
  clearAuth(): Promise<void>;
  takeActions(): Promise<{ actions: NativeAction[]; openId: string | null }>;
  status(): Promise<NativeStatus>;
  askNotifications(): Promise<NativeStatus>;
  askExactAlarm(): Promise<void>;
  askBattery(): Promise<void>;
  /** 정한 시각에 업무위키 정리를 시작한다. 토큰은 이 기기 밖으로 나가지 않는다. */
  setTidy(o: { routine: string; token: string; mode: string; days: number[]; time: string }): Promise<void>;
  clearTidy(): Promise<void>;
  /** done: 마지막으로 정리를 시작한 때, error: 시작하지 못한 까닭 */
  tidyState(): Promise<{ done: number; error: string }>;
  addListener(event: 'wake', fn: () => void): Promise<PluginListenerHandle>;
}

export const isNative = Capacitor.isNativePlatform();
export const Native = registerPlugin<RemindersPlugin>('Reminders');

/** 휴대폰 알람에 넘길 목록. 잠긴 메모의 본문은 넘기지 않는다. */
export function nativeItems(notes: Note[]): NativeItem[] {
  return notes
    .filter((n) => !n.trashed && (nextDue(n) !== null || n.firedAt !== null))
    .map((n) => ({
      id: n.id,
      title: n.title || (n.locked ? '잠긴 메모' : '메모 알림'),
      body: n.locked ? '' : n.text.slice(0, 300),
      start: n.reminder?.start ?? 0,
      at: n.reminder?.at ?? 0,
      repeat: n.reminder?.repeat ?? 'none',
      snoozeAt: n.snoozeAt ?? 0,
      firedAt: n.firedAt ?? 0
    }));
}

export const nativeAuth = (a: Auth | null) =>
  a ? Native.setAuth({ appKey: a.appKey, refreshToken: a.refreshToken }) : Native.clearAuth();
