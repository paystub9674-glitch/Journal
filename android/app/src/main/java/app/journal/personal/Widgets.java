package app.journal.personal;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 홈 화면 위젯. 한눈에(전부), 오늘, 일정, 고정 메모 네 가지이고 어느 것에나 새 메모·사진·필기 단추가 있다.
 *
 * 할 일, 일정, 고정 메모는 앱 화면이 앞으로 여러 날 것을 미리 넘겨 두고, 알림은 Reminders가 가진 목록에서 바로 읽는다.
 * 앱이 닫혀 있는 동안 다른 기기에서 고친 메모는 SyncWorker가 note()로 알려 준다.
 */
final class Widgets {
    static final String EXTRA_KIND = "kind";
    static final String ALL = "all", TODAY = "today", PLAN = "plan", PINS = "pins";
    /** 화면에 넘길 할 일. MainActivity가 받아 앱 화면에 전한다. */
    static final String EXTRA_GO = "go";
    /** 일정을 며칠 앞까지 보일지 */
    private static final int AHEAD = 14;
    private static final int ROWS = 80;

    private Widgets() {}

    public static class All extends Base { public All() { super(ALL); } }
    public static class Today extends Base { public Today() { super(TODAY); } }
    public static class Plan extends Base { public Plan() { super(PLAN); } }
    public static class Pins extends Base { public Pins() { super(PINS); } }

    private static Class<?> classOf(String kind) {
        return kind.equals(ALL) ? All.class : kind.equals(TODAY) ? Today.class : kind.equals(PLAN) ? Plan.class : Pins.class;
    }

    abstract static class Base extends AppWidgetProvider {
        private final String kind;

        Base(String kind) {
            this.kind = kind;
        }

