package app.journal.personal;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.KeyguardManager;
import android.content.Context;
import android.hardware.biometrics.BiometricManager;
import android.util.Base64;
import androidx.test.core.app.ApplicationProvider;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.spec.SecretKeySpec;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadow.api.Shadow;
import org.robolectric.shadows.ShadowBiometricManager;
import org.robolectric.shadows.ShadowSystemClock;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class LockTest {
    private Context c;

    @Before
    public void start() {
        c = ApplicationProvider.getApplicationContext();
        shadowOf(c.getSystemService(KeyguardManager.class)).setIsDeviceSecure(true);
        able(true);
        Lock.restart();
    }

    private void able(boolean on) {
        ShadowBiometricManager m = Shadow.extract(c.getSystemService(BiometricManager.class));
        m.setCanAuthenticate(on);
    }

    @Test
    public void 켜지_않았으면_가리지_않는다() {
        assertFalse(Lock.closed(c));
    }

    @Test
    public void 앱을_켤_때와_1분_넘게_떠났다_돌아올_때만_묻는다() {
        Lock.setApp(c, true);
        assertFalse("방금 지문을 대고 켰다", Lock.closed(c));
        Lock.restart();
        assertTrue("새로 켰다", Lock.closed(c));
        Lock.left(true);
        assertTrue("가려진 채로 떠났다", Lock.closed(c));
        Lock.opened();
        assertFalse(Lock.closed(c));
        Lock.left(false);
        ShadowSystemClock.advanceBy(Duration.ofSeconds(50));
        assertFalse("잠깐 다녀왔다", Lock.closed(c));
        Lock.left(false);
        ShadowSystemClock.advanceBy(Duration.ofSeconds(61));
        assertTrue(Lock.closed(c));
        Lock.setApp(c, false);
        Lock.restart();
        assertFalse(Lock.closed(c));
    }

    @Test
    public void 휴대폰의_화면_잠금을_없앴으면_갇히지_않는다() {
        Lock.setApp(c, true);
        Lock.restart();
        able(false);
        assertFalse(Lock.closed(c));
    }

    @Test
    public void 잠겨진_노트의_열쇠는_잠긴_채로만_남는다() throws Exception {
        byte[] key = new byte[32];
        new SecureRandom().nextBytes(key);
        // 시험하는 자리에는 Keystore가 없으므로 보통 열쇠로 대신한다
        Cipher x = Cipher.getInstance("AES/GCM/NoPadding");
        SecretKeySpec k = new SecretKeySpec(new byte[32], "AES");
        x.init(Cipher.ENCRYPT_MODE, k);
        Lock.keep(c, x, key);
        assertTrue(Lock.vault(c));
        String kept = c.getSharedPreferences("lock", 0).getAll().toString();
        assertFalse(kept.contains(Base64.encodeToString(key, Base64.NO_WRAP)));
        Cipher y = Cipher.getInstance("AES/GCM/NoPadding");
        y.init(Cipher.DECRYPT_MODE, k, new javax.crypto.spec.GCMParameterSpec(128, x.getIV()));
        assertTrue(Arrays.equals(key, Lock.open(c, y)));
        Lock.forget(c);
        assertFalse(Lock.vault(c));
    }
}
