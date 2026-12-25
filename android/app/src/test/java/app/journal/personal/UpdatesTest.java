package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.pm.PackageInfo;
import androidx.test.core.app.ApplicationProvider;
import java.io.File;
import java.nio.file.Files;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class UpdatesTest {
    private final Context c = ApplicationProvider.getApplicationContext();

    private Notification shown() {
        return shadowOf(c.getSystemService(NotificationManager.class)).getNotification("update", 4);
    }

    private PackageInfo now(String name, long code) {
        PackageInfo i = shadowOf(c.getPackageManager()).getInternalMutablePackageInfo(c.getPackageName());
        i.versionName = name;
        i.setLongVersionCode(code);
        return i;
    }

    @Before
    public void 지금_버전() {
        now("7.3.0", 20);
    }

    @Test
    public void 새_버전_파일이_들어오면_한_번만_알린다() {
        for (String s : new String[] { "/journal/app/journal-7.3.0.apk", "/journal/app/journal-7.2.9.apk", "/journal/app/journal-8.0.0.txt", "/journal/files/journal-8.0.0.apk", "/journal/app/a/journal-8.0.0.apk" }) Updates.see(c, s);
        assertNull(shown());
        Updates.see(c, "/journal/app/journal-7.10.2.apk");
        assertEquals("Journal 7.10.2 버전이 나왔습니다", shown().extras.getString(Notification.EXTRA_TITLE));
        c.getSystemService(NotificationManager.class).cancelAll();
        Updates.see(c, "/journal/app/journal-7.10.2.apk");
        Updates.see(c, "/journal/app/journal-7.9.0.apk");
        assertNull(shown());
        Updates.see(c, "/journal/app/journal-8.0.0.apk");
        assertNotNull(shown());
    }

    @Test
    public void 이_앱의_더_새_버전만_설치한다() {
        PackageInfo got = new PackageInfo();
        got.packageName = "com.example.other";
        got.setLongVersionCode(99);
        assertNotNull(Updates.whyNot(c, null));
        assertNotNull(Updates.whyNot(c, got));
        got.packageName = c.getPackageName();
        assertNull(Updates.whyNot(c, got));
        got.setLongVersionCode(20);
        assertNotNull(Updates.whyNot(c, got));
    }

    @Test
    public void 쓸모없는_설치_파일은_지운다() throws Exception {
        File f = Updates.file(c);
        assertTrue(f.getParentFile().mkdirs());
        Files.write(f.toPath(), new byte[] { 1, 2, 3 });
        Updates.clean(c);
        assertFalse(f.exists());
    }
}
