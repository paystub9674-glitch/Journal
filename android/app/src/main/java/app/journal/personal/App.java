package app.journal.personal;

import android.app.Application;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;

public class App extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        Faults.watch(this);
        leaveResident(this);
    }

    /** 9.2까지 있던 상주 기기의 흔적을 한 번 치운다. 만들어 둔 백업 파일은 그 폴더에 그대로 둔다 */
    static void leaveResident(Context c) {
        SharedPreferences p = Reminders.prefs(c);
        if (!p.contains("resident") && !p.contains("residentTree") && !p.contains("residentThaws")) return;
        String tree = p.getString("residentTree", null);
        try {
            if (tree != null) c.getContentResolver().releasePersistableUriPermission(Uri.parse(tree), Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (RuntimeException e) {
            // SD카드를 뺐거나 이미 풀린 허락이다
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) c.getSystemService(NotificationManager.class).deleteNotificationChannel("resident");
        p.edit().remove("resident").remove("residentTree").remove("residentThaws").apply();
    }
}
