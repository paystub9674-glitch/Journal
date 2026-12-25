package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import androidx.test.core.app.ApplicationProvider;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class AlertsTest {
    private static final String KEY = "백업\n실패";
    private Context c;
    private MockWebServer server;

    @Before
    public void setUp() {
        c = ApplicationProvider.getApplicationContext();
        shadowOf((Application) c).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS);
    }

    @After
    public void tearDown() throws Exception {
        NoteIndex.reset();
        if (server != null) server.shutdown();
    }

    private Notification shown(String key) {
        return shadowOf(c.getSystemService(NotificationManager.class)).getNotification("alert:" + key, Alerts.NUMBER);
    }

    private static String title(Notification n) {
        return n.extras.getString(Notification.EXTRA_TITLE);
    }

    private static String noteOf(Notification n) {
        Intent i = shadowOf(n.contentIntent).getSavedIntent();
        return i.getStringExtra(Reminders.EXTRA_ID);
    }

    private static JSONObject note(String id, String brief, String... seen) throws Exception {
        return new JSONObject().put("id", id).put("title", "[백업] 실패").put("text", brief).put("pinned", true)
            .put("alert", new JSONObject().put("key", KEY).put("brief", brief).put("at", System.currentTimeMillis()).put("seen", new JSONArray(List.of(seen))));
    }

    @Test
    public void 파일에서_제목과_내용을_읽는다() throws Exception {
        JSONObject a = Alerts.parse("x.json", "{\"source\":\"백업\",\"title\":\"실패\",\"body\":\"가득 참\"}");
        assertEquals(KEY, a.getString("key"));
        assertEquals("[백업] 실패", a.getString("title"));
        JSONObject b = Alerts.parse("점검.txt", "서버 꺼짐\n지금 확인");
        assertEquals("서버 꺼짐", b.getString("title"));
        assertEquals("지금 확인", b.getString("brief"));
        assertEquals("점검", Alerts.parse("점검.txt", " ").getString("title"));
    }

    @Test
    public void 메모가_만들어지면_소리_없이_메모를_여는_알림으로_바꾸고_보관하면_치운다() throws Exception {
        Alerts.file(c, "r1.1.json", Alerts.parse("1.json", "{\"source\":\"백업\",\"title\":\"실패\",\"body\":\"하나\"}"));
        assertNotNull(shown(KEY));
        assertNull(noteOf(shown(KEY)));
        // 앱이 먼저 만들어 둔 목록을 넘겨도 아직 메모가 없는 알림은 치우지 않는다
        Alerts.replaceAll(c, new JSONArray());
        assertNotNull(shown(KEY));

        Alerts.note(c, "n1", note("n1", "하나", "r1.1.json"));
        assertEquals("n1", noteOf(shown(KEY)));
        assertTrue("소리를 다시 내지 않는다", shown(KEY).getGroupAlertBehavior() != Notification.GROUP_ALERT_ALL);
        Alerts.note(c, "n1", note("n1", "하나", "r1.1.json").put("pinned", false).put("archived", true));
        assertNull(shown(KEY));
        // 같은 내용을 다시 받아도 되살아나지 않는다
        Alerts.note(c, "n1", note("n1", "하나", "r1.1.json"));
        assertNull(shown(KEY));
        Alerts.note(c, "n1", note("n1", "둘", "r1.1.json", "r2.2.json"));
        assertEquals("둘", shown(KEY).extras.getCharSequence(Notification.EXTRA_TEXT).toString());
        Alerts.note(c, "n1", null);
        assertNull(shown(KEY));
    }

    @Test
    public void 앱_화면에서_본_알림은_띄우지_않고_앱에서_정리하면_치운다() throws Exception {
        Alerts.replaceAll(c, new JSONArray().put(new JSONObject().put("id", "n1").put("key", KEY).put("seen", new JSONArray().put("r1.1.json"))));
        Alerts.note(c, "n1", note("n1", "하나", "r1.1.json"));
        assertNull(shown(KEY));
        Alerts.note(c, "n1", note("n1", "둘", "r1.1.json", "r2.2.json"));
        assertNotNull(shown(KEY));
        Alerts.replaceAll(c, new JSONArray());
        assertNull(shown(KEY));
    }

    @Test
    public void 앱이_닫힌_동안_온_알림을_받아_띄우고_드롭박스에는_쓰지_않는다() throws Exception {
        Map<String, String> files = new HashMap<>();
        files.put("/journal/alerts/1.json", "{\"source\":\"서버\",\"title\":\"꺼짐\",\"body\":\"응답 없음\"}");
        files.put("/journal/notes/n1.json", note("n1", "PC가 만든 메모", "r9.9.json").put("editedAt", 5).toString());
        List<String> asked = new ArrayList<>();
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest x) {
                try {
                    String path = x.getPath();
                    if (path.endsWith("token")) return new MockResponse().setBody("{\"access_token\":\"A\",\"expires_in\":14400}");
                    if (path.endsWith("download")) {
                        String f = new JSONObject(x.getHeader("Dropbox-API-Arg")).getString("path");
                        asked.add(f);
                        return new MockResponse().setBody(files.get(f));
                    }
                    if (!path.endsWith("list_folder/continue")) asked.add(path);
                    JSONArray e = new JSONArray();
                    for (String[] f : new String[][] {
                        { "file", "/journal/alerts/1.json" }, { "file", "/journal/alerts/2.json" }, { "deleted", "/journal/alerts/2.json" },
                        { "file", "/journal/alerts/taken.ab12.5.2.json" }, { "file", "/journal/alerts/3.json.tmp" }, { "file", "/journal/notes/n1.json" }
                    }) e.put(new JSONObject().put(".tag", f[0]).put("path_lower", f[1]).put("name", f[1].substring(f[1].lastIndexOf('/') + 1)).put("rev", "r5"));
                    return new MockResponse().setBody(new JSONObject().put("entries", e).put("cursor", "C2").put("has_more", false).toString());
                } catch (Exception e) {
                    return new MockResponse().setResponseCode(500);
                }
            }
        });
        server.start();
        SyncWorker.api = SyncWorker.content = "http://127.0.0.1:" + server.getPort();
        Reminders.prefs(c).edit().putString("appKey", "k").putString("refreshToken", "r").putString("cursor", "C1").putBoolean("finder", true).commit();
        SyncWorker.pull(c);

        assertEquals("[서버] 꺼짐", title(shown("서버\n꺼짐")));
        assertEquals("n1", noteOf(shown(KEY)));
        assertEquals(List.of("/journal/notes/n1.json", "/journal/alerts/1.json"), asked);
        assertEquals("[\"r9.9.json\",\"r5.1.json\"]", Reminders.prefs(c).getString("alertsSeen", ""));
        assertEquals(1, NoteIndex.of(c).find("PC가", 5).size());
    }
}
