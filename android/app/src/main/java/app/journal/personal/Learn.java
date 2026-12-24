package app.journal.personal;

import android.content.Context;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 전에 적은 가계부에서 배워 거래처 이름을 바꾸고, 산 물품을 채우거나 후보로 내놓는다.
 * 규칙은 화면 쪽 src/core/learn.ts와 같고, 둘 다 test/fixtures/learn.json으로 시험한다.
 */
final class Learn {
    private static final int PICKS = 6;

    static final class Filled {
        final String shop;
        /** 확실할 때만. 아니면 빈 글 */
        final String item;
        final List<String> picks;

        Filled(String shop, String item, List<String> picks) {
            this.shop = shop;
            this.item = item;
            this.picks = picks;
        }
    }

    private Learn() {}

    /* ---------- 배운 것 보관 ---------- */
    private static File file(Context c) {
        return new File(c.getFilesDir(), "learned.json");
    }

    private static synchronized JSONArray load(Context c) {
        File f = file(c);
        if (!f.exists()) return new JSONArray();
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) f.length()];
            int n = 0;
            for (int k; n < b.length && (k = in.read(b, n, b.length - n)) > 0; ) n += k;
            return new JSONArray(new String(b, 0, n, StandardCharsets.UTF_8));
        } catch (IOException | JSONException e) {
            // 앱을 열면 화면 쪽이 다시 넘긴다
            return new JSONArray();
        }
    }

    private static synchronized void save(Context c, JSONArray list) {
        File tmp = new File(c.getFilesDir(), "learned.tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(list.toString().getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            return;
        }
        if (!tmp.renameTo(file(c))) tmp.delete();
    }

    /** 화면 쪽 nativeLearned가 넘긴 것으로 바꾼다 */
    static void replaceAll(Context c, JSONArray list) {
        save(c, list);
    }

    /** 앱이 닫혀 있는 동안 받거나 고친 노트. null이면 지워진 것이다. */
    static synchronized void upsert(Context c, String id, JSONObject note) throws JSONException {
        JSONObject l = note == null || note.optBoolean("trashed") || note.optBoolean("locked") ? null : note.optJSONObject("ledger");
        boolean use = l != null && (l.has("item") || !l.optString("read").isEmpty());
        JSONArray had = load(c), now = new JSONArray();
        for (int i = 0; i < had.length(); i++) if (!had.getJSONObject(i).optString("id").equals(id)) now.put(had.getJSONObject(i));
        if (!use && now.length() == had.length()) return;
        if (use) {
            JSONObject k = new JSONObject(l.toString());
            now.put(k.put("id", id).put("at", when(l)).put("edited", note.optLong("editedAt")));
        }
        save(c, now);
    }

    /** 이미 물품을 적은 내역인지 */
    static boolean answered(Context c, String id) throws JSONException {
        JSONArray a = load(c);
        for (int i = 0; i < a.length(); i++) if (a.getJSONObject(i).optString("id").equals(id)) return a.getJSONObject(i).has("item");
        return false;
    }

    static Filled fill(Context c, JSONObject ledger) throws JSONException {
        return fill(load(c), ledger);
    }

    /* ---------- 규칙 ---------- */
    private static String when(JSONObject l) {
        return (l.optString("date") + " " + l.optString("time")).trim();
    }

    static String key(String shop) {
        return shop.toLowerCase(Locale.ROOT).replaceAll("\\(주\\)|주식회사|[^0-9a-z가-힣]", "");
    }

    private static String flat(String s) {
        return s.replaceAll("\\s+", "").toLowerCase(Locale.ROOT);
    }

    /** '이마트'를 배웠다고 '이마트24'까지 같은 곳으로 보지 않는다 */
    private static boolean branch(String key, String name) {
        return key.startsWith(name) && !(key.length() > name.length() && key.charAt(name.length()) >= '0' && key.charAt(name.length()) <= '9');
    }

    private static String nameOf(JSONObject l, Map<String, String> names, List<String[]> chains) {
        String shop = l.optString("shop");
        if (!l.optString("read").isEmpty()) return shop;
        String key = key(shop);
        if (names.containsKey(key)) return names.get(key);
        for (String[] x : chains) if (branch(key, x[0])) return x[1];
        return shop;
    }

    private static boolean paid(JSONObject a, JSONObject b) {
        return a.optDouble("amount") == b.optDouble("amount") && a.optString("cur").equals(b.optString("cur"));
    }

    private static int order(JSONObject a, JSONObject b) {
        int d = a.optString("at").compareTo(b.optString("at"));
        return d != 0 ? d : Long.compare(a.optLong("edited"), b.optLong("edited"));
    }

    static Filled fill(JSONArray known, JSONObject l) throws JSONException {
        List<JSONObject> rows = new ArrayList<>();
        for (int i = 0; i < known.length(); i++) rows.add(known.getJSONObject(i));

        // 알림에 적힌 이름 → 고쳐 적은 이름. 나중에 고친 것을 따른다.
        Collections.sort(rows, (a, b) -> Long.compare(a.optLong("edited"), b.optLong("edited")));
        Map<String, String> names = new LinkedHashMap<>();
        for (JSONObject k : rows) if (!k.optString("read").isEmpty() && !k.optString("shop").isEmpty()) names.put(key(k.optString("read")), k.optString("shop"));
        // 지점 이름을 두 곳 넘게 같은 이름으로 고쳤으면, 처음 보는 지점도 그 이름으로 부른다
        Map<String, Integer> count = new HashMap<>();
        Map<String, String> called = new HashMap<>();
        for (Map.Entry<String, String> e : names.entrySet()) {
            String name = key(e.getValue());
            if (name.length() < 2 || name.equals(e.getKey()) || !branch(e.getKey(), name)) continue;
            Integer n = count.get(name);
            count.put(name, n == null ? 1 : n + 1);
            called.put(name, e.getValue());
        }
        List<String[]> chains = new ArrayList<>();
        for (Map.Entry<String, Integer> e : count.entrySet()) if (e.getValue() > 1) chains.add(new String[] {e.getKey(), called.get(e.getKey())});
        Collections.sort(chains, (a, b) -> a[0].length() != b[0].length() ? b[0].length() - a[0].length() : a[0].compareTo(b[0]));

        String shop = nameOf(l, names, chains), key = key(shop);
        List<String> picks = new ArrayList<>();
        if (l.optString("kind").equals("in") || key.isEmpty()) return new Filled(shop, "", picks);

        Collections.sort(rows, Learn::order);
        List<JSONObject> all = new ArrayList<>(), near = new ArrayList<>();
        for (JSONObject k : rows) {
            if (k.optString("item").isEmpty() || k.optString("kind").equals("in")) continue;
            String at = key(nameOf(k, names, chains));
            if (at.equals(key)) all.add(k);
            else if (key.length() > 2 && at.length() > 2 && at.startsWith(key.substring(0, 3))) near.add(k);
        }
        // 그때까지 적은 것으로 짐작한다. 앞선 것이 없으면 뒤의 것에서 가장 가까운 것을 본다.
        List<JSONObject> pool = new ArrayList<>();
        for (JSONObject k : all) if (k.optString("at").compareTo(when(l)) <= 0) pool.add(k);
        if (pool.isEmpty()) {
            pool.addAll(all);
            Collections.reverse(pool);
        }
        List<JSONObject> equal = new ArrayList<>();
        for (JSONObject k : pool) if (paid(k, l)) equal.add(k);
        List<JSONObject> last = !equal.isEmpty() ? equal.subList(Math.max(0, equal.size() - 2), equal.size())
            : pool.size() > 1 ? pool.subList(Math.max(0, pool.size() - 3), pool.size()) : new ArrayList<>();
        Set<String> kinds = new HashSet<>();
        for (JSONObject k : last) kinds.add(flat(k.optString("item")));
        String item = kinds.size() == 1 ? last.get(last.size() - 1).optString("item") : "";

        // 처음 보는 거래처면 이름 앞부분이 같은 곳에서 산 것을 후보로 내놓는다
        List<Object[]> found = new ArrayList<>();
        Map<String, Object[]> by = new HashMap<>();
        List<JSONObject> from = all.isEmpty() ? near : all;
        for (int i = 0; i < from.size(); i++) {
            JSONObject k = from.get(i);
            Object[] f = by.get(flat(k.optString("item")));
            if (f == null) {
                by.put(flat(k.optString("item")), f = new Object[] {"", 0, false, 0});
                found.add(f);
            }
            f[0] = k.optString("item");
            f[1] = (int) f[1] + 1;
            f[2] = (boolean) f[2] || paid(k, l);
            f[3] = i;
        }
        Collections.sort(found, (a, b) -> a[2] != b[2] && !a[2].equals(b[2]) ? ((boolean) a[2] ? -1 : 1) : !a[1].equals(b[1]) ? (int) b[1] - (int) a[1] : (int) b[3] - (int) a[3]);
        for (Object[] f : found) if (picks.size() < PICKS) picks.add((String) f[0]);
        return new Filled(shop, item, picks);
    }
}
