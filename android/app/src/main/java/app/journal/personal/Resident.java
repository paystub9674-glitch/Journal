package app.journal.personal;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 상주 기기. 24시간 켜 둔 안드로이드 기기 한 대가 앱을 닫아 둔 동안에도 맡은 일(src/resident)을 한다.
 * 여기에는 켜 두었는지와 알림, 다시 켜는 일만 있다. 일하는 것은 ResidentService와 ResidentPage다.
 */
final class Resident {
    static final int NOTICE = 0x7e51;
    private static final String CHANNEL = "resident";
    private static final String ON = "resident";
    /** 상주 기기가 멈췄으면 이만큼 지나 다시 켠다 */
    private static final long AGAIN = 5 * 60_000;

    private Resident() {}

    static boolean on(Context c) {
        return Reminders.prefs(c).getBoolean(ON, false);
    }

    static void set(Context c, boolean on) {
        Reminders.prefs(c).edit().putBoolean(ON, on).commit();
        if (on) ensure(c);
        else {
            c.getSystemService(AlarmManager.class).cancel(wake(c));
            c.stopService(new Intent(c, ResidentService.class));
            NotificationManagerCompat.from(c).cancel(NOTICE);
        }
    }

    /** 켜 두기로 한 기기인데 멈춰 있으면 다시 켠다. 재부팅, 앱 업데이트, 15분마다 도는 뒤쪽 동기화, 스스로 걸어 둔 알람이 부른다. */
    static void ensure(Context c) {
        if (!on(c)) return;
        arm(c);
        if (ResidentService.running()) return;
        try {
            ContextCompat.startForegroundService(c, new Intent(c, ResidentService.class));
        } catch (RuntimeException e) {
            // 배터리 제한을 풀지 않은 기기는 화면 뒤에서 다시 켤 수 없다. 눌러서 앱을 열면 켜진다
            say(c, c.getString(R.string.resident_stopped), c.getString(R.string.resident_stopped_text), false);
        }
    }

    /* ---------- 얼었다가 되살린 기록 ---------- */
    private static final String THAWS = "residentThaws";

    /** 지난 하루 동안 되살린 때 */
    private static List<Long> recent(Context c, long now) {
        List<Long> out = new ArrayList<>();
        for (String s : Reminders.prefs(c).getString(THAWS, "").split(","))
            if (s.matches("\\d{1,15}")) {
                long t = Long.parseLong(s);
                // 기기의 시계를 뒤로 돌린 것은 세지 않는다
                if (t <= now && now - t < 24 * 3_600_000L) out.add(t);
            }
        return out;
    }

    static void thawed(Context c, long now) {
        List<Long> all = recent(c, now);
        all.add(now);
        StringBuilder s = new StringBuilder();
        for (long t : all) s.append(s.length() == 0 ? "" : ",").append(t);
        Reminders.prefs(c).edit().putString(THAWS, s.toString()).apply();
    }

    static JSONObject thaws(Context c, long now) throws JSONException {
        List<Long> all = recent(c, now);
        return new JSONObject().put("count", all.size()).put("last", all.isEmpty() ? 0 : all.get(all.size() - 1));
    }

    private static PendingIntent wake(Context c) {
        return PendingIntent.getBroadcast(c, 0, new Intent(c, Wake.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void arm(Context c) {
        c.getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + AGAIN, wake(c));
    }

    /** 기기가 잠들어 있어도 때가 되면 깨운다 */
    public static class Wake extends BroadcastReceiver {
        @Override
        public void onReceive(Context c, Intent i) {
            ensure(c);
            ResidentService.poke();
        }
    }

    /** Wi-Fi로 이어져 있는지. 데이터 요금이 드는 일을 하지 않게 한다. */
    static boolean wifi(Context c) {
        ConnectivityManager m = c.getSystemService(ConnectivityManager.class);
        NetworkCapabilities n = m.getNetworkCapabilities(m.getActiveNetwork());
        return n != null && n.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && n.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
    }

    static boolean plugged(Context c) {
        // 배터리 보호를 켜 두면 꽂혀 있어도 충전하지 않으므로, 충전 중인지가 아니라 꽂혀 있는지를 본다
        Intent now = c.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        return now != null && now.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
    }

    /* ---------- 알림 ---------- */
    static Notification notice(Context c, String title, String text, boolean going) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, c.getString(R.string.channel_resident), NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_reminder)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(PendingIntent.getActivity(c, NOTICE, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .setOngoing(going)
            .setSilent(true)
            .setShowWhen(false)
            .setLocalOnly(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }

    static void say(Context c, String title, String text, boolean going) {
        try {
            NotificationManagerCompat.from(c).notify(NOTICE, notice(c, title, text, going));
        } catch (SecurityException e) {
            // 알림을 허용하지 않았다. 일은 그대로 한다
        }
    }
}
