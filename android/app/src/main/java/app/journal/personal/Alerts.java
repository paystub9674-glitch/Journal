package app.journal.personal;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 내가 만든 프로그램이 보낸 알림을 알림창에 띄운다. 노트로 만드는 일은 화면 쪽(src/core/alerts.ts)이 하고,
 * 여기서는 앱이 닫혀 있는 동안 온 것을 알려 주기만 한다. 같은 프로그램의 같은 제목은 알림창에서도 하나로 모은다.
 */
final class Alerts {
    static final String CHANNEL = "alerts";
    static final int NUMBER = 2;
    /** src/core/alerts.ts의 TAKEN, KIND와 같아야 한다 */
    private static final Pattern FILE = Pattern.compile("^/journal/alerts/(?!taken\\.)([^/]+)\\.(json|txt|log|md)$");
    private static final int SEEN_MAX = 500;
    /** 며칠 꺼 두었던 휴대폰이 지난 알림을 한꺼번에 울리지 않게 한다 */
    private static final long STALE = 24 * 3_600_000L;

    private Alerts() {}

    /** 아직 노트가 되지 않은 알림 파일이면 그 번호. 화면 쪽이 노트의 seen에 적는 것과 같다. */
    static String idOf(JSONObject entry) {
        String path = entry.optString("path_lower");
        Matcher m = FILE.matcher(path);
        return m.matches() && entry.optString(".tag").equals("file") ? entry.optString("rev") + path.substring(path.lastIndexOf('/')).replace('/', '.') : null;
    }

    /** src/core/alerts.ts의 parseAlert에서 알림창에 필요한 만큼만 */
    static JSONObject parse(String name, String text) throws JSONException {
        String title = "", body = text.trim(), source = "";
        try {
            JSONObject j = new JSONObject(text);
            title = j.optString("title").trim();
            body = j.optString("body", j.optString("message")).trim();
            source = j.optString("source").trim();
        } catch (JSONException e) {
            // 그냥 글이다
        }
        if (title.isEmpty()) {
            String[] two = body.split("\n", 2);
            title = two[0].trim().isEmpty() ? name.replaceAll("\\.[^.]+$", "") : two[0].trim();
            body = two.length > 1 ? two[1].trim() : "";
        }
        title = title.replaceAll("\\s+", " ");
        return new JSONObject().put("key", source + "\n" + title).put("title", source.isEmpty() ? title : "[" + source + "] " + title)
            .put("brief", body.length() > 300 ? body.substring(0, 300) : body);
    }

    /** 새로 온 알림 파일. 노트가 아직 없으므로 누르면 앱만 연다. */
    static synchronized void file(Context c, String id, JSONObject alert) throws JSONException {
        JSONArray seen = seen(c);
        if (has(seen, id)) return;
        show(c, alert.getString("key"), alert.getString("title"), alert.getString("brief"), null, false);
        mark(c, seen, new JSONArray().put(id));
    }

    /** 드롭박스에서 받은 노트. 알림이 새로 적혔으면 띄우고, 보관하거나 지웠으면 알림창에서도 치운다. */
    static synchronized void note(Context c, String id, JSONObject n) throws JSONException {
        JSONObject a = n == null ? null : n.optJSONObject("alert");
        boolean live = a != null && n.optBoolean("pinned") && !n.optBoolean("archived") && !n.optBoolean("trashed");
        JSONObject shown = shown(c);
        for (String key : keys(shown)) if (shown.getString(key).equals(id) && !(live && a.getString("key").equals(key))) drop(c, shown, key);
        if (!live) return;
        String key = a.getString("key");
        JSONArray seen = seen(c);
        JSONArray ids = a.optJSONArray("seen");
        if (ids == null) ids = new JSONArray();
        boolean fresh = false;
        for (int i = 0; i < ids.length(); i++) fresh |= !has(seen, ids.getString(i));
        String title = n.optString("title");
        // 파일일 때 이미 띄운 것은 소리 없이 노트를 여는 알림으로 바꾼다
        if (fresh ? System.currentTimeMillis() - a.optLong("at") < STALE : shown.optString(key, "-").isEmpty())
            show(c, key, title, a.optString("brief"), id, !fresh);
        mark(c, seen, ids);
    }

    /** 앱 화면에서 이미 본 알림은 다시 띄우지 않고, 노트를 보관하거나 지운 알림은 치운다. */
    static synchronized void replaceAll(Context c, JSONArray list) throws JSONException {
        JSONArray seen = seen(c);
        Set<String> live = new HashSet<>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject a = list.getJSONObject(i);
            live.add(a.getString("key"));
            mark(c, seen, a.getJSONArray("seen"));
        }
        JSONObject shown = shown(c);
        // 노트가 되기 전의 알림(빈 글자)은 아직 화면이 모르는 것이다
        for (String key : keys(shown)) if (!shown.getString(key).isEmpty() && !live.contains(key)) drop(c, shown, key);
    }

    private static JSONObject shown(Context c) throws JSONException {
        return new JSONObject(Reminders.prefs(c).getString("alertsShown", "{}"));
    }

    private static JSONArray seen(Context c) throws JSONException {
        return new JSONArray(Reminders.prefs(c).getString("alertsSeen", "[]"));
    }

    private static boolean has(JSONArray a, String id) {
        for (int i = 0; i < a.length(); i++) if (a.optString(i).equals(id)) return true;
        return false;
    }

    private static void mark(Context c, JSONArray seen, JSONArray ids) {
        for (int i = 0; i < ids.length(); i++) if (!has(seen, ids.optString(i))) seen.put(ids.optString(i));
        while (seen.length() > SEEN_MAX) seen.remove(0);
        Reminders.prefs(c).edit().putString("alertsSeen", seen.toString()).commit();
    }

    private static List<String> keys(JSONObject o) {
        List<String> k = new ArrayList<>();
        for (Iterator<String> i = o.keys(); i.hasNext(); ) k.add(i.next());
        return k;
    }

    private static void drop(Context c, JSONObject shown, String key) {
        NotificationManagerCompat.from(c).cancel("alert:" + key, NUMBER);
        shown.remove(key);
        Reminders.prefs(c).edit().putString("alertsShown", shown.toString()).commit();
    }

    @SuppressWarnings("MissingPermission")
    private static void show(Context c, String key, String title, String body, String noteId, boolean silent) throws JSONException {
        JSONObject shown = shown(c).put(key, noteId == null ? "" : noteId);
        Reminders.prefs(c).edit().putString("alertsShown", shown.toString()).commit();
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (!nm.areNotificationsEnabled()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, c.getString(R.string.channel_alerts), NotificationManager.IMPORTANCE_HIGH);
            c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
        Intent open = new Intent(c, MainActivity.class)
            .setAction("alert:" + key)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (noteId != null) open.putExtra(Reminders.EXTRA_ID, noteId);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_reminder)
            .setColor(0xFF124A3B)
            .setContentTitle(title)
            .setCategory(NotificationCompat.CATEGORY_ERROR)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setSilent(silent)
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        if (!body.isEmpty()) b.setContentText(body).setStyle(new NotificationCompat.BigTextStyle().bigText(body));
        nm.notify("alert:" + key, NUMBER, b.build());
    }
}
