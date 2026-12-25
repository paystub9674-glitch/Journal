package app.journal.personal;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.NonNull;
import androidx.annotation.VisibleForTesting;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 앱이 닫혀 있는 동안 PC에서 만들거나 고친 알림을 받아온다.
 * 알림과 정리 주기에 필요한 것만 읽고, 다른 기기에서 고친 일정(Calendars)을 휴대폰의 캘린더에 옮긴다. 결제 알림(Heard)과 정리 주기(Tidy)도 여기의 드롭박스 연결을 함께 쓴다.
 */
public class SyncWorker extends Worker {
    /** src/core/sync.ts의 ROOT와 같아야 한다. 목록의 path_lower와 견주므로 소문자로 쓴다. */
    private static final String NOTES = "/journal/notes/";
    private static final String ALERTS = "/journal/alerts/";
    private static final String META = "/journal/meta.json";
    private static final Pattern NOTE = Pattern.compile("^" + NOTES + "(.+)\\.json$");
    @VisibleForTesting static String api = "https://api.dropboxapi.com";
    @VisibleForTesting static String content = "https://content.dropboxapi.com";

    public SyncWorker(@NonNull Context c, @NonNull WorkerParameters p) {
        super(c, p);
    }

    static void start(Context c) {
        PeriodicWorkRequest w = new PeriodicWorkRequest.Builder(SyncWorker.class, 15, TimeUnit.MINUTES)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build();
        WorkManager.getInstance(c).enqueueUniquePeriodicWork("sync", ExistingPeriodicWorkPolicy.KEEP, w);
    }

