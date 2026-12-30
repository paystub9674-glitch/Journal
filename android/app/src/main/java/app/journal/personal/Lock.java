package app.journal.personal;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.annotation.VisibleForTesting;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricManager.Authenticators;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * 지문으로 열기.
 *
 * 앱 잠금은 화면을 가리는 것이다. 지문이 안 되면 휴대폰의 화면 잠금 비밀번호로도 열린다.
 * 잠겨진 메모는 실제로 암호화되어 있어 열쇠가 있어야 열린다. 그 열쇠를 지문을 대야만 쓸 수 있는 휴대폰 안의 열쇠(Keystore)로 한 번 더 잠가 두고,
 * 지문을 댈 때마다 풀어서 화면에 넘긴다. 지문을 새로 등록하면 휴대폰이 그 열쇠를 없애므로 비밀번호로 다시 켜야 한다.
 */
final class Lock {
    private static final String ALIAS = "journal-vault";
    /** 잠깐 다른 앱에 다녀오는 동안은 다시 묻지 않는다 */
    static final long GRACE = 60_000L;
    /** 앱 화면을 마지막으로 연 채로 떠난 때. 앱이 꺼지면 함께 사라져 다시 켤 때 묻는다. */
    private static long left = -1;
    private static boolean opened;

    private Lock() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("lock", Context.MODE_PRIVATE);
    }

    /* ---------- 앱 잠금 ---------- */
    static boolean app(Context c) {
        return prefs(c).getBoolean("app", false);
    }

    static void setApp(Context c, boolean on) {
        prefs(c).edit().putBoolean("app", on).commit();
        opened = true;
    }

    /** 지금 화면을 가려야 하는지 */
    static boolean closed(Context c) {
        // 화면 잠금을 아예 없앤 휴대폰에서는 열 방법이 없으므로 가리지 않는다
        if (!app(c) || !able(c, screen())) return false;
        return !opened || (left >= 0 && SystemClock.elapsedRealtime() - left > GRACE);
    }

    static void opened() {
        opened = true;
        left = -1;
    }

    /** 화면을 떠났다. 가려진 채로 떠난 것은 연 것으로 치지 않는다. */
    static void left(boolean covered) {
        if (covered) opened = false;
        else if (opened) left = SystemClock.elapsedRealtime();
    }

    /** 묻지 않아도 될 만큼 금방 돌아왔다. 이 창을 오래 쓴 다음 다른 창을 보아도 떠나 있던 것으로 치지 않는다. */
    static void back() {
        left = -1;
    }

    @VisibleForTesting
    static void restart() {
        opened = false;
        left = -1;
    }

    /** 앱을 여는 데 쓸 수 있는 방법. 안드로이드 10까지는 센 지문과 화면 잠금을 함께 물을 수 없다. */
    static int screen() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ? Authenticators.BIOMETRIC_STRONG | Authenticators.DEVICE_CREDENTIAL : Authenticators.BIOMETRIC_WEAK | Authenticators.DEVICE_CREDENTIAL;
    }

    static boolean able(Context c, int how) {
        return BiometricManager.from(c).canAuthenticate(how) == BiometricManager.BIOMETRIC_SUCCESS;
    }

    /** ok, none(지문 읽는 장치가 없음), empty(등록한 지문이 없음) */
    static String finger(Context c) {
        int r = BiometricManager.from(c).canAuthenticate(Authenticators.BIOMETRIC_STRONG);
        return r == BiometricManager.BIOMETRIC_SUCCESS ? "ok" : r == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED ? "empty" : "none";
    }

    /* ---------- 잠겨진 메모 ---------- */
    static boolean vault(Context c) {
        return prefs(c).contains("vault");
    }

    static void forget(Context c) {
        prefs(c).edit().remove("vault").remove("iv").commit();
        try {
            store().deleteEntry(ALIAS);
        } catch (GeneralSecurityException | IOException e) {
            // 열쇠가 없으면 지울 것도 없다
        }
    }

    private static KeyStore store() throws GeneralSecurityException, IOException {
        KeyStore k = KeyStore.getInstance("AndroidKeyStore");
        k.load(null);
        return k;
    }

    /** 열쇠를 새로 만들어 잠글 준비를 한다. 지문을 대야 쓸 수 있다. */
    static Cipher sealer() throws GeneralSecurityException, IOException {
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) b.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(b.build());
        SecretKey k = g.generateKey();
        Cipher x = Cipher.getInstance("AES/GCM/NoPadding");
        x.init(Cipher.ENCRYPT_MODE, k);
        return x;
    }

    static void keep(Context c, Cipher x, byte[] key) throws GeneralSecurityException {
        byte[] ct = x.doFinal(key);
        prefs(c).edit().putString("vault", Base64.encodeToString(ct, Base64.NO_WRAP)).putString("iv", Base64.encodeToString(x.getIV(), Base64.NO_WRAP)).commit();
    }

    /** 풀 준비를 한다. 지문을 새로 등록해 못 쓰게 되었으면 지우고 null */
    static Cipher opener(Context c) throws GeneralSecurityException, IOException {
        SecretKey k = (SecretKey) store().getKey(ALIAS, null);
        String iv = prefs(c).getString("iv", null);
        if (k == null || iv == null) {
            forget(c);
            return null;
        }
        Cipher x = Cipher.getInstance("AES/GCM/NoPadding");
        try {
            x.init(Cipher.DECRYPT_MODE, k, new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
        } catch (KeyPermanentlyInvalidatedException e) {
            forget(c);
            return null;
        }
        return x;
    }

    static byte[] open(Context c, Cipher x) throws GeneralSecurityException {
        return x.doFinal(Base64.decode(prefs(c).getString("vault", ""), Base64.NO_WRAP));
    }
}
