package app.journal.personal;

import android.app.Notification;
import android.content.ComponentName;
import android.os.Bundle;
import android.os.Parcelable;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/** 다른 앱이 띄우는 알림을 듣는다. 고르고 적는 일은 Heard가 한다. */
public class HeardService extends NotificationListenerService {
    @Override
    public void onListenerConnected() {
        // 끊겨 있던 사이에 온 것도 본다. 이미 본 것은 Heard가 걸러 낸다.
        StatusBarNotification[] now = null;
        try {
            now = getActiveNotifications();
        } catch (RuntimeException e) {
            // 붙자마자 끊기면 다음에 붙을 때 다시 본다
        }
        if (now != null) for (StatusBarNotification n : now) hear(n);
    }

    @Override
    public void onListenerDisconnected() {
        if (Heard.on(this)) requestRebind(new ComponentName(this, HeardService.class));
    }

    @Override
    public void onNotificationPosted(StatusBarNotification n) {
        hear(n);
    }

    private void hear(StatusBarNotification n) {
        if (n == null || !Heard.on(this)) return;
        Notification x = n.getNotification();
        String category = x.category == null ? "" : x.category;
        if (n.getPackageName().equals(getPackageName()) || n.isOngoing() || (x.flags & (Notification.FLAG_GROUP_SUMMARY | Notification.FLAG_FOREGROUND_SERVICE)) != 0
            || category.matches("call|transport|progress|alarm|sys|service|navigation|stopwatch")) return;
        Bundle b = x.extras;
        String text = str(b, Notification.EXTRA_TEXT);
        String big = str(b, Notification.EXTRA_BIG_TEXT);
        if (big.length() > text.length()) text = big;
        String room = str(b, Notification.EXTRA_CONVERSATION_TITLE);
        if (room.isEmpty()) room = str(b, Notification.EXTRA_SUB_TEXT);
        Parcelable[] said = b.getParcelableArray(Notification.EXTRA_MESSAGES);
        if (said != null && said.length > 0 && said[said.length - 1] instanceof Bundle) {
            Bundle last = (Bundle) said[said.length - 1];
            // 알림창에서 내가 한 답장
            if (last.get("sender") == null && last.get("sender_person") == null) return;
        }
        Heard.add(this, n.getPackageName(), n.getKey(), str(b, Notification.EXTRA_TITLE), room, text, x.when > 0 && x.when <= n.getPostTime() ? x.when : n.getPostTime(), n.getPostTime());
    }

    private static String str(Bundle b, String key) {
        CharSequence s = b == null ? null : b.getCharSequence(key);
        return s == null ? "" : s.toString().trim();
    }
}
