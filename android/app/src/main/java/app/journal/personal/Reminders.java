package app.journal.personal;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 앱 화면이 꺼져 있어도 울리는 알림.
 *
 * 울릴 목록을 저장해 두고 가장 가까운 것 하나만 시스템 알람에 건다. 울릴 때마다, 재부팅이나 시간 변경 뒤에,
 * 그리고 드롭박스 확인 때마다 목록을 다시 훑으므로 알람 하나를 놓쳐도 다음 기회에 따라잡는다.
 */
final class Reminders {
    static final String CHANNEL = "reminders";
    static final String EXTRA_ID = "noteId";
    /** 이보다 오래 지난 알림은 뒤늦게 띄우지 않는다. 앱 안에는 그대로 표시된다. */
    private static final long STALE = 24 * 3_600_000L;

    private Reminders() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("journal", Context.MODE_PRIVATE);
    }

    private static JSONObject map(Context c, String key) {
        try {
            return new JSONObject(prefs(c).getString(key, "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    /** 이 기기가 알고 있는 알림. id마다 at, repeat, rule, snoozeAt, firedAt */
    static JSONObject items(Context c) {
        return map(c, "items");
    }

    private static void save(Context c, String key, Object v) {
        prefs(c).edit().putString(key, v.toString()).commit();
    }

    static JSONArray actions(Context c) {
        try {
            return new JSONArray(prefs(c).getString("actions", "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    static synchronized JSONArray takeActions(Context c) {
        JSONArray a = actions(c);
        prefs(c).edit().remove("actions").commit();
        return a;
    }

    /** 앱 화면이 알고 있는 전체 목록으로 바꾼다. */
    static synchronized void replaceAll(Context c, JSONArray list) throws JSONException {
        // 화면 쪽이 먼저 '울렸음'으로 처리하고 목록에서 뺐더라도, 그 순간 울려야 할 알림을 잃지 않는다
        tick(c);
        JSONObject items = new JSONObject();
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.getJSONObject(i);
            items.put(o.getString("id"), o);
        }
        save(c, "items", items);
        tick(c);
    }

    /** 드롭박스에서 받은 메모 하나를 반영한다. item이 null이면 알림이 없는 메모다. */
    static synchronized void upsert(Context c, String id, JSONObject item) throws JSONException {
        JSONObject items = map(c, "items");
        if (item == null) items.remove(id);
        else {
            // 알림창에서 누른 '1시간 뒤'가 아직 앱에 전달되지 않았다면 유지한다
            JSONArray acts = actions(c);
            for (int i = 0; i < acts.length(); i++) {
                JSONObject a = acts.getJSONObject(i);
                if (a.getString("id").equals(id) && a.getString("type").equals("snooze") && a.getLong("at") > System.currentTimeMillis())
                    item.put("snoozeAt", a.getLong("at"));
            }
            items.put(id, item);
        }
        save(c, "items", items);
    }

    /** 지난 알림이면 띄운다. @return 다음에 울릴 시각. 없으면 가장 먼 때 */
    private static long ring(Context c, String id, JSONObject it, JSONObject acked, JSONObject shown, long now) throws JSONException {
        long at = it.optLong("at");
        long snooze = it.optLong("snoozeAt");
        long fired = it.optLong("firedAt");
        if (snooze > 0 && snooze <= now) {
            fired = Math.max(fired, snooze);
            snooze = 0;
        }
        if (at > 0 && at <= now) {
            String repeat = it.optString("repeat", "none");
            JSONObject rule = it.optJSONObject("rule");
            long last = at;
            long n = Repeats.nextAfter(it.optLong("start", at), repeat, rule, now);
            // now 직전의 차례를 마지막으로 울린 시각으로 본다
            for (long x = at; x > 0 && x <= now; x = Repeats.nextAfter(it.optLong("start", at), repeat, rule, x)) last = x;
            fired = Math.max(fired, last);
            at = n;
        }
        it.put("at", at).put("snoozeAt", snooze).put("firedAt", fired);
        if (fired > acked.optLong(id) && fired != shown.optLong(id)) {
            if (now - fired < STALE) show(c, id, it);
            shown.put(id, fired);
        }
        return Math.min(at > 0 ? at : Long.MAX_VALUE, snooze > 0 ? snooze : Long.MAX_VALUE);
    }

    /** 지난 알림을 띄우고, 확인된 알림은 거두고, 다음 알람을 건다. */
    static synchronized void tick(Context c) {
        long now = System.currentTimeMillis();
        JSONObject items = map(c, "items");
        JSONObject shown = map(c, "shown");
        JSONObject acked = map(c, "acked");
        long next = Long.MAX_VALUE;

        for (String id : keys(items)) {
            // 하나가 깨져 있어도 나머지 알림은 울린다. 깨진 것은 화면이 열릴 때 다시 넘겨준다.
            try {
                next = Math.min(next, ring(c, id, items.getJSONObject(id), acked, shown, now));
            } catch (JSONException | RuntimeException x) {
                items.remove(id);
                Faults.keep(c, "알림 하나 울리기", x);
            }
        }
        // 다른 기기나 앱 화면에서 확인한 알림은 알림창에서도 치운다
        for (String id : keys(shown)) {
            JSONObject it = items.optJSONObject(id);
            if (it == null || it.optLong("firedAt") == 0) {
                NotificationManagerCompat.from(c).cancel(id, 1);
                shown.remove(id);
            }
        }
        for (String id : keys(acked)) if (!items.has(id)) acked.remove(id);

        save(c, "items", items);
        save(c, "shown", shown);
        save(c, "acked", acked);
        arm(c, next);
        Widgets.refresh(c);
    }

    /** 알림창의 '확인' 또는 '1시간 뒤' */
    static synchronized void act(Context c, String id, boolean snooze) {
        try {
            long now = System.currentTimeMillis();
            long at = snooze ? now + 3_600_000L : now;
            JSONObject items = map(c, "items");
            JSONObject it = items.optJSONObject(id);
            if (it != null) {
                JSONObject acked = map(c, "acked");
                acked.put(id, it.optLong("firedAt"));
                save(c, "acked", acked);
                it.put("firedAt", 0);
                if (snooze) it.put("snoozeAt", at);
                save(c, "items", items);
            }
            JSONArray acts = actions(c);
            acts.put(new JSONObject().put("id", id).put("type", snooze ? "snooze" : "done").put("at", at));
            save(c, "actions", acts);
            NotificationManagerCompat.from(c).cancel(id, 1);
            tick(c);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    static List<String> keys(JSONObject o) {
        List<String> k = new ArrayList<>();
        for (Iterator<String> i = o.keys(); i.hasNext(); ) k.add(i.next());
        return k;
    }

    static boolean canExact(Context c) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S || c.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    private static void arm(Context c, long at) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent pi = PendingIntent.getBroadcast(
            c, 1, new Intent(c, TickReceiver.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (at == Long.MAX_VALUE) am.cancel(pi);
        else if (canExact(c)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
    }

    private static PendingIntent button(Context c, String id, boolean snooze) {
        Intent i = new Intent(c, ActionReceiver.class).setAction((snooze ? "snooze:" : "done:") + id).putExtra(EXTRA_ID, id);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @SuppressWarnings("MissingPermission")
    private static void show(Context c, String id, JSONObject it) {
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (!nm.areNotificationsEnabled()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, c.getString(R.string.channel_reminders), NotificationManager.IMPORTANCE_HIGH);
            c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
        Intent open = new Intent(c, MainActivity.class)
            .setAction("open:" + id)
            .putExtra(EXTRA_ID, id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        String body = it.optString("body");
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_reminder)
            .setColor(0xFF1C1C1C)
            .setContentTitle(it.optString("title"))
            .setWhen(it.optLong("firedAt"))
            .setShowWhen(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .addAction(0, c.getString(R.string.action_done), button(c, id, false))
            .addAction(0, c.getString(R.string.action_snooze), button(c, id, true));
        if (!body.isEmpty()) b.setContentText(body).setStyle(new NotificationCompat.BigTextStyle().bigText(body));
        nm.notify(id, 1, b.build());
    }

    /** 이 기기에서 고쳤지만 아직 올리지 못한 메모. 드롭박스의 옛 내용으로 덮지 않는다. */
    static Set<String> dirty(Context c) {
        return new HashSet<>(prefs(c).getStringSet("dirty", new HashSet<>()));
    }
}
