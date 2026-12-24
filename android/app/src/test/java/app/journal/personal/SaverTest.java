package app.journal.personal;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.Context;
import android.net.Uri;
import android.util.Base64;
import androidx.appcompat.app.AppCompatActivity;
import androidx.test.core.app.ApplicationProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.Random;
import java.util.zip.CRC32;
import org.junit.Test;
import org.junit.runner.RunWith;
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
