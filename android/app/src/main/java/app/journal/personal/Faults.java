package app.journal.personal;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.annotation.Nullable;
import androidx.annotation.RequiresApi;
import androidx.annotation.VisibleForTesting;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 화면 뒤에서 난 오류와 앱이 통째로 꺼진 까닭을 파일로 적어 둔다. 다음에 화면이 열리면 src/core/errors.ts가 가져가 Inbox의 메모로 남긴다.
 * 메모의 제목과 글, 파일 이름은 적지 않는다. 적는 일이 실패해도 던지지 않는다.
 */
final class Faults {
    /** 이만큼 쌓이면 새로 적지 않는다. 같은 오류가 되풀이되어 저장 공간을 채우지 않게 한다. */
    static final int MOST = 20;
    private static final int LINES = 25;
    private static final Pattern MISSING = Pattern.compile("^No value for \\w+$");
    private static Context app;
    /** 메모 화면이 마지막으로 죽은 때 */
    @VisibleForTesting static long screenAt = -1;

    private Faults() {}

    /** 잡지 못한 오류로 앱이 꺼질 때 까닭을 적고, 원래 하던 대로 꺼지게 둔다 */
    static synchronized void watch(Context c) {
        boolean first = app == null;
        app = c.getApplicationContext();
        if (!first) return;
        Thread.UncaughtExceptionHandler was = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            keep(app, "앱이 꺼짐(" + t.getName().replaceAll("[^\\w -]", "") + ")", e);
            if (was != null) was.uncaughtException(t, e);
        });
    }

    private static File dir(Context c) {
        return new File(c.getFilesDir(), "faults");
    }

    /** @param where 무엇을 하다가 났는지. 프로그램에 적어 둔 말만 넘긴다. */
    static void keep(Context c, String where, Throwable e) {
        try {
            save(c, where, describe(e, 0), System.currentTimeMillis());
        } catch (JSONException | IOException | RuntimeException | OutOfMemoryError x) {
            // 적지 못해도 하던 일을 막지 않는다
        }
    }

    private static synchronized void save(Context c, String where, JSONObject f, long at) throws JSONException, IOException {
        File d = dir(c);
        String[] had = d.list();
        if (had != null && had.length >= MOST) return;
        if (!d.isDirectory() && !d.mkdirs()) return;
        f.put("id", UUID.randomUUID().toString()).put("where", where).put("at", at).put("app", version(c))
            .put("facts", new JSONArray().put("안드로이드: " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + "), " + Build.MANUFACTURER + " " + Build.MODEL));
        try (FileOutputStream out = new FileOutputStream(new File(d, f.getString("id")))) {
            out.write(f.toString().getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
    }

    private static String version(Context c) {
        try {
            return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName;
        } catch (android.content.pm.PackageManager.NameNotFoundException e) {
            return "";
        }
    }

    private static JSONObject describe(Throwable e, int deep) throws JSONException {
        StringBuilder at = new StringBuilder();
        StackTraceElement[] all = e.getStackTrace();
        for (int i = 0; i < Math.min(all.length, LINES); i++) at.append("at ").append(all[i]).append('\n');
        JSONObject o = new JSONObject().put("name", e.getClass().getSimpleName()).put("message", clean(e)).put("stack", at.toString());
        if (e.getCause() != null && deep < 3) o.put("cause", describe(e.getCause(), deep + 1));
        return o;
    }

    /** 읽던 글이나 파일의 이름이 섞이는 오류는 그 부분을 뺀다. 나머지는 화면의 mask가 한 번 더 가린다. */
    @VisibleForTesting
    static String clean(Throwable e) {
        String m = e.getMessage();
        if (m == null) return "";
        if (e instanceof JSONException) return MISSING.matcher(m).matches() ? m : "JSON을 읽지 못했습니다";
        // 다른 오류를 감싼 것이면 그 말이 그대로 붙어 있다
        if (e.getCause() != null && m.contains(String.valueOf(e.getCause().getMessage()))) return "원인을 감싼 오류";
        if (e instanceof FileNotFoundException || e instanceof java.nio.file.FileSystemException) return m.replaceAll("(?s)^.*(?=\\(|: )", "(파일) ");
        return m.length() > 500 ? m.substring(0, 500) : m;
    }

    /**
     * 메모 화면을 그리는 쪽이 죽었다.
     *
     * @param born 그 창을 만든 때
     * @return 화면을 새로 만들어도 되면 true. 새로 만들자마자 또 죽었으면 되풀이하지 않게 false
     */
    static synchronized boolean screen(Context c, boolean crashed, boolean shown, long born, long now) {
        // 창이 둘이면 그리는 쪽을 함께 써서 두 창이 모두 알린다. 앞서 죽기 전에 만든 창이면 그때 함께 죽은 것이다
        if (screenAt >= 0 && born <= screenAt) return true;
        // 보이지 않을 때 메모리가 모자라 치워진 것은 오류가 아니다
        if (crashed || shown) keep(c, "메모 화면", new IllegalStateException(crashed ? "화면을 그리는 쪽이 죽음" : "메모리가 모자라 화면이 치워짐"));
        boolean again = screenAt >= 0 && now - screenAt < 30_000;
        screenAt = now;
        return !again;
    }

    /** 적어 둔 것과, 지난번에 앱이 꺼진 까닭. 화면이 메모로 옮긴 다음 done을 부른다. */
    static JSONArray take(Context c) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) exits(c);
        JSONArray out = new JSONArray();
        File[] all = dir(c).listFiles();
        if (all == null) return out;
        Arrays.sort(all, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        for (File f : all) {
            try {
                out.put(new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8)));
            } catch (IOException | JSONException e) {
                // 적다가 꺼진 것이다
                f.delete();
            }
        }
        return out;
    }

    static void done(Context c, JSONArray ids) {
        for (int i = 0; i < ids.length(); i++) {
            String id = ids.optString(i);
            if (id.matches("[0-9a-f-]{36}")) new File(dir(c), id).delete();
        }
    }

    /* ---------- 앱이 꺼진 까닭 ---------- */
    /** 응답이 없거나 안쪽 라이브러리가 죽어 꺼진 것은 위에서 잡을 수 없어, 안드로이드가 남긴 기록을 본다 */
    @RequiresApi(Build.VERSION_CODES.R)
    private static synchronized void exits(Context c) {
        SharedPreferences p = Reminders.prefs(c);
        long seen = p.getLong("exitSeen", 0), last = seen;
        try {
            for (ApplicationExitInfo x : c.getSystemService(ActivityManager.class).getHistoricalProcessExitReasons(null, 0, 10)) {
                last = Math.max(last, x.getTimestamp());
                // 이 기능이 생기기 전에 꺼진 것은 적지 않는다
                if (seen == 0 || x.getTimestamp() <= seen) continue;
                String why = why(x.getReason());
                if (why == null) continue;
                save(c, "앱이 꺼짐", new JSONObject().put("name", why).put("message", x.getDescription() == null ? "" : x.getDescription()).put("stack", main(x)), x.getTimestamp());
            }
        } catch (JSONException | IOException | RuntimeException e) {
            // 제조사에 따라 이 기록을 막아 둔 휴대폰이 있다
        }
        p.edit().putLong("exitSeen", seen == 0 ? Math.max(last, System.currentTimeMillis()) : last).apply();
    }

    @RequiresApi(Build.VERSION_CODES.R)
    @Nullable
    private static String why(int reason) {
        switch (reason) {
            case ApplicationExitInfo.REASON_ANR: return "응답 없음(ANR)";
            case ApplicationExitInfo.REASON_CRASH_NATIVE: return "안쪽 라이브러리 오류";
            case ApplicationExitInfo.REASON_INITIALIZATION_FAILURE: return "시작 실패";
            case ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE: return "자원을 너무 많이 씀";
            default: return null;
        }
    }

    /** 응답이 없을 때 화면을 맡은 스레드가 무엇을 하고 있었는지 */
    @RequiresApi(Build.VERSION_CODES.R)
    private static String main(ApplicationExitInfo x) throws IOException {
        if (x.getReason() != ApplicationExitInfo.REASON_ANR) return "";
        try (InputStream in = x.getTraceInputStream()) {
            return in == null ? "" : mainOf(new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8)));
        }
    }

    @VisibleForTesting
    static String mainOf(BufferedReader r) throws IOException {
        StringBuilder out = new StringBuilder();
        boolean in = false;
        int n = 0;
        Pattern at = Pattern.compile("^\\s*(at .+|native: .*?\\(([^)]*)\\).*)$");
        for (String l; n < LINES && (l = r.readLine()) != null; ) {
            if (l.startsWith("\"main\" ")) in = true;
            else if (in && l.trim().isEmpty()) break;
            else if (in) {
                Matcher m = at.matcher(l);
                if (!m.matches()) continue;
                out.append(m.group(1).startsWith("at ") ? m.group(1) : "at " + m.group(2)).append('\n');
                n++;
            }
        }
        return out.toString();
    }
}
