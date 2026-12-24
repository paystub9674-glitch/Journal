package app.journal.personal;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** 결제를 가계부에 적은 다음 무엇을 샀는지 묻는다. 전에 산 것은 단추로 고르고, 나머지는 답장하듯 적는다. */
final class Bought {
    static final String CHANNEL = "bought";
    static final String ACTION = "bought:";
    static final String EXTRA_ITEM = "item";
    static final String EXTRA_TITLE = "title";
    private static final String TAG = "bought:";
    private static final int NUMBER = 3;
    /** 꺼 두었던 휴대폰이 지난 결제를 한꺼번에 묻지 않게 한다. 적지 않은 것은 가계부에 모여 있다. */
    private static final long STALE = 6 * 3_600_000L;

    private Bought() {}

    @SuppressWarnings("MissingPermission")
    static void ask(Context c, String id, JSONObject ledger, long at) throws JSONException {
        if (!Heard.asks(c) || !ledger.optString("kind").equals("out") || ledger.has("item") || System.currentTimeMillis() - at > STALE) return;
        // 같은 결제의 알림이 늦게 하나 더 온 것이다
        if (Heard.answering(c, id) || Learn.answered(c, id) || (ledger.optString("shop").isEmpty() && shown(c, id))) return;
        Learn.Filled f = Learn.fill(c, ledger);
        if (!f.item.isEmpty()) return;
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (!nm.areNotificationsEnabled()) return;
        String title = Heard.titleOf(new JSONObject(ledger.toString()).put("shop", f.shop));
        NotificationCompat.Builder b = base(c, title).setContentText("무엇을 샀나요?").setCategory(NotificationCompat.CATEGORY_REMINDER).setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true).setWhen(at).setShowWhen(true).setOnlyAlertOnce(true)
            .setContentIntent(PendingIntent.getActivity(c, 0,
                new Intent(c, MainActivity.class).setAction(ACTION + id).putExtra(Reminders.EXTRA_ID, id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        // 답장에 적은 글은 시스템이 넣어 주므로 이것만 고칠 수 있게 연다
        int open = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
        b.addAction(new NotificationCompat.Action.Builder(0, "물품 적기", PendingIntent.getBroadcast(c, 0, answer(c, id, title, "write"), open))
            .addRemoteInput(new RemoteInput.Builder(EXTRA_ITEM).setLabel("산 물품").build()).setAllowGeneratedReplies(false).build());
        // 알림에는 단추를 셋까지 놓을 수 있다
        List<String> picks = f.picks.subList(0, Math.min(2, f.picks.size()));
        for (int i = 0; i < picks.size(); i++)
            b.addAction(0, picks.get(i), PendingIntent.getBroadcast(c, 0, answer(c, id, title, "pick" + i).putExtra(EXTRA_ITEM, picks.get(i)), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        nm.notify(TAG + id, NUMBER, b.build());
    }

    private static boolean shown(Context c, String id) {
        for (StatusBarNotification n : c.getSystemService(NotificationManager.class).getActiveNotifications()) if ((TAG + id).equals(n.getTag())) return true;
        return false;
    }

    private static Intent answer(Context c, String id, String title, String how) {
        return new Intent(c, ActionReceiver.class).setAction(ACTION + how + ":" + id).putExtra(Reminders.EXTRA_ID, id).putExtra(EXTRA_TITLE, title);
    }

    private static NotificationCompat.Builder base(Context c, String title) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            c.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL, c.getString(R.string.channel_bought), NotificationManager.IMPORTANCE_HIGH));
        return new NotificationCompat.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_stat_reminder).setColor(0xFF1C1C1C).setContentTitle(title);
    }

    /** 알림에서 적었거나 고른 것 */
    @SuppressWarnings("MissingPermission")
    static void answered(Context c, String id, Intent intent) {
        Bundle typed = RemoteInput.getResultsFromIntent(intent);
        CharSequence said = typed != null ? typed.getCharSequence(EXTRA_ITEM) : intent.getStringExtra(EXTRA_ITEM);
        String item = said == null ? "" : said.toString().replaceAll("\\s+", " ").trim();
        if (item.isEmpty()) return;
        Heard.item(c, id, item);
        // 답장한 알림은 바로 치우면 시스템이 붙잡아 두므로, 적었다고 바꾼 뒤 저절로 사라지게 한다
        NotificationManagerCompat.from(c).notify(TAG + id, NUMBER, base(c, String.valueOf(intent.getStringExtra(EXTRA_TITLE))).setContentText(item + ", 적었습니다").setSilent(true).setTimeoutAfter(3000).build());
    }

    static void done(Context c, String id) {
        NotificationManagerCompat.from(c).cancel(TAG + id, NUMBER);
    }

    /** 앱 화면이나 다른 기기에서 물품을 적은 내역은 더 묻지 않는다 */
    static void replaceAll(Context c, JSONArray learned) throws JSONException {
        StatusBarNotification[] now = c.getSystemService(NotificationManager.class).getActiveNotifications();
        for (int i = 0; now.length > 0 && i < learned.length(); i++)
            if (learned.getJSONObject(i).has("item")) for (StatusBarNotification n : now) if ((TAG + learned.getJSONObject(i).optString("id")).equals(n.getTag())) done(c, learned.getJSONObject(i).optString("id"));
    }

    static void note(Context c, String id, JSONObject note) {
        JSONObject l = note == null ? null : note.optJSONObject("ledger");
        if (note == null || note.optBoolean("trashed") || (l != null && l.has("item"))) done(c, id);
    }
}
