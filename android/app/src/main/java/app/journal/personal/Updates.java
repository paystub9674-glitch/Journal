package app.journal.personal;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.io.File;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 드롭박스의 /Journal/app에 넣은 새 버전. 앱이 닫혀 있는 동안 들어오면 알림을 띄우고, 받아 설치하는 것은 앱 화면(src/core/update.ts)이 한다. */
final class Updates {
    private static final Pattern NAME = Pattern.compile("^/journal/app/journal-(\\d{1,4})\\.(\\d{1,4})\\.(\\d{1,4})\\.apk$");
    private static final String CHANNEL = "update";

    private Updates() {}

    /** 크기를 견줄 수 있는 수. 새 버전 파일이 아니면 0 */
    static long of(String path) {
        Matcher m = NAME.matcher(path);
        return m.matches() ? (Long.parseLong(m.group(1)) * 10_000 + Long.parseLong(m.group(2))) * 10_000 + Long.parseLong(m.group(3)) : 0;
    }

    private static long mine(Context c) {
        try {
            return of("/journal/app/journal-" + c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName + ".apk");
        } catch (PackageManager.NameNotFoundException e) {
            return Long.MAX_VALUE;
        }
    }

    /** 새 버전 파일이 들어왔다. 버전마다 한 번만 알린다. */
    @SuppressWarnings("MissingPermission")
    static void see(Context c, String path) {
        long v = of(path);
        SharedPreferences p = Reminders.prefs(c);
        if (v <= mine(c) || v <= p.getLong("updateTold", 0)) return;
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (!nm.areNotificationsEnabled()) return;
        p.edit().putLong("updateTold", v).apply();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            c.getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, c.getString(R.string.channel_update), NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        nm.notify("update", 4, new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_reminder)
            .setColor(0xFF1C1C1C)
            .setContentTitle(c.getString(R.string.update_ready, v / 100_000_000 + "." + v / 10_000 % 10_000 + "." + v % 10_000))
            .setContentText(c.getString(R.string.update_open))
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c, 4, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .build());
    }

    /** 받은 설치 파일을 두는 곳 */
    static File file(Context c) {
        return new File(c.getCacheDir(), "update/journal.apk");
    }

    /** 받은 파일이 이 앱의 새 버전이 아니면 까닭을, 맞으면 null을 돌려준다. 같은 열쇠로 서명했는지는 설치할 때 안드로이드가 확인한다. */
    static String whyNot(Context c, PackageInfo got) {
        if (got == null) return "받은 파일이 온전하지 않습니다. 다시 받아 주세요";
        if (!c.getPackageName().equals(got.packageName)) return "Journal의 설치 파일이 아닙니다";
        return code(got) > installed(c) ? null : "이미 이 버전이거나 더 새 버전을 쓰고 있습니다";
    }

    /** 설치를 마쳐 더는 쓰지 않는 파일을 지운다 */
    static void clean(Context c) {
        File f = file(c);
        if (f.exists() && whyNot(c, c.getPackageManager().getPackageArchiveInfo(f.getPath(), 0)) != null) f.delete();
    }

    private static long installed(Context c) {
        try {
            return code(c.getPackageManager().getPackageInfo(c.getPackageName(), 0));
        } catch (PackageManager.NameNotFoundException e) {
            return Long.MAX_VALUE;
        }
    }

    @SuppressWarnings("deprecation")
    private static long code(PackageInfo i) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? i.getLongVersionCode() : i.versionCode;
    }
}
