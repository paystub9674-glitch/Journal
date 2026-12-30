package app.journal.personal;

import android.app.usage.NetworkStats;
import android.app.usage.NetworkStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;
import android.os.Process;
import android.os.StatFs;
import android.os.health.HealthStats;
import android.os.health.SystemHealthManager;
import android.os.health.UidHealthStats;
import org.json.JSONException;
import org.json.JSONObject;

/** 지금의 통신과 전원, 그리고 이 앱이 쓴 통신량과 배터리. src/core/line.ts가 읽는다 */
final class Line {
    static final String WIFI = "wifi", CELL = "cell", ROAM = "roam", NONE = "none";
    /** 셀룰러이거나 절전 모드일 때 화면 뒤에서 동기화하는 간격. 15분마다 도는 일이 조금 일러도 한 번 더 미루지 않게 5분 짧게 둔다 */
    private static final long HOUR = 55 * 60_000;
    private static final String PULLED = "pulledAt", SINCE = "workSince", COUNT = "workCount", MS = "workMs";

    private Line() {}

    /** 휴대폰 핫스팟처럼 요금이 드는 Wi-Fi는 셀룰러로 본다 */
    static String net(Context c) {
        ConnectivityManager m = c.getSystemService(ConnectivityManager.class);
        NetworkCapabilities n = m.getNetworkCapabilities(m.getActiveNetwork());
        if (n == null || !n.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) return NONE;
        if (n.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR))
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && !n.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING) ? ROAM : CELL;
        return n.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) ? WIFI : CELL;
    }

    static boolean plugged(Context c) {
        // 배터리 보호를 켜 두면 꽂혀 있어도 충전하지 않으므로, 충전 중인지가 아니라 꽂혀 있는지를 본다
        Intent now = c.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        return now != null && now.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
    }

    static boolean saver(Context c) {
        return c.getSystemService(PowerManager.class).isPowerSaveMode();
    }

    static long free(Context c) {
        try {
            return new StatFs(c.getFilesDir().getPath()).getAvailableBytes();
        } catch (IllegalArgumentException e) {
            return Long.MAX_VALUE;
        }
    }

    static JSONObject state(Context c) throws JSONException {
        return new JSONObject().put("net", net(c)).put("saver", saver(c)).put("plugged", plugged(c)).put("free", free(c));
    }

    /* ---------- 화면 뒤의 동기화 ---------- */
    /** 지금 할 차례인지. Wi-Fi에서는 늘, 셀룰러와 절전 모드에서는 한 시간에 한 번 */
    static boolean due(Context c, long now) {
        if (net(c).equals(WIFI) && !saver(c)) return true;
        long last = Reminders.prefs(c).getLong(PULLED, 0);
        // 기기의 시계를 뒤로 돌렸으면 바로 한다
        return last > now || now - last >= HOUR;
    }

    static void pulled(Context c, long now) {
        Reminders.prefs(c).edit().putLong(PULLED, now).apply();
    }

    /** 화면 뒤에서 일한 것을 센다. 충전하는 동안의 것은 세지 않고, 충전기에서 뺀 때부터 새로 센다 */
    static synchronized void worked(Context c, long now, long ms) {
        SharedPreferences p = Reminders.prefs(c);
        if (plugged(c)) p.edit().putLong(SINCE, now).putInt(COUNT, 0).putLong(MS, 0).apply();
        else p.edit().putLong(SINCE, p.getLong(SINCE, now)).putInt(COUNT, p.getInt(COUNT, 0) + 1).putLong(MS, p.getLong(MS, 0) + Math.max(0, ms)).apply();
    }

    static JSONObject worked(Context c, long now) throws JSONException {
        SharedPreferences p = Reminders.prefs(c);
        boolean plugged = plugged(c);
        return new JSONObject().put("since", plugged ? now : p.getLong(SINCE, now)).put("count", plugged ? 0 : p.getInt(COUNT, 0))
            .put("ms", plugged ? 0 : p.getLong(MS, 0)).put("mah", mah(c));
    }

    /** 안드로이드가 어림한 이 앱의 배터리 사용량. 알려 주지 않는 기기에서는 0 */
    private static double mah(Context c) {
        try {
            HealthStats s = c.getSystemService(SystemHealthManager.class).takeMyUidSnapshot();
            long sum = 0;
            for (int k : new int[] {UidHealthStats.MEASUREMENT_CPU_POWER_MAMS, UidHealthStats.MEASUREMENT_WIFI_POWER_MAMS, UidHealthStats.MEASUREMENT_MOBILE_POWER_MAMS})
                if (s.hasMeasurement(k)) sum += Math.max(0, s.getMeasurement(k));
            return sum / 3_600_000.0;
        } catch (RuntimeException e) {
            return 0;
        }
    }

    /* ---------- 쓴 통신량 ---------- */
    static JSONObject used(Context c, long from, long to) throws JSONException {
        return new JSONObject().put("cell", bytes(c, ConnectivityManager.TYPE_MOBILE, from, to)).put("wifi", bytes(c, ConnectivityManager.TYPE_WIFI, from, to));
    }

    private static long bytes(Context c, int type, long from, long to) {
        long sum = 0;
        // 자기 것만 묻는 데는 허락이 필요 없다
        try (NetworkStats s = c.getSystemService(NetworkStatsManager.class).queryDetailsForUid(type, null, from, to, Process.myUid())) {
            NetworkStats.Bucket b = new NetworkStats.Bucket();
            while (s != null && s.hasNextBucket()) if (s.getNextBucket(b)) sum += b.getRxBytes() + b.getTxBytes();
        }
        return sum;
    }
}
