package app.journal.personal;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import androidx.annotation.VisibleForTesting;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 다른 앱이 띄운 카드와 간편결제 알림을 드롭박스의 가계부에 적는다. 읽는 규칙은 Money에 있고, 다른 알림은 보지 않고 버린다.
 *
 * 휴대폰과 태블릿에 같은 알림이 오면 /Journal/heard에 먼저 이름을 올린 기기만 적는다.
 */
final class Heard {
    private static final String DIR = "/Journal/heard";
    private static final String NOTES = "/Journal/notes/";
    private static final long DAY = 86_400_000L;
    /** 같은 글을 같은 알림으로 보는 동안 */
    private static final long SAME = 2 * DAY;
    /** 같은 결제가 다른 앱에서 또 올 수 있는 사이. 앞뒤 칸까지 본다. */
    private static final long SLOT = 10 * 60_000L;
    private static final int QUEUE_MAX = 200;
    private static final String DONE = "done", SKIP = "skip", LATER = "later";
    private static final Object RUN = new Object();
    /** 카드사가 글을 보내는 곳 */
    private static final Set<String> TALK = new HashSet<>(Arrays.asList("com.kakao.talk", "com.samsung.android.messaging", "com.google.android.apps.messaging"));
    private static final Pattern MONEY_NAME = Pattern.compile("카드|은행|뱅크|뱅킹|페이(?![스지])|토스(?!트)|증권|신협|새마을금고|우체국|저축|월렛|(?i:payco|\\bpay\\b|wallet|toss\\b)");
    private static final Pattern MONEY_ID = Pattern.compile("(?i:bank|appcard|samsungcard|hyundaicard|shcard|kbcard|lottecard|hanacard|wooricard|viva\\.republica|\\.spay|kakaopay|naverfin|payco)");
    /** 다른 기기가 맡은 결제를 가계부에 올릴 때까지 기다리는 사이 */
    @VisibleForTesting static long pause = 3000;

    private Heard() {}

