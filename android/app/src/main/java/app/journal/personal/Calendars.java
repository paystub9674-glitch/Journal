package app.journal.personal;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;
import android.provider.CalendarContract.Events;
import android.text.TextUtils;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 휴대폰에 동기화된 구글·삼성 캘린더를 읽고 고친다. 다른 기기는 여기서 만든 달력 파일(/Journal/calendar)을 보고,
 * 그 기기에서 고친 것은 지시 파일(/Journal/calendar/edits)로 받아 옮긴다. 지시의 모양은 src/core/ics.ts의 EventEdit과 같다.
 */
final class Calendars {
    static final String EDITS = "/journal/calendar/edits/";
    private static final String[] NEEDS = {Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR};
    private static final long DAY = 86_400_000L;
    private static final String LOCAL = "휴대폰에만 있는 캘린더";
    /** 메모가 아주 긴 일정(화상 회의 안내 등)은 여기까지만 나눈다 */
    private static final int NOTE_MAX = 2000;
    private static final Pattern LENGTH = Pattern.compile("([+-]?)P(?:(\\d+)W)?(?:(\\d+)D)?T?(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?");
    private static final Set<String> ZONES = new HashSet<>(Arrays.asList(TimeZone.getAvailableIDs()));

    private Calendars() {}

    static boolean allowed(Context c) {
        for (String p : NEEDS) if (c.checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) return false;
        return true;
    }

    /* ---------- 읽기 ---------- */
    static final class Cal {
        /** 드롭박스와 화면에서 쓰는 이름표. 같은 구글 캘린더는 어느 기기에서나 같다. */
        String id;
        long row;
        String name;
        String owner;
        /** 동기화하는 계정. 휴대폰에만 있는 캘린더면 빈 글 */
        String account;
        String color;
        boolean edit;
        boolean shown;
    }

    static List<Cal> list(Context c) {
        return list(c, Set.of());
    }

    /** @param off 설정에서 감춘 계정. 두 계정이 함께 쓰는 캘린더는 감추지 않은 계정의 것으로 나온다 */
    static List<Cal> list(Context c, Collection<String> off) {
        List<Cal> out = new ArrayList<>();
        String[] cols = {
            CalendarContract.Calendars._ID, CalendarContract.Calendars.ACCOUNT_TYPE, CalendarContract.Calendars.ACCOUNT_NAME, CalendarContract.Calendars.OWNER_ACCOUNT,
            CalendarContract.Calendars.CALENDAR_DISPLAY_NAME, CalendarContract.Calendars.CALENDAR_COLOR, CalendarContract.Calendars.CALENDAR_ACCESS_LEVEL,
            CalendarContract.Calendars.VISIBLE, CalendarContract.Calendars.SYNC_EVENTS, CalendarContract.Calendars.NAME
        };
        try (Cursor q = c.getContentResolver().query(CalendarContract.Calendars.CONTENT_URI, cols, null, null, CalendarContract.Calendars._ID)) {
            while (q != null && q.moveToNext()) {
                String type = text(q, 1), account = text(q, 2), owner = text(q, 3), name = text(q, 4);
                boolean local = CalendarContract.ACCOUNT_TYPE_LOCAL.equals(type);
                if (off.contains(local ? "" : account)) continue;
                // 동기화를 끈 캘린더에는 옛 일정만 남아 있다
                if (!local && q.getInt(8) == 0) continue;
                Cal x = new Cal();
                x.row = q.getLong(0);
                x.name = name.isEmpty() ? account : name;
                // 구글 계정의 주 캘린더는 이름이 계정과 같다
                x.owner = owner.isEmpty() ? account : owner;
                x.account = local ? "" : account;
                x.color = color(q.getInt(5));
                x.edit = q.getInt(6) >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR;
                x.shown = q.getInt(7) != 0;
                x.id = "p" + sha(local ? "local|" + device(c) + "|" + x.row : "com.google".equals(type) ? "google|" + x.owner.toLowerCase(Locale.ROOT) : type + "|" + account + "|" + owner + "|" + text(q, 9)).substring(0, 20);
                // 두 계정이 함께 쓰는 캘린더는 고칠 수 있는 쪽 하나만 둔다
                Cal same = null;
                for (Cal o : out) if (o.id.equals(x.id)) same = o;
                if (same != null && (same.edit || !x.edit)) continue;
                out.remove(same);
                out.add(x);
            }
        }
        return out;
    }

