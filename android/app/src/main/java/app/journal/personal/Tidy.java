package app.journal.personal;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.annotation.VisibleForTesting;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.OutOfQuotaPolicy;
import androidx.work.WorkManager;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Calendar;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 정한 시각에 Claude 예약 작업을 불러 업무위키 정리를 시작한다.
 *
 * 알람이 울리거나 기기가 켜질 때마다 '이미 지난 차례 가운데 처리하지 않은 것'이 있는지 본다. 그래서 기기가
 * 꺼져 있었으면 켜진 뒤에, 인터넷이 끊겨 있었으면 이어진 뒤에 시작한다. 여러 차례를 놓쳤어도 한 번만 한다.
 */
final class Tidy {
    /** 어느 기기가 언제 시작했는지. 두 기기가 같은 차례를 두 번 시작하지 않게 한다. Claude 예약 작업도 이 파일을 본다. */
    private static final String CLAIM = "/journal/tidy.json";
    private static final String CHANNEL = "tidy";
    private static final String TEXT = "Journal 앱에서 정해 둔 시각이 되어 시작했다. 운영규칙대로 대기 중인 기록을 정리한다.";
    /** 이만큼 실패하면 그 차례는 포기하고 알린다. 갈수록 간격이 벌어져 반나절쯤 된다. */
    static final int TRIES = 8;
    private static final Pattern TIME = Pattern.compile("([01]?\\d|2[0-3]):[0-5]?\\d");
    @VisibleForTesting static String api = "https://api.anthropic.com";

    enum Result { DONE, RETRY, FAILED }

    private Tidy() {}

    private static JSONObject cycle(SharedPreferences p) {
        try {
            String s = p.getString("tidy", null);
            JSONObject o = s == null ? null : new JSONObject(s);
            return o != null && TIME.matcher(o.optString("time")).matches() ? o : null;
        } catch (JSONException e) {
            return null;
        }
    }

    static synchronized void set(Context c, String routine, String token, JSONObject cycle) throws JSONException {
        SharedPreferences p = Reminders.prefs(c);
        SharedPreferences.Editor e = p.edit().putString("tidyRoutine", routine);
        if (!token.equals(p.getString("tidyToken", null))) e.putString("tidyToken", token).remove("tidyError");
        e.commit();
        change(c, cycle);
    }

    /** 주기를 바꾼다. 이 기기가 정리를 맡고 있지 않으면 아무 일도 하지 않는다. */
    static synchronized void change(Context c, JSONObject to) throws JSONException {
        SharedPreferences p = Reminders.prefs(c);
        if (p.getString("tidyToken", null) == null) return;
        if (!TIME.matcher(to.getString("time")).matches()) return;
        String next = new JSONObject().put("mode", to.getString("mode")).put("days", to.getJSONArray("days")).put("time", to.getString("time")).toString();
        // 주기를 새로 정하면 이미 지난 시각의 정리를 뒤늦게 시작하지 않는다
        if (!next.equals(p.getString("tidy", null))) p.edit().putString("tidy", next).putLong("tidyDone", System.currentTimeMillis()).commit();
        tick(c);
    }

    static synchronized void clear(Context c) {
        Reminders.prefs(c).edit().remove("tidyRoutine").remove("tidyToken").remove("tidy").remove("tidyDone").remove("tidyError").commit();
        WorkManager.getInstance(c).cancelUniqueWork("tidy");
        arm(c, 0);
    }

    /** now보다 뒤에 오는 첫 차례(step이 1) 또는 now까지 마지막 차례(step이 -1) */
    static long slot(JSONObject cycle, long now, int step) {
        String[] t = cycle.optString("time").split(":");
        JSONArray days = cycle.optJSONArray("days");
        boolean daily = cycle.optString("mode").equals("daily");
        for (int k = 0; k <= 7; k++) {
            Calendar d = Calendar.getInstance();
            d.setTimeInMillis(now);
            d.add(Calendar.DATE, k * step);
            d.set(Calendar.HOUR_OF_DAY, Integer.parseInt(t[0]));
            d.set(Calendar.MINUTE, Integer.parseInt(t[1]));
            d.set(Calendar.SECOND, 0);
            d.set(Calendar.MILLISECOND, 0);
            boolean on = daily;
            for (int i = 0; !on && days != null && i < days.length(); i++) on = days.optInt(i) == d.get(Calendar.DAY_OF_WEEK) - 1;
            long at = d.getTimeInMillis();
            if (on && (step > 0 ? at > now : at <= now)) return at;
        }
        return 0;
    }

    /** 놓친 차례가 있으면 시작하고 다음 알람을 건다 */
    static synchronized void tick(Context c) {
        SharedPreferences p = Reminders.prefs(c);
        JSONObject cycle = cycle(p);
        if (cycle == null) return;
        long now = System.currentTimeMillis();
        if (slot(cycle, now, -1) > p.getLong("tidyDone", now)) start(c);
        arm(c, slot(cycle, now, 1));
    }