    /* ---------- 설정 ---------- */
    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("heard", Context.MODE_PRIVATE);
    }

    static boolean on(Context c) {
        return prefs(c).getBoolean("on", false);
    }

    static boolean access(Context c) {
        return NotificationManagerCompat.getEnabledListenerPackages(c).contains(c.getPackageName());
    }

    /** 결제를 적은 다음 산 물품을 물을지 */
    static boolean asks(Context c) {
        return prefs(c).getBoolean("ask", true);
    }

    static synchronized void set(Context c, Boolean on, Boolean ask, String app, Boolean appOn) throws JSONException {
        SharedPreferences p = prefs(c);
        SharedPreferences.Editor e = p.edit();
        if (on != null) {
            if (on && !p.getBoolean("on", false)) e.putLong("since", System.currentTimeMillis());
            e.putBoolean("on", on);
        }
        if (ask != null) e.putBoolean("ask", ask);
        if (app != null && appOn != null) e.putString("apps", new JSONObject(p.getString("apps", "{}")).put(app, appOn).toString());
        e.commit();
        kick(c);
    }

    /** 5.0에서 받아 둔 Claude API 키와 가려내려고 모아 둔 메시지를 지운다 */
    private static synchronized void forget(Context c) throws JSONException {
        SharedPreferences p = prefs(c);
        if (p.getBoolean("noApi", false)) return;
        JSONArray q = new JSONArray(p.getString("queue", "[]")), left = new JSONArray();
        for (int i = 0; i < q.length(); i++) if (q.getJSONObject(i).optString("do").equals("pay")) left.put(q.getJSONObject(i));
        p.edit().remove("key").remove("badKey").remove("error").putString("queue", left.toString()).putBoolean("noApi", true).commit();
    }

    static String kindOf(String id, String name) {
        return TALK.contains(id) ? "talk" : MONEY_ID.matcher(id).find() || MONEY_NAME.matcher(name).find() ? "money" : "other";
    }

    private static boolean listens(SharedPreferences p, String id, String kind) {
        try {
            return new JSONObject(p.getString("apps", "{}")).optBoolean(id, !kind.equals("other"));
        } catch (JSONException e) {
            return !kind.equals("other");
        }
    }

    static JSONObject state(Context c) throws JSONException {
        forget(c);
        SharedPreferences p = prefs(c);
        PackageManager pm = c.getPackageManager();
        Map<String, JSONObject> apps = new HashMap<>();
        for (ResolveInfo r : pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)) {
            String id = r.activityInfo.packageName;
            if (id.equals(c.getPackageName()) || apps.containsKey(id)) continue;
            String name = r.activityInfo.applicationInfo.loadLabel(pm).toString();
            String kind = kindOf(id, name);
            apps.put(id, new JSONObject().put("id", id).put("name", name).put("kind", kind).put("on", listens(p, id, kind)));
        }
        List<JSONObject> list = new ArrayList<>(apps.values());
        Collections.sort(list, (a, b) -> a.optString("name").compareToIgnoreCase(b.optString("name")));
        return new JSONObject().put("on", on(c)).put("access", access(c)).put("ask", asks(c)).put("apps", new JSONArray(list))
            .put("last", p.getLong("last", 0)).put("lastApp", p.getString("lastApp", ""));
    }

    /* ---------- 듣기 ---------- */
    /** @param at 알림에 적힌 시각, posted 알림창에 뜬 시각 */
    static synchronized void add(Context c, String app, String key, String title, String text, long at, long posted) {
        SharedPreferences p = prefs(c);
        if (text.isEmpty() || posted < p.getLong("since", 0)) return;
        String name = label(c, app);
        String kind = kindOf(app, name);
        // 목록에 없는 앱을 사용자가 켰으면 결제 앱으로 본다
        boolean money = !kind.equals("talk");
        if (!listens(p, app, kind) || !Money.firm(money, title, text)) return;
        try {
            JSONObject ledger = Money.parse(name, money, title, text, at);
            if (ledger == null) return;
            long now = System.currentTimeMillis();
            String hash = hash(title + "\n" + text.replaceAll("\\s+", " "));
            JSONArray heard = recent(p.getString("heard", "[]"), now - SAME);
            int same = 0;
            for (int i = 0; i < heard.length(); i++) {
                JSONObject h = heard.getJSONObject(i);
                if (!h.getString("h").equals(hash)) continue;
                // 같은 알림을 다시 띄운 것이다. 정말 두 번 결제했을 수 있어 짧게 본다.
                if (h.getLong("w") == at || (h.getString("k").equals(key) && posted - h.getLong("at") < 60_000L)) return;
                same++;
            }
            heard.put(new JSONObject().put("h", hash).put("k", key).put("w", at).put("at", posted));

            // 같은 앱에서 같은 금액이 잇달아 왔으면 정말로 두 번 쓴 것이다
            JSONArray paid = recent(p.getString("paid", "[]"), now - DAY);
            int k = 0;
            String what = app + "|" + amountKey(ledger);
            for (int i = 0; i < paid.length(); i++) if (paid.getJSONObject(i).getString("w").equals(what) && Math.abs(paid.getJSONObject(i).getLong("t") - ledger.getLong("at")) < 2 * SLOT) k++;
            paid.put(new JSONObject().put("w", what).put("t", ledger.getLong("at")).put("at", posted));

            p.edit().putString("heard", heard.toString()).putString("paid", paid.toString()).commit();
            push(c, new JSONObject().put("id", UUID.randomUUID().toString()).put("do", "pay").put("app", app).put("name", name).put("title", title)
                .put("text", text.length() > 4000 ? text.substring(0, 4000) : text).put("at", at).put("t", "t-" + hash + (same > 0 ? "-" + same : "")).put("ledger", ledger).put("k", k));
        } catch (JSONException x) {
            // 적어 둔 것이 깨졌으면 비우고 다음부터 새로 적는다
            p.edit().remove("heard").remove("paid").remove("queue").commit();
        }
    }

    /** 알림에서 적은 물품을 가계부에 넣는다 */
    static void item(Context c, String note, String item) {
        try {
            push(c, new JSONObject().put("id", UUID.randomUUID().toString()).put("do", "item").put("note", note).put("item", item).put("at", System.currentTimeMillis()));
        } catch (JSONException x) {
            prefs(c).edit().remove("queue").commit();
        }
    }

    private static synchronized void push(Context c, JSONObject item) throws JSONException {
        JSONArray q = queue(c).put(item);
        while (q.length() > QUEUE_MAX) q.remove(0);
        prefs(c).edit().putString("queue", q.toString()).commit();
        schedule(c, ExistingWorkPolicy.APPEND_OR_REPLACE);
    }

    private static String label(Context c, String app) {
        PackageManager pm = c.getPackageManager();
        try {
            return pm.getApplicationLabel(pm.getApplicationInfo(app, 0)).toString();
        } catch (PackageManager.NameNotFoundException e) {
            return app;
        }
    }

    private static JSONArray recent(String json, long since) throws JSONException {
        JSONArray a = new JSONArray(json), out = new JSONArray();
        for (int i = Math.max(0, a.length() - 600); i < a.length(); i++) if (a.getJSONObject(i).getLong("at") >= since) out.put(a.getJSONObject(i));
        return out;
    }

    private static void schedule(Context c, ExistingWorkPolicy how) {
        WorkManager.getInstance(c).enqueueUniqueWork("heard", how, new OneTimeWorkRequest.Builder(HeardWorker.class)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.LINEAR, 1, TimeUnit.MINUTES).build());
    }

    /** 남은 것이 있으면 다시 시작한다. 15분마다 도는 SyncWorker도 부른다. */
    static void kick(Context c) {
        try {
            forget(c);
            if (queue(c).length() > 0) schedule(c, ExistingWorkPolicy.KEEP);
        } catch (JSONException e) {
            prefs(c).edit().remove("queue").commit();
        }
    }

    /* ---------- 적기 ---------- */
    private static synchronized JSONArray queue(Context c) throws JSONException {
        return new JSONArray(prefs(c).getString("queue", "[]"));
    }

    /** 알림에서 적었는데 아직 메모에 넣지 못한 물품이 있는지 */
    static boolean answering(Context c, String note) throws JSONException {
        JSONArray q = queue(c);
        for (int i = 0; i < q.length(); i++) if (q.getJSONObject(i).optString("note").equals(note)) return true;
        return false;
    }

    private static synchronized void drop(Context c, String id) throws JSONException {
        JSONArray q = queue(c), left = new JSONArray();
        for (int i = 0; i < q.length(); i++) if (!id.equals(q.getJSONObject(i).getString("id"))) left.put(q.getJSONObject(i));
        prefs(c).edit().putString("queue", left.toString()).commit();
    }

    /** 하던 일이 끊겨도 이어서 할 수 있게 어디까지 했는지 적어 둔다 */
    private static synchronized void keep(Context c, JSONObject item) throws JSONException {
        JSONArray q = queue(c);
        for (int i = 0; i < q.length(); i++) if (q.getJSONObject(i).getString("id").equals(item.getString("id"))) q.put(i, item);
        prefs(c).edit().putString("queue", q.toString()).commit();
    }

    /** @return 나중에 다시 해야 하면 false */
    static boolean run(Context c) {
        synchronized (RUN) {
            try {
                String token = SyncWorker.token(Reminders.prefs(c));
                if (token == null) return true;
                boolean wrote = false;
                // 아직 할 수 없어 남겨 두는 것
                Set<String> wait = new HashSet<>();
                for (JSONObject x; (x = next(c, wait)) != null; ) {
                    String did = x.getString("do").equals("item") ? item(c, token, x) : pay(c, token, x);
                    if (did.equals(LATER)) wait.add(x.getString("id"));
                    else drop(c, x.getString("id"));
                    wrote |= did.equals(DONE);
                }
                clean(c, token);
                if (wrote) RemindersPlugin.wake();
                // 남겨 둔 것은 다음 결제를 막지 않게 두었다가 SyncWorker가 부를 때 다시 한다
                return true;
            } catch (IOException | InterruptedException e) {
                return false;
            } catch (JSONException e) {
                prefs(c).edit().remove("queue").commit();
                return true;
            }
        }
    }

    private static JSONObject next(Context c, Set<String> wait) throws JSONException {
        JSONArray q = queue(c);
        for (int i = 0; i < q.length(); i++) if (!wait.contains(q.getJSONObject(i).getString("id"))) return q.getJSONObject(i);
        return null;
    }

    private static String device(Context c) {
        SharedPreferences p = Reminders.prefs(c);
        String me = p.getString("device", null);
        if (me == null) p.edit().putString("device", me = UUID.randomUUID().toString()).commit();
        return me;
    }

    /** 이 글을 이 기기가 맡는다고 적는다. 다른 기기가 먼저 적었으면 false */
    private static boolean claim(Context c, String token, JSONObject x) throws IOException, JSONException {
        String path = DIR + "/" + x.getString("t") + ".json";
        String mine = new JSONObject().put("device", device(c)).put("id", x.getString("id")).put("at", x.getLong("at")).toString();
        // 하다가 끊겨 다시 할 때는 내용이 똑같으므로 드롭박스가 그대로 받아 준다
        SyncWorker.Reply r = SyncWorker.upload(token, path, "add", mine);
        if (r.code != 409) {
            r.check();
            return true;
        }
        SyncWorker.Reply old = SyncWorker.download(token, path);
        if (old.code != 409) {
            old.check();
            if (old.body.equals(mine)) return true;
            if (Math.abs(x.getLong("at") - new JSONObject(old.body).optLong("at")) < SAME) return false;
        }
        SyncWorker.upload(token, path, "overwrite", mine).check();
        return true;
    }

    private static String amountKey(JSONObject l) throws JSONException {
        return l.getString("kind") + "-" + hash(l.get("amount") + "|" + l.optString("cur")).substring(0, 10);
    }

    /** 가계부에 적고 산 물품을 묻는다. 같은 결제를 다른 앱의 알림이나 다른 기기가 이미 적었으면 묻기만 한다. */
    private static String pay(Context c, String token, JSONObject x) throws IOException, JSONException, InterruptedException {
        JSONObject l = x.getJSONObject("ledger");
        boolean named = !l.getString("shop").isEmpty();
        boolean mine = claim(c, token, x);
        String name = x.optString("p");
        if (name.isEmpty()) {
            name = "p-" + l.getLong("at") / SLOT + "-" + amountKey(l) + "-" + x.getInt("k") + "-" + l.getString("issuer");
            String twin = twin(token, name);
            // 다른 기기가 맡아 적는 중이면 올라올 때까지 잠깐 기다린다
            for (int i = 0; i < 3 && twin == null && !mine; i++) {
                Thread.sleep(pause);
                twin = twin(token, name);
                if (twin == null && exists(token, name)) twin = name;
            }
            if (twin != null) {
                if (named) fill(c, token, twin, l);
                Bought.ask(c, noteId(twin), plain(c, l), x.getLong("at"));
                return SKIP;
            }
            if (!mine) return SKIP;
            keep(c, x.put("p", name));
        }
        SyncWorker.Reply r = SyncWorker.upload(token, DIR + "/" + name + ".json", "add", x.getString("id"));
        // 두 기기가 서로 못 보고 함께 적었으면 이름이 앞서는 쪽만 남는다
        String twin = r.code == 409 ? name : twin(token, name);
        if (r.code == 409 || (twin != null && twin.compareTo(name) < 0)) {
            Bought.ask(c, noteId(twin), plain(c, l), x.getLong("at"));
            return SKIP;
        }
        r.check();

        JSONObject ledger = plain(c, l);
        String all = x.optString("title").isEmpty() || x.getString("text").startsWith(x.optString("title")) ? x.getString("text") : x.getString("title") + "\n" + x.getString("text");
        SyncWorker.Reply put = SyncWorker.upload(token, NOTES + noteId(name) + ".json", "add", note(noteId(name), titleOf(ledger), all, x).put("ledger", ledger).toString());
        // 409는 올리고 나서 끊겼던 것이다. 그 사이 고쳤을 수 있으니 덮지 않는다.
        if (put.code != 409) put.check();
        prefs(c).edit().putLong("last", System.currentTimeMillis()).putString("lastApp", x.getString("name")).commit();
        Bought.ask(c, noteId(name), ledger, x.getLong("at"));
        return DONE;
    }

    private static String noteId(String name) {
        return "pay-" + hash(name);
    }

    /** 메모에 적을 모양. 거래처 이름을 고쳐 적은 적이 있으면 그 이름으로 바꾸고 원래 이름은 read에 남긴다. */
    private static JSONObject plain(Context c, JSONObject l) throws JSONException {
        JSONObject out = new JSONObject(l.toString());
        out.remove("issuer");
        out.remove("at");
        String shop = Learn.fill(c, l).shop;
        if (!shop.equals(l.getString("shop"))) out.put("shop", shop).put("read", l.getString("shop"));
        return out;
    }

    private static String item(Context c, String token, JSONObject x) throws IOException, JSONException {
        String path = NOTES + x.getString("note") + ".json";
        for (int k = 0; k < 4; k++) {
            SyncWorker.Reply r = SyncWorker.download(token, path);
            // 다른 기기가 아직 메모를 올리지 못했을 수 있다. 하루가 지나도 없으면 지운 것이다.
            if (r.code == 409) return System.currentTimeMillis() - x.getLong("at") < DAY ? LATER : SKIP;
            r.check();
            JSONObject n = new JSONObject(r.body), l = n.optJSONObject("ledger");
            if (l == null) return SKIP;
            l.put("item", x.getString("item"));
            long now = Math.max(System.currentTimeMillis(), n.optLong("updatedAt") + 1);
            n.put("updatedAt", now).put("editedAt", now);
            SyncWorker.Reply put = SyncWorker.upload(token, path, new JSONObject().put(".tag", "update").put("update", new JSONObject(r.info).getString("rev")), n.toString());
            // 그 사이 다른 기기가 고쳤으면 다시 받아 넣는다
            if (put.code == 409) continue;
            put.check();
            Learn.upsert(c, x.getString("note"), n);
            return DONE;
        }
        return LATER;
    }

    /** src/core/diary.ts의 ledgerTitle과 같은 모양 */
    static String titleOf(JSONObject l) throws JSONException {
        String kind = l.getString("kind"), shop = l.getString("shop"), cur = l.optString("cur");
        double n = l.getDouble("amount");
        String money = cur.isEmpty() ? String.format(Locale.US, n == Math.rint(n) ? "%,.0f원" : "%,.2f원", n) : String.format(Locale.US, "%s %,.2f", cur, n);
        return (shop.isEmpty() ? kind.equals("cancel") ? "취소" : "지출" : shop) + " " + (kind.equals("cancel") ? "취소 " : "") + money;
    }

    /** 앞뒤 10분 안에 같은 금액으로 먼저 적힌 것. 카드사를 서로 다르게 알고 있으면 다른 결제다. */
    private static String twin(String token, String name) throws IOException, JSONException {
        String[] me = name.split("-");
        for (JSONObject e : list(token)) {
            String n = e.optString("name").replaceAll("\\.json$", "");
            String[] it = n.split("-");
            if (n.equals(name) || it.length != 6 || !it[0].equals("p")) continue;
            if (Math.abs(Long.parseLong(it[1]) - Long.parseLong(me[1])) <= 1 && it[2].equals(me[2]) && it[3].equals(me[3]) && it[4].equals(me[4])
                && (it[5].equals(me[5]) || it[5].equals("x") || me[5].equals("x"))) return n;
        }
        return null;
    }

    private static boolean exists(String token, String name) throws IOException, JSONException {
        for (JSONObject e : list(token)) if (e.optString("name").equals(name + ".json")) return true;
        return false;
    }

    /** 먼저 온 알림에 가게 이름이 없었으면 나중 알림의 이름을 넣는다 */
    private static void fill(Context c, String token, String twin, JSONObject l) throws IOException, JSONException {
        String path = NOTES + noteId(twin) + ".json";
        SyncWorker.Reply r = SyncWorker.download(token, path);
        if (r.code != 200) return;
        JSONObject n = new JSONObject(r.body), had = n.optJSONObject("ledger");
        if (had == null || !had.optString("shop").isEmpty() || !n.optString("title").equals(titleOf(had))) return;
        JSONObject now = plain(c, l);
        had.put("shop", now.getString("shop")).put("method", now.getString("method"));
        if (now.has("read")) had.put("read", now.getString("read"));
        n.put("title", titleOf(had)).put("updatedAt", Math.max(System.currentTimeMillis(), n.optLong("updatedAt") + 1));
        // 그 사이 다른 기기가 고쳤으면 그쪽을 따른다
        SyncWorker.upload(token, path, new JSONObject().put(".tag", "update").put("update", new JSONObject(r.info).getString("rev")), n.toString());
    }

    private static List<JSONObject> list(String token) throws IOException, JSONException {
        List<JSONObject> out = new ArrayList<>();
        String url = "/2/files/list_folder";
        JSONObject arg = new JSONObject().put("path", DIR);
        for (boolean more = true; more; ) {
            SyncWorker.Reply r = SyncWorker.call(token, url, arg);
            if (r.code == 409) return out;
            r.check();
            JSONObject page = new JSONObject(r.body);
            JSONArray e = page.getJSONArray("entries");
            for (int i = 0; i < e.length(); i++) out.add(e.getJSONObject(i));
            more = page.getBoolean("has_more");
            url = "/2/files/list_folder/continue";
            arg = new JSONObject().put("cursor", page.getString("cursor"));
        }
        return out;
    }

    /** 하루에 한 번, 다 쓴 이름을 지운다 */
    private static void clean(Context c, String token) throws IOException, JSONException {
        SharedPreferences p = prefs(c);
        long now = System.currentTimeMillis();
        if (now - p.getLong("cleaned", 0) < DAY) return;
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        JSONArray old = new JSONArray();
        for (JSONObject e : list(token))
            try {
                if (now - f.parse(e.optString("server_modified")).getTime() > 2 * SAME && old.length() < 900) old.put(new JSONObject().put("path", DIR + "/" + e.getString("name")));
            } catch (ParseException x) {
                // 날짜를 모르는 것은 그대로 둔다
            }
        if (old.length() > 0) SyncWorker.call(token, "/2/files/delete_batch", new JSONObject().put("entries", old)).check();
        p.edit().putLong("cleaned", now).commit();
    }

    /** src/core/model.ts의 newNote와 같은 모양. 보관해 두어 Inbox에 나타나지 않게 한다. */
    private static JSONObject note(String id, String title, String text, JSONObject x) throws JSONException {
        JSONArray body = new JSONArray();
        for (String line : text.split("\n")) {
            JSONObject p = new JSONObject().put("type", "paragraph");
            if (!line.trim().isEmpty()) p.put("content", new JSONArray().put(new JSONObject().put("type", "text").put("text", line.trim())));
            body.put(p);
        }
        long at = x.getLong("at");
        return new JSONObject().put("id", id).put("title", title).put("content", new JSONObject().put("type", "doc").put("content", body)).put("text", text)
            .put("color", "default").put("pinned", false).put("archived", true).put("archivedAt", System.currentTimeMillis()).put("trashed", false).put("trashedAt", JSONObject.NULL)
            .put("folderId", JSONObject.NULL).put("tags", new JSONArray()).put("reminder", JSONObject.NULL).put("snoozeAt", JSONObject.NULL).put("firedAt", JSONObject.NULL)
            .put("locked", false).put("enc", JSONObject.NULL).put("attachments", new JSONArray()).put("createdAt", at).put("editedAt", at).put("updatedAt", System.currentTimeMillis())
            .put("heard", new JSONObject().put("app", x.getString("name")).put("at", at));
    }

    static String hash(String s) {
        try {
            StringBuilder b = new StringBuilder();
            byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
            for (int i = 0; i < 10; i++) b.append(String.format("%02x", d[i]));
            return b.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