    private static final String[] COLS = {
        Events._ID, Events._SYNC_ID, Events.ORIGINAL_ID, Events.ORIGINAL_SYNC_ID, Events.ORIGINAL_INSTANCE_TIME, Events.ORIGINAL_ALL_DAY, Events.TITLE, Events.EVENT_LOCATION,
        Events.DESCRIPTION, Events.DTSTART, Events.DTEND, Events.DURATION, Events.EVENT_TIMEZONE, Events.ALL_DAY, Events.RRULE, Events.RDATE, Events.EXDATE, Events.STATUS, Events.EVENT_COLOR
    };

    /** 캘린더 하나를 달력 파일로. 기기가 달라도 같은 일정이면 같은 글이 나오게 차례를 맞춘다. */
    static String ics(Context c, Cal cal, Map<Long, String> bells) {
        List<String> out = new ArrayList<>();
        try (Cursor q = c.getContentResolver().query(Events.CONTENT_URI, COLS, Events.CALENDAR_ID + "=? AND " + Events.DELETED + "=0", new String[] {String.valueOf(cal.row)}, null)) {
            while (q != null && q.moveToNext()) {
                String e = event(c, q, bells.get(q.getLong(0)));
                if (e != null) out.add(e);
            }
        }
        Collections.sort(out);
        return "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Journal//Android//KO\r\nX-WR-CALNAME:" + esc(cal.name) + "\r\n" + TextUtils.join("", out) + "END:VCALENDAR\r\n";
    }

    private static String event(Context c, Cursor q, String bells) {
        boolean one = !text(q, 3).isEmpty() || !text(q, 2).isEmpty();
        boolean off = !q.isNull(17) && q.getInt(17) == Events.STATUS_CANCELED;
        if (q.isNull(9) || (off && !one)) return null;
        boolean day = q.getInt(13) != 0;
        String zone = text(q, 12);
        String uid = one ? (text(q, 3).isEmpty() ? local(c, q.getLong(2)) : text(q, 3)) : text(q, 1).isEmpty() ? local(c, q.getLong(0)) : text(q, 1);
        StringBuilder b = new StringBuilder("BEGIN:VEVENT\r\nUID:").append(esc(uid)).append("\r\n");
        if (one) b.append("RECURRENCE-ID").append(when(q.getLong(4), q.getInt(5) != 0, "")).append("\r\n");
        long start = q.getLong(9);
        long end = !q.isNull(10) ? q.getLong(10) : start + length(text(q, 11), day);
        if (day) end = Math.max(end, start + DAY);
        b.append("DTSTART").append(when(start, day, zone)).append("\r\nDTEND").append(when(Math.max(end, start), day, zone)).append("\r\n");
        if (off) b.append("STATUS:CANCELLED\r\n");
        line(b, "SUMMARY", text(q, 6));
        line(b, "LOCATION", text(q, 7));
        String note = text(q, 8).trim();
        line(b, "DESCRIPTION", note.length() > NOTE_MAX ? note.substring(0, NOTE_MAX) : note);
        if (note.length() > NOTE_MAX) b.append("X-JOURNAL-CUT:1\r\n");
        if (bells != null) b.append("X-JOURNAL-ALARM:").append(bells).append("\r\n");
        if (!q.isNull(18) && q.getInt(18) != 0) b.append("X-JOURNAL-COLOR:").append(color(q.getInt(18))).append("\r\n");
        if (!one) {
            for (String r : text(q, 14).split("\\n")) {
                if (r.trim().isEmpty()) continue;
                // 하루 종일 일정은 끝나는 날에도 시각을 적지 않아야 마지막 날이 빠지지 않는다
                b.append("RRULE:").append(day ? r.trim().replaceAll("(?i)(UNTIL=\\d{8})T\\d{6}Z?", "$1") : r.trim()).append("\r\n");
            }
            dates(b, "RDATE", text(q, 15), day);
            dates(b, "EXDATE", text(q, 16), day);
        }
        return b.append("END:VEVENT\r\n").toString();
    }

