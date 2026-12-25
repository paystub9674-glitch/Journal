package app.journal.personal;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import androidx.annotation.VisibleForTesting;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 휴대폰의 검색(삼성 Finder)이 찾아볼 메모. 앱 화면의 저장소는 앱이 켜져 있을 때만 읽을 수 있어 따로 둔다.
 * 잠겨진 메모와 휴지통에 있는 메모는 넣지 않는다.
 */
final class NoteIndex extends SQLiteOpenHelper {
    private static final int BODY_MAX = 20_000;
    private static NoteIndex one;

    static synchronized NoteIndex of(Context c) {
        if (one == null) one = new NoteIndex(c.getApplicationContext());
        return one;
    }

    @VisibleForTesting
    static synchronized void reset() {
        if (one != null) one.close();
        one = null;
    }

    private final Context context;

    private NoteIndex(Context c) {
        super(c, "finder.db", null, 1);
        context = c;
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, mark TEXT NOT NULL, edited INTEGER NOT NULL)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int from, int to) {}

    boolean on() {
        return Reminders.prefs(context).getBoolean("finder", false);
    }

    /** 앱 화면이 바뀐 것만 넘긴다 */
    synchronized void change(boolean on, JSONArray put, JSONArray drop) throws JSONException {
        Reminders.prefs(context).edit().putBoolean("finder", on).commit();
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            if (!on) db.delete("notes", null, null);
            else {
                for (int i = 0; i < drop.length(); i++) db.delete("notes", "id = ?", new String[] { drop.getString(i) });
                for (int i = 0; i < put.length(); i++) write(db, put.getJSONObject(i));
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        // 지운 내용이 파일에 남아 있지 않게 한다
        if (!on) db.execSQL("VACUUM");
    }

    private static void write(SQLiteDatabase db, JSONObject n) throws JSONException {
        ContentValues v = new ContentValues();
        v.put("id", n.getString("id"));
        v.put("title", n.optString("title"));
        v.put("body", n.optString("body"));
        v.put("mark", n.optString("mark"));
        v.put("edited", n.optLong("edited"));
        db.insertWithOnConflict("notes", null, v, SQLiteDatabase.CONFLICT_REPLACE);
    }

    /** 앱이 닫혀 있는 동안 드롭박스에서 받은 메모. null이면 지워진 것이다. */
    synchronized void upsert(String id, JSONObject note) throws JSONException {
        if (!on()) return;
        SQLiteDatabase db = getWritableDatabase();
        if (note == null || note.optBoolean("locked") || note.optBoolean("trashed")) db.delete("notes", "id = ?", new String[] { id });
        else write(db, toItem(note));
    }

    /** src/core/native.ts의 indexItems와 같은 모양. mark를 비워 두면 앱을 열었을 때 화면 쪽이 다시 넣는다. */
    private static JSONObject toItem(JSONObject n) throws JSONException {
        StringBuilder b = new StringBuilder(n.optString("text"));
        for (String k : new String[] { "keywords", "autoKeywords" }) {
            JSONArray a = n.optJSONArray(k);
            for (int i = 0; a != null && i < a.length(); i++) b.append(i == 0 ? '\n' : ' ').append(a.optString(i));
        }
        JSONObject paid = n.optJSONObject("ledger");
        if (paid != null) b.append('\n').append(paid.optString("item")).append('\n').append(paid.optString("read"));
        JSONArray files = n.optJSONArray("attachments");
        JSONObject derived = n.optJSONObject("derived");
        for (int i = 0; files != null && derived != null && i < files.length(); i++) {
            JSONObject d = derived.optJSONObject(files.getJSONObject(i).optString("id"));
            if (d != null) b.append('\n').append(d.optString("text")).append('\n').append(d.optString("inkText"));
        }
        if (b.length() > BODY_MAX) b.setLength(BODY_MAX);
        return new JSONObject().put("id", n.getString("id")).put("title", n.optString("title")).put("body", b.toString()).put("mark", "").put("edited", n.optLong("editedAt"));
    }

    synchronized JSONObject marks() throws JSONException {
        JSONObject r = new JSONObject();
        try (Cursor q = getReadableDatabase().rawQuery("SELECT id, mark FROM notes", null)) {
            while (q.moveToNext()) r.put(q.getString(0), q.getString(1));
        }
        return r;
    }

    static final class Hit {
        final String id;
        final String title;
        final String line;
        final long edited;

        Hit(String id, String title, String line, long edited) {
            this.id = id;
            this.title = title;
            this.line = line;
            this.edited = edited;
        }
    }

    /** 띄어 쓴 낱말이 모두 들어 있는 메모. 제목에 있는 것을 먼저, 그다음 최근에 고친 것부터 */
    synchronized List<Hit> find(String text, int limit) {
        List<Hit> hits = new ArrayList<>();
        String[] words = text.trim().split("\\s+");
        if (!on() || words[0].isEmpty()) return hits;
        StringBuilder where = new StringBuilder();
        List<String> args = new ArrayList<>();
        for (String w : words) {
            where.append(where.length() == 0 ? "" : " AND ").append("(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')");
            String like = "%" + w.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
            args.add(like);
            args.add(like);
        }
        args.add(args.get(0));
        args.add(String.valueOf(limit));
        try (Cursor q = getReadableDatabase().rawQuery(
            "SELECT id, title, body, edited FROM notes WHERE " + where + " ORDER BY title LIKE ? ESCAPE '\\' DESC, edited DESC LIMIT ?", args.toArray(new String[0]))) {
            while (q.moveToNext()) {
                String title = q.getString(1);
                String line = around(q.getString(2), words);
                hits.add(new Hit(q.getString(0), title.isEmpty() ? line : title, title.isEmpty() ? "" : line, q.getLong(3)));
            }
        }
        return hits;
    }

    /** 찾은 낱말의 앞뒤를 한 줄로 */
    private static String around(String body, String[] words) {
        String low = body.toLowerCase(Locale.ROOT);
        int at = -1;
        for (int i = 0; i < words.length && at < 0; i++) at = low.indexOf(words[i].toLowerCase(Locale.ROOT));
        int from = at < 30 ? 0 : at - 20;
        String s = body.substring(Math.min(from, body.length()), Math.min(body.length(), from + 120)).replaceAll("\\s+", " ").trim();
        return from > 0 ? "…" + s : s;
    }
}
