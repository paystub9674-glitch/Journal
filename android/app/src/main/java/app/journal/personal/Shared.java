package app.journal.personal;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import androidx.annotation.VisibleForTesting;
import androidx.core.content.IntentCompat;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 다른 앱에서 공유한 것과 위젯에서 찍은 사진을 새 메모로 만든다.
 *
 * 먼저 이 기기에 메모와 파일을 통째로 적어 둔다(filesDir/shared/메모 id). 그다음 앱 화면이 떠 있으면 화면이 가져가고,
 * 아니면 인터넷이 될 때 드롭박스에 올린다. 메모와 파일의 이름을 처음에 정하므로 하다가 끊겨 다시 해도 두 개가 되지 않는다.
 */
final class Shared {
    private static final String NOTE = "note.json";
    private static final String NOTES = "/Journal/notes/";
    private static final String FILES = "/Journal/files/";
    /** 드롭박스가 한 번에 받는 크기. 더 큰 것은 나눠 올릴 줄 아는 앱 화면에 맡긴다. */
    static final long ONCE = 150L * 1024 * 1024;
    /** 셀룰러에서 올리는 크기의 끝. src/core/keep.ts의 BIG과 같다 */
    private static final long BIG = 20L * 1024 * 1024;
    private static final int TEXT_MAX = 200_000;
    /** src/core/urls.ts의 URL_RE와 같다 */
    private static final Pattern URL = Pattern.compile("https?://[^\\s<>\"'`{}|\\\\^]+", Pattern.CASE_INSENSITIVE);
    private static final Object RUN = new Object();
    /** 화면이 맡은 것과 그것을 맡은 화면. 앱이 꺼지면 저절로 풀린다. */
    private static final Map<String, Object> page = new HashMap<>();
    private static String sending;

    private Shared() {}

    private static File dir(Context c) {
        return new File(c.getFilesDir(), "shared");
    }

    /* ---------- 받기 ---------- */
    /** 받은 파일. 화면이 닫혀도 읽을 수 있게 먼저 열어 둔다. */
    static final class Item implements Closeable {
        final InputStream in;
        final String name;
        final String mime;

        Item(InputStream in, String name, String mime) {
            this.in = in;
            this.name = name;
            this.mime = mime;
        }

        @Override
        public void close() throws IOException {
            in.close();
        }
    }

