package app.journal.personal;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.util.Base64;
import androidx.appcompat.app.AppCompatActivity;
import androidx.test.core.app.ApplicationProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;
import java.util.zip.CRC32;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class SaverTest {
    private final Context c = ApplicationProvider.getApplicationContext();
    private final Uri to = Uri.parse("content://disk/backup.zip");
    private final SaverPlugin saver = new SaverPlugin() {
        @Override
        public Context getContext() {
            return c;
        }

        @Override
        public AppCompatActivity getActivity() {
            return null;
        }
    };

    private static class Call extends PluginCall {
        JSObject got;
        String failed;

        Call(JSObject data) {
            super(null, "Saver", "1", "x", data);
        }

        @Override
        public void resolve(JSObject o) {
            got = o;
        }

        @Override
        public void resolve() {
            got = new JSObject();
        }

        @Override
        public void reject(String msg, Exception e) {
            failed = msg;
        }
    }

    private Call write(byte[] b) {
        Call x = new Call(new JSObject().put("data", Base64.encodeToString(b, Base64.NO_WRAP)));
        saver.write(x);
        return x;
    }

    private Call end() {
        Call x = new Call(new JSObject());
        saver.end(x);
        return x;
    }

    @Test
    public void 나눠_쓴_것을_다시_읽어_크기와_CRC를_알린다() throws Exception {
        byte[] all = new byte[300_000];
        new Random(7).nextBytes(all);
        ByteArrayOutputStream disk = new ByteArrayOutputStream();
        shadowOf(c.getContentResolver()).registerOutputStream(to, disk);
        shadowOf(c.getContentResolver()).registerInputStreamSupplier(to, () -> new ByteArrayInputStream(disk.toByteArray()));
        saver.begin(to);
        for (int i = 0; i < all.length; i += 100_000) assertNull(write(Arrays.copyOfRange(all, i, i + 100_000)).failed);
        Call e = end();
        assertArrayEquals(all, disk.toByteArray());
        CRC32 crc = new CRC32();
        crc.update(all);
        assertEquals(all.length, e.got.getInt("size"));
        // 화면은 부호 없는 수로 견준다
        assertEquals(crc.getValue(), e.got.getLong("crc"));
        assertTrue(e.got.getLong("crc") >= 0);
    }

    /** 휴대폰의 다운로드 폴더 흉내. 무엇을 시켰는지만 적는다. */
    public static class Downloads extends ContentProvider {
        static final List<String> log = new ArrayList<>();
        static final Uri FILE = Uri.parse("content://media/external/downloads/7");

        @Override
        public boolean onCreate() {
            return true;
        }

        @Override
        public Uri insert(Uri u, ContentValues v) {
            log.add("insert " + v.getAsString("_display_name") + " " + v.getAsString("mime_type") + " " + v.getAsString("relative_path") + " " + v.getAsInteger("is_pending"));
            return FILE;
        }

        @Override
        public int update(Uri u, ContentValues v, String w, String[] a) {
            log.add("update " + u.equals(FILE) + " " + v.getAsInteger("is_pending"));
            return 1;
        }

        @Override
        public int delete(Uri u, String w, String[] a) {
            log.add("delete " + u.equals(FILE));
            return 1;
        }

        @Override
        public Cursor query(Uri u, String[] p, String s, String[] a, String o) {
            return null;
        }

        @Override
        public String getType(Uri u) {
            return null;
        }
    }

    private Call down(String name) {
        Call x = new Call(new JSObject().put("name", name).put("down", true));
        saver.start(x);
        return x;
    }

    @Test
    public void 여러_파일은_묻지_않고_다운로드_폴더에_쓴다() throws Exception {
        Robolectric.buildContentProvider(Downloads.class).create("media");
        Downloads.log.clear();
        ByteArrayOutputStream disk = new ByteArrayOutputStream();
        shadowOf(c.getContentResolver()).registerOutputStream(Downloads.FILE, disk);
        shadowOf(c.getContentResolver()).registerInputStreamSupplier(Downloads.FILE, () -> new ByteArrayInputStream(disk.toByteArray()));
        assertTrue(down("도면 1층.dwg.모름").got.getBoolean("ok"));
        assertNull(write(new byte[] {1, 2, 3}).failed);
        assertEquals("다 쓸 때까지 다른 앱에 보이지 않는다", 1, Downloads.log.size());
        assertEquals("insert 도면 1층.dwg.모름 application/octet-stream Download 1", Downloads.log.get(0));
        assertEquals(3, end().got.getInt("size"));
        assertEquals("update true 0", Downloads.log.get(1));
        assertArrayEquals(new byte[] {1, 2, 3}, disk.toByteArray());
        // 받다가 그만두면 쓰던 파일을 지운다
        assertTrue(down("나.txt").got.getBoolean("ok"));
        Call x = new Call(new JSObject().put("cancel", true));
        saver.end(x);
        assertEquals("delete true", Downloads.log.get(Downloads.log.size() - 1));
        assertEquals(0, x.got.getInt("size"));
    }

    @Test
    public void 쓰지_못하면_그렇다고_알리고_다음에_다시_쓸_수_있다() throws Exception {
        shadowOf(c.getContentResolver()).registerOutputStream(to, new OutputStream() {
            @Override
            public void write(int b) throws java.io.IOException {
                throw new java.io.IOException("ENOSPC");
            }
        });
        saver.begin(to);
        assertTrue(write(new byte[] {1}).failed.contains("저장 공간"));
        end();
        assertTrue("열지 않고 쓰면 알린다", write(new byte[] {1}).failed != null);
    }
}
