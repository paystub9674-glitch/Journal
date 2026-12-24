package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.net.Uri;
import java.io.IOException;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class WebPagesTest {
    @Test
    public void 옮겨_간_주소를_따라가고_쿠키는_보내지_않는다() throws Exception {
        try (MockWebServer s = new MockWebServer()) {
            s.enqueue(new MockResponse().setResponseCode(302).setHeader("Location", "/b").setHeader("Set-Cookie", "a=1"));
            s.enqueue(new MockResponse().setHeader("Content-Type", "text/html; charset=euc-kr").setBody("0123456789"));
            WebPagesPlugin.Got g = WebPagesPlugin.fetch(s.url("/a").toString(), 4, "Test");
            assertEquals(200, g.status);
            assertTrue(g.url.endsWith("/b"));
            assertEquals("text/html; charset=euc-kr", g.type);
            assertEquals("0123", new String(g.body));
            s.takeRequest();
            RecordedRequest r = s.takeRequest();
            assertEquals("Test", r.getHeader("User-Agent"));
            assertNull(r.getHeader("Cookie"));
        }
    }

    @Test
    public void 없는_페이지는_상태를_그대로_알린다() throws Exception {
        try (MockWebServer s = new MockWebServer()) {
            s.enqueue(new MockResponse().setResponseCode(404).setBody("no"));
            assertEquals(404, WebPagesPlugin.fetch(s.url("/").toString(), 100, "Test").status);
        }
    }

    @Test
    public void 웹_주소가_아니면_열지_않는다() throws Exception {
        try (MockWebServer s = new MockWebServer()) {
            s.enqueue(new MockResponse().setResponseCode(302).setHeader("Location", "file:///etc/hosts"));
            String url = s.url("/").toString();
            assertThrows(IOException.class, () -> WebPagesPlugin.fetch(url, 100, "Test"));
        }
        assertFalse(WebPagesPlugin.isWeb("intent://x"));
        assertFalse(WebPagesPlugin.isWeb(null));
        assertTrue(WebPagesPlugin.isOwn(Uri.parse("https://localhost/index.html")));
        assertFalse(WebPagesPlugin.isOwn(Uri.parse("https://example.com/localhost")));
    }
}