    /** 일정마다 걸린 알림. 시작하기 몇 분 전인지를 작은 것부터 적는다. 메일로 오는 알림은 넣지 않는다. */
    static Map<Long, String> bells(Context c) {
        Map<Long, TreeSet<Integer>> all = new HashMap<>();
        try (Cursor q = c.getContentResolver().query(CalendarContract.Reminders.CONTENT_URI,
            new String[] {CalendarContract.Reminders.EVENT_ID, CalendarContract.Reminders.MINUTES, CalendarContract.Reminders.METHOD}, null, null, null)) {
            while (q != null && q.moveToNext()) {
                if (!alert(q.getInt(2)) || q.getInt(1) == CalendarContract.Reminders.MINUTES_DEFAULT) continue;
                all.computeIfAbsent(q.getLong(0), (k) -> new TreeSet<>()).add(q.getInt(1));
            }
        }
        Map<Long, String> out = new HashMap<>();
        for (Map.Entry<Long, TreeSet<Integer>> e : all.entrySet()) out.put(e.getKey(), TextUtils.join(" ", e.getValue()));
        return out;
    }

    private static boolean alert(int method) {
        return method == CalendarContract.Reminders.METHOD_ALERT || method == CalendarContract.Reminders.METHOD_DEFAULT;
    }

    /** 고른 알림으로 바꾼다. 지시에 알림이 없으면 걸려 있던 것을 그대로 둔다. */
    private static boolean ring(ContentResolver r, long row, JSONObject set) throws JSONException {
        JSONArray want = set.optJSONArray("alarms");
        if (want == null || row <= 0) return row > 0;
        r.delete(CalendarContract.Reminders.CONTENT_URI, CalendarContract.Reminders.EVENT_ID + "=? AND " + CalendarContract.Reminders.METHOD + " IN (" + CalendarContract.Reminders.METHOD_ALERT + "," + CalendarContract.Reminders.METHOD_DEFAULT + ")", new String[] {String.valueOf(row)});
        for (int i = 0; i < want.length(); i++) {
            ContentValues v = new ContentValues();
            v.put(CalendarContract.Reminders.EVENT_ID, row);
            v.put(CalendarContract.Reminders.MINUTES, want.getInt(i));
            v.put(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT);
            r.insert(CalendarContract.Reminders.CONTENT_URI, v);
        }
        return true;
    }

    /** 안드로이드는 '시간대;날짜,날짜'로 적어 둔다 */
    private static void dates(StringBuilder b, String name, String v, boolean day) {
        for (String l : v.split("\\n")) {
            l = l.trim();
            if (l.isEmpty()) continue;
            int cut = l.indexOf(';');
            String zone = cut < 0 ? "" : l.substring(0, cut);
            String list = l.substring(cut + 1);
            if (day || !list.contains("T")) b.append(name).append(";VALUE=DATE:").append(list.replaceAll("T\\d{6}Z?", ""));
            else b.append(name).append(zone.isEmpty() || list.contains("Z") ? "" : ";TZID=" + zone).append(':').append(list);
            b.append("\r\n");
        }
    }

    private static String when(long ms, boolean day, String zone) {
        if (day) return ";VALUE=DATE:" + stamp("yyyyMMdd", "UTC", ms);
        boolean known = ZONES.contains(zone) && !zone.equals("UTC");
        return known ? ";TZID=" + zone + ":" + stamp("yyyyMMdd'T'HHmmss", zone, ms) : ":" + stamp("yyyyMMdd'T'HHmmss'Z'", "UTC", ms);
    }

    private static String stamp(String shape, String zone, long ms) {
        SimpleDateFormat f = new SimpleDateFormat(shape, Locale.ROOT);
        f.setTimeZone(TimeZone.getTimeZone(zone));
        return f.format(new Date(ms));
    }