    static List<Uri> uris(Intent i) {
        List<Uri> out = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())) {
            List<Uri> many = IntentCompat.getParcelableArrayListExtra(i, Intent.EXTRA_STREAM, Uri.class);
            if (many != null) for (Uri u : many) if (u != null) out.add(u);
        } else {
            Uri one = IntentCompat.getParcelableExtra(i, Intent.EXTRA_STREAM, Uri.class);
            if (one != null) out.add(one);
        }
        // 주소가 아니라 이 앱 안의 파일 경로를 넘기는 것은 받지 않는다
        out.removeIf((u) -> !ContentResolver.SCHEME_CONTENT.equals(u.getScheme()));
        return out;
    }

    static Item open(Context c, Uri u, String fallback) throws IOException {
        ContentResolver r = c.getContentResolver();
        String mime = r.getType(u);
        if (mime == null || mime.contains("*")) mime = fallback != null && !fallback.contains("*") ? fallback : "application/octet-stream";
        String name = null;
        try (Cursor q = r.query(u, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (q != null && q.moveToFirst() && !q.isNull(0)) name = q.getString(0);
        } catch (RuntimeException e) {
            // 이름을 알려 주지 않는 앱도 있다
        }
        InputStream in = r.openInputStream(u);
        if (in == null) throw new IOException("no stream");
        return new Item(in, nameOf(name, mime), mime);
    }

    static String nameOf(String name, String mime) {
        String n = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
        if (n.isEmpty()) n = mime.startsWith("image/") ? "사진" : mime.startsWith("video/") ? "동영상" : mime.startsWith("audio/") ? "소리" : "파일";
        if (!n.matches(".*\\.[A-Za-z0-9]{1,8}") && ext != null) n += "." + ext;
        return n.length() > 150 ? n.substring(n.length() - 150) : n;
    }

    /** @return 만든 메모의 id. 담을 것이 없으면 null */
    static String add(Context c, String title, String text, List<Item> items) throws IOException, JSONException {
        title = title == null ? "" : title.replaceAll("\\s+", " ").trim();
        text = text == null ? "" : text.replace("\r\n", "\n").trim();
        if (text.length() > TEXT_MAX) text = text.substring(0, TEXT_MAX);
        // 브라우저는 제목과 주소를, 어떤 앱은 제목을 본문에도 넣어 보낸다
        if (text.equals(title)) title = "";
        if (title.length() > 300) title = title.substring(0, 300);
        if (title.isEmpty() && text.isEmpty() && items.isEmpty()) return null;

        String id = UUID.randomUUID().toString();
        File tmp = new File(dir(c), id + ".tmp");
        if (!tmp.mkdirs()) throw new IOException("mkdir");
        try {
            JSONArray files = new JSONArray();
            for (Item x : items) {
                Matcher ext = Pattern.compile("\\.([A-Za-z0-9]{1,8})$").matcher(x.name);
                String file = UUID.randomUUID() + "." + (ext.find() ? ext.group(1).toLowerCase(Locale.ROOT) : "bin");
                long size = copy(x.in, new File(tmp, file));
                files.put(new JSONObject().put("id", file).put("name", x.name).put("mime", x.mime).put("size", size));
            }
            write(new File(tmp, NOTE), note(id, title, text, files, System.currentTimeMillis()).toString());
            if (!tmp.renameTo(new File(dir(c), id))) throw new IOException("rename");
            return id;
        } catch (IOException | JSONException | RuntimeException e) {
            wipe(tmp);
            throw e;
        }
    }

    /** src/core/model.ts의 newNote와 같은 모양. 첨부는 편집기가 넣는 것과 같은 조각으로 본문에 둔다. */
    static JSONObject note(String id, String title, String text, JSONArray files, long now) throws JSONException {
        JSONArray body = new JSONArray();
        if (!text.isEmpty()) for (String line : text.split("\n", -1)) body.put(paragraph(line));
        for (int i = 0; i < files.length(); i++) {
            JSONObject f = files.getJSONObject(i);
            JSONObject attrs = new JSONObject().put("attId", f.getString("id"));
            String type = blockOf(f.getString("name"), f.getString("mime"));
            if (!type.equals("photo")) attrs.put("name", f.getString("name"));
            body.put(new JSONObject().put("type", type).put("attrs", attrs));
        }
        if (files.length() > 0) body.put(new JSONObject().put("type", "paragraph"));
        return new JSONObject().put("id", id).put("title", title).put("content", new JSONObject().put("type", "doc").put("content", body)).put("text", text)
            .put("color", "default").put("pinned", false).put("archived", false).put("archivedAt", JSONObject.NULL).put("trashed", false).put("trashedAt", JSONObject.NULL)
            .put("folderId", JSONObject.NULL).put("tags", new JSONArray()).put("reminder", JSONObject.NULL).put("snoozeAt", JSONObject.NULL).put("firedAt", JSONObject.NULL)
            .put("locked", false).put("enc", JSONObject.NULL).put("attachments", files).put("createdAt", now).put("editedAt", now).put("updatedAt", now);
    }

    /** src/sheet/kind.ts의 isSheet, NoteEditor의 addFiles와 같은 구분 */
    static String blockOf(String name, String mime) {
        String n = name.toLowerCase(Locale.ROOT);
        if (mime.equals("application/pdf") || n.matches(".*\\.(pdf|dwg|dxf)") || mime.matches("(?i).*(dwg|dxf).*")) return "sheet";
        return mime.startsWith("image/") ? "photo" : "fileChip";
    }

    private static JSONObject paragraph(String line) throws JSONException {
        JSONObject p = new JSONObject().put("type", "paragraph");
        JSONArray parts = new JSONArray();
        Matcher m = URL.matcher(line);
        int at = 0;
        while (m.find()) {
            String url = trim(m.group());
            if (m.start() > at) parts.put(run(line.substring(at, m.start())));
            parts.put(run(url).put("marks", new JSONArray().put(new JSONObject().put("type", "link").put("attrs", new JSONObject().put("href", url)))));
            at = m.start() + url.length();
        }
        if (at < line.length()) parts.put(run(line.substring(at)));
        return parts.length() > 0 ? p.put("content", parts) : p;
    }

    /** 문장 부호까지 주소로 읽지 않는다. src/core/urls.ts의 trim과 같다. */
    private static String trim(String u) {
        for (; !u.isEmpty(); u = u.substring(0, u.length() - 1)) {
            char last = u.charAt(u.length() - 1);
            boolean loose = (last == ')' && u.split("\\)", -1).length > u.split("\\(", -1).length) || (last == ']' && u.split("]", -1).length > u.split("\\[", -1).length);
            if (".,;:!?…。，、·~*".indexOf(last) < 0 && !loose) break;
        }
        return u;
    }

    private static JSONObject run(String s) throws JSONException {
        return new JSONObject().put("type", "text").put("text", s);
    }

    /* ---------- 앱 화면에 넘기기 ---------- */
    @VisibleForTesting
    static synchronized void restart() {
        page.clear();
    }

    /** 화면이 없어졌다. 거기에 넘기던 것은 다 넣지 못했을 수 있으니 다른 화면에 다시 넘긴다. */
    static synchronized void gone(Object by) {
        page.values().removeIf((x) -> x == by);
    }

    /** @param by 받아 가는 화면 */
    static synchronized JSONArray take(Context c, Object by) throws JSONException {
        JSONArray out = new JSONArray();
        for (File d : waiting(c)) {
            if (d.getName().equals(sending) || page.containsKey(d.getName())) continue;
            JSONObject n = read(d);
            if (n == null) continue;
            page.put(d.getName(), by);
            out.put(new JSONObject().put("note", n).put("dir", d.getAbsolutePath()));
        }
        return out;
    }

    /** 화면이 자기 저장소에 넣었다 */
    static synchronized void done(Context c, String id) {
        if (page.remove(id) != null) wipe(new File(dir(c), id));
    }

    static synchronized void back(String id) {
        page.remove(id);
    }

    /* ---------- 드롭박스에 올리기 ---------- */
    static void kick(Context c) {
        if (!waiting(c).isEmpty()) schedule(c, ExistingWorkPolicy.KEEP);
    }

    static void schedule(Context c) {
        schedule(c, ExistingWorkPolicy.APPEND_OR_REPLACE);
    }

    private static void schedule(Context c, ExistingWorkPolicy how) {
        WorkManager.getInstance(c).enqueueUniqueWork("shared", how, new OneTimeWorkRequest.Builder(SharedWorker.class)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.LINEAR, 1, TimeUnit.MINUTES).build());
    }

    private static synchronized boolean claim(File d) {
        if (page.containsKey(d.getName()) || !d.exists()) return false;
        sending = d.getName();
        return true;
    }

    private static synchronized void release() {
        sending = null;
    }

    /** @return 나중에 다시 해야 하면 false */
    static boolean send(Context c) {
        synchronized (RUN) {
            List<File> list = waiting(c);
            if (list.isEmpty()) return true;
            boolean sent = false;
            try {
                SyncWorker.Box box = SyncWorker.ready(Reminders.prefs(c));
                // 드롭박스에 연결하지 않았으면 앱을 열 때 화면이 가져간다
                if (box == null) return true;
                for (File d : list) {
                    if (!claim(d)) continue;
                    try {
                        sent |= send(box, d, Line.net(c));
                    } catch (JSONException | RuntimeException e) {
                        // 하나가 깨져 있어도 나머지는 보낸다. 남은 것은 화면이 가져간다.
                        Faults.keep(c, "공유로 받은 것 하나를 보내기", e);
                    } finally {
                        release();
                    }
                }
                return true;
            } catch (IOException e) {
                return false;
            } catch (JSONException e) {
                return true;
            } finally {
                if (sent) RemindersPlugin.wake();
            }
        }
    }

    /** 셀룰러에서는 20MB까지의 사진과 PDF만 올린다. src/core/keep.ts의 sendable과 같다. 남은 것은 15분마다 도는 일이 Wi-Fi에서 보낸다. */
    private static boolean may(JSONObject f, long size, String net) {
        if (net.equals(Line.WIFI) || net.equals(Line.NONE)) return true;
        String mime = f.optString("mime"), name = f.optString("name").toLowerCase(Locale.ROOT);
        boolean light = mime.equals("application/pdf") || name.endsWith(".pdf") || blockOf(name, mime).equals("photo");
        return net.equals(Line.CELL) && light && size <= BIG;
    }

    private static boolean send(SyncWorker.Box box, File d, String net) throws IOException, JSONException {
        JSONObject n = read(d);
        if (n == null) return false;
        JSONArray files = n.getJSONArray("attachments");
        for (int i = 0; i < files.length(); i++) {
            long size = new File(d, files.getJSONObject(i).getString("id")).length();
            if (size > ONCE || !may(files.getJSONObject(i), size, net)) return false;
        }
        for (int i = 0; i < files.length(); i++) {
            String id = files.getJSONObject(i).getString("id");
            // 이름이 겹칠 수 없으므로 이미 있으면 전에 올리다 끊긴 것이다
            SyncWorker.uploadFile(box, FILES + id, new File(d, id)).check();
        }
        SyncWorker.Reply r = SyncWorker.upload(box, NOTES + n.getString("id") + ".json", "add", n.toString());
        // 409는 올리고 나서 끊겼던 것이다. 그 사이 고쳤을 수 있으니 덮지 않는다.
        r.added();
        wipe(d);
        return true;
    }

    /* ---------- 파일 ---------- */
    /** 오래된 것부터. 적다가 만 것은 하루 뒤에 치운다. */
    private static List<File> waiting(Context c) {
        List<File> out = new ArrayList<>();
        File[] all = dir(c).listFiles();
        if (all == null) return out;
        Arrays.sort(all, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        for (File f : all) {
            if (!f.getName().endsWith(".tmp")) out.add(f);
            else if (System.currentTimeMillis() - f.lastModified() > 86_400_000L) wipe(f);
        }
        return out;
    }

    private static JSONObject read(File d) {
        try (InputStream in = new FileInputStream(new File(d, NOTE))) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            pipe(in, b);
            return new JSONObject(b.toString("UTF-8"));
        } catch (IOException | JSONException e) {
            return null;
        }
    }

    private static void write(File f, String s) throws IOException {
        try (FileOutputStream o = new FileOutputStream(f)) {
            o.write(s.getBytes(StandardCharsets.UTF_8));
            o.getFD().sync();
        }
    }

    private static long copy(InputStream in, File to) throws IOException {
        try (FileOutputStream o = new FileOutputStream(to)) {
            long n = pipe(in, o);
            o.getFD().sync();
            return n;
        }
    }

    static long pipe(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[1 << 16];
        long n = 0;
        for (int k; (k = in.read(buf)) > 0; n += k) out.write(buf, 0, k);
        return n;
    }

    private static void wipe(File d) {
        File[] in = d.listFiles();
        if (in != null) for (File f : in) f.delete();
        d.delete();
    }
}
