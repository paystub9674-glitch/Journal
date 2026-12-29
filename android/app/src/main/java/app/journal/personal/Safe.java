package app.journal.personal;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Base64;
import androidx.annotation.VisibleForTesting;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * 종단간 암호화. src/core/safe.ts와 똑같이 감싸고 풀며, /journal/notes/… 같은 경로를 암호화한 폴더의 경로로 바꾼다. 한쪽을 고치면 다른 쪽도 고친다.
 * 파일 하나 = 'JNS1' + iv 12바이트 + 암호문 + 확인값 16바이트
 */
final class Safe {
    private static final String HOME = "/journal";
    static final String WHERE = HOME + "/where.json";
    static final String VAULT = "/vault.json";
    static final int OVER = 32;
    private static final String ROOT = "safeRoot", KEY = "safeKey", WAIT = "safeWait", CHANNEL = "safe";
    private static final byte[] MAGIC = "JNS1".getBytes(StandardCharsets.US_ASCII);
    /** 감싸서 두는 이름. safe.ts의 SEALED와 같아야 한다. 여기 없는 것은 다른 프로그램의 것이거나 사람이 둔 것이다 */
    private static final Set<String> SEALED = new HashSet<>(Arrays.asList(
        "notes", "files", "history", "calendar", "log", "pack", "heard", "found", "rooms", "in",
        "meta.json", "gone.json", "hand.json", "symbols.json", "resident.json", "moved.json", "link.json", "room.json", "room2.json", "pass.json", "look.json", "tidy.json", "index.json.gz"));
    private static final Pattern PART = Pattern.compile("^/journal/([^/]+)");

    /** 풀리지 않는 파일. 드롭박스에서 깨졌거나 바꿔치기한 것이다 */
    static final class Broken extends IOException {
        Broken() {
            super("sealed");
        }
    }

    final String root;
    private final byte[] seal, iv;

    @VisibleForTesting
    Safe(String root, byte[] raw) {
        this.root = root;
        seal = mac(raw, "journal seal 1".getBytes(StandardCharsets.UTF_8));
        iv = mac(raw, "journal iv 1".getBytes(StandardCharsets.UTF_8));
    }

    /** 암호화하지 않았거나 아직 열쇠를 받지 못했으면 null */
    static Safe of(SharedPreferences p) {
        String root = p.getString(ROOT, null), key = p.getString(KEY, null);
        return root == null || key == null ? null : new Safe(root, Base64.decode(key, Base64.DEFAULT));
    }

    /** 앱 화면이 연결을 알려 줄 때. 열쇠를 받으면 기다리던 것을 푼다. */
    static void set(Context c, SharedPreferences.Editor e, String root, String key) {
        if (root == null || key == null) {
            e.remove(ROOT).remove(KEY);
            return;
        }
        e.putString(ROOT, root).putString(KEY, key).remove(WAIT);
        NotificationManagerCompat.from(c).cancel(CHANNEL, 1);
    }

    static void clear(Context c, SharedPreferences.Editor e) {
        e.remove(ROOT).remove(KEY).remove(WAIT);
        NotificationManagerCompat.from(c).cancel(CHANNEL, 1);
    }

    /** 다른 기기에서 암호화를 꺼서 열쇠 없이도 동기화할 수 있게 되었다 */
    static void release(Context c, SharedPreferences.Editor e) {
        e.remove(WAIT);
        NotificationManagerCompat.from(c).cancel(CHANNEL, 1);
    }

    /** 다른 기기에서 암호화했는데 이 기기에는 아직 열쇠가 없다. 암호화하지 않은 글을 올리지 않고 기다린다. */
    static boolean waiting(SharedPreferences p) {
        return p.getBoolean(WAIT, false);
    }

    @SuppressWarnings("MissingPermission")
    static void hold(Context c) {
        SharedPreferences p = Reminders.prefs(c);
        if (waiting(p)) return;
        p.edit().putBoolean(WAIT, true).commit();
        NotificationManagerCompat nm = NotificationManagerCompat.from(c);
        if (!nm.areNotificationsEnabled()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            c.getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, c.getString(R.string.channel_safe), NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        String text = c.getString(R.string.safe_text);
        nm.notify(CHANNEL, 1, new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_reminder)
            .setColor(0xFF1C1C1C)
            .setContentTitle(c.getString(R.string.safe_title))
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c, 4, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .build());
    }