    /** 'P3600S', 'P1D', 'PT1H30M'처럼 적힌 길이. 없으면 하루 종일은 하루, 아니면 0 */
    static long length(String v, boolean day) {
        Matcher m = LENGTH.matcher(v);
        if (!m.matches()) return day ? DAY : 0;
        long s = 0;
        long[] unit = {604_800, 86_400, 3600, 60, 1};
        for (int i = 0; i < unit.length; i++) if (m.group(i + 2) != null) s += Long.parseLong(m.group(i + 2)) * unit[i];
        return Math.max(0, "-".equals(m.group(1)) ? 0 : s * 1000);
    }

    private static void line(StringBuilder b, String name, String v) {
        if (!v.trim().isEmpty()) b.append(name).append(':').append(esc(v.trim())).append("\r\n");
    }

    private static String esc(String v) {
        return v.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replaceAll("\r\n|\r|\n", "\\\\n").replaceAll("[\\x00-\\x08\\x0b-\\x1f]", "");
    }

    private static String text(Cursor q, int i) {
        String v = q.getString(i);
        return v == null ? "" : v;
    }

    private static String color(int v) {
        return String.format(Locale.ROOT, "#%06x", v & 0xffffff);
    }

    static String sha(String s) {
        try {
            StringBuilder b = new StringBuilder();
            for (byte x : MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8))) b.append(String.format("%02x", x));
            return b.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** 아직 구글에 올라가지 않아 이름표가 없는 일정은 이 기기의 번호로 부른다 */
    private static String local(Context c, long row) {
        return "local-" + device(c) + "-" + row;
    }

    private static synchronized String device(Context c) {
        SharedPreferences p = Reminders.prefs(c);
        String d = p.getString("calDevice", null);
        if (d == null) p.edit().putString("calDevice", d = UUID.randomUUID().toString().substring(0, 8)).commit();
        return d;
    }

    /**
     * 화면에 넘길 캘린더들. have의 표시와 같으면 일정은 빼고 넘긴다.
     * @param drop 목록에서 뺀 캘린더. 읽지도 나누지도 않는다.
     * @param off 감춘 계정. 그 계정의 캘린더는 읽지도 나누지도 않는다.
     */
    static JSONArray read(Context c, JSONObject have, Collection<String> drop, Collection<String> off) throws JSONException {
        JSONArray out = new JSONArray();
        JSONObject marks = new JSONObject();
        Map<Long, String> bells = bells(c);
        for (Cal x : list(c, off)) {
            if (drop.contains(x.id)) continue;
            String text = ics(c, x, bells);
            String mark = sha(text);
            marks.put(x.id, mark);
            out.put(new JSONObject().put("id", x.id).put("name", x.name).put("owner", x.owner).put("account", x.account).put("edit", x.edit).put("color", x.color).put("shown", x.shown)
                .put("mark", mark).put("text", mark.equals(have.optString(x.id)) ? null : text));
        }
        Reminders.prefs(c).edit().putString("calMarks", marks.toString()).putStringSet("calOff", new HashSet<>(off)).commit();
        return out;
    }

