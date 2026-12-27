package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import androidx.test.core.app.ApplicationProvider;
import java.util.List;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/** 카메라로 찍은 QR과 메모의 웹 주소를 앱이 여는 일 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class LinksTest {
    private static final String SITE = "https://paystub9674-glitch.github.io/Journal/";
    private final RemindersPlugin p = new RemindersPlugin();
    private Context c;

    @Before
    public void start() {
        c = ApplicationProvider.getApplicationContext();
    }

    private boolean opens(String url) {
        List<ResolveInfo> l = c.getPackageManager().queryIntentActivities(view(url).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(c.getPackageName()), 0);
        return l.size() == 1;
    }

    private static Intent view(String url) {
        return new Intent(Intent.ACTION_VIEW, Uri.parse(url));
    }

    @Test
    public void 카메라와_브라우저가_넘기는_주소를_받는다() {
        assertTrue(opens(SITE + "#in=abc"));
        assertTrue(opens("journal://in/abc"));
        assertFalse("같은 곳의 다른 페이지는 받지 않는다", opens("https://paystub9674-glitch.github.io/other/"));
        assertFalse("메모를 여는 주소는 브라우저에서 받지 않는다", opens("journal://note/a"));
    }

    @Test
    public void QR에_적힌_것을_한_번만_넘긴다() {
        for (String url : new String[] {SITE + "#in=Ab-_9.d", "journal://in/Ab-_9.d"}) {
            Intent i = view(url);
            assertTrue(p.readIntent(i));
            assertEquals("Ab-_9.d", p.waiting().optString("pair"));
            assertNull("화면을 돌려도 다시 묻지 않는다", i.getData());
            assertFalse(p.readIntent(i));
        }
    }

    @Test
    public void 메모의_웹_주소면_그_메모를_연다() {
        assertTrue(p.readIntent(view(SITE + "#m/diary-2026-12-25")));
        assertEquals("diary-2026-12-25", p.waiting().optString("openId"));
        assertTrue(p.readIntent(view("journal://note/a1")));
        assertEquals("a1", p.waiting().optString("openId"));
        assertTrue(p.waiting().isNull("pair"));
        assertFalse("그냥 연 주소", p.readIntent(view(SITE)));
    }
}