    private static void start(Context c) {
        OneTimeWorkRequest.Builder b = new OneTimeWorkRequest.Builder(TidyWorker.class)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 5, TimeUnit.MINUTES);
        // 화면이 꺼져 있어도 미루지 않게 한다. 안드로이드 11까지는 화면에 알림을 띄워야 해서 쓰지 않는다.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST);
        WorkManager.getInstance(c).enqueueUniqueWork("tidy", ExistingWorkPolicy.KEEP, b.build());
    }

    private static void arm(Context c, long at) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent pi = PendingIntent.getBroadcast(
            c, 2, new Intent(c, TickReceiver.class).setAction("tidy"), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (at == 0) am.cancel(pi);
        else if (Reminders.canExact(c)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
    }

    static Result run(Context c, int attempt) {
        SharedPreferences p = Reminders.prefs(c);
        JSONObject cycle = cycle(p);
        String token = p.getString("tidyToken", null);
        if (cycle == null || token == null) return Result.DONE;
        long slot = slot(cycle, System.currentTimeMillis(), -1);
        if (slot <= p.getLong("tidyDone", 0)) return Result.DONE;
        String error;
        try {
            if (!claim(c, slot)) {
                p.edit().putLong("tidyDone", slot).commit();
                return Result.DONE;
            }
            int code = fire(p.getString("tidyRoutine", ""), token);
            if (code == 200) {
                p.edit().putLong("tidyDone", slot).putLong("tidyRan", System.currentTimeMillis()).remove("tidyError").commit();
                return Result.DONE;
            }
            error = code == 400 ? "예약 작업이 꺼져 있습니다. 예약 작업 화면에서 다시 켜 주세요"
                : code == 401 || code == 403 ? "토큰이 맞지 않습니다. Setting에서 새 토큰을 넣어 주세요"
                : code == 404 ? "예약 작업을 찾지 못했습니다. Setting에서 주소를 확인해 주세요"
                : null;
            if (error == null) {
                if (attempt + 1 < TRIES) return Result.RETRY;
                error = "Claude가 응답하지 않아 시작하지 못했습니다(오류 " + code + ")";
            }
        } catch (IOException | JSONException e) {
            if (attempt + 1 < TRIES) return Result.RETRY;
            error = "인터넷 연결이 고르지 않아 시작하지 못했습니다";
        }
        p.edit().putLong("tidyDone", slot).putString("tidyError", error).commit();
        tell(c, error);
        return Result.FAILED;
    }

    /** 이 차례를 이 기기가 맡는다고 드롭박스에 적는다. 다른 기기가 먼저 적었으면 false */
    private static boolean claim(Context c, long slot) throws IOException, JSONException {
        SharedPreferences p = Reminders.prefs(c);
        // 다른 기기에서 암호화한 뒤 이 기기를 열기 전에는 누가 맡았는지 볼 수 없으므로 다른 기기에 맡긴다
        if (Safe.waiting(p)) return false;
        SyncWorker.Box box = SyncWorker.ready(p);
        // 드롭박스에 연결하지 않았으면 나눠 맡을 다른 기기도 없다
        if (box == null) return true;
        String me = p.getString("device", null);
        if (me == null) p.edit().putString("device", me = UUID.randomUUID().toString()).commit();
        for (int k = 0; k < 4; k++) {
            SyncWorker.Reply old = SyncWorker.download(box, CLAIM);
            Object mode = "add";
            if (old.code != 409) {
                old.check();
                JSONObject o = new JSONObject(old.body);
                if (o.optLong("slot") >= slot && !me.equals(o.optString("device"))) return false;
                mode = new JSONObject().put(".tag", "update").put("update", new JSONObject(old.info).getString("rev"));
            }
            JSONObject mine = new JSONObject().put("slot", slot).put("device", me)
                .put("at", new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", java.util.Locale.US).format(new java.util.Date()));
            SyncWorker.Reply r = SyncWorker.upload(box, CLAIM, mode, mine.toString());
            if (r.code == 409) continue;
            r.check();
            return true;
        }
        throw new IOException("claim");
    }

    private static int fire(String routine, String token) throws IOException, JSONException {
        HttpURLConnection h = (HttpURLConnection) new URL(api + "/v1/claude_code/routines/" + routine + "/fire").openConnection();
        try {
            h.setRequestMethod("POST");
            h.setConnectTimeout(20_000);
            h.setReadTimeout(40_000);
            h.setDoOutput(true);
            h.setRequestProperty("Authorization", "Bearer " + token);
            h.setRequestProperty("anthropic-version", "2023-06-01");
            h.setRequestProperty("Content-Type", "application/json");
            h.getOutputStream().write(new JSONObject().put("text", TEXT).toString().getBytes(StandardCharsets.UTF_8));
            return h.getResponseCode();
        } finally {
            h.disconnect();
        }
    }

    @SuppressWarnings("MissingPermission")
    private static void tell(Context c, String why) {
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (!nm.areNotificationsEnabled()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            c.getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, c.getString(R.string.channel_tidy), NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        nm.notify("tidy", 2, new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_reminder)
            .setColor(0xFF1C1C1C)
            .setContentTitle(c.getString(R.string.tidy_failed))
            .setContentText(why)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(why))
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c, 3, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .build());
    }
}