    /* ---------- 고치기 ---------- */
    /** 캘린더에 옮긴다. 그 캘린더나 일정이 이 기기에 없으면 false */
    static boolean apply(Context c, JSONObject e) throws JSONException {
        Cal cal = null;
        for (Cal x : list(c)) if (x.id.equals(e.getString("feed"))) cal = x;
        if (cal == null || !cal.edit) return false;
        ContentResolver r = c.getContentResolver();
        String op = e.getString("op"), scope = e.optString("scope", "all"), uid = e.getString("uid");
        JSONObject set = e.optJSONObject("set");
        if (op.equals("add")) {
            if (find(c, cal, uid) > 0) return true;
            // 옮기고 나서 적어 두기 전에 꺼졌으면 같은 지시를 두 번 받는다
            long same = first(r, Events.CALENDAR_ID + "=? AND " + Events.TITLE + "=? AND " + Events.DTSTART + "=? AND " + Events.DELETED + "=0", cal.row, set.getString("title"), set.getLong("start"));
            long row = same > 0 ? same : insert(r, cal, set);
            ring(r, row, set);
            if (row > 0) made(c, uid, row);
            return row > 0;
        }
        long begin = e.optLong("begin");
        long row = find(c, cal, uid);
        if (row <= 0) {
            // 여러 번 되풀이되는 모임에 한 번만 초대받은 일정처럼 원래 일정이 없는 것
            row = first(r, Events.CALENDAR_ID + "=? AND " + Events.ORIGINAL_SYNC_ID + "=? AND " + Events.ORIGINAL_INSTANCE_TIME + "=? AND " + Events.DELETED + "=0", cal.row, uid, begin);
            if (row <= 0) return op.equals("del");
            if (op.equals("del")) return r.delete(at(row), null, null) > 0;
            return r.update(at(row), values(set, false), null, null) > 0 && ring(r, row, set);
        }
        long start = 0;
        boolean day = false;
        String rule = "", sync = "", status = "";
        try (Cursor q = r.query(at(row), new String[] {Events.DTSTART, Events.ALL_DAY, Events.RRULE, Events._SYNC_ID, Events.STATUS}, null, null, null)) {
            if (q == null || !q.moveToFirst()) return false;
            start = q.getLong(0);
            day = q.getInt(1) != 0;
            rule = text(q, 2);
            sync = text(q, 3);
            status = text(q, 4);
        }
        if (rule.isEmpty() || scope.equals("all") || (scope.equals("rest") && start >= begin)) {
            if (op.equals("del")) return r.delete(at(row), null, null) > 0;
            return r.update(at(row), values(set, true), null, null) > 0 && ring(r, row, set);
        }
        if (scope.equals("one")) {
            long have = exception(r, row, sync, begin);
            ContentValues v = op.equals("del") ? new ContentValues() : values(set, false);
            v.put(Events.STATUS, op.equals("del") ? Events.STATUS_CANCELED : Events.STATUS_CONFIRMED);
            if (have > 0) return r.update(at(have), v, null, null) > 0 && (op.equals("del") || ring(r, have, set));
            if (!op.equals("del")) length(v, set);
            v.put(Events.ORIGINAL_INSTANCE_TIME, begin);
            Uri u = r.insert(ContentUris.withAppendedId(Events.CONTENT_EXCEPTION_URI, row), v);
            return u != null && (op.equals("del") || ring(r, ContentUris.parseId(u), set));
        }
        // 이후 모두: 원래 일정은 그 전까지로 자르고, 고친 것은 새 일정으로 잇는다
        List<Long> later = new ArrayList<>();
        try (Cursor q = r.query(Events.CONTENT_URI, new String[] {Events._ID}, "(" + Events.ORIGINAL_ID + "=? OR (" + Events.ORIGINAL_SYNC_ID + "=? AND " + Events.ORIGINAL_SYNC_ID + "<>'')) AND " + Events.ORIGINAL_INSTANCE_TIME + ">=? AND " + Events.DELETED + "=0",
            new String[] {String.valueOf(row), sync, String.valueOf(begin)}, null)) {
            while (q != null && q.moveToNext()) later.add(q.getLong(0));
        }
        if (op.equals("set")) {
            long next = -1;
            if (!set.isNull("rrule") && !status.isEmpty()) {
                // 초대한 사람과 알림까지 새 일정으로 옮겨 준다
                ContentValues v = values(set, false);
                length(v, set);
                v.put(Events.RRULE, set.getString("rrule"));
                v.put(Events.STATUS, Events.STATUS_CONFIRMED);
                v.put(Events.ORIGINAL_INSTANCE_TIME, begin);
                try {
                    Uri u = r.insert(ContentUris.withAppendedId(Events.CONTENT_EXCEPTION_URI, row), v);
                    if (u != null) next = ContentUris.parseId(u);
                } catch (RuntimeException x) {
                    // 제조사가 고친 캘린더가 받지 않으면 아래에서 직접 나눈다
                }
            }
            if (next <= 0) {
                next = insert(r, cal, set);
                if (next <= 0) return false;
                remind(r, row, next);
            }
            ring(r, next, set);
            made(c, e.getString("id"), next);
        }
        ContentValues v = new ContentValues();
        v.put(Events.DTSTART, start);
        v.put(Events.RRULE, cut(rule, begin, day));
        r.update(at(row), v, null, null);
        for (long x : later) r.delete(at(x), null, null);
        return true;
    }

