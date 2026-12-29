package app.journal.personal;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import androidx.test.core.app.ApplicationProvider;
import androidx.work.Configuration;
import androidx.work.WorkManager;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import okio.Buffer;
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
public class SafeTest {
    private static final String ROOT = "/Apps/Journal Safe";
    private static final String HERE = "/apps/journal safe";
    private static final byte[] RAW = new byte[32];

    static {
        for (int i = 0; i < 32; i++) RAW[i] = (byte) i;
    }

    private final Safe safe = new Safe(ROOT, RAW);
    private Context c;
    private MockWebServer server;
    /** 드롭박스에 있는 파일. 이름은 소문자 */
    private final Map<String, byte[]> files = new HashMap<>();
    /** cursor마다 돌려줄 목록 */
    private final Map<String, JSONArray> pages = new HashMap<>();
    private final List<String> asked = new ArrayList<>();
    private boolean fence, lost;
    /** 다른 화면에 건넬 짧은 연결을 받은 횟수 */
    private int lent;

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
                    return reply(x);
                } catch (Throwable e) {
                    return new MockResponse().setResponseCode(500).setBody(e.toString());
                }
            }
        });
        server.start();
        SyncWorker.api = SyncWorker.content = "http://127.0.0.1:" + server.getPort();
        Heard.pause = 1;
    }

    @After
    public void stop() throws Exception {
        server.shutdown();
    }

    private synchronized MockResponse reply(RecordedRequest x) throws Exception {
        String url = x.getPath();
        byte[] body = x.getBody().readByteArray();
        if (url.endsWith("token")) {
            boolean app = new String(body, StandardCharsets.UTF_8).contains("refresh_token=lent&client_id=app");
            if (app) lent++;
            if (app && lost) return new MockResponse().setResponseCode(400).setBody("{\"error\":\"invalid_grant\"}");
            return new MockResponse().setBody(app ? "{\"access_token\":\"lent-token-" + lent + "\",\"expires_in\":14400}" : "{\"access_token\":\"A\"}");
        }
        MockResponse none = new MockResponse().setResponseCode(409).setBody("{\"error_summary\":\"path/not_found/\"}");
        if (url.endsWith("continue")) {
            JSONArray e = pages.get(new JSONObject(new String(body, StandardCharsets.UTF_8)).getString("cursor"));
            return e == null ? none : new MockResponse().setBody(new JSONObject().put("entries", e).put("cursor", "next" + e.length()).put("has_more", false).toString());
        }
        if (url.endsWith("list_folder")) return none;
        String arg = x.getHeader("Dropbox-API-Arg");
        String at = new JSONObject(arg == null ? new String(body, StandardCharsets.UTF_8) : arg).getString("path").toLowerCase(Locale.ROOT);
        asked.add(url.substring(url.lastIndexOf('/') + 1) + " " + at);
        byte[] had = files.get(at);
        if (url.endsWith("get_metadata")) return had == null ? none : new MockResponse().setBody("{}");
        if (url.endsWith("download")) return had == null ? none : new MockResponse().setHeader("Dropbox-API-Result", "{\"rev\":\"1\"}").setBody(new Buffer().write(had));
        if (fence && at.startsWith("/journal/")) return new MockResponse().setResponseCode(409).setBody("{\"error_summary\":\"path/conflict/file_ancestor/..\"}");
        if (had != null && !Arrays.equals(had, body) && !arg.contains("overwrite")) return new MockResponse().setResponseCode(409).setBody("{\"error_summary\":\"path/conflict/file/..\"}");
        files.put(at, body);
        return new MockResponse().setBody("{\"rev\":\"1\"}");
    }

    private static byte[] utf(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    private static JSONObject entry(String tag, String path) throws Exception {
        return new JSONObject().put(".tag", tag).put("path_lower", path).put("path_display", path).put("rev", "1");
    }

    private SharedPreferences prefs() {
        return Reminders.prefs(c);
    }

    private void link(boolean sealed) {
        SharedPreferences.Editor e = prefs().edit().putString("appKey", "k").putString("refreshToken", "r");
        Safe.set(c, e, sealed ? ROOT : null, sealed ? Base64.encodeToString(RAW, Base64.NO_WRAP) : null);
        e.commit();
        if (sealed) files.put(HERE + "/vault.json", utf("{}"));
    }

    private JSONObject remind(String id, String title, long at) throws Exception {
        return new JSONObject().put("id", id).put("title", title).put("updatedAt", 1)
            .put("reminder", new JSONObject().put("start", at).put("at", at).put("repeat", "none"));
    }

    private boolean has(String id) {
        return Reminders.items(c).has(id);
    }

    private int told() {
        return shadowOf(c.getSystemService(NotificationManager.class)).size();
    }

    /* ---------- 감싸기 ---------- */
    @Test
    public void 웹과_똑같이_감싼다() throws Exception {
        StringBuilder hex = new StringBuilder();
        for (byte b : safe.wrap("meta.json", utf("{\"a\":1}"))) hex.append(String.format("%02x", b));
        // test/safe.test.ts에 적힌 것과 같은 값
        assertEquals("4a4e533115cbdb2a1a8e5e948fafba7b4fba72bb2097a6c804cf1a019a96c2475d2e781304c64c", hex.toString());
    }

    @Test
    public void 어떤_크기든_여느_GCM과_똑같고_흘려보내도_같다() throws Exception {
        Random r = new Random(7);
        List<Integer> sizes = new ArrayList<>(Arrays.asList(65535, 65536, 65537, 65551, 131072, 300_001));
        for (int n = 0; n <= 70; n++) sizes.add(n);
        byte[] key = new byte[32];
        javax.crypto.Mac m = javax.crypto.Mac.getInstance("HmacSHA256");
        for (int n : sizes) {
            byte[] body = new byte[n];
            r.nextBytes(body);
            r.nextBytes(key);
            Safe s = new Safe(ROOT, key);
            String kind = n % 2 == 0 ? "files" : "found-and-a-longer-name";
            byte[] out = s.wrap(kind, body);
            assertEquals(n + Safe.OVER, out.length);
            m.init(new SecretKeySpec(key, "HmacSHA256"));
            Cipher x = Cipher.getInstance("AES/GCM/NoPadding");
            x.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(m.doFinal(utf("journal seal 1")), "AES"), new GCMParameterSpec(128, Arrays.copyOfRange(out, 4, 16)));
            x.updateAAD(utf(kind));
            assertArrayEquals("크기 " + n, x.doFinal(body), Arrays.copyOfRange(out, 16, out.length));
            assertArrayEquals(body, s.open(kind, out));
            File f = new File(c.getCacheDir(), "x");
            try (FileOutputStream o = new FileOutputStream(f)) {
                o.write(body);
            }
            ByteArrayOutputStream flow = new ByteArrayOutputStream();
            s.wrap(kind, f, flow);
            assertArrayEquals(out, flow.toByteArray());
        }
    }

    @Test
    public void 고치거나_종류를_바꾸면_풀리지_않는다() throws Exception {
        byte[] b = safe.wrap("notes", utf("비밀"));
        assertThrows(Safe.Broken.class, () -> safe.open("history", b));
        for (int at : new int[] {0, 5, 17, b.length - 1}) {
            byte[] x = b.clone();
            x[at] ^= 1;
            assertThrows(Safe.Broken.class, () -> safe.open("notes", x));
        }
        assertThrows(Safe.Broken.class, () -> safe.open("notes", utf("{\"id\":\"평문이라도 받지 않는다. 바꿔치기한 것이다\"}")));
        assertThrows(Safe.Broken.class, () -> safe.open("notes", new byte[0]));
    }

    @Test
    public void 암호화한_폴더와_그대로_두는_자리를_가린다() {
        assertEquals(ROOT + "/notes/a.json", safe.real("/Journal/notes/a.json"));
        assertEquals(ROOT + "/calendar/edits/x.json", safe.real("/journal/calendar/edits/x.json"));
        for (String p : new String[] {"/Journal/alerts/a.json", "/journal/claude/a.md", "/journal/app/journal-8.1.0.apk", "/journal/where.json", "/업무위키/a.md"}) assertEquals(p, safe.real(p));
        assertEquals("/journal/notes/a.json", safe.back(HERE + "/notes/a.json"));
        assertNull(safe.back("/apps/journal safe 2/notes/a.json"));
        assertTrue(safe.above(HERE));
        assertTrue(safe.above("/apps"));
        assertFalse(safe.above(HERE + "/notes"));
        assertFalse(safe.above("/app"));
        assertEquals("notes", Safe.kind("/journal/found/a.json"));
        // 사람이 둔 것은 감싸지 않는다
        for (String p : new String[] { "/Journal/인계/글.md", "/journal/견적서.pdf", "/journal/app/a.apk" }) assertNull(p, Safe.kind(p));
    }

    /* ---------- 받기 ---------- */
    @Test
    public void 닫혀_있는_동안_암호화한_메모의_알림을_받는다() throws Exception {
        link(true);
        long at = System.currentTimeMillis() + 3_600_000;
        prefs().edit().putString("cursor", "{\"s\":\"S\",\"p\":\"P\"}").commit();
        Reminders.upsert(c, "gone", SyncWorker.toItem(remind("gone", "지울 것", at)));
        Reminders.upsert(c, "odd", SyncWorker.toItem(remind("odd", "깨진 것", at)));
        files.put(HERE + "/notes/a.json", safe.wrap("notes", utf(remind("a", "회의", at).toString())));
        files.put(HERE + "/notes/odd.json", utf("깨진 파일"));
        files.put("/journal/alerts/x.json", utf("{\"title\":\"결재\",\"body\":\"한 건\"}"));
        pages.put("S", new JSONArray().put(entry("file", HERE + "/notes/a.json")).put(entry("file", HERE + "/notes/odd.json")).put(entry("deleted", HERE + "/notes/gone.json")).put(entry("file", "/apps/other/notes/b.json")));
        // 옛 자리에서 지운 것은 메모를 지운 것이 아니다
        pages.put("P", new JSONArray().put(entry("file", "/journal/alerts/x.json")).put(entry("deleted", "/journal/notes/odd.json")));
        SyncWorker.pull(c);
        assertTrue(has("a"));
        assertTrue(has("odd"));
        assertFalse(has("gone"));
        assertEquals("{\"s\":\"next4\",\"p\":\"next2\"}", prefs().getString("cursor", null));
        assertTrue(asked.contains("download /journal/alerts/x.json"));
        assertEquals(1, told());
    }

    @Test
    public void 암호화한_폴더가_통째로_없어져도_알림을_지우지_않는다() throws Exception {
        link(true);
        long at = System.currentTimeMillis() + 3_600_000;
        String was = "{\"s\":\"S\",\"p\":\"P\"}";
        prefs().edit().putString("cursor", was).commit();
        Reminders.upsert(c, "a", SyncWorker.toItem(remind("a", "회의", at)));
        pages.put("P", new JSONArray());
        for (String p : new String[] {HERE, "/apps", HERE + "/vault.json"}) {
            pages.put("S", new JSONArray().put(entry("deleted", HERE + "/notes/a.json")).put(entry("deleted", p)));
            SyncWorker.pull(c);
            assertTrue(has("a"));
            assertEquals(was, prefs().getString("cursor", null));
        }
    }

    @Test
    public void 다른_기기에서_암호화를_끄고_비워도_알림을_지우지_않는다() throws Exception {
        link(true);
        long at = System.currentTimeMillis() + 3_600_000;
        String was = "{\"s\":\"S\",\"p\":\"P\"}", vault = HERE + "/vault.json";
        prefs().edit().putString("cursor", was).commit();
        Reminders.upsert(c, "a", SyncWorker.toItem(remind("a", "회의", at)));
        pages.put("P", new JSONArray());
        // 끄는 중이라고 적었다. 옮기는 사이 온 것도 앱 화면에 맡긴다
        files.put(vault, utf("{\"id\":\"v\",\"undo\":{\"by\":\"pc\",\"at\":1}}"));
        pages.put("S", new JSONArray().put(entry("file", vault)));
        SyncWorker.pull(c);
        assertEquals(was, prefs().getString("cursor", null));
        // 메모부터 하나씩 비우는 중이다
        pages.put("S", new JSONArray().put(entry("deleted", HERE + "/notes/a.json")));
        SyncWorker.pull(c);
        assertTrue(has("a"));
        assertEquals(was, prefs().getString("cursor", null));
        // 열쇠 파일까지 지웠다
        files.remove(vault);
        SyncWorker.pull(c);
        assertTrue(has("a"));
        assertEquals(was, prefs().getString("cursor", null));
        assertNull(SyncWorker.ready(prefs()));
        // 그만두었으면 전처럼 잇는다
        files.put(vault, utf("{\"id\":\"v\"}"));
        SyncWorker.pull(c);
        assertFalse(has("a"));
    }

    @Test
    public void 암호화를_껐으면_열쇠를_기다리던_것을_푼다() throws Exception {
        link(false);
        Safe.hold(c);
        assertEquals(1, told());
        // 아직 모를 때 연결만 다시 알려 주면 계속 기다린다
        link(false);
        assertTrue(Safe.waiting(prefs()));
        SharedPreferences.Editor e = prefs().edit();
        Safe.release(c, e);
        e.commit();
        assertFalse(Safe.waiting(prefs()));
        assertEquals(0, told());
        // 껐다고 적힌 것은 기다릴 까닭이 아니다
        prefs().edit().putString("cursor", "C").commit();
        pages.put("C", new JSONArray().put(entry("file", "/journal/where.json")));
        files.put("/journal/where.json", utf(new JSONObject().put("state", "off").put("at", 0).toString()));
        SyncWorker.pull(c);
        assertFalse(Safe.waiting(prefs()));
        assertEquals("next1", prefs().getString("cursor", null));
    }

    @Test
    public void 다른_기기에서_암호화하면_기다렸다가_암호를_넣으면_잇는다() throws Exception {
        link(false);
        long at = System.currentTimeMillis() + 3_600_000;
        prefs().edit().putString("cursor", "C").commit();
        Reminders.upsert(c, "a", SyncWorker.toItem(remind("a", "회의", at)));
        pages.put("C", new JSONArray().put(entry("deleted", "/journal/notes/a.json")).put(entry("file", "/journal/where.json")));
        // 옮기는 중
        files.put("/journal/where.json", utf(new JSONObject().put("state", "moving").put("at", System.currentTimeMillis()).toString()));
        SyncWorker.pull(c);
        assertTrue(has("a"));
        assertEquals("C", prefs().getString("cursor", null));
        assertFalse(Safe.waiting(prefs()));
        // 다 옮겼다
        files.put("/journal/where.json", utf(new JSONObject().put("state", "done").put("at", System.currentTimeMillis()).toString()));
        SyncWorker.pull(c);
        assertTrue(has("a"));
        assertTrue(Safe.waiting(prefs()));
        assertEquals(1, told());
        assertNull(SyncWorker.ready(prefs()));
        int n = asked.size();
        SyncWorker.pull(c);
        assertEquals(n, asked.size());
        assertEquals(1, told());
        link(true);
        assertFalse(Safe.waiting(prefs()));
        assertEquals(0, told());
        assertNotNull(SyncWorker.ready(prefs()));
        // 앱 화면이 새 자리의 목록을 받기 전의 cursor로는 아무것도 하지 않는다
        SyncWorker.pull(c);
        assertTrue(has("a"));
        assertEquals("C", prefs().getString("cursor", null));
    }

    /* ---------- 고른 폴더만 연 방 ---------- */
    private static final long HOUR = 3_600_000;
    private final Safe room = new Safe(HERE + "/rooms/r1", utf("방의 열쇠는 원래 열쇠와 다르다"));

    private void lend(long until, long at, long ends) throws Exception {
        link(true);
        prefs().edit().putString("cursor", "{\"s\":\"S\",\"p\":\"P\"}").commit();
        pages.put("S", new JSONArray());
        pages.put("P", new JSONArray());
        JSONObject now = new JSONObject().put("id", "r1").put("raw", Base64.encodeToString(utf("방의 열쇠는 원래 열쇠와 다르다"), Base64.NO_WRAP)).put("until", until);
        files.put(HERE + "/room2.json", safe.wrap("room2.json", utf(new JSONObject().put("v", 1).put("now", now).put("old", new JSONArray()).toString())));
        files.put(HERE + "/link.json", safe.wrap("link.json", utf("{\"appKey\":\"app\",\"refreshToken\":\"lent\",\"account\":\"\"}")));
        files.put(HERE + "/rooms/r1/pass.json", room.wrap("pass.json", utf(new JSONObject().put("token", "old").put("until", ends).put("at", at).toString())));
    }

    private JSONObject pass() throws Exception {
        return new JSONObject(new String(room.open("pass.json", files.get(HERE + "/rooms/r1/pass.json")), StandardCharsets.UTF_8));
    }

    @Test
    public void 앱이_닫혀_있어도_고른_폴더만_연_화면의_연결을_이어_준다() throws Exception {
        long now = System.currentTimeMillis();
        lend(now + 6 * HOUR, now - 2 * HOUR, now + 2 * HOUR);
        SyncWorker.pull(c);
        JSONObject p = pass();
        assertEquals("lent-token-1", p.getString("token"));
        assertTrue(p.getLong("at") >= now);
        assertEquals(14_100_000, p.getLong("until") - p.getLong("at"));
        // 넣은 지 얼마 되지 않았으면 그대로 둔다
        prefs().edit().putString("cursor", "{\"s\":\"S\",\"p\":\"P\"}").commit();
        SyncWorker.pull(c);
        assertEquals(1, lent);
        // 원래 열쇠로는 풀리지 않고, 연결은 감싸지 않은 채로 올라가지 않는다
        assertThrows(Safe.Broken.class, () -> safe.open("pass.json", files.get(HERE + "/rooms/r1/pass.json")));
        for (byte[] b : files.values()) assertFalse(new String(b, StandardCharsets.ISO_8859_1).contains("lent-token-1"));
    }

    @Test
    public void 끝난_방이나_닫은_방에는_연결을_넣지_않는다() throws Exception {
        long now = System.currentTimeMillis();
        lend(now - 1, now - 7 * HOUR, now - 3 * HOUR);
        SyncWorker.pull(c);
        // 지금 있는 연결로 끝까지 쓸 수 있다
        lend(now + HOUR, now - 2 * HOUR, now + 2 * HOUR);
        SyncWorker.pull(c);
        // 휴대폰에서 끊은 방은 지금 쓰는 방이 아니다
        lend(now + 6 * HOUR, now - 2 * HOUR, now + 2 * HOUR);
        files.put(HERE + "/room2.json", safe.wrap("room2.json", utf("{\"v\":1,\"now\":null,\"old\":[]}")));
        SyncWorker.pull(c);
        // 방을 치우는 중이면 새로 만들지 않는다
        lend(now + 6 * HOUR, now - 2 * HOUR, now + 2 * HOUR);
        files.remove(HERE + "/rooms/r1/pass.json");
        SyncWorker.pull(c);
        assertNull(files.get(HERE + "/rooms/r1/pass.json"));
        assertEquals(0, lent);
    }

    @Test
    public void 연결을_이어_주지_못해도_알림은_받는다() throws Exception {
        long now = System.currentTimeMillis();
        lend(now + 6 * HOUR, now - 2 * HOUR, now + 2 * HOUR);
        lost = true;
        files.put(HERE + "/notes/a.json", safe.wrap("notes", utf(remind("a", "회의", now + HOUR).toString())));
        // 방을 치우면서 지운 열쇠 파일을 암호화한 폴더의 열쇠 파일로 여기지 않는다
        pages.put("S", new JSONArray().put(entry("file", HERE + "/notes/a.json")).put(entry("deleted", HERE + "/rooms/r0/vault.json")).put(entry("deleted", HERE + "/rooms/r0/notes/a.json")));
        SyncWorker.pull(c);
        assertEquals("old", pass().getString("token"));
        assertTrue(has("a"));
        files.put(HERE + "/notes/b.json", safe.wrap("notes", utf(remind("b", "점검", now + HOUR).toString())));
        files.put(HERE + "/room2.json", utf("깨진 파일"));
        prefs().edit().putString("cursor", "{\"s\":\"S\",\"p\":\"P\"}").commit();
        pages.put("S", new JSONArray().put(entry("file", HERE + "/notes/b.json")));
        SyncWorker.pull(c);
        assertTrue(has("b"));
    }

    /* ---------- 올리기 ---------- */
    @Test
    public void 글도_큰_파일도_감싸서_올린다() throws Exception {
        link(true);
        SyncWorker.Box box = SyncWorker.ready(prefs());
        SyncWorker.upload(box, "/Journal/notes/n.json", "add", "{\"id\":\"n\"}").added();
        assertArrayEquals(utf("{\"id\":\"n\"}"), safe.open("notes", files.get(HERE + "/notes/n.json")));
        assertEquals("{\"id\":\"n\"}", SyncWorker.download(box, "/Journal/notes/n.json").body);
        byte[] photo = new byte[200_003];
        new Random(1).nextBytes(photo);
        File f = new File(c.getCacheDir(), "photo");
        try (FileOutputStream o = new FileOutputStream(f)) {
            o.write(photo);
        }
        SyncWorker.uploadFile(box, "/Journal/files/p.jpg", f).check();
        // 답을 받지 못해 다시 올려도 드롭박스가 같은 파일로 본다
        SyncWorker.uploadFile(box, "/Journal/files/p.jpg", f).check();
        assertArrayEquals(photo, safe.open("files", files.get(HERE + "/files/p.jpg")));
        SyncWorker.upload(box, "/Journal/alerts/a.json", "overwrite", "{}").check();
        assertArrayEquals(utf("{}"), files.get("/journal/alerts/a.json"));
        for (String k : files.keySet()) assertTrue(k, k.startsWith(HERE) || k.startsWith("/journal/alerts/"));
    }

    @Test
    public void 결제_알림도_암호화한_폴더에만_적는다() throws Exception {
        link(true);
        long now = System.currentTimeMillis();
        c.getSharedPreferences("heard", Context.MODE_PRIVATE).edit().clear().putBoolean("on", true).commit();
        Heard.add(c, "com.shcard.smartpay", "k", "신한카드", "신한카드(1234)승인 홍*동 12,000원(일시불)12/26 12:30 철물점", now, now);
        assertTrue(Heard.run(c));
        int notes = 0;
        for (String k : files.keySet()) {
            assertTrue(k, k.startsWith(HERE + "/"));
            if (k.startsWith(HERE + "/notes/")) {
                notes++;
                assertEquals(12000, new JSONObject(new String(safe.open("notes", files.get(k)), StandardCharsets.UTF_8)).getJSONObject("ledger").getInt("amount"));
            }
        }
        assertEquals(1, notes);
    }

    @Test
    public void 막아_둔_옛_자리에_올리지_못한_것은_남겨_둔다() throws Exception {
        link(false);
        fence = true;
        SyncWorker.Reply r = SyncWorker.upload(SyncWorker.ready(prefs()), "/Journal/notes/n.json", "add", "{}");
        assertThrows(IOException.class, r::added);
        fence = false;
        files.put("/journal/notes/n.json", utf("{\"다른\":1}"));
        SyncWorker.upload(SyncWorker.ready(prefs()), "/Journal/notes/n.json", "add", "{}").added();
    }

    @Test
    public void 암호화한_폴더의_이름이_바뀌었으면_옛_이름으로_새로_만들지_않는다() throws Exception {
        link(true);
        files.clear();
        assertNull(SyncWorker.ready(prefs()));
        assertTrue(files.isEmpty());
    }
}
