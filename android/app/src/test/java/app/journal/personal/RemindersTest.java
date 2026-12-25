package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.AlarmManager;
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
import org.robolectric.shadows.ShadowAlarmManager;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class RemindersTest {
    private static final long MIN = 60_000L;
    private Context c;
    private MockWebServer server;

    @Before
    public void setUp() {
        c = ApplicationProvider.getApplicationContext();
        shadowOf((Application) c).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS);
        ShadowAlarmManager.setCanScheduleExactAlarms(true);
    }

    @After
    public void tearDown() throws Exception {
        if (server != null) server.shutdown();
    }

    private static JSONObject item(String id, long at, String repeat) throws Exception {
        return new JSONObject().put("id", id).put("title", "제목 " + id).put("body", "본문").put("start", at).put("at", at)
            .put("repeat", repeat).put("snoozeAt", 0).put("firedAt", 0);
    }

    private static JSONObject entry(String tag, String path) throws Exception {
        return new JSONObject().put(".tag", tag).put("path_lower", path);
    }

    private Notification shown(String id) {
        return shadowOf(c.getSystemService(NotificationManager.class)).getNotification(id, 1);
    }

    private Long alarmAt() {
        ShadowAlarmManager.ScheduledAlarm a = shadowOf(c.getSystemService(AlarmManager.class)).peekNextScheduledAlarm();
        return a == null ? null : a.getTriggerAtMs();
    }

    private JSONObject stored(String id) throws Exception {
        return new JSONObject(Reminders.prefs(c).getString("items", "{}")).optJSONObject(id);
    }

    @Test
    public void 가장_가까운_알림에_정확한_알람을_건다() throws Exception {
        long now = System.currentTimeMillis();
        Reminders.replaceAll(c, new JSONArray().put(item("b", now + 90 * MIN, "none")).put(item("a", now + 30 * MIN, "none")));
        assertEquals(Long.valueOf(now + 30 * MIN), alarmAt());
        assertNull(shown("a"));
    }

    @Test
    public void 시각이_되면_알림을_띄우고_다음_반복을_건다() throws Exception {
        long at = System.currentTimeMillis() - 1000;
        Reminders.upsert(c, "a", item("a", at, "daily"));
        new TickReceiver().onReceive(c, new Intent());
        Notification n = shown("a");
        assertNotNull(n);
        assertEquals("제목 a", n.extras.getString(Notification.EXTRA_TITLE));
        assertEquals(2, n.actions.length);
        assertEquals(Long.valueOf(Repeats.nextAfter(at, "daily", null, at)), alarmAt());
        assertEquals(at, stored("a").getLong("firedAt"));
    }

    @Test
    public void 앱_화면이_먼저_처리하고_목록에서_빼도_알림은_뜬다() throws Exception {
        long at = System.currentTimeMillis() - 10;
        Reminders.upsert(c, "a", item("a", at, "none"));
        Reminders.replaceAll(c, new JSONArray().put(item("a", 0, "none").put("firedAt", at)));
        assertNotNull(shown("a"));
        // 앱에서 확인하면 알림창에서도 사라진다
        Reminders.replaceAll(c, new JSONArray());
        assertNull(shown("a"));
    }

    @Test
    public void 확인을_누른_알림은_다시_뜨지_않는다() throws Exception {
        long at = System.currentTimeMillis() - 1000;
        Reminders.upsert(c, "a", item("a", at, "none"));
        Reminders.tick(c);
        new ActionReceiver().onReceive(c, new Intent("done:a").putExtra(Reminders.EXTRA_ID, "a"));
        assertNull(shown("a"));
        Reminders.upsert(c, "a", item("a", 0, "none").put("firedAt", at));
        Reminders.tick(c);
        assertNull(shown("a"));
        assertEquals("done", Reminders.takeActions(c).getJSONObject(0).getString("type"));
        assertEquals(0, Reminders.takeActions(c).length());
    }

    @Test
    public void 한_시간_뒤를_누르면_그때_다시_울린다() throws Exception {
        long at = System.currentTimeMillis() - 1000;
        Reminders.upsert(c, "a", item("a", at, "none"));
        Reminders.tick(c);
        new ActionReceiver().onReceive(c, new Intent("snooze:a").putExtra(Reminders.EXTRA_ID, "a"));
        assertNull(shown("a"));
        assertTrue(Math.abs(alarmAt() - (System.currentTimeMillis() + 60 * MIN)) < 5000);
        // 앱에 전달되기 전에 드롭박스의 옛 내용이 와도 유지된다
        Reminders.upsert(c, "a", item("a", 0, "none").put("firedAt", at));
        Reminders.tick(c);
        assertNull(shown("a"));
        assertNotNull(alarmAt());
    }

    @Test
    public void 하루_넘게_지난_알림은_뒤늦게_띄우지_않는다() throws Exception {
        Reminders.upsert(c, "a", item("a", System.currentTimeMillis() - 30 * 60 * MIN, "none"));
        Reminders.tick(c);
        assertNull(shown("a"));
    }

    /** 화면 쪽과 같은 정답표로 검사한다 */
    @Test
    public void 반복_계산은_화면_쪽과_같다() throws Exception {
        String text = new String(java.nio.file.Files.readAllBytes(new java.io.File("../../test/fixtures/repeats.json").toPath()), java.nio.charset.StandardCharsets.UTF_8);
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm", java.util.Locale.US);
        JSONArray table = new JSONArray(text);
        assertTrue(table.length() > 20);
        for (int i = 0; i < table.length(); i++) {
            JSONObject r = table.getJSONObject(i);
            JSONObject rule = r.getJSONObject("rule");
            for (String k : new String[] {"skip", "extra"}) {
                if (!rule.has(k)) continue;
                JSONArray ms = new JSONArray();
                for (int j = 0; j < rule.getJSONArray(k).length(); j++) ms.put(f.parse(rule.getJSONArray(k).getString(j)).getTime());
                rule.put(k, ms);
            }
            long x = f.parse(r.getString("after")).getTime();
            JSONArray next = r.getJSONArray("next");
            for (int j = 0; j < next.length(); j++) {
                x = Repeats.nextAfter(f.parse(r.getString("start")).getTime(), r.getString("repeat"), rule, x);
                assertEquals(r.getString("name") + " " + j, next.isNull(j) ? 0 : f.parse(next.getString(j)).getTime(), x);
            }
        }
        assertEquals(0, Repeats.nextAfter(1, "none", null, 2));
        assertEquals(0, Repeats.nextAfter(1, "모르는 반복", null, 2));
    }

    @Test
    public void 규칙이_있는_반복은_규칙대로_다시_울린다() throws Exception {
        long at = System.currentTimeMillis() + 10 * MIN;
        JSONObject rule = new JSONObject().put("every", 3);
        Reminders.replaceAll(c, new JSONArray().put(item("a", at, "daily").put("rule", rule)));
        assertEquals(Long.valueOf(at), alarmAt());
        assertEquals(at + 3 * 24 * 60 * MIN, Repeats.nextAfter(at, "daily", Reminders.items(c).getJSONObject("a").getJSONObject("rule"), at));
        JSONObject n = SyncWorker.toItem(new JSONObject().put("id", "a").put("title", "").put("reminder", new JSONObject().put("start", at).put("at", at).put("repeat", "daily").put("rule", rule)));
        assertEquals(3, n.getJSONObject("rule").getInt("every"));
    }

    @Test
    public void 앱이_닫힌_동안_PC에서_만든_알림을_받아온다() throws Exception {
        long now = System.currentTimeMillis();
        Map<String, String> files = new HashMap<>();
        files.put("/journal/notes/pc.json", new JSONObject().put("id", "pc").put("title", "PC에서 만든 메모").put("text", "본문")
            .put("reminder", new JSONObject().put("start", now + 20 * MIN).put("at", now + 20 * MIN).put("repeat", "none"))
            .put("snoozeAt", JSONObject.NULL).put("firedAt", JSONObject.NULL).toString());
        files.put("/journal/notes/lock.json", new JSONObject().put("id", "lock").put("title", "").put("text", "").put("locked", true)
            .put("firedAt", now - MIN).put("reminder", JSONObject.NULL).toString());
        List<String> seen = new ArrayList<>();
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest x) {
                String path = x.getPath();
                String body = x.getBody().readUtf8();
                seen.add(path);
                try {
                    if (path.endsWith("token")) return new MockResponse().setBody("{\"access_token\":\"A\",\"expires_in\":14400}");
                    if (path.endsWith("download"))
                        return new MockResponse().setBody(files.get(new JSONObject(x.getHeader("Dropbox-API-Arg")).getString("path")));
                    boolean first = body.contains("C1");
                    JSONArray e = new JSONArray();
                    if (first) e.put(entry("file", "/journal/notes/pc.json")).put(entry("file", "/journal/files/a.png"));
                    else e.put(entry("file", "/journal/notes/lock.json")).put(entry("deleted", "/journal/notes/old.json")).put(entry("file", "/journal/notes/mine.json"));
                    return new MockResponse().setBody(
                        new JSONObject().put("entries", e).put("cursor", first ? "C2" : "C3").put("has_more", first).toString());
                } catch (Exception e) {
                    return new MockResponse().setResponseCode(500);
                }
            }
        });
        server.start();
        SyncWorker.api = SyncWorker.content = "http://127.0.0.1:" + server.getPort();
        java.util.Set<String> dirty = new java.util.HashSet<>();
        dirty.add("mine");
        Reminders.prefs(c).edit().putString("appKey", "k").putString("refreshToken", "r").putString("cursor", "C1").putStringSet("dirty", dirty).commit();
        Reminders.upsert(c, "old", item("old", now + 5 * MIN, "none"));
        Reminders.upsert(c, "mine", item("mine", now + 50 * MIN, "none"));

        SyncWorker.pull(c);
        Reminders.tick(c);

        assertEquals("C3", Reminders.prefs(c).getString("cursor", null));
        assertEquals(Long.valueOf(now + 20 * MIN), alarmAt());
        assertNull(stored("old"));
        assertNotNull(stored("mine"));
        assertEquals("잠겨진 메모", shown("lock").extras.getString(Notification.EXTRA_TITLE));
        // 토큰 1번, 목록 2쪽, 메모 2개. 이 기기에서 고친 메모와 사진은 받지 않는다
        assertEquals(5, seen.size());
    }
}