    /** 이 때부터는 되풀이하지 않는 규칙. src/core/ics.ts의 cutRule과 같다. */
    static String cut(String rule, long begin, boolean day) {
        List<String> keep = new ArrayList<>();
        for (String p : rule.split("\\n")[0].split(";")) if (!p.isEmpty() && !p.toUpperCase(Locale.ROOT).matches("(COUNT|UNTIL)=.*")) keep.add(p);
        keep.add("UNTIL=" + (day ? stamp("yyyyMMdd", "UTC", begin - DAY) : stamp("yyyyMMdd'T'HHmmss'Z'", "UTC", begin - 1000)));
        return TextUtils.join(";", keep);
    }

    /** @param whole 되풀이 규칙과 끝나는 때까지 */
    private static ContentValues values(JSONObject s, boolean whole) throws JSONException {
        ContentValues v = new ContentValues();
        boolean day = s.getBoolean("allDay");
        long start = s.getLong("start"), end = s.getLong("end");
        v.put(Events.TITLE, s.getString("title"));
        v.put(Events.EVENT_LOCATION, s.optString("where"));
        if (s.has("note")) v.put(Events.DESCRIPTION, s.getString("note"));
        v.put(Events.DTSTART, start);
        v.put(Events.ALL_DAY, day ? 1 : 0);
        v.put(Events.EVENT_TIMEZONE, day ? "UTC" : s.optString("zone", TimeZone.getDefault().getID()));
        if (whole && !s.isNull("rrule")) {
            v.put(Events.RRULE, s.getString("rrule"));
            length(v, s);
            v.putNull(Events.DTEND);
        } else {
            if (whole) {
                v.putNull(Events.RRULE);
                v.putNull(Events.DURATION);
            }
            v.put(Events.DTEND, end);
        }
        return v;
    }

    /** 되풀이되는 일정은 끝나는 때 대신 길이를 적어야 한다 */
    private static void length(ContentValues v, JSONObject s) throws JSONException {
        long ms = s.getLong("end") - s.getLong("start");
        v.remove(Events.DTEND);
        v.put(Events.DURATION, s.getBoolean("allDay") ? "P" + Math.max(1, ms / DAY) + "D" : "P" + ms / 1000 + "S");
    }

    private static long insert(ContentResolver r, Cal cal, JSONObject set) throws JSONException {
        ContentValues v = values(set, true);
        v.put(Events.CALENDAR_ID, cal.row);
        v.put(Events.STATUS, Events.STATUS_CONFIRMED);
        for (String k : new String[] {Events.RRULE, Events.DURATION, Events.DTEND}) if (v.get(k) == null) v.remove(k);
        Uri u = r.insert(Events.CONTENT_URI, v);
        return u == null ? -1 : ContentUris.parseId(u);
    }

    /** 원래 일정에 걸어 둔 알림을 새 일정에도 건다 */
    private static void remind(ContentResolver r, long from, long to) {
        try (Cursor q = r.query(CalendarContract.Reminders.CONTENT_URI, new String[] {CalendarContract.Reminders.MINUTES, CalendarContract.Reminders.METHOD},
            CalendarContract.Reminders.EVENT_ID + "=?", new String[] {String.valueOf(from)}, null)) {
            while (q != null && q.moveToNext()) {
                ContentValues v = new ContentValues();
                v.put(CalendarContract.Reminders.EVENT_ID, to);
                v.put(CalendarContract.Reminders.MINUTES, q.getInt(0));
                v.put(CalendarContract.Reminders.METHOD, q.getInt(1));
                r.insert(CalendarContract.Reminders.CONTENT_URI, v);
            }
        }
    }