    static void stop(Context c) {
        WorkManager.getInstance(c).cancelUniqueWork("sync");
    }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        try {
            pull(c);
            return Result.success();
        } catch (IOException e) {
            return Result.retry();
        } catch (JSONException e) {
            return Result.failure();
        } finally {
            Reminders.tick(c);
            Tidy.tick(c);
            Heard.kick(c);
            Shared.kick(c);
        }
    }

    static void pull(Context c) throws IOException, JSONException {
        SharedPreferences p = Reminders.prefs(c);
        String start = p.getString("cursor", null);
        // 처음 전체를 받는 일은 앱 화면이 한다
        if (start == null) return;
        String token = token(p);
        if (token == null) return;

        String cursor = start;
        Map<String, JSONObject> latest = new LinkedHashMap<>();
        Map<String, JSONObject> alerts = new LinkedHashMap<>();
        List<String> edits = new ArrayList<>();
        boolean meta = false;
        for (boolean more = true; more; ) {
            Reply r = post(api + "/2/files/list_folder/continue", token, "application/json", null,
                new JSONObject().put("cursor", cursor).toString());
            if (r.code == 409) {
                p.edit().remove("cursor").commit();
                return;
            }
            r.check();
            JSONObject page = new JSONObject(r.body);
            JSONArray entries = page.getJSONArray("entries");
            for (int i = 0; i < entries.length(); i++) {
                JSONObject e = entries.getJSONObject(i);
                Matcher m = NOTE.matcher(e.optString("path_lower"));
                if (m.matches()) latest.put(m.group(1), e);
                edits.remove(e.optString("path_lower"));
                if (e.optString("path_lower").startsWith(Calendars.EDITS) && e.getString(".tag").equals("file")) edits.add(e.optString("path_lower"));
                if (e.optString("path_lower").startsWith(ALERTS)) alerts.put(e.optString("path_lower"), e);
                if (e.getString(".tag").equals("file")) Updates.see(c, e.optString("path_lower"));
                if (e.optString("path_lower").equals(META) && e.getString(".tag").equals("file")) meta = true;
            }
            cursor = page.getString("cursor");
            more = page.getBoolean("has_more");
        }

        Set<String> dirty = Reminders.dirty(c);
        for (Map.Entry<String, JSONObject> e : latest.entrySet()) {
            String id = e.getKey();
            if (dirty.contains(id)) continue;
            JSONObject note = null;
            if (e.getValue().getString(".tag").equals("file")) {
                Reply r = download(token, NOTES + id + ".json");
                if (r.code != 409) {
                    r.check();
                    note = new JSONObject(r.body);
                }
            }
            Reminders.upsert(c, id, note == null ? null : toItem(note));
            Alerts.note(c, id, note);
            NoteIndex.of(c).upsert(id, note);
            Learn.upsert(c, id, note);
            Bought.note(c, id, note);
            Widgets.note(c, id, note);
        }
        // 다른 기기가 메모로 만든 것은 위에서 이미 띄웠고, 아직 아무도 가져가지 않은 것만 남아 있다
        for (JSONObject e : alerts.values()) {
            String id = Alerts.idOf(e);
            if (id == null) continue;
            Reply r = download(token, e.getString("path_lower"));
            if (r.code == 409) continue;
            r.check();
            Alerts.file(c, id, Alerts.parse(e.optString("name"), r.body));
        }
        // PC에서 정리 주기를 바꿨으면 앱을 열지 않아도 따른다
        if (meta) {
            Reply r = download(token, META);
            if (r.code != 409) {
                r.check();
                JSONObject tidy = new JSONObject(r.body).optJSONObject("tidy");
                if (tidy != null) Tidy.change(c, tidy);
            }
        }
        Calendars.take(c, token, edits);
        Calendars.push(c, token);
        // 그 사이 앱 화면이 더 최신 위치를 알려줬다면 그대로 둔다
        synchronized (Reminders.class) {
            if (start.equals(p.getString("cursor", null))) p.edit().putString("cursor", cursor).commit();
        }
    }

    /** src/core/native.ts의 nativeItems와 같은 모양 */
    static JSONObject toItem(JSONObject n) throws JSONException {
        JSONObject r = n.optJSONObject("reminder");
        long snooze = n.optLong("snoozeAt");
        long fired = n.optLong("firedAt");
        if (n.optBoolean("trashed") || (r == null && snooze == 0 && fired == 0)) return null;
        boolean locked = n.optBoolean("locked");
        String title = n.optString("title");
        String text = locked ? "" : n.optString("text");
        return new JSONObject()
            .put("id", n.getString("id"))
            .put("title", !title.isEmpty() ? title : locked ? "잠겨진 메모" : "메모 알림")
            .put("body", text.length() > 300 ? text.substring(0, 300) : text)
            .put("start", r == null ? 0 : r.getLong("start"))
            .put("at", r == null ? 0 : r.getLong("at"))
            .put("repeat", r == null ? "none" : r.getString("repeat"))
            .put("rule", r == null ? null : r.optJSONObject("rule"))
            .put("snoozeAt", snooze)
            .put("firedAt", fired);
    }

    /** 드롭박스에 쓸 짧은 토큰. 연결하지 않았거나 연결이 끊겼으면 null */
    static String token(SharedPreferences p) throws IOException, JSONException {
        String key = p.getString("appKey", null);
        String refresh = p.getString("refreshToken", null);
        if (key == null || refresh == null) return null;
        Reply t = post(api + "/oauth2/token", null, "application/x-www-form-urlencoded", null,
            "grant_type=refresh_token&refresh_token=" + enc(refresh) + "&client_id=" + enc(key));
        if (t.code == 400 || t.code == 401) return null;
        t.check();
        return new JSONObject(t.body).getString("access_token");
    }

    static Reply download(String token, String path) throws IOException, JSONException {
        return post(content + "/2/files/download", token, null, ascii(new JSONObject().put("path", path).toString()), "");
    }

    static Reply upload(String token, String path, Object mode, String body) throws IOException, JSONException {
        return post(content + "/2/files/upload", token, null, ascii(new JSONObject().put("path", path).put("mode", mode).put("mute", true).toString()), body);
    }

    /** 파일을 올린다. 같은 내용이 이미 있으면 드롭박스가 그대로 받아 준다. */
    static Reply uploadFile(String token, String path, File f) throws IOException, JSONException {
        HttpURLConnection h = open(content + "/2/files/upload", token, null, ascii(new JSONObject().put("path", path).put("mode", "add").put("mute", true).toString()));
        try {
            h.setFixedLengthStreamingMode(f.length());
            h.setReadTimeout(120_000);
            try (InputStream in = new FileInputStream(f)) {
                Shared.pipe(in, h.getOutputStream());
            }
            return reply(h);
        } finally {
            h.disconnect();
        }
    }

    static Reply call(String token, String path, JSONObject arg) throws IOException {
        return post(api + path, token, "application/json", null, arg.toString());
    }

    /** 요청 머리글에는 ASCII만 쓸 수 있어 한글을 이스케이프한다 */
    private static String ascii(String json) {
        StringBuilder b = new StringBuilder();
        for (char c : json.toCharArray()) b.append(c < 0x7f ? String.valueOf(c) : String.format("\\u%04x", (int) c));
        return b.toString();
    }

    private static String enc(String s) throws IOException {
        return URLEncoder.encode(s, "UTF-8");
    }

    static final class Reply {
        final int code;
        final String body;
        /** 내려받은 파일의 판. 드롭박스는 본문이 아니라 머리글에 적어 보낸다. */
        final String info;

        Reply(int code, String body, String info) {
            this.code = code;
            this.body = body;
            this.info = info;
        }

        void check() throws IOException {
            if (code != 200) throw new IOException("Dropbox " + code);
        }
    }

    private static Reply post(String url, String token, String type, String arg, String body) throws IOException {
        HttpURLConnection h = open(url, token, type, arg);
        try {
            h.getOutputStream().write(body.getBytes(StandardCharsets.UTF_8));
            return reply(h);
        } finally {
            h.disconnect();
        }
    }

    private static HttpURLConnection open(String url, String token, String type, String arg) throws IOException {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setRequestMethod("POST");
        h.setConnectTimeout(20_000);
        h.setReadTimeout(30_000);
        h.setDoOutput(true);
        if (token != null) h.setRequestProperty("Authorization", "Bearer " + token);
        // 내려받기 요청은 본문이 없으므로 종류를 application/octet-stream으로 둔다
        h.setRequestProperty("Content-Type", type == null ? "application/octet-stream" : type);
        if (arg != null) h.setRequestProperty("Dropbox-API-Arg", arg);
        return h;
    }

    private static Reply reply(HttpURLConnection h) throws IOException {
        int code = h.getResponseCode();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        InputStream in = code < 400 ? h.getInputStream() : h.getErrorStream();
        if (in != null) Shared.pipe(in, out);
        return new Reply(code, out.toString("UTF-8"), h.getHeaderField("Dropbox-API-Result"));
    }
}