    /* ---------- 경로 ---------- */
    /** 감싸서 두는 파일의 종류. 감싸지 않는 자리면 null */
    static String kind(String path) {
        Matcher m = PART.matcher(path.toLowerCase(Locale.ROOT));
        if (!m.find() || !SEALED.contains(m.group(1))) return null;
        return m.group(1).equals("found") ? "notes" : m.group(1);
    }

    String real(String path) {
        return kind(path) == null ? path : root + path.substring(HOME.length());
    }

    /** 암호화한 폴더의 목록에 나온 경로(소문자)를 나머지 코드가 쓰는 경로로. 그 폴더의 것이 아니면 null */
    String back(String lower) {
        String base = root.toLowerCase(Locale.ROOT);
        return lower.startsWith(base + "/") ? HOME + lower.substring(base.length()) : null;
    }

    /** 폴더나 그 위의 폴더가 지워졌다. 메모가 지워진 것으로 보면 안 된다. */
    boolean above(String lower) {
        return (root.toLowerCase(Locale.ROOT) + "/").startsWith(lower + "/");
    }

    /* ---------- 감싸고 풀기 ---------- */
    byte[] wrap(String kind, byte[] body) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(body.length + OVER);
        byte[] nonce = nonce(kind, new ByteArrayInputStream(body));
        wrap(kind, nonce, new ByteArrayInputStream(body), out);
        return out.toByteArray();
    }

    /** 큰 파일을 메모리에 다 올리지 않고 감싸 보낸다 */
    void wrap(String kind, File f, OutputStream out) throws IOException {
        byte[] nonce;
        try (InputStream in = new FileInputStream(f)) {
            nonce = nonce(kind, in);
        }
        try (InputStream in = new FileInputStream(f)) {
            wrap(kind, nonce, in, out);
        }
    }

    byte[] open(String kind, byte[] data) throws IOException {
        if (data.length < OVER || !Arrays.equals(Arrays.copyOf(data, 4), MAGIC)) throw new Broken();
        try {
            Cipher x = Cipher.getInstance("AES/GCM/NoPadding");
            x.init(Cipher.DECRYPT_MODE, new SecretKeySpec(seal, "AES"), new GCMParameterSpec(128, Arrays.copyOfRange(data, 4, 16)));
            x.updateAAD(kind.getBytes(StandardCharsets.UTF_8));
            return x.doFinal(data, 16, data.length - 16);
        } catch (GeneralSecurityException e) {
            throw new Broken();
        }
    }

    /** 같은 내용은 언제 올려도 같은 파일이 되게 열쇠와 내용으로 정한다 */
    private byte[] nonce(String kind, InputStream in) throws IOException {
        Mac m = mac(iv);
        m.update(kind.getBytes(StandardCharsets.UTF_8));
        m.update((byte) 0);
        byte[] buf = new byte[1 << 16];
        for (int k; (k = in.read(buf)) > 0; ) m.update(buf, 0, k);
        return Arrays.copyOf(m.doFinal(), 12);
    }

    /**
     * AES-256-GCM. 안드로이드의 GCM은 끝날 때까지 파일 전체를 메모리에 모으므로, 흘려보낼 수 있는 CTR로 감싸고 확인값(GHASH)은 여기서 센다.
     * 결과는 여느 GCM과 똑같다(SafeTest).
     */
    private void wrap(String kind, byte[] nonce, InputStream in, OutputStream out) throws IOException {
        try {
            SecretKeySpec key = new SecretKeySpec(seal, "AES");
            Cipher one = Cipher.getInstance("AES/ECB/NoPadding");
            one.init(Cipher.ENCRYPT_MODE, key);
            byte[] count = Arrays.copyOf(nonce, 16);
            count[15] = 1;
            byte[] mask = one.doFinal(count);
            Hash hash = new Hash(one.doFinal(new byte[16]));
            count[15] = 2;
            Cipher x = Cipher.getInstance("AES/CTR/NoPadding");
            x.init(Cipher.ENCRYPT_MODE, key, new IvParameterSpec(count));

            byte[] told = kind.getBytes(StandardCharsets.UTF_8);
            hash.add(told, told.length);
            hash.pad();
            out.write(MAGIC);
            out.write(nonce);
            byte[] buf = new byte[1 << 16];
            long n = 0;
            for (int k; (k = in.read(buf)) > 0; n += k) {
                byte[] part = x.update(buf, 0, k);
                if (part == null) continue;
                hash.add(part, part.length);
                out.write(part);
            }
            byte[] last = x.doFinal();
            if (last != null && last.length > 0) {
                hash.add(last, last.length);
                out.write(last);
            }
            hash.pad();
            byte[] tag = hash.end(told.length, n);
            for (int i = 0; i < 16; i++) tag[i] ^= mask[i];
            out.write(tag);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static Mac mac(byte[] key) {
        try {
            Mac m = Mac.getInstance("HmacSHA256");
            m.init(new SecretKeySpec(key, "HmacSHA256"));
            return m;
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static byte[] mac(byte[] key, byte[] body) {
        return mac(key).doFinal(body);
    }

    /** GCM의 확인값을 세는 곱셈. 네 비트씩 미리 센 표로 한다. */
    private static final class Hash {
        private static final long[] LAST = {
            0x0000L, 0x1c20L, 0x3840L, 0x2460L, 0x7080L, 0x6ca0L, 0x48c0L, 0x54e0L, 0xe100L, 0xfd20L, 0xd940L, 0xc560L, 0x9180L, 0x8da0L, 0xa9c0L, 0xb5e0L
        };
        private final long[] high = new long[16], low = new long[16];
        private final byte[] sum = new byte[16];
        private int at;

        Hash(byte[] h) {
            long vh = read(h, 0), vl = read(h, 8);
            high[8] = vh;
            low[8] = vl;
            for (int i = 4; i > 0; i >>= 1) {
                long t = (vl & 1) * 0xe1000000L;
                vl = (vh << 63) | (vl >>> 1);
                vh = (vh >>> 1) ^ (t << 32);
                high[i] = vh;
                low[i] = vl;
            }
            for (int i = 2; i <= 8; i *= 2)
                for (int j = 1; j < i; j++) {
                    high[i + j] = high[i] ^ high[j];
                    low[i + j] = low[i] ^ low[j];
                }
        }

        void add(byte[] b, int n) {
            for (int i = 0; i < n; i++) {
                sum[at++] ^= b[i];
                if (at == 16) turn();
            }
        }

        void pad() {
            if (at > 0) turn();
        }

        byte[] end(long told, long body) {
            byte[] size = new byte[16];
            write(size, 0, told * 8);
            write(size, 8, body * 8);
            add(size, 16);
            return sum.clone();
        }

        private void turn() {
            int lo = sum[15] & 0xf;
            long zh = high[lo], zl = low[lo];
            for (int i = 15; i >= 0; i--) {
                lo = sum[i] & 0xf;
                int hi = (sum[i] >> 4) & 0xf;
                if (i != 15) {
                    int rem = (int) (zl & 0xf);
                    zl = (zh << 60) | (zl >>> 4);
                    zh = (zh >>> 4) ^ (LAST[rem] << 48) ^ high[lo];
                    zl ^= low[lo];
                }
                int rem = (int) (zl & 0xf);
                zl = (zh << 60) | (zl >>> 4);
                zh = (zh >>> 4) ^ (LAST[rem] << 48) ^ high[hi];
                zl ^= low[hi];
            }
            write(sum, 0, zh);
            write(sum, 8, zl);
            at = 0;
        }

        private static long read(byte[] b, int at) {
            long x = 0;
            for (int i = 0; i < 8; i++) x = (x << 8) | (b[at + i] & 0xff);
            return x;
        }

        private static void write(byte[] b, int at, long x) {
            for (int i = 7; i >= 0; i--, x >>>= 8) b[at + i] = (byte) x;
        }
    }
}