    private static long find(Context c, Cal cal, String uid) throws JSONException {
        ContentResolver r = c.getContentResolver();
        String mine = "local-" + device(c) + "-";
        long row = uid.startsWith(mine) ? Long.parseLong(uid.substring(mine.length())) : new JSONObject(Reminders.prefs(c).getString("calMade", "{}")).optLong(uid);
        if (row > 0) return first(r, Events.CALENDAR_ID + "=? AND " + Events._ID + "=? AND " + Events.DELETED + "=0", cal.row, row);
        return first(r, Events.CALENDAR_ID + "=? AND " + Events._SYNC_ID + "=? AND " + Events.DELETED + "=0", cal.row, uid);
    }

    /** 이번만 따로 고쳐 둔 것이 이미 있으면 그 번호 */
    private static long exception(ContentResolver r, long row, String sync, long begin) {
        return first(r, "(" + Events.ORIGINAL_ID + "=? OR (" + Events.ORIGINAL_SYNC_ID + "=? AND " + Events.ORIGINAL_SYNC_ID + "<>'')) AND " + Events.ORIGINAL_INSTANCE_TIME + "=? AND " + Events.DELETED + "=0", row, sync, begin);
    }

    private static long first(ContentResolver r, String where, Object... args) {
        String[] a = new String[args.length];
        for (int i = 0; i < a.length; i++) a[i] = String.valueOf(args[i]);
        try (Cursor q = r.query(Events.CONTENT_URI, new String[] {Events._ID}, where, a, null)) {
            return q != null && q.moveToFirst() ? q.getLong(0) : -1;
        }
    }

    private static Uri at(long row) {
        return ContentUris.withAppendedId(Events.CONTENT_URI, row);
    }

    /** 다른 기기가 새로 만든 일정을 부르는 이름과 이 기기에서의 번호 */
    private static void made(Context c, String uid, long row) throws JSONException {
        SharedPreferences p = Reminders.prefs(c);
        JSONObject m = new JSONObject(p.getString("calMade", "{}"));
        m.put(uid, row);
        while (m.length() > 200) m.remove(m.keys().next());
        p.edit().putString("calMade", m.toString()).commit();
    }

    /* ---------- 앱이 닫혀 있는 동안 ---------- */
    /**
     * 다른 기기가 부탁한 것을 옮긴다. 휴대폰과 태블릿이 함께 받아도 파일을 지운 한 대만 맡는다.
     * 맡고 나서 옮기기 전에 꺼질 수 있으므로 지우기 전에 적어 둔다.
     */
    static void take(Context c, SyncWorker.Box box, Collection<String> paths) throws IOException, JSONException {
        if (!allowed(c)) return;
        SharedPreferences p = Reminders.prefs(c);
        Map<String, JSONObject> mine = new LinkedHashMap<>();
        JSONArray left = new JSONArray(p.getString("calMine", "[]"));
        for (int i = 0; i < left.length(); i++) mine.put(left.getJSONObject(i).getString("id"), left.getJSONObject(i));
        for (JSONObject e : new ArrayList<>(mine.values())) finish(c, box, mine, e);
        Set<String> here = new HashSet<>();
        if (!paths.isEmpty()) for (Cal x : list(c)) if (x.edit) here.add(x.id);
        List<JSONObject> todo = new ArrayList<>();
        for (String path : paths) {
            SyncWorker.Reply r;
            try {
                r = SyncWorker.download(box, path);
            } catch (Safe.Broken x) {
                continue;
            }
            if (r.code == 409) continue;
            r.check();
            JSONObject e = new JSONObject(r.body).put("path", path);
            if (here.contains(e.optString("feed"))) todo.add(e);
        }
        Collections.sort(todo, (a, b) -> Long.compare(a.optLong("at"), b.optLong("at")));
        for (JSONObject e : todo) {
            mine.put(e.getString("id"), e);
            keep(p, mine);
            SyncWorker.Reply r = SyncWorker.call(box, "/2/files/delete_v2", new JSONObject().put("path", e.getString("path")));
            if (r.code == 409) {
                // 다른 기기가 먼저 가져갔다
                mine.remove(e.getString("id"));
                keep(p, mine);
                continue;
            }
            r.check();
            finish(c, box, mine, e);
        }
    }

