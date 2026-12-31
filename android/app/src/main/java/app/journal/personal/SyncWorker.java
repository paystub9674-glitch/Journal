package app.journal.personal;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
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
import java.util.Locale;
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
    /** src/core/sync/paths.ts의 ROOT와 같아야 한다. 목록의 path_lower와 견주므로 소문자로 쓴다. */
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
        long from = SystemClock.elapsedRealtime();
        boolean due = Line.due(c, System.currentTimeMillis());
        try {
            if (due) {
                pull(c);
                Line.pulled(c, System.currentTimeMillis());
            }
            return Result.success();
        } catch (IOException e) {
            return Result.retry();
        } catch (JSONException | RuntimeException e) {
            Faults.keep(c, "화면 뒤의 동기화", e);
            return Result.failure();
        } finally {
            // 받는 데 실패했어도 이미 아는 알림은 울린다
            Reminders.tick(c);
            Tidy.tick(c);
            Heard.kick(c);
            Shared.kick(c);
            if (due) Line.worked(c, System.currentTimeMillis(), SystemClock.elapsedRealtime() - from);
        }
    }

    static void pull(Context c) throws IOException, JSONException {
        SharedPreferences p = Reminders.prefs(c);
        String start = p.getString("cursor", null);
        // 처음 전체를 받는 일은 앱 화면이 한다
        if (start == null || Safe.waiting(p)) return;
        Box box = box(p);
        // 암호를 막 넣어 앱 화면이 새 자리의 목록을 아직 다 받지 못했다
        if (box == null || start.startsWith("{") != (box.safe != null)) return;
        Rooms.keep(c, box);

        List<JSONObject> changed = new ArrayList<>();
        String cursor = box.safe == null ? follow(box, start, changed) : both(box, new JSONObject(start), changed);
        if (cursor == null) {
            p.edit().remove("cursor").commit();
            return;
        }
        if (cursor.isEmpty() || (box.safe == null && moved(c, box, changed))) return;
        Map<String, JSONObject> latest = new LinkedHashMap<>();
        Map<String, JSONObject> alerts = new LinkedHashMap<>();
        List<String> edits = new ArrayList<>();
        boolean meta = false;
        for (JSONObject e : changed) {
            Matcher m = NOTE.matcher(e.optString("path_lower"));
            if (m.matches()) latest.put(m.group(1), e);
            edits.remove(e.optString("path_lower"));
            if (e.optString("path_lower").startsWith(Calendars.EDITS) && e.getString(".tag").equals("file")) edits.add(e.optString("path_lower"));
            if (e.optString("path_lower").startsWith(ALERTS)) alerts.put(e.optString("path_lower"), e);
            if (e.getString(".tag").equals("file")) Updates.see(c, e.optString("path_lower"));
            if (e.optString("path_lower").equals(META) && e.getString(".tag").equals("file")) meta = true;
        }

        Set<String> dirty = Reminders.dirty(c);
        for (Map.Entry<String, JSONObject> e : latest.entrySet()) {
            String id = e.getKey();
            if (dirty.contains(id)) continue;
            // 깨진 파일 하나 때문에 있던 알림을 지우거나 나머지를 받지 못하는 일이 없게 한다. 그 파일은 앱 화면이 고친다.
            try {
                JSONObject note = null;
                if (e.getValue().getString(".tag").equals("file")) {
                    Reply r = download(box, NOTES + id + ".json");
                    if (r.code != 409) {
                        r.check();
                        note = new JSONObject(r.body);
                    }
                }
                see(c, id, note);
            } catch (Safe.Broken x) {
                // 열쇠가 다르거나 덜 올라간 것이다
            } catch (JSONException | RuntimeException x) {
                Faults.keep(c, "화면 뒤에서 메모 하나를 받기", x);
            }
        }
        // 다른 기기가 메모로 만든 것은 위에서 이미 띄웠고, 아직 아무도 가져가지 않은 것만 남아 있다
        for (JSONObject e : alerts.values()) {
            String id = Alerts.idOf(e);
            if (id == null) continue;
            Reply r = download(box, e.getString("path_lower"));
            if (r.code == 409) continue;
            r.check();
            try {
                Alerts.file(c, id, Alerts.parse(e.optString("name"), r.body));
            } catch (JSONException | RuntimeException x) {
                Faults.keep(c, "화면 뒤에서 프로그램 알림 띄우기", x);
            }
        }
        // PC에서 정리 주기나 감출 계정을 바꿨으면 앱을 열지 않아도 따른다
        if (meta) {
            try {
                Reply r = download(box, META);
                if (r.code != 409) {
                    r.check();
                    JSONObject m = new JSONObject(r.body);
                    JSONObject tidy = m.optJSONObject("tidy");
                    if (tidy != null) Tidy.change(c, tidy);
                    Calendars.away(c, m);
                }
            } catch (Safe.Broken x) {
                // 앱 화면이 고친다
            } catch (JSONException x) {
                Faults.keep(c, "화면 뒤에서 정리 주기 읽기", x);
            }
        }
        Calendars.take(c, box, edits);
        Calendars.push(c, box);
        // 그 사이 앱 화면이 더 최신 위치를 알려줬다면 그대로 둔다
        synchronized (Reminders.class) {
            if (start.equals(p.getString("cursor", null))) p.edit().putString("cursor", cursor).commit();
        }
    }

    /** 바뀐 메모 하나를 알림, 찾기, 위젯에 반영한다. note가 null이면 지운 것이다. */
    private static void see(Context c, String id, JSONObject note) throws JSONException {
        Reminders.upsert(c, id, note == null ? null : toItem(note));
        Alerts.note(c, id, note);
        NoteIndex.of(c).upsert(id, note);
        Learn.upsert(c, id, note);
        Bought.note(c, id, note);
        Widgets.note(c, id, note);
    }

    /** 바뀐 것을 모두 받는다. @return 다음에 이어 받을 자리. 처음부터 다시 받아야 하면 null */
    private static String follow(Box box, String cursor, List<JSONObject> out) throws IOException, JSONException {
        for (boolean more = true; more; ) {
            Reply r = post(api + "/2/files/list_folder/continue", box.token, "application/json", null, new JSONObject().put("cursor", cursor).toString());
            if (r.code == 409) return null;
            r.check();
            JSONObject page = new JSONObject(r.body);
            JSONArray entries = page.getJSONArray("entries");
            for (int i = 0; i < entries.length(); i++) out.add(entries.getJSONObject(i));
            cursor = page.getString("cursor");
            more = page.getBoolean("has_more");
        }
        return cursor;
    }

    /** 암호화한 폴더와, 감싸지 않는 자리(프로그램 알림, 새 버전)를 함께 본다. @return 암호화한 폴더가 없어졌으면 빈 글 */
    private static String both(Box box, JSONObject at, List<JSONObject> out) throws IOException, JSONException {
        List<JSONObject> sealed = new ArrayList<>(), plain = new ArrayList<>();
        String s = follow(box, at.getString("s"), sealed);
        String p = at.isNull("p") ? null : follow(box, at.getString("p"), plain);
        if (s == null || (p == null && !at.isNull("p"))) return null;
        for (JSONObject e : plain) if (Safe.kind(e.optString("path_lower")) == null) out.add(e);
        // 1차 로그인에 쓰는 방(rooms/…)에도 같은 이름의 열쇠 파일이 있으므로 이름만 보지 않는다
        String vault = (box.safe.root + Safe.VAULT).toLowerCase(Locale.ROOT);
        // 없어진 것이 있거나 열쇠 파일이 바뀌었으면, 다른 기기가 암호화를 끄고 비우는 중인지 본다. 메모를 지운 것으로 보지 않고 앱 화면에 맡긴다
        boolean look = false;
        for (JSONObject e : sealed) look |= e.getString(".tag").equals("deleted") || e.optString("path_lower").equals(vault);
        if (look && undone(box)) return "";
        for (JSONObject e : sealed) {
            String low = e.optString("path_lower"), path = box.safe.back(low);
            boolean gone = e.getString(".tag").equals("deleted");
            // 폴더째 지우거나 이름을 바꾼 것이다. 메모를 지운 것으로 보지 않고 앱 화면에 맡긴다
            if (gone && (box.safe.above(low) || low.equals(vault))) return "";
            if (path != null && !low.equals(vault)) out.add(e.put("path_lower", path));
        }
        return new JSONObject().put("s", s).put("p", p == null ? JSONObject.NULL : p).toString();
    }

    /** 다른 기기에서 암호화했거나 하는 중인지 본다. 그러면 옛 자리에서 없어진 메모를 지운 것으로 보지 않는다. */
    private static boolean moved(Context c, Box box, List<JSONObject> changed) throws IOException, JSONException {
        JSONObject sign = null;
        for (JSONObject e : changed) if (e.optString("path_lower").equals(Safe.WHERE)) sign = e;
        if (sign == null || !sign.getString(".tag").equals("file")) return false;
        Reply r = download(box, Safe.WHERE);
        if (r.code == 409) return false;
        r.check();
        JSONObject w = new JSONObject(r.body);
        if (w.getString("state").equals("done")) {
            Safe.hold(c);
            return true;
        }
        // 암호화했다가 껐다
        if (w.getString("state").equals("off")) return false;
        // 하다가 만 것이면 기다리지 않는다. src/core/sync/moved.ts의 PATIENCE와 같다
        return System.currentTimeMillis() - w.optLong("at") < 30 * 60_000L;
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

    /** 드롭박스 연결. 암호화했으면 올릴 때 감싸고 받을 때 푼다. */
    static final class Box {
        final String token;
        final Safe safe;

        Box(String token, Safe safe) {
            this.token = token;
            this.safe = safe;
        }

        String real(String path) {
            return safe == null ? path : safe.real(path);
        }

        /** 감싸야 하는 파일이면 그 종류 */
        String kind(String path) {
            return safe == null ? null : Safe.kind(path);
        }
    }

    /** 암호화를 끄는 중이거나 껐는지. src/core/back.ts가 열쇠 파일에 적고, 다 비우면 그 파일도 지운다 */
    private static boolean undone(Box box) throws IOException, JSONException {
        Reply r = post(content + "/2/files/download", box.token, null, ascii(new JSONObject().put("path", box.safe.root + Safe.VAULT).toString()), "");
        if (r.code == 409) return true;
        r.check();
        return new JSONObject(r.body).has("undo");
    }

    /** 무엇을 올리려고 할 때. 연결하지 않았거나, 연결이 끊겼거나, 암호를 기다리거나, 암호화한 폴더가 제자리에 없으면 null이고 올릴 것은 그대로 둔다. */
    static Box ready(SharedPreferences p) throws IOException, JSONException {
        if (Safe.waiting(p)) return null;
        Box box = box(p);
        if (box == null || box.safe == null) return box;
        // 드롭박스에서 폴더의 이름을 바꿨으면 옛 이름의 폴더를 새로 만들지 않는다. 앱 화면이 새 자리를 찾아 알려 준다
        Reply r = post(api + "/2/files/get_metadata", box.token, "application/json", null, new JSONObject().put("path", box.safe.root + Safe.VAULT).toString());
        if (r.code == 409) return null;
        r.check();
        return box;
    }

    static Box box(SharedPreferences p) throws IOException, JSONException {
        String key = p.getString("appKey", null);
        String refresh = p.getString("refreshToken", null);
        JSONObject t = key == null || refresh == null ? null : token(key, refresh);
        return t == null ? null : new Box(t.getString("access_token"), Safe.of(p));
    }

    /** 드롭박스에 쓸 짧은 토큰(access_token, expires_in). 연결이 끊겼으면 null */
    static JSONObject token(String key, String refresh) throws IOException, JSONException {
        Reply t = post(api + "/oauth2/token", null, "application/x-www-form-urlencoded", null,
            "grant_type=refresh_token&refresh_token=" + enc(refresh) + "&client_id=" + enc(key));
        if (t.code == 400 || t.code == 401) return null;
        t.check();
        return new JSONObject(t.body);
    }

    static Reply download(Box box, String path) throws IOException, JSONException {
        Reply r = post(content + "/2/files/download", box.token, null, ascii(new JSONObject().put("path", box.real(path)).toString()), "");
        String kind = box.kind(path);
        return kind == null || r.code != 200 ? r : new Reply(r.code, box.safe.open(kind, r.raw), r.info);
    }

    static Reply upload(Box box, String path, Object mode, String body) throws IOException, JSONException {
        byte[] b = body.getBytes(StandardCharsets.UTF_8);
        String kind = box.kind(path);
        return post(content + "/2/files/upload", box.token, null, put(box, path, mode), kind == null ? b : box.safe.wrap(kind, b));
    }

    private static String put(Box box, String path, Object mode) throws JSONException {
        return ascii(new JSONObject().put("path", box.real(path)).put("mode", mode).put("mute", true).toString());
    }

    /** 파일을 올린다. 같은 내용이 이미 있으면 드롭박스가 그대로 받아 준다. */
    static Reply uploadFile(Box box, String path, File f) throws IOException, JSONException {
        HttpURLConnection h = open(content + "/2/files/upload", box.token, null, put(box, path, "add"));
        String kind = box.kind(path);
        try {
            h.setFixedLengthStreamingMode(f.length() + (kind == null ? 0 : Safe.OVER));
            h.setReadTimeout(120_000);
            if (kind != null) box.safe.wrap(kind, f, h.getOutputStream());
            else try (InputStream in = new FileInputStream(f)) {
                Shared.pipe(in, h.getOutputStream());
            }
            return reply(h);
        } finally {
            h.disconnect();
        }
    }

    /** 경로는 arg의 path나 entries[].path에 적는다 */
    static Reply call(Box box, String url, JSONObject arg) throws IOException, JSONException {
        if (arg.has("path")) arg.put("path", box.real(arg.getString("path")));
        JSONArray l = arg.optJSONArray("entries");
        for (int i = 0; l != null && i < l.length(); i++) l.getJSONObject(i).put("path", box.real(l.getJSONObject(i).getString("path")));
        return post(api + url, box.token, "application/json", null, arg.toString());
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
        final byte[] raw;
        final String body;
        /** 내려받은 파일의 판. 드롭박스는 본문이 아니라 머리글에 적어 보낸다. */
        final String info;

        Reply(int code, byte[] raw, String info) {
            this.code = code;
            this.raw = raw;
            this.body = new String(raw, StandardCharsets.UTF_8);
            this.info = info;
        }

        void check() throws IOException {
            if (code != 200) throw new IOException("Dropbox " + code);
        }

        /**
         * 새로 올린 것이 올라갔거나 전에 올라가 있는지 본다. 409는 대개 올리고 나서 답을 받지 못했던 것이다.
         * 다른 기기에서 막 암호화해 옛 폴더를 막아 둔 것이면 올라가지 않았으므로 남겨 두고 나중에 다시 한다.
         */
        void added() throws IOException {
            if (code != 409 || body.contains("file_ancestor")) check();
        }
    }

    private static Reply post(String url, String token, String type, String arg, String body) throws IOException {
        return post(url, token, type, arg, body.getBytes(StandardCharsets.UTF_8));
    }

    private static Reply post(String url, String token, String type, String arg, byte[] body) throws IOException {
        HttpURLConnection h = open(url, token, type, arg);
        try {
            h.getOutputStream().write(body);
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
        return new Reply(code, out.toByteArray(), h.getHeaderField("Dropbox-API-Result"));
    }
}
