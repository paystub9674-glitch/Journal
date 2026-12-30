package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import androidx.test.core.app.ApplicationProvider;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class AppTest {
    private static final int BOTH = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;

    @Test
    public void 상주_기기의_흔적만_치우고_나머지는_그대로_둔다() {
        Context c = ApplicationProvider.getApplicationContext();
        Uri tree = Uri.parse("content://com.android.externalstorage.documents/tree/ABCD-1234%3Abackup");
        c.getContentResolver().takePersistableUriPermission(tree, BOTH);
        NotificationManager m = c.getSystemService(NotificationManager.class);
        m.createNotificationChannel(new NotificationChannel("resident", "상주 기기", NotificationManager.IMPORTANCE_LOW));
        m.createNotificationChannel(new NotificationChannel("other", "알림", NotificationManager.IMPORTANCE_HIGH));
        SharedPreferences p = Reminders.prefs(c);
        p.edit().putBoolean("resident", true).putString("residentTree", tree.toString()).putString("residentThaws", "1,2").putString("cursor", "가").commit();
        App.leaveResident(c);
        assertFalse(p.contains("resident") || p.contains("residentTree") || p.contains("residentThaws"));
        assertEquals("가", p.getString("cursor", null));
        assertTrue(c.getContentResolver().getPersistedUriPermissions().isEmpty());
        assertNull(m.getNotificationChannel("resident"));
        assertNotNull(m.getNotificationChannel("other"));
        // 폴더의 허락이 이미 풀렸어도 앱이 열린다
        p.edit().putString("residentTree", "content://x/tree/y").commit();
        App.leaveResident(c);
        assertFalse(p.contains("residentTree"));
    }
}