    private static void finish(Context c, SyncWorker.Box box, Map<String, JSONObject> mine, JSONObject e) throws IOException, JSONException {
        String why = null;
        try {
            if (!apply(c, e)) why = "휴대폰의 캘린더에서 이 일정을 찾지 못했습니다. 그 사이에 지워졌을 수 있습니다.";
        } catch (RuntimeException x) {
            why = "휴대폰의 캘린더가 받지 않았습니다. " + x.getMessage();
        }
        mine.remove(e.getString("id"));
        keep(Reminders.prefs(c), mine);
        if (why == null) return;
        JSONObject set = e.optJSONObject("set");
        // 알림은 감싸지 않는 자리에 두므로, 암호화했으면 일정의 이름을 적지 않는다
        SyncWorker.upload(box, "/Journal/alerts/calendar-" + e.getString("id") + ".json", "overwrite", new JSONObject()
            .put("source", "캘린더").put("title", "다른 기기에서 고친 일정을 옮기지 못했습니다").put("body", (set == null || box.safe != null ? "" : set.optString("title") + "\n") + why).toString());
    }

    private static void keep(SharedPreferences p, Map<String, JSONObject> mine) {
        p.edit().putString("calMine", new JSONArray(mine.values()).toString()).commit();
    }

    /**
     * 다른 기기에서 계정을 감추거나 다시 켰으면 앱을 열지 않아도 따른다. 다시 켠 계정의 캘린더는 바뀌지 않았어도 올린다.
     * 휴대폰에만 있는 캘린더의 계정은 빈 글이고, 나누는 자리에는 LOCAL로 적혀 있다(src/core/phonecal.ts).
     */
    static void away(Context c, JSONObject meta) throws JSONException {
        SharedPreferences p = Reminders.prefs(c);
        Set<String> was = p.getStringSet("calOff", Set.of()), off = new HashSet<>(), feeds = new HashSet<>();
        JSONArray l = meta.optJSONArray("accounts");
        for (int i = 0; l != null && i < l.length(); i++) {
            JSONObject a = l.getJSONObject(i);
            if (a.optBoolean("off")) off.add(a.optString("id").equals(LOCAL) ? "" : a.optString("id"));
        }
        if (off.equals(was) || !allowed(c)) return;
        l = meta.optJSONArray("feeds");
        for (int i = 0; l != null && i < l.length(); i++) if (!l.getJSONObject(i).optBoolean("deleted")) feeds.add(l.getJSONObject(i).optString("id"));
        JSONObject marks = new JSONObject(p.getString("calMarks", "{}"));
        for (Cal x : list(c, off)) if (was.contains(x.account) && feeds.contains(x.id)) marks.put(x.id, "");
        p.edit().putString("calMarks", marks.toString()).putStringSet("calOff", off).commit();
    }

    /** 이 휴대폰에서 바뀐 캘린더를 다른 기기도 보게 올린다. 화면이 한 번이라도 읽은 것만 나눈다. */
    static void push(Context c, SyncWorker.Box box) throws IOException, JSONException {
        if (!allowed(c)) return;
        SharedPreferences p = Reminders.prefs(c);
        JSONObject marks = new JSONObject(p.getString("calMarks", "{}"));
        if (marks.length() == 0) return;
        Map<Long, String> bells = bells(c);
        for (Cal x : list(c, p.getStringSet("calOff", Set.of()))) {
            if (!marks.has(x.id)) continue;
            String text = ics(c, x, bells);
            String mark = sha(text);
            if (mark.equals(marks.getString(x.id))) continue;
            SyncWorker.upload(box, "/Journal/calendar/" + x.id + ".ics", "overwrite", text).check();
            marks.put(x.id, mark);
            p.edit().putString("calMarks", marks.toString()).commit();
        }
    }
}
