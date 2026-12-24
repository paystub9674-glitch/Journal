package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import androidx.test.core.app.ApplicationProvider;
import androidx.work.Configuration;
import androidx.work.WorkManager;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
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
import org.robolectric.shadows.ShadowAlarmManager;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class TidyTest {
    private static final long DAY = 24 * 60 * 60_000L;
    private Context c;
    private MockWebServer server;
    /** 드롭박스에 있는 /journal/tidy.json. 없으면 null */
    private JSONObject claim;
    private int answer = 200;
    private final List<RecordedRequest> fired = new ArrayList<>();

    @Before
    public void start() throws Exception {
        c = ApplicationProvider.getApplicationContext();
        shadowOf((android.app.Application) c).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS);
        if (!WorkManager.isInitialized()) WorkManager.initialize(c, new Configuration.Builder().build());
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest x) {
                try {
                    String path = x.getPath();
                    if (path.endsWith("/fire")) {
                        fired.add(x);
                        return new MockResponse().setResponseCode(answer).setBody("{}");
                    }
                    if (path.endsWith("token")) return new MockResponse().setBody("{\"access_token\":\"A\",\"expires_in\":14400}");
                    JSONObject arg = new JSONObject(x.getHeader("Dropbox-API-Arg"));
                    assertEquals("/journal/tidy.json", arg.getString("path"));
                    if (path.endsWith("download"))
                        return claim == null ? new MockResponse().setResponseCode(409).setBody("{}")
                            : new MockResponse().setHeader("Dropbox-API-Result", "{\"rev\":\"r1\"}").setBody(claim.toString());
                    claim = new JSONObject(x.getBody().readUtf8());
                    return new MockResponse().setBody("{\"rev\":\"r2\"}");
                } catch (Throwable e) {
                    return new MockResponse().setResponseCode(500);
                }
            }
        });
        server.start();
        Tidy.api = SyncWorker.api = SyncWorker.content = "http://127.0.0.1:" + server.getPort();
    }

    @After
    public void stop() throws Exception {
        server.shutdown();
    }

    private static JSONObject daily(long at) throws Exception {
        Calendar d = Calendar.getInstance();
        d.setTimeInMillis(at);
        return new JSONObject().put("mode", "daily").put("days", new JSONArray())
            .put("time", String.format(java.util.Locale.US, "%02d:%02d", d.get(Calendar.HOUR_OF_DAY), d.get(Calendar.MINUTE)));
    }
    private SharedPreferences prefs() {
        return Reminders.prefs(c);
    }
    /** 정한 시각이 10분 전에 지났는데 아직 하지 않은 상태 */
    private void due() throws Exception {
        Tidy.set(c, "trig_x", "secret", daily(System.currentTimeMillis() - 10 * 60_000));
        prefs().edit().putLong("tidyDone", System.currentTimeMillis() - 60 * 60_000).commit();
    }
    private int queued() throws Exception {
        return WorkManager.getInstance(c).getWorkInfosForUniqueWork("tidy").get().size();
    }
    private Notification failure() {
        return shadowOf(c.getSystemService(NotificationManager.class)).getNotification("tidy", 2);
    }

    @Test
    public void 요일과_시각에_맞는_차례를_찾는다() throws Exception {
        Calendar k = Calendar.getInstance();
        k.set(2026, Calendar.DECEMBER, 24, 12, 0, 0);
        k.set(Calendar.MILLISECOND, 0);
        long thu = k.getTimeInMillis();
        JSONObject fri = new JSONObject().put("mode", "weekly").put("days", new JSONArray().put(5).put(1)).put("time", "19:47");
        k.set(2026, Calendar.DECEMBER, 25, 19, 47);
        long next = k.getTimeInMillis();
        assertEquals(next, Tidy.slot(fri, thu, 1));
        k.set(2026, Calendar.DECEMBER, 21);
        assertEquals(k.getTimeInMillis(), Tidy.slot(fri, thu, -1));
        assertEquals(next, Tidy.slot(fri, next, -1));
        assertTrue(Tidy.slot(fri, next, 1) > next);
        // 요일을 하나도 고르지 않았으면 돌지 않는다
        assertEquals(0, Tidy.slot(new JSONObject().put("mode", "weekly").put("days", new JSONArray()).put("time", "09:00"), thu, 1));
    }

    @Test
    public void 새로_정하면_다음_시각에_알람만_걸고_지난_차례는_하지_않는다() throws Exception {
        long now = System.currentTimeMillis();
        Tidy.set(c, "trig_x", "secret", daily(now - 10 * 60_000));
        ShadowAlarmManager.ScheduledAlarm a = shadowOf(c.getSystemService(AlarmManager.class)).peekNextScheduledAlarm();
        assertTrue(a.getTriggerAtMs() > now && a.getTriggerAtMs() < now + DAY);
        assertEquals(0, queued());
        assertEquals(Tidy.Result.DONE, Tidy.run(c, 0));
        assertEquals(0, fired.size());
        Tidy.clear(c);
        assertNull(shadowOf(c.getSystemService(AlarmManager.class)).peekNextScheduledAlarm());
        assertFalse(prefs().contains("tidyToken"));
    }

    @Test
    public void 꺼져_있던_동안_지난_차례를_한_번만_시작한다() throws Exception {
        due();
        prefs().edit().putString("appKey", "k").putString("refreshToken", "r").commit();
        Tidy.tick(c);
        assertEquals(1, queued());
        assertEquals(Tidy.Result.DONE, Tidy.run(c, 0));
        assertEquals(1, fired.size());
        assertEquals("/v1/claude_code/routines/trig_x/fire", fired.get(0).getPath());
        assertEquals("Bearer secret", fired.get(0).getHeader("Authorization"));
        assertEquals("2023-06-01", fired.get(0).getHeader("anthropic-version"));
        assertTrue(new JSONObject(fired.get(0).getBody().readUtf8()).getString("text").startsWith("Journal 앱에서"));
        assertTrue(claim.getLong("slot") > 0 && claim.getString("at").length() >= 20);
        assertFalse(claim.toString().contains("secret"));
        assertEquals(Tidy.Result.DONE, Tidy.run(c, 0));
        assertEquals(1, fired.size());
        assertNull(failure());
    }

    @Test
    public void 다른_기기가_먼저_시작했으면_하지_않는다() throws Exception {
        due();
        prefs().edit().putString("appKey", "k").putString("refreshToken", "r").commit();
        claim = new JSONObject().put("slot", System.currentTimeMillis()).put("device", "다른 기기").put("at", "2026-12-24T00:00:00+09:00");
        assertEquals(Tidy.Result.DONE, Tidy.run(c, 0));
        assertEquals(0, fired.size());
        assertEquals("다른 기기", claim.getString("device"));
    }

    @Test
    public void 잠깐_안_되면_다시_하고_토큰이_틀리면_알린다() throws Exception {
        due();
        answer = 529;
        assertEquals(Tidy.Result.RETRY, Tidy.run(c, 0));
        assertNull(failure());
        answer = 401;
        assertEquals(Tidy.Result.FAILED, Tidy.run(c, 1));
        assertNotNull(failure());
        assertTrue(prefs().getString("tidyError", "").contains("토큰"));
        // 같은 차례를 되풀이해 알리지 않는다
        assertEquals(Tidy.Result.DONE, Tidy.run(c, 0));
        assertEquals(2, fired.size());
        assertFalse(failure().extras.toString().contains("secret"));
    }
}
