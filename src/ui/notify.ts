import { inMemory } from '../core/db';
import type { Note } from '../core/model';
import { isNative, Native } from '../core/native';
import { toast } from '../core/store';

/** 처음 알림을 만들 때 한 번만 권한을 묻는다 */
export async function ensureNotifications() {
  if (isNative) {
    const s = await Native.status();
    if (!s.notifications && !(await Native.askNotifications()).notifications)
      toast('알림이 꺼져 있습니다. Setting에서 켤 수 있습니다');
    return;
  }
  // 고른 폴더만 연 화면은 화면 안에서만 알린다. 윈도우의 알림 센터에는 메모의 제목과 글이 남는다
  if (!('Notification' in window) || inMemory()) return;
  if (Notification.permission === 'default') await Notification.requestPermission();
  if (Notification.permission === 'denied') toast('브라우저 알림이 꺼져 있어 이 PC에서는 화면 안에서만 알려 드립니다');
}

/** 브라우저 알림창. 누르면 그 메모를 연다. */
function popup(n: Note, title: string, body: string, open: (id: string) => void) {
  if (isNative || inMemory() || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const x = new Notification(title, { body, tag: n.id, icon: './icon-192.png' });
    x.onclick = () => {
      window.focus();
      open(n.id);
      x.close();
    };
  } catch {
    /* 알림창을 지원하지 않는 브라우저에서는 화면 안 알림만 쓴다 */
  }
}

/** 내가 만든 프로그램이 보낸 알림. 휴대폰 앱을 보고 있을 때는 화면 안에서만 알린다. */
export function announceAlerts(notes: Note[], open: (id: string) => void) {
  for (const n of notes.slice(0, 5)) {
    toast(`프로그램 알림: ${n.title}`, { label: '열기', run: () => open(n.id) });
    popup(n, n.title, n.alert?.brief ?? '', open);
  }
}

/** 휴대폰에서는 시스템 알람이 직접 울리므로 웹에서만 알림창을 띄운다 */
export function announceFired(notes: Note[], open: (id: string) => void) {
  for (const n of notes.slice(0, 5)) {
    const title = n.title || (n.locked ? '잠겨진 메모' : n.text.split('\n')[0].slice(0, 60)) || '메모 알림';
    toast(`알림: ${title}`, { label: '열기', run: () => open(n.id) });
    if (Date.now() - (n.firedAt ?? 0) <= 12 * 3600_000) popup(n, title, n.locked ? '' : n.text.slice(0, 200), open);
  }
}
