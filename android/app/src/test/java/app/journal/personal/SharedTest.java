package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.MediaStore;
import androidx.test.core.app.ApplicationProvider;
import androidx.work.Configuration;
import androidx.work.WorkManager;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Map;
import java.util.TreeMap;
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
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowActivity;
import org.robolectric.shadows.ShadowLooper;
import org.robolectric.shadows.ShadowToast;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class SharedTest {
    private Context c;
    private MockWebServer server;
    private final Map<String, byte[]> files = new TreeMap<>();
    private int fail;

    @Before
    public void start() throws Exception {
        c = ApplicationProvider.getApplicationContext();
        if (!WorkManager.isInitialized()) WorkManager.initialize(c, new Configuration.Builder().build());
        ShareActivity.worker = Runnable::run;
        Shared.restart();
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest x) {
                try {
                    if (x.getPath().equals("/oauth2/token")) return new MockResponse().setBody("{\"access_token\":\"T\"}");
                    if (fail > 0 && --fail == 0) return new MockResponse().setResponseCode(503);
                    JSONObject arg = new JSONObject(x.getHeader("Dropbox-API-Arg"));
                    byte[] body = x.getBody().readByteArray(), had = files.get(arg.getString("path"));
                    if (had != null && !Arrays.equals(had, body)) return new MockResponse().setResponseCode(409);
                    files.put(arg.getString("path"), body);
                    return new MockResponse().setBody("{}");
                } catch (Exception e) {
                    return new MockResponse().setResponseCode(500);
                }
            }
        });
        server.start();
        SyncWorker.api = SyncWorker.content = "http://127.0.0.1:" + server.getPort();
    }

    @After
    public void stop() throws Exception {
        server.shutdown();
    }

    private void link() {
        Reminders.prefs(c).edit().putString("appKey", "k").putString("refreshToken", "r").commit();
    }

    private Uri file(String name, String mime, byte[] body) {
        Uri u = Uri.parse("content://gallery/" + name);
        shadowOf(c.getContentResolver()).registerInputStream(u, new ByteArrayInputStream(body));
        return u;
    }

    private static Intent send(String type) {
        return new Intent(Intent.ACTION_SEND).setType(type);
    }

    private void share(Intent i) {
        ActivityController<ShareActivity> a = Robolectric.buildActivity(ShareActivity.class, i.setClass(c, ShareActivity.class)).setup();
        ShadowLooper.idleMainLooper();
        assertTrue(a.get().isFinishing());
    }

    private JSONArray take() throws Exception {
        return Shared.take(c, this);
    }

    @Test
    public void 글과_주소를_묻지_않고_Inbox에_둔다() throws Exception {
        share(send("text/plain").putExtra(Intent.EXTRA_SUBJECT, "배관  자재\n목록").putExtra(Intent.EXTRA_TEXT, "첫 줄\n(https://example.com/a_(b)?x=1). 끝"));
        assertEquals("Journal Inbox에 저장했습니다", ShadowToast.getTextOfLatestToast());
        JSONArray l = take();
        assertEquals(1, l.length());
        JSONObject n = l.getJSONObject(0).getJSONObject("note");
        assertEquals("배관 자재 목록", n.getString("title"));
        assertFalse(n.getBoolean("archived"));
        assertTrue(n.isNull("folderId"));
        JSONArray body = n.getJSONObject("content").getJSONArray("content");
        assertEquals(2, body.length());
        JSONArray line = body.getJSONObject(1).getJSONArray("content");
        assertEquals("https://example.com/a_(b)?x=1", line.getJSONObject(1).getString("text"));
        assertEquals("https://example.com/a_(b)?x=1", line.getJSONObject(1).getJSONArray("marks").getJSONObject(0).getJSONObject("attrs").getString("href"));
        assertEquals("). 끝", line.getJSONObject(2).getString("text"));
    }

    @Test
    public void 사진_여러_장과_도면을_함께_담는다() throws Exception {
        ArrayList<Uri> u = new ArrayList<>(Arrays.asList(file("a.jpg", null, new byte[] {1, 2, 3}), file("b", null, new byte[] {4}), Uri.parse("file:///data/data/app.journal.personal/shared_prefs/journal.xml")));
        share(new Intent(Intent.ACTION_SEND_MULTIPLE).setType("image/jpeg").putParcelableArrayListExtra(Intent.EXTRA_STREAM, u));
        JSONObject x = take().getJSONObject(0);
        JSONArray a = x.getJSONObject("note").getJSONArray("attachments");
        // 이 앱 안의 파일 경로를 넘긴 것은 받지 않는다
        assertEquals(2, a.length());
        assertEquals("image/jpeg", a.getJSONObject(0).getString("mime"));
        assertEquals("사진.jpg", a.getJSONObject(0).getString("name"));
        assertEquals(3, a.getJSONObject(0).getInt("size"));
        assertTrue(a.getJSONObject(0).getString("id").endsWith(".jpg"));
        assertEquals(3, new File(x.getString("dir"), a.getJSONObject(0).getString("id")).length());
        JSONArray body = x.getJSONObject("note").getJSONObject("content").getJSONArray("content");
        assertEquals("photo", body.getJSONObject(0).getString("type"));
        assertEquals("paragraph", body.getJSONObject(2).getString("type"));

        assertEquals("sheet", Shared.blockOf("34층.DWG", "application/octet-stream"));
        assertEquals("sheet", Shared.blockOf("도면", "image/vnd.dwg"));
        assertEquals("fileChip", Shared.blockOf("견적.xlsx", "application/vnd.ms-excel"));
        assertEquals("a_b.pdf", Shared.nameOf("a/b", "application/pdf"));
    }

    @Test
    public void 담을_것이_없거나_읽지_못하면_그렇다고_알린다() throws Exception {
        share(send("text/plain"));
        assertEquals("저장할 내용이 없습니다", ShadowToast.getTextOfLatestToast());
        share(send("image/png").putExtra(Intent.EXTRA_STREAM, Uri.parse("content://gone/1")));
        assertEquals("Journal에 저장하지 못했습니다", ShadowToast.getTextOfLatestToast());
        assertEquals(0, take().length());
    }

    @Test
    public void 앱이_닫혀_있으면_드롭박스에_올리고_화면에는_넘기지_않는다() throws Exception {
        link();
        share(send("application/pdf").putExtra(Intent.EXTRA_STREAM, file("p.pdf", null, "본문".getBytes(StandardCharsets.UTF_8))));
        // 파일을 올린 다음 끊겼다가 다시 해도 한 번만 남는다
        fail = 2;
        assertFalse(Shared.send(c));
        assertEquals(1, files.size());
        assertTrue(Shared.send(c));
        assertEquals(2, files.size());
        String note = null;
        for (String k : files.keySet()) if (k.startsWith("/Journal/notes/")) note = k;
        JSONObject n = new JSONObject(new String(files.get(note), StandardCharsets.UTF_8));
        assertTrue(files.containsKey("/Journal/files/" + n.getJSONArray("attachments").getJSONObject(0).getString("id")));
        assertEquals(0, take().length());
        assertEquals(0, new File(c.getFilesDir(), "shared").list().length);
    }

    @Test
    public void 셀룰러에서는_사진과_PDF만_올리고_나머지는_와이파이를_기다린다() throws Exception {
        link();
        LineTest.cell(c);
        share(send("image/jpeg").putExtra(Intent.EXTRA_STREAM, file("a.jpg", "image/jpeg", new byte[] {1, 2, 3})));
        assertTrue(Shared.send(c));
        assertEquals("사진은 바로 올린다", 2, files.size());
        share(send("application/zip").putExtra(Intent.EXTRA_STREAM, file("b.zip", "application/zip", new byte[] {4, 5})));
        assertTrue(Shared.send(c));
        assertEquals("나머지는 기다린다", 2, files.size());
        share(send("image/jpeg").putExtra(Intent.EXTRA_STREAM, file("c.jpg", "image/jpeg", new byte[20 * 1024 * 1024 + 1])));
        assertTrue(Shared.send(c));
        assertEquals("20MB가 넘는 사진도 기다린다", 2, files.size());
        LineTest.wifi(c);
        assertTrue(Shared.send(c));
        assertEquals(6, files.size());
        assertEquals(0, take().length());
    }

    @Test
    public void 화면이_맡은_것은_올리지_않고_넣지_못하면_다시_넘긴다() throws Exception {
        link();
        share(send("text/plain").putExtra(Intent.EXTRA_TEXT, "메모"));
        String id = take().getJSONObject(0).getJSONObject("note").getString("id");
        assertEquals("맡은 것을 또 넘기지 않는다", 0, take().length());
        assertTrue(Shared.send(c));
        assertTrue(files.isEmpty());
        Shared.back(id);
        assertEquals(1, take().length());
        // 창을 하나 더 열어도 먼저 받은 창이 넣는다
        Object other = new Object();
        assertEquals(0, Shared.take(c, other).length());
        Shared.gone(other);
        assertEquals(0, take().length());
        // 받은 창이 없어지면 남은 창에 넘긴다
        Shared.gone(this);
        assertEquals(1, Shared.take(c, other).length());
        Shared.done(c, id);
        Shared.gone(other);
        assertEquals(0, take().length());
    }

    @Test
    public void 연결하지_않았으면_앱을_열_때까지_둔다() throws Exception {
        share(send("text/plain").putExtra(Intent.EXTRA_TEXT, "메모"));
        assertTrue(Shared.send(c));
        assertEquals(1, take().length());
    }

    @Test
    public void 위젯에서_찍은_사진을_담고_그_메모를_연다() throws Exception {
        ActivityController<SnapActivity> a = Robolectric.buildActivity(SnapActivity.class).setup();
        ShadowActivity s = shadowOf((Activity) a.get());
        Intent cam = s.getNextStartedActivityForResult().intent;
        assertEquals(MediaStore.ACTION_IMAGE_CAPTURE, cam.getAction());
        File shot = new File(new File(c.getCacheDir(), "shots"), Uri.decode(((Uri) cam.getParcelableExtra(MediaStore.EXTRA_OUTPUT)).getLastPathSegment()));
        try (FileOutputStream o = new FileOutputStream(shot)) {
            o.write(new byte[] {9, 9});
        }
        s.receiveResult(cam, Activity.RESULT_OK, null);
        Intent open = s.getNextStartedActivity();
        assertEquals(MainActivity.class.getName(), open.getComponent().getClassName());
        JSONObject n = take().getJSONObject(0).getJSONObject("note");
        assertEquals(n.getString("id"), open.getStringExtra(Reminders.EXTRA_ID));
        assertTrue(n.getJSONArray("attachments").getJSONObject(0).getString("name").matches("사진 \\d{4}-\\d\\d-\\d\\d \\d{6}\\.jpg"));
        assertFalse(shot.exists());

        // 찍지 않고 돌아오면 메모를 만들지 않는다
        a = Robolectric.buildActivity(SnapActivity.class).setup();
        s = shadowOf((Activity) a.get());
        s.receiveResult(s.getNextStartedActivityForResult().intent, Activity.RESULT_CANCELED, null);
        assertTrue(a.get().isFinishing());
        for (Intent i = s.getNextStartedActivity(); i != null; i = s.getNextStartedActivity()) assertNull(i.getComponent());
        assertEquals(0, take().length());
    }
}
