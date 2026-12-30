package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.ActivityManager;
import android.app.Application;
import android.app.ApplicationExitInfo;
import android.app.NotificationManager;
import android.content.Context;
import androidx.test.core.app.ApplicationProvider;
import androidx.work.Configuration;
import androidx.work.WorkManager;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.StringReader;
import java.util.HashMap;
import java.util.Map;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowActivityManager;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class FaultsTest {
    private Context c;
    private MockWebServer server;

    @Before
    public void setUp() {
        c = ApplicationProvider.getApplicationContext();
        shadowOf((Application) c).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS);
        if (!WorkManager.isInitialized()) WorkManager.initialize(c, new Configuration.Builder().build());
    }

    @After
    public void tearDown() throws Exception {
        NoteIndex.reset();
        if (server != null) server.shutdown();
    }

    private static JSONObject note(String id, long at) throws Exception {
        return new JSONObject().put("id", id).put("title", "비밀 계약").put("text", "삼천만 원").put("reminder", new JSONObject().put("start", at).put("at", at).put("repeat", "none"));
    }

    @Test
    public void 적어_둔_것을_넘기고_화면이_적은_것만_지운다() throws Exception {
        Faults.keep(c, "하나", new IllegalStateException("겉", new NullPointerException("속")));
        Faults.keep(c, "둘", new IllegalArgumentException("값"));
        JSONArray l = Faults.take(c);
        assertEquals(2, l.length());
        JSONObject a = l.getJSONObject(0).getString("where").equals("하나") ? l.getJSONObject(0) : l.getJSONObject(1);
        assertEquals("IllegalStateException", a.getString("name"));
        assertTrue(a.getString("stack").startsWith("at app.journal.personal.FaultsTest."));
        assertEquals("NullPointerException", a.getJSONObject("cause").getString("name"));
        assertEquals("화면이 적기 전에는 남아 있다", 2, Faults.take(c).length());
        Faults.done(c, new JSONArray().put(a.getString("id")).put("../../shared_prefs/journal.xml").put(JSONObject.NULL));
        assertEquals(1, Faults.take(c).length());
    }

    @Test
    public void 읽던_글과_파일_이름은_적지_않는다() {
        try {
            new JSONObject("{\"title\":\"비밀 계약\", 삼천만 원");
        } catch (JSONException e) {
            assertEquals("JSON을 읽지 못했습니다", Faults.clean(e));
            assertFalse(Faults.clean(new IllegalStateException(e)).contains("비밀"));
        }
        assertEquals("No value for start", Faults.clean(new JSONException("No value for start")));
        assertEquals("(파일) (No such file or directory)", Faults.clean(new FileNotFoundException("/data/user/0/app/files/우리 집 계약서.pdf (No such file or directory)")));
        assertFalse(Faults.clean(new FileNotFoundException("/sdcard/secret plan.pdf: open failed: ENOENT")).contains("secret"));
        assertEquals("", Faults.clean(new NullPointerException()));
    }

    @Test
    public void 끝없이_쌓이지_않고_적다가_만_파일은_버린다() throws Exception {
        for (int i = 0; i < Faults.MOST + 10; i++) Faults.keep(c, "반복", new RuntimeException("x"));
        assertEquals(Faults.MOST, Faults.take(c).length());
        JSONArray ids = new JSONArray(), l = Faults.take(c);
        for (int i = 0; i < l.length(); i++) ids.put(l.getJSONObject(i).getString("id"));
        Faults.done(c, ids);
        try (FileOutputStream o = new FileOutputStream(new File(c.getFilesDir(), "faults/half"))) {
            o.write("{\"na".getBytes());
        }
        assertEquals(0, Faults.take(c).length());
        assertEquals(0, new File(c.getFilesDir(), "faults").list().length);
    }

    @Test
    public void 앱이_꺼지는_오류를_적고_원래대로_꺼지게_둔다() throws Exception {
        Thread.UncaughtExceptionHandler h = Thread.getDefaultUncaughtExceptionHandler();
        assertNotNull("앱이 뜰 때 걸어 둔다", h);
        Thread t = new Thread(() -> { throw new IllegalStateException("꺼짐"); }, "일꾼-1");
        t.start();
        t.join();
        JSONArray l = Faults.take(c);
        assertEquals(1, l.length());
        assertEquals("앱이 꺼짐(-1)", l.getJSONObject(0).getString("where"));
        assertEquals("꺼짐", l.getJSONObject(0).getString("message"));
    }

    @Test
    public void 응답이_없어_꺼진_것을_다음에_열_때_적는다() throws Exception {
        ShadowActivityManager am = shadowOf(c.getSystemService(ActivityManager.class));
        long now = System.currentTimeMillis();
        am.addApplicationExitInfo(ShadowActivityManager.ApplicationExitInfoBuilder.newBuilder().setReason(ApplicationExitInfo.REASON_ANR).setTimestamp(now - 60_000).build());
        assertEquals("이 기능이 생기기 전의 것은 적지 않는다", 0, Faults.take(c).length());
        am.addApplicationExitInfo(ShadowActivityManager.ApplicationExitInfoBuilder.newBuilder().setReason(ApplicationExitInfo.REASON_ANR).setDescription("Input dispatching timed out").setTimestamp(now + 60_000).build());
        am.addApplicationExitInfo(ShadowActivityManager.ApplicationExitInfoBuilder.newBuilder().setReason(ApplicationExitInfo.REASON_USER_REQUESTED).setTimestamp(now + 61_000).build());
        JSONArray l = Faults.take(c);
        assertEquals("사용자가 끈 것은 오류가 아니다", 1, l.length());
        assertEquals("응답 없음(ANR)", l.getJSONObject(0).getString("name"));
        assertEquals(now + 60_000, l.getJSONObject(0).getLong("at"));
        assertEquals("같은 것을 두 번 적지 않는다", 1, Faults.take(c).length());
        String trace = "\"Signal Catcher\" prio=10\n  at other.Thing.run(Thing.java:1)\n\n\"main\" prio=5 tid=1 Blocked\n  | group=\"main\"\n  at app.journal.personal.Reminders.tick(Reminders.java:90)\n  - waiting to lock <0x01>\n  native: #00 pc 0001 /lib/libc.so (syscall+28)\n\n\"Thread-2\" prio=5\n  at x.Y.z(Y.java:3)\n";
        assertEquals("at app.journal.personal.Reminders.tick(Reminders.java:90)\nat syscall+28\n", Faults.mainOf(new BufferedReader(new StringReader(trace))));
    }

    /** 앱이 닫힌 동안 받은 것 가운데 하나가 깨져 있을 때 */
    @Test
    public void 깨진_메모_하나가_나머지_알림을_막지_않는다() throws Exception {
        long now = System.currentTimeMillis();
        Map<String, String> files = new HashMap<>();
        files.put("/journal/notes/bad1.json", "{\"id\":\"bad1\",\"title\":\"비밀 계약");
        files.put("/journal/notes/bad2.json", note("bad2", now).put("reminder", new JSONObject().put("at", "내일")).toString());
        files.put("/journal/notes/bad3.json", "[]");
        files.put("/journal/notes/good.json", note("good", now - 1000).toString());
        files.put("/journal/meta.json", "{\"tidy\":{\"mode\":\"daily\"}}");
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest x) {
                try {
                    if (x.getPath().endsWith("token")) return new MockResponse().setBody("{\"access_token\":\"A\"}");
                    if (x.getPath().endsWith("download")) return new MockResponse().setBody(files.get(new JSONObject(x.getHeader("Dropbox-API-Arg")).getString("path")));
                    JSONArray e = new JSONArray();
                    for (String f : new String[] {"notes/bad1.json", "notes/bad2.json", "notes/bad3.json", "meta.json", "notes/good.json"}) e.put(new JSONObject().put(".tag", "file").put("path_lower", "/journal/" + f).put("name", f).put("rev", "1"));
                    return new MockResponse().setBody(new JSONObject().put("entries", e).put("cursor", "C2").put("has_more", false).toString());
                } catch (Exception e) {
                    return new MockResponse().setResponseCode(500);
                }
            }
        });
        server.start();
        SyncWorker.api = SyncWorker.content = "http://127.0.0.1:" + server.getPort();
        Reminders.prefs(c).edit().putString("appKey", "k").putString("refreshToken", "r").putString("cursor", "C1").putString("tidyToken", "t").commit();

        SyncWorker.pull(c);
        Reminders.tick(c);
        assertNotNull("멀쩡한 메모의 알림은 울린다", shadowOf(c.getSystemService(NotificationManager.class)).getNotification("good", 1));
        assertEquals("다음에는 이어서 받는다", "C2", Reminders.prefs(c).getString("cursor", null));
        JSONArray l = Faults.take(c);
        assertTrue(l.length() >= 3);
        assertFalse("메모의 제목과 글이 새지 않는다", l.toString().contains("비밀") || l.toString().contains("삼천만") || l.toString().contains("내일"));
    }

    @Test
    public void 깨진_알림이_저장되어_있어도_앱이_되풀이해_꺼지지_않는다() throws Exception {
        long now = System.currentTimeMillis();
        JSONObject good = new JSONObject().put("id", "ok").put("title", "약").put("body", "").put("start", now - 5).put("at", now - 5).put("repeat", "none");
        Reminders.prefs(c).edit().putString("items", new JSONObject().put("a", "글자").put("b", 3).put("ok", good).toString()).putString("tidy", "{\"mode\":\"daily\",\"time\":\"아침\"}").putString("tidyToken", "t").commit();
        new TickReceiver().onReceive(c, new android.content.Intent());
        assertNotNull(shadowOf(c.getSystemService(NotificationManager.class)).getNotification("ok", 1));
        assertNull(Reminders.items(c).opt("a"));
        // 사용자가 앱에 넣을 수 없는 시각은 받지 않는다
        Tidy.change(c, new JSONObject().put("mode", "daily").put("days", new JSONArray()).put("time", "25:00"));
        assertTrue(Reminders.prefs(c).getString("tidy", "").contains("아침"));
    }

    @Test
    public void 메모_화면만_죽으면_새로_만들되_되풀이하지_않는다() throws Exception {
        Faults.screenAt = -1;
        assertTrue(Faults.screen(c, true, true, 500, 1000));
        assertEquals("메모 화면", Faults.take(c).getJSONObject(0).getString("where"));
        assertTrue("다른 창도 함께 죽었다", Faults.screen(c, true, true, 700, 1003));
        assertEquals("한 번 죽은 것은 한 번만 적는다", 1, Faults.take(c).length());
        assertFalse("새로 만들자마자 또 죽었다", Faults.screen(c, true, true, 1200, 5000));
        assertTrue(Faults.screen(c, false, false, 5200, 100_000));
        assertEquals("보이지 않을 때 메모리가 모자라 치워진 것은 오류로 적지 않는다", 2, Faults.take(c).length());
    }
}