        @Override
        public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
            for (int id : ids) m.updateAppWidget(id, frame(c, kind, id));
            m.notifyAppWidgetViewDataChanged(ids, R.id.list);
            armMidnight(c);
        }
    }

    /** 홈 화면에 놓을지 휴대폰이 묻는다 */
    static boolean pin(Context c, String kind) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        return m != null && m.isRequestPinAppWidgetSupported() && m.requestPinAppWidget(new ComponentName(c, classOf(kind)), null, null);
    }

    /* ---------- 자료 ---------- */
    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("widget", Context.MODE_PRIVATE);
    }

    private static JSONArray list(Context c, String key) {
        try {
            return new JSONArray(prefs(c).getString(key, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    /** 앱 화면이 아는 전체로 바꾼다 */
    static synchronized void replaceAll(Context c, JSONArray items, JSONArray pins) {
        prefs(c).edit().putString("items", items.toString()).putString("pins", pins.toString()).putBoolean("fed", true).commit();
        refresh(c);
    }

    /** 다른 기기에서 고친 메모 하나를 반영한다. 화면은 이어서 부르는 Reminders.tick이 다시 그린다. */
    static synchronized void note(Context c, String id, JSONObject n) throws JSONException {
        boolean gone = n == null || n.optBoolean("trashed");
        boolean locked = !gone && n.optBoolean("locked");
        String name = gone ? "" : nameOf(n), text = gone || locked ? "" : n.optString("text");
        JSONArray items = new JSONArray(), was = list(c, "items");
        for (int i = 0; i < was.length(); i++) {
            JSONObject x = was.getJSONObject(i);
            // 본문에 적힌 날짜는 화면이 있어야 읽는다. 그 줄이 그대로 남아 있으면 그대로 둔다.
            if (!id.equals(x.optString("note")) || (x.optString("kind").equals("text") && !gone && text.contains(x.optString("title")))) items.put(x);
        }
        JSONArray todos = gone ? null : n.optJSONArray("todos");
        for (int i = 0; todos != null && i < todos.length(); i++) {
            JSONObject t = todos.getJSONObject(i);
            String what = t.optString("text");
            JSONObject x = new JSONObject().put("note", id).put("kind", "todo").put("date", t.getString("date")).put("title", what.isEmpty() ? name : what).put("done", t.optBoolean("done"));
            if (!t.optString("time").isEmpty()) x.put("time", t.getString("time"));
            if (!what.isEmpty()) x.put("from", name);
            items.put(x);
        }
        JSONArray pins = new JSONArray(), old = list(c, "pins");
        boolean pinned = !gone && n.optBoolean("pinned") && !n.optBoolean("archived");
        if (pinned) pins.put(new JSONObject().put("id", id).put("title", name).put("body", bodyOf(text, name)));
        for (int i = 0; i < old.length(); i++) if (!id.equals(old.getJSONObject(i).optString("id"))) pins.put(old.getJSONObject(i));
        prefs(c).edit().putString("items", items.toString()).putString("pins", pins.toString()).commit();
    }

    /** src/core/calendar.ts의 nameOf와 같다 */
    private static String nameOf(JSONObject n) {
        String t = n.optString("title").trim();
        if (!t.isEmpty()) return t;
        if (n.optBoolean("locked")) return "잠겨진 메모";
        for (String l : n.optString("text").split("\n")) if (!l.trim().isEmpty()) return l.trim().length() > 80 ? l.trim().substring(0, 80) : l.trim();
        return "메모";
    }

    /** src/core/native.ts의 widgetPins와 같다. 제목으로 쓴 첫 줄은 되풀이하지 않는다. */
    private static String bodyOf(String text, String name) {
        String b = text.trim();
        if (b.startsWith(name)) b = b.substring(name.length());
        b = b.replaceAll("\\s*\n\\s*", "\n").trim();
        return b.length() > 200 ? b.substring(0, 200) : b;
    }

    /* ---------- 줄 ---------- */
    static final class Row {
        static final int HEAD = 0, ITEM = 1, PIN = 2, NONE = 3;
        final int type;
        String time = "", title = "", sub = "", note = "";
        /** 날짜가 지났거나 울렸는데 아직 확인하지 않은 것 */
        boolean late;
        private String order = "";

        Row(int type, String title) {
            this.type = type;
            this.title = title;
        }

        @Override
        public String toString() {
            return type == HEAD ? "# " + title : (late ? "!" : "") + (time.isEmpty() ? "" : time + " ") + title + (sub.isEmpty() ? "" : " / " + sub.replace("\n", " "));
        }
    }

    private static String day(long t) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date(t));
    }

    private static String clock(long t) {
        return new SimpleDateFormat("HH:mm", Locale.US).format(new Date(t));
    }

    /** @param k 오늘부터 며칠 뒤 */
    private static long dayStart(long now, int k) {
        Calendar d = Calendar.getInstance();
        d.setTimeInMillis(now);
        d.set(Calendar.HOUR_OF_DAY, 0);
        d.set(Calendar.MINUTE, 0);
        d.set(Calendar.SECOND, 0);
        d.set(Calendar.MILLISECOND, 0);
        d.add(Calendar.DAY_OF_MONTH, k);
        return d.getTimeInMillis();
    }

    static List<Row> rows(Context c, String kind, long now) {
        List<Row> out = new ArrayList<>();
        try {
            if (kind.equals(TODAY)) out.addAll(today(c, now));
            if (kind.equals(PLAN)) out.addAll(plan(c, now, 0));
            if (kind.equals(PINS)) out.addAll(pins(c));
            if (kind.equals(ALL)) {
                List<Row> t = today(c, now), p = plan(c, now, 1), n = pins(c);
                out.add(new Row(Row.HEAD, "오늘"));
                if (t.isEmpty()) out.add(new Row(Row.NONE, "알림과 할 일이 없습니다"));
                out.addAll(t);
                out.addAll(p);
                if (!n.isEmpty()) out.add(new Row(Row.HEAD, "고정 메모"));
                out.addAll(n);
            }
        } catch (JSONException e) {
            // 읽지 못하면 비워 두고, 앱을 열 때 새로 받는다
            out.clear();
        }
        return out.size() > ROWS ? out.subList(0, ROWS) : out;
    }

    private static List<Row> today(Context c, long now) throws JSONException {
        List<Row> out = new ArrayList<>();
        long start = dayStart(now, 0), end = dayStart(now, 1);
        JSONObject bells = Reminders.items(c);
        for (String id : Reminders.keys(bells)) {
            JSONObject b = bells.getJSONObject(id);
            long fired = b.optLong("firedAt");
            if (fired > 0) out.add(bell(id, b, fired, true, fired < start));
            for (long t : times(b, now, end)) if (t != fired) out.add(bell(id, b, t, false, false));
        }
        String date = day(now);
        JSONArray items = list(c, "items");
        for (int i = 0; i < items.length(); i++) {
            JSONObject x = items.getJSONObject(i);
            int d = x.getString("date").compareTo(date);
            if (x.optBoolean("done") || d > 0 || (d < 0 && !x.has("done"))) continue;
            Row r = row(x);
            if (d < 0) {
                r.late = true;
                r.time = shortDay(x.getString("date"));
                r.order = "0" + x.getString("date");
            }
            out.add(r);
        }
        return sort(out);
    }

    /** 오늘 뒤로 며칠의 일정. 비어 있는 날은 건너뛴다. */
    private static List<Row> plan(Context c, long now, int from) throws JSONException {
        List<Row> out = new ArrayList<>();
        JSONArray items = list(c, "items");
        JSONObject bells = Reminders.items(c);
        for (int k = from; k < AHEAD; k++) {
            long start = dayStart(now, k), end = dayStart(now, k + 1);
            String date = day(start);
            List<Row> day = new ArrayList<>();
            for (String id : Reminders.keys(bells))
                for (long t : times(bells.getJSONObject(id), Math.max(start - 1, k == 0 ? now : 0), end)) day.add(bell(id, bells.getJSONObject(id), t, false, false));
            for (int i = 0; i < items.length(); i++) if (items.getJSONObject(i).getString("date").equals(date) && !items.getJSONObject(i).optBoolean("done")) day.add(row(items.getJSONObject(i)));
            if (day.isEmpty()) continue;
            out.add(new Row(Row.HEAD, (k == 0 ? "오늘 " : k == 1 ? "내일 " : "") + new SimpleDateFormat("M월 d일 (E)", Locale.KOREAN).format(new Date(start))));
            out.addAll(sort(day));
        }
        return out;
    }

    /** after보다 뒤이고 end보다 앞인 때에 울릴 시각 */
    private static List<Long> times(JSONObject b, long after, long end) {
        List<Long> out = new ArrayList<>();
        long at = b.optLong("at"), snooze = b.optLong("snoozeAt");
        if (snooze > after && snooze < end) out.add(snooze);
        String repeat = b.optString("repeat", "none");
        JSONObject rule = b.optJSONObject("rule");
        for (long t = at > after ? at : at > 0 ? Repeats.nextAfter(b.optLong("start", at), repeat, rule, after) : 0; t > 0 && t < end; t = Repeats.nextAfter(b.optLong("start", at), repeat, rule, t))
            if (t != snooze) out.add(t);
        return out;
    }

    private static Row bell(String id, JSONObject b, long t, boolean late, boolean old) {
        Row r = new Row(Row.ITEM, b.optString("title"));
        r.note = id;
        r.late = late;
        r.time = old ? shortDay(day(t)) : clock(t);
        r.order = old ? "0" + day(t) : "1" + clock(t);
        return r;
    }

    private static Row row(JSONObject x) throws JSONException {
        Row r = new Row(Row.ITEM, x.getString("title"));
        r.note = x.optString("note");
        r.sub = x.optString("from");
        r.time = x.optString("time");
        boolean whole = r.time.isEmpty() && x.optString("kind").equals("event");
        // 하루 종일인 일정은 맨 위, 시각이 없는 할 일은 맨 아래
        r.order = "1" + (!r.time.isEmpty() ? r.time : whole ? "" : "99");
        if (whole) r.time = "종일";
        return r;
    }

    private static List<Row> sort(List<Row> l) {
        Collections.sort(l, Comparator.<Row, String>comparing((r) -> r.order).thenComparing((r) -> r.title));
        return l;
    }

    private static String shortDay(String date) {
        return Integer.parseInt(date.substring(5, 7)) + "/" + Integer.parseInt(date.substring(8, 10));
    }

    private static List<Row> pins(Context c) throws JSONException {
        List<Row> out = new ArrayList<>();
        JSONArray a = list(c, "pins");
        for (int i = 0; i < a.length(); i++) {
            Row r = new Row(Row.PIN, a.getJSONObject(i).getString("title"));
            r.sub = a.getJSONObject(i).optString("body");
            r.note = a.getJSONObject(i).getString("id");
            out.add(r);
        }
        return out;
    }

    /* ---------- 그리기 ---------- */
    static void refresh(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        // 위젯을 쓸 수 없는 기기도 있다
        if (m == null) return;
        boolean any = false;
        for (String kind : new String[] {ALL, TODAY, PLAN, PINS}) {
            int[] ids = m.getAppWidgetIds(new ComponentName(c, classOf(kind)));
            if (ids == null || ids.length == 0) continue;
            any = true;
            // 머리의 날짜도 바뀌므로 틀부터 다시 그린다
            for (int id : ids) m.updateAppWidget(id, frame(c, kind, id));
            m.notifyAppWidgetViewDataChanged(ids, R.id.list);
        }
        if (any) armMidnight(c);
    }

    /** 날이 바뀌면 다시 그린다. 자는 휴대폰을 깨우지는 않는다. */
    private static void armMidnight(Context c) {
        PendingIntent pi = PendingIntent.getBroadcast(c, 2, new Intent(c, TickReceiver.class).setAction("midnight"), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        c.getSystemService(AlarmManager.class).set(AlarmManager.RTC, dayStart(System.currentTimeMillis(), 1) + 2000, pi);
    }

    static RemoteViews frame(Context c, String kind, int id) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        String date = new SimpleDateFormat("M월 d일 (E)", Locale.KOREAN).format(new Date());
        v.setTextViewText(R.id.title, kind.equals(PLAN) ? "일정" : kind.equals(PINS) ? "고정 메모" : kind.equals(TODAY) ? "오늘 " + date : date);
        v.setTextViewText(R.id.empty, !prefs(c).getBoolean("fed", false) ? "Journal을 한 번 열면 여기에 나타납니다"
            : kind.equals(PLAN) ? "2주 안에 잡힌 일정이 없습니다" : kind.equals(PINS) ? "고정한 메모가 없습니다" : "오늘 알림과 할 일이 없습니다");
        v.setEmptyView(R.id.list, R.id.empty);
        // 주소가 달라야 위젯마다 따로 자료를 받는다
        v.setRemoteAdapter(R.id.list, new Intent(c, WidgetService.class).putExtra(EXTRA_KIND, kind).setData(Uri.parse("journal://widget/" + kind + "/" + id)));
        v.setOnClickPendingIntent(R.id.title, go(c, kind.equals(PLAN) ? "calendar" : "home"));
        v.setOnClickPendingIntent(R.id.add_note, go(c, "text"));
        v.setOnClickPendingIntent(R.id.add_pen, go(c, "draw"));
        v.setOnClickPendingIntent(R.id.add_photo, PendingIntent.getActivity(c, 0,
            new Intent(c, SnapActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        // 누른 줄이 어느 메모인지는 줄마다 채워 넣으므로 이것만은 바꿀 수 있어야 한다. 갈 곳은 이 앱의 화면으로 못 박혀 있다.
        int open = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
        v.setPendingIntentTemplate(R.id.list, PendingIntent.getActivity(c, 0, screen(c).setAction("widget:row"), open));
        return v;
    }

    private static Intent screen(Context c) {
        return new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }

    private static PendingIntent go(Context c, String what) {
        return PendingIntent.getActivity(c, 0, screen(c).setAction("widget:" + what).putExtra(EXTRA_GO, what), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static RemoteViews view(Context c, Row r) {
        int layout = r.type == Row.HEAD ? R.layout.widget_head : r.type == Row.PIN ? R.layout.widget_pin : r.type == Row.NONE ? R.layout.widget_none : R.layout.widget_row;
        RemoteViews v = new RemoteViews(c.getPackageName(), layout);
        v.setTextViewText(R.id.row_title, r.title);
        if (r.type == Row.ITEM) {
            v.setTextViewText(R.id.row_time, r.late ? "" : r.time);
            v.setTextViewText(R.id.row_late, r.late ? r.time : "");
            v.setViewVisibility(R.id.row_late, r.late ? View.VISIBLE : View.GONE);
            v.setViewVisibility(R.id.row_time, r.late ? View.GONE : View.VISIBLE);
        }
        if (r.type == Row.ITEM || r.type == Row.PIN) {
            v.setTextViewText(R.id.row_sub, r.sub);
            v.setViewVisibility(R.id.row_sub, r.sub.isEmpty() ? View.GONE : View.VISIBLE);
        }
        Intent to = new Intent();
        if (!r.note.isEmpty()) to.putExtra(Reminders.EXTRA_ID, r.note);
        else to.putExtra(EXTRA_GO, "calendar");
        v.setOnClickFillInIntent(R.id.row, to);
        return v;
    }
}
