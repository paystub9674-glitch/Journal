package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.content.ContentProvider;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.DatabaseUtils;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.provider.CalendarContract;
import androidx.test.core.app.ApplicationProvider;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class CalendarsTest {
    /** 안드로이드의 캘린더 저장소 흉내. 쓰는 규칙은 AOSP의 CalendarProvider2에서 옮겼다. */
    public static class Fake extends ContentProvider {
        static final Set<String> IN_EXCEPTION = Set.of("title", "eventLocation", "description", "eventColor", "eventStatus", "dtstart", "eventTimezone", "duration", "allDay", "rrule", "originalInstanceTime");
        /** 제조사가 고친 캘린더처럼 '이후 모두'를 받지 않는다 */
        static boolean stubborn;
        SQLiteDatabase db;

        @Override
        public boolean onCreate() {
            db = SQLiteDatabase.create(null);
            db.execSQL("CREATE TABLE calendars (_id INTEGER PRIMARY KEY, account_type, account_name, ownerAccount, calendar_displayName, calendar_color INTEGER, calendar_access_level INTEGER, visible INTEGER DEFAULT 1, sync_events INTEGER DEFAULT 1, name)");
            db.execSQL("CREATE TABLE events (_id INTEGER PRIMARY KEY AUTOINCREMENT, calendar_id INTEGER, _sync_id, original_id, original_sync_id, originalInstanceTime INTEGER, originalAllDay INTEGER, title, eventLocation, description, dtstart INTEGER, dtend INTEGER, duration, eventTimezone, allDay INTEGER DEFAULT 0, rrule, rdate, exdate, eventStatus INTEGER, eventColor INTEGER, deleted INTEGER DEFAULT 0)");
            db.execSQL("CREATE TABLE reminders (_id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER, minutes INTEGER, method INTEGER)");
            return true;
        }

        private static String table(Uri u) {
            return u.getPathSegments().get(0);
        }

        @Override
        public Cursor query(Uri u, String[] cols, String where, String[] args, String order) {
            if (u.getPathSegments().size() > 1) return db.query(table(u), cols, "_id=" + ContentUris.parseId(u), null, null, null, order);
            return db.query(table(u), cols, where, args, null, null, order);
        }

        private void check(ContentValues v) {
            boolean rec = v.get("rrule") != null || v.get("rdate") != null;
            if (v.get("dtstart") == null) throw new IllegalArgumentException("DTSTART cannot be empty.");
            if (v.get("eventTimezone") == null) throw new IllegalArgumentException("Event values must include an eventTimezone");
            if (v.get("dtend") != null && v.get("duration") != null) throw new IllegalArgumentException("Cannot have both DTEND and DURATION in an event");
            if (rec && v.get("duration") == null) throw new IllegalArgumentException("Recurring events need a DURATION");
            if (!rec && v.get("dtend") == null) throw new IllegalArgumentException("DTEND cannot be empty.");
            if (v.getAsInteger("allDay") != null && v.getAsInteger("allDay") == 1 && v.getAsLong("dtstart") % 86_400_000 != 0) throw new IllegalArgumentException("allDay must start at midnight UTC");
        }

        private ContentValues row(long id) {
            ContentValues v = new ContentValues();
            try (Cursor q = db.query("events", null, "_id=" + id, null, null, null, null)) {
                if (q.moveToFirst()) DatabaseUtils.cursorRowToContentValues(q, v);
            }
            for (String k : new ArrayList<>(v.keySet())) if (v.get(k) == null) v.remove(k);
            return v;
        }

        @Override
        public Uri insert(Uri u, ContentValues in) {
            if (table(u).equals("exception")) {
                for (String k : in.keySet()) if (!IN_EXCEPTION.contains(k)) throw new IllegalArgumentException("Exceptions can't overwrite " + k);
                long of = ContentUris.parseId(u);
                ContentValues v = row(of);
                long begin = in.getAsLong("originalInstanceTime");
                if (v.get("rrule") == null || v.get("original_id") != null) return null;
                boolean split = in.get("rrule") != null;
                if (split && stubborn) throw new UnsupportedOperationException("no");
                v.remove("_id");
                String sync = v.getAsString("_sync_id");
                v.remove("_sync_id");
                if (split) {
                    ContentValues end = new ContentValues();
                    end.put("rrule", v.getAsString("rrule") + ";UNTIL=X");
                    db.update("events", end, "_id=" + of, null);
                    v.putAll(in);
                    v.remove("originalInstanceTime");
                } else {
                    v.putAll(in);
                    v.put("original_id", of);
                    v.put("original_sync_id", sync);
                    v.put("originalAllDay", v.getAsInteger("allDay"));
                    if (!in.containsKey("eventStatus")) v.put("eventStatus", 0);
                    long start = in.containsKey("dtstart") ? in.getAsLong("dtstart") : begin;
                    v.put("dtstart", start);
                    v.put("dtend", start + Calendars.length(v.getAsString("duration"), false));
                    for (String k : new String[] {"rrule", "rdate", "exdate", "duration"}) v.remove(k);
                }
                check(v);
                return ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, db.insertOrThrow("events", null, v));
            }
            if (table(u).equals("events")) check(in);
            return ContentUris.withAppendedId(u, db.insertOrThrow(table(u), null, in));
        }

        @Override
        public int update(Uri u, ContentValues in, String where, String[] args) {
            ContentValues v = row(ContentUris.parseId(u));
            for (String k : in.keySet()) if (in.get(k) == null) v.remove(k); else v.putAll(only(in, k));
            check(v);
            return db.update("events", in, "_id=" + ContentUris.parseId(u), null);
        }

        private static ContentValues only(ContentValues in, String k) {
            ContentValues v = new ContentValues();
            v.put(k, in.getAsString(k));
            return v;
        }

        @Override
        public int delete(Uri u, String where, String[] args) {
            if (table(u).equals("reminders")) return db.delete("reminders", where, args);
            ContentValues v = new ContentValues();
            v.put("deleted", 1);
            return db.update("events", v, "_id=" + ContentUris.parseId(u), null);
        }

        @Override
        public String getType(Uri u) {
            return null;
        }
    }

    private Context c;
    private SQLiteDatabase db;
    private MockWebServer server;

    @Before
    public void setUp() {
        TimeZone.setDefault(TimeZone.getTimeZone("Asia/Seoul"));
        Fake.stubborn = false;
        c = ApplicationProvider.getApplicationContext();
        shadowOf((Application) c).grantPermissions("android.permission.READ_CALENDAR", "android.permission.WRITE_CALENDAR");
        db = Robolectric.buildContentProvider(Fake.class).create("com.android.calendar").get().db;
        cal(1, "com.google", "me@example.com", "me@example.com", "업무", 0xff4a7fd4, 700, 1);
        cal(2, "com.google", "me@example.com", "ko.south_korea#holiday@group.v.calendar.google.com", "대한민국의 휴일", 0xffd2574b, 200, 1);
        cal(3, "LOCAL", "My calendar", "", "내 캘린더", 0xff00aa00, 700, 1);
        cal(4, "com.google", "me@example.com", "old@group.calendar.google.com", "동기화를 끈 것", 0xff00aa00, 700, 0);
        cal(5, "com.google", "you@example.com", "ko.south_korea#holiday@group.v.calendar.google.com", "대한민국의 휴일", 0xffd2574b, 200, 1);
    }

    @After
    public void tearDown() throws Exception {
        NoteIndex.reset();
        if (server != null) server.shutdown();
    }

    private void cal(int id, String type, String account, String owner, String name, int color, int level, int sync) {
        db.execSQL("INSERT INTO calendars VALUES (?,?,?,?,?,?,?,1,?,?)", new Object[] {id, type, account, owner, name, color, level, sync, name});
    }

    private static long at(String s) throws Exception {
        return new SimpleDateFormat("yyyy-MM-dd HH:mm").parse(s).getTime();
    }

    private static long day(String s) throws Exception {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd");
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.parse(s).getTime();
    }

    private long event(Object... kv) {
        ContentValues v = new ContentValues();
        v.put("calendar_id", 1);
        v.put("eventTimezone", "Asia/Seoul");
        v.put("eventStatus", 1);
        for (int i = 0; i < kv.length; i += 2) {
            if (kv[i + 1] instanceof Long) v.put((String) kv[i], (Long) kv[i + 1]);
            else if (kv[i + 1] instanceof Integer) v.put((String) kv[i], (Integer) kv[i + 1]);
            else v.put((String) kv[i], (String) kv[i + 1]);
        }
        return db.insertOrThrow("events", null, v);
    }

    private long weekly() throws Exception {
        return event("_sync_id", "wk", "title", "주간 회의", "dtstart", at("2026-12-01 10:00"), "duration", "P3600S", "rrule", "FREQ=WEEKLY;BYDAY=TU;COUNT=20");
    }

    private Calendars.Cal cal(int row) {
        for (Calendars.Cal x : Calendars.list(c)) if (x.row == row) return x;
        throw new AssertionError("없는 캘린더 " + row);
    }

    private String ics() {
        return Calendars.ics(c, cal(1), Calendars.bells(c));
    }

    private JSONObject set(String title, long start, long end, boolean day, String rule) throws Exception {
        return new JSONObject().put("title", title).put("where", "3층").put("allDay", day).put("start", start).put("end", end).put("zone", day ? "UTC" : "Asia/Seoul").put("rrule", rule == null ? JSONObject.NULL : rule);
    }

    private JSONObject edit(String op, String scope, String uid, long begin, JSONObject set) throws Exception {
        return new JSONObject().put("id", "e" + System.nanoTime()).put("at", 1).put("feed", cal(1).id).put("op", op).put("scope", scope).put("uid", uid).put("begin", begin).put("set", set);
    }

    private String one(String sql) {
        try (Cursor q = db.rawQuery(sql, null)) {
            if (!q.moveToFirst()) return null;
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < q.getColumnCount(); i++) b.append(i > 0 ? "|" : "").append(q.getString(i));
            return b.toString();
        }
    }

    @Test
    public void 캘린더_목록() {
        List<Calendars.Cal> l = Calendars.list(c);
        assertEquals(3, l.size());
        assertTrue(cal(1).edit);
        assertFalse(cal(2).edit);
        assertEquals("#4a7fd4", cal(1).color);
        assertEquals("me@example.com", cal(1).account);
        assertEquals("me@example.com", cal(2).account);
        assertEquals("", cal(3).account);
        // 같은 구글 캘린더는 어느 기기, 어느 계정에서 보아도 이름표가 같다
        assertEquals("p" + Calendars.sha("google|me@example.com").substring(0, 20), cal(1).id);
        assertTrue(cal(3).id.matches("p[0-9a-f]{20}"));
    }

    @Test
    public void 달력_파일로_만든다() throws Exception {
        event("_sync_id", "a", "title", "견적, 별관; 8층", "eventLocation", "별관\n8층", "dtstart", at("2020-01-02 14:00"), "dtend", at("2020-01-02 15:30"), "eventColor", 0xffe0695f, "description", "가".repeat(2500));
        event("_sync_id", "b", "title", "휴가", "allDay", 1, "eventTimezone", "UTC", "dtstart", day("2026-12-29"), "dtend", day("2027-01-02"));
        long w = event("_sync_id", "c", "title", "회의", "dtstart", at("2026-12-01 10:00"), "duration", "P3600S", "rrule", "FREQ=WEEKLY;BYDAY=TU", "exdate", "Asia/Seoul;20261208T100000");
        event("original_id", String.valueOf(w), "original_sync_id", "c", "originalInstanceTime", at("2026-12-15 10:00"), "originalAllDay", 0, "title", "회의", "dtstart", at("2026-12-16 11:00"), "dtend", at("2026-12-16 12:00"));
        event("original_id", String.valueOf(w), "original_sync_id", "c", "originalInstanceTime", at("2026-12-22 10:00"), "originalAllDay", 0, "title", "회의", "dtstart", at("2026-12-22 10:00"), "dtend", at("2026-12-22 11:00"), "eventStatus", 2);
        event("_sync_id", "d", "title", "생일", "allDay", 1, "eventTimezone", "UTC", "dtstart", day("2020-03-04"), "duration", "P1D", "rrule", "FREQ=YEARLY;UNTIL=20300304T000000Z");
        long mine = event("title", "아직 올리지 않은 것", "dtstart", at("2026-12-03 09:00"), "dtend", at("2026-12-03 10:00"));
        event("_sync_id", "gone", "title", "지운 것", "dtstart", at("2026-12-03 09:00"), "dtend", at("2026-12-03 10:00"), "deleted", 1);
        event("_sync_id", "no", "title", "취소한 것", "dtstart", at("2026-12-03 09:00"), "dtend", at("2026-12-03 10:00"), "eventStatus", 2);
        String s = ics();
        assertTrue(s, s.contains("UID:a\r\nDTSTART;TZID=Asia/Seoul:20200102T140000\r\nDTEND;TZID=Asia/Seoul:20200102T153000\r\nSUMMARY:견적\\, 별관\\; 8층\r\nLOCATION:별관\\n8층\r\n"));
        assertTrue(s.contains("X-JOURNAL-CUT:1\r\nX-JOURNAL-COLOR:#e0695f"));
        assertTrue(s.contains("UID:b\r\nDTSTART;VALUE=DATE:20261229\r\nDTEND;VALUE=DATE:20270102\r\n"));
        assertTrue(s.contains("RRULE:FREQ=WEEKLY;BYDAY=TU\r\nEXDATE;TZID=Asia/Seoul:20261208T100000\r\n"));
        assertTrue(s.contains("UID:c\r\nRECURRENCE-ID:20261215T010000Z\r\nDTSTART;TZID=Asia/Seoul:20261216T110000\r\n"));
        assertTrue(s.contains("RECURRENCE-ID:20261222T010000Z\r\n"));
        assertEquals(1, s.split("STATUS:CANCELLED").length - 1);
        assertTrue(s.contains("DTSTART;VALUE=DATE:20200304\r\nDTEND;VALUE=DATE:20200305\r\n"));
        assertTrue(s.contains("RRULE:FREQ=YEARLY;UNTIL=20300304\r\n"));
        assertTrue(s.contains("-" + mine + "\r\n"));
        assertFalse(s.contains("지운 것") || s.contains("취소한 것"));
        // 바뀌지 않았으면 일정은 다시 넘기지 않는다
        JSONArray first = Calendars.read(c, new JSONObject(), Set.of(), Set.of());
        JSONObject have = new JSONObject();
        for (int i = 0; i < first.length(); i++) have.put(first.getJSONObject(i).getString("id"), first.getJSONObject(i).getString("mark"));
        assertFalse(Calendars.read(c, have, Set.of(), Set.of()).getJSONObject(0).has("text"));
        assertEquals(2, Calendars.read(c, have, Set.of(cal(1).id), Set.of()).length());
        assertEquals(5400_000, Calendars.length("PT1H30M", false));
        assertEquals(7 * 86_400_000L, Calendars.length("P1W", true));
    }

    @Test
    public void 한_번짜리_일정을_넣고_고치고_지운다() throws Exception {
        JSONObject add = edit("add", "all", "new1", 0, set("새 일정", at("2026-12-24 15:00"), at("2026-12-24 16:00"), false, null).put("note", "메모"));
        assertTrue(Calendars.apply(c, add));
        assertTrue(Calendars.apply(c, add));
        assertEquals("1", one("SELECT count(*) FROM events"));
        assertEquals("새 일정|3층|메모|Asia/Seoul|0|1", one("SELECT title, eventLocation, description, eventTimezone, allDay, eventStatus FROM events"));
        // 구글에 올라가 이름표가 생긴 뒤에도 만든 기기가 부르던 이름으로 찾는다
        db.execSQL("UPDATE events SET _sync_id='google1'");
        assertTrue(Calendars.apply(c, edit("set", "all", "new1", 0, set("하루 종일로", day("2026-12-25"), day("2026-12-27"), true, null))));
        assertEquals("하루 종일로|메모|UTC|1|" + day("2026-12-25") + "|" + day("2026-12-27"), one("SELECT title, description, eventTimezone, allDay, dtstart, dtend FROM events"));
        assertTrue(Calendars.apply(c, edit("set", "all", "google1", 0, set("매달로", at("2026-12-25 09:00"), at("2026-12-25 10:30"), false, "FREQ=MONTHLY;BYMONTHDAY=25"))));
        assertEquals("P5400S|null|FREQ=MONTHLY;BYMONTHDAY=25", one("SELECT duration, dtend, rrule FROM events"));
        assertTrue(Calendars.apply(c, edit("set", "all", "google1", 0, set("다시 한 번", at("2026-12-25 09:00"), at("2026-12-25 10:30"), false, null))));
        assertEquals("null|" + at("2026-12-25 10:30") + "|null", one("SELECT duration, dtend, rrule FROM events"));
        assertTrue(Calendars.apply(c, edit("del", "all", "google1", 0, null)));
        assertEquals("1", one("SELECT deleted FROM events"));
        // 이미 지워진 것을 지우는 것은 잘된 것이고, 고치는 것은 알려야 한다
        assertTrue(Calendars.apply(c, edit("del", "all", "google1", 0, null)));
        assertFalse(Calendars.apply(c, edit("set", "all", "google1", 0, set("x", 0, 1, false, null))));
        // 고칠 수 없는 캘린더
        assertFalse(Calendars.apply(c, add.put("feed", cal(2).id)));
        assertFalse(Calendars.apply(c, add.put("feed", "p없음")));
    }

    @Test
    public void 되풀이되는_일정은_이번만_고치거나_지울_수_있다() throws Exception {
        weekly();
        long tue = at("2026-12-15 10:00");
        assertTrue(Calendars.apply(c, edit("set", "one", "wk", tue, set("옮긴 회의", at("2026-12-16 14:00"), at("2026-12-16 16:00"), false, null))));
        assertEquals("옮긴 회의|" + tue + "|" + at("2026-12-16 14:00") + "|" + at("2026-12-16 16:00") + "|1|1", one("SELECT title, originalInstanceTime, dtstart, dtend, eventStatus, original_id FROM events WHERE _id=2"));
        // 한 번 더 고치면 새로 만들지 않고 그것을 고친다
        assertTrue(Calendars.apply(c, edit("set", "one", "wk", tue, set("또 옮긴 회의", at("2026-12-17 14:00"), at("2026-12-17 15:00"), false, null))));
        assertEquals("또 옮긴 회의|" + at("2026-12-17 15:00"), one("SELECT title, dtend FROM events WHERE _id=2"));
        assertTrue(Calendars.apply(c, edit("del", "one", "wk", tue, null)));
        assertTrue(Calendars.apply(c, edit("del", "one", "wk", at("2026-12-22 10:00"), null)));
        assertEquals("3", one("SELECT count(*) FROM events"));
        assertEquals("2", one("SELECT count(*) FROM events WHERE eventStatus=2 AND deleted=0"));
        assertEquals("FREQ=WEEKLY;BYDAY=TU;COUNT=20", one("SELECT rrule FROM events WHERE _id=1"));
    }

    private String bells(long row) {
        return one("SELECT group_concat(minutes || ':' || method, ' ') FROM (SELECT * FROM reminders WHERE event_id=" + row + " ORDER BY minutes, method)");
    }

    @Test
    public void 일정의_알림을_읽고_바꾼다() throws Exception {
        long row = event("_sync_id", "a", "title", "현장 확인", "dtstart", at("2026-12-24 14:00"), "dtend", at("2026-12-24 15:00"));
        event("_sync_id", "b", "title", "알림 없는 일정", "dtstart", at("2026-12-24 14:00"), "dtend", at("2026-12-24 15:00"));
        for (String v : new String[] {"1440, 1", "10, 1", "10, 0", "-1, 1", "60, 2"}) db.execSQL("INSERT INTO reminders (event_id, minutes, method) VALUES (" + row + ", " + v + ")");
        String s = ics();
        assertTrue(s, s.contains("SUMMARY:현장 확인\r\nX-JOURNAL-ALARM:10 1440\r\n"));
        assertEquals(1, s.split("X-JOURNAL-ALARM").length - 1);
        // 알림을 적지 않은 지시는 걸려 있던 것을 건드리지 않는다
        JSONObject set = set("현장 확인", at("2026-12-24 14:00"), at("2026-12-24 15:00"), false, null);
        assertTrue(Calendars.apply(c, edit("set", "all", "a", 0, set)));
        assertEquals("-1:1 10:0 10:1 60:2 1440:1", bells(row));
        // 바꿀 때 메일로 오는 알림은 남긴다
        assertTrue(Calendars.apply(c, edit("set", "all", "a", 0, set.put("alarms", new JSONArray("[30]")))));
        assertEquals("30:1 60:2", bells(row));
        assertTrue(Calendars.apply(c, edit("add", "all", "n", 0, set("새 일정", day("2026-12-26"), day("2026-12-27"), true, null).put("alarms", new JSONArray("[420, 900]")))));
        assertEquals("420:1 900:1", bells(3));
        assertTrue(Calendars.apply(c, edit("set", "all", "a", 0, set.put("alarms", new JSONArray()))));
        assertEquals("60:2", bells(row));
        // 되풀이되는 일정에서 이번만, 이후 모두
        weekly();
        JSONObject one = set("이번만", at("2026-12-15 10:00"), at("2026-12-15 11:00"), false, null).put("alarms", new JSONArray("[5]"));
        assertTrue(Calendars.apply(c, edit("set", "one", "wk", at("2026-12-15 10:00"), one)));
        assertEquals("5:1", one("SELECT minutes || ':' || method FROM reminders r JOIN events e ON e._id=r.event_id WHERE e.title='이번만'"));
        JSONObject rest = set("이후", at("2026-12-22 10:00"), at("2026-12-22 11:00"), false, "FREQ=WEEKLY;BYDAY=TU").put("alarms", new JSONArray("[15]"));
        assertTrue(Calendars.apply(c, edit("set", "rest", "wk", at("2026-12-22 10:00"), rest)));
        assertEquals("15:1", one("SELECT minutes || ':' || method FROM reminders r JOIN events e ON e._id=r.event_id WHERE e.title='이후'"));
    }

    @Test
    public void 이후_모두_고치거나_지운다() throws Exception {
        for (boolean stubborn : new boolean[] {false, true}) {
            db.execSQL("DELETE FROM events");
            db.execSQL("DELETE FROM reminders");
            Fake.stubborn = stubborn;
            long row = weekly();
            db.execSQL("INSERT INTO reminders (event_id, minutes, method) VALUES (" + row + ", 30, 1)");
            event("original_id", String.valueOf(row), "original_sync_id", "wk", "originalInstanceTime", at("2026-12-29 10:00"), "originalAllDay", 0, "title", "옮긴 것", "dtstart", at("2026-12-30 10:00"), "dtend", at("2026-12-30 11:00"));
            long begin = at("2026-12-22 10:00");
            JSONObject e = edit("set", "rest", "wk", begin, set("수요 회의", at("2026-12-23 10:00"), at("2026-12-23 11:00"), false, "FREQ=WEEKLY;BYDAY=WE;UNTIL=20270413T010000Z"));
            assertTrue(Calendars.apply(c, e));
            assertEquals("FREQ=WEEKLY;BYDAY=TU;UNTIL=20261222T005959Z", one("SELECT rrule FROM events WHERE _id=" + row));
            assertEquals("수요 회의|FREQ=WEEKLY;BYDAY=WE;UNTIL=20270413T010000Z|P3600S|null", one("SELECT title, rrule, duration, dtend FROM events ORDER BY _id DESC LIMIT 1"));
            assertEquals("1", one("SELECT deleted FROM events WHERE title='옮긴 것'"));
            if (stubborn) assertEquals("2", one("SELECT count(*) FROM reminders WHERE minutes=30"));
            // 새로 갈라진 일정은 고친 기기에서 지시의 번호로 부른다
            assertTrue(Calendars.apply(c, edit("del", "rest", e.getString("id"), at("2027-01-06 10:00"), null)));
            assertEquals("FREQ=WEEKLY;BYDAY=WE;UNTIL=20270106T005959Z", one("SELECT rrule FROM events ORDER BY _id DESC LIMIT 1"));
            // 첫 일정부터면 통째로
            assertTrue(Calendars.apply(c, edit("del", "rest", "wk", at("2026-12-01 10:00"), null)));
            assertEquals("1", one("SELECT deleted FROM events WHERE _id=" + row));
        }
        assertEquals("FREQ=DAILY;UNTIL=20261221", Calendars.cut("FREQ=DAILY;COUNT=9", day("2026-12-22"), true));
    }

    @Test
    public void 앱이_닫혀_있어도_PC에서_고친_것을_옮기고_사본을_올린다() throws Exception {
        event("_sync_id", "a", "title", "견적", "dtstart", at("2026-12-24 14:00"), "dtend", at("2026-12-24 15:00"));
        Calendars.read(c, new JSONObject(), Set.of(), Set.of());
        Map<String, String> files = new HashMap<>();
        files.put("/journal/calendar/edits/1.json", edit("set", "all", "a", 0, set("견적 확정", at("2026-12-24 16:00"), at("2026-12-24 17:00"), false, null)).put("id", "1").put("at", 1).toString());
        files.put("/journal/calendar/edits/2.json", edit("set", "all", "없는 일정", 0, set("사라진 것", at("2026-12-24 16:00"), at("2026-12-24 17:00"), false, null)).put("id", "2").put("at", 2).toString());
        // 다른 기기가 먼저 가져갈 것
        files.put("/journal/calendar/edits/3.json", edit("add", "all", "n", 0, set("태블릿이 맡은 것", at("2026-12-24 16:00"), at("2026-12-24 17:00"), false, null)).put("id", "3").put("at", 3).toString());
        files.put("/journal/calendar/edits/4.json", edit("add", "all", "n", 0, set("이 휴대폰에 없는 캘린더", 0, 1, false, null)).put("id", "4").put("feed", "p없음").toString());
        List<String> gone = new ArrayList<>();
        Map<String, String> up = new HashMap<>();
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest r) {
                try {
                    String body = r.getBody().readUtf8();
                    if (r.getPath().endsWith("/oauth2/token")) return new MockResponse().setBody("{\"access_token\":\"t\"}");
                    if (r.getPath().endsWith("/continue")) {
                        JSONArray l = new JSONArray();
                        for (String p : files.keySet()) l.put(new JSONObject().put(".tag", "file").put("path_lower", p).put("name", "x").put("rev", "1"));
                        return new MockResponse().setBody(new JSONObject().put("entries", l).put("cursor", "c2").put("has_more", false).toString());
                    }
                    if (r.getPath().endsWith("/delete_v2")) {
                        String p = new JSONObject(body).getString("path");
                        if (p.contains("/3.")) return new MockResponse().setResponseCode(409).setBody("{}");
                        gone.add(p);
                        return new MockResponse().setBody("{}");
                    }
                    JSONObject arg = new JSONObject(r.getHeader("Dropbox-API-Arg"));
                    if (r.getPath().endsWith("/download")) return new MockResponse().setBody(files.get(arg.getString("path")));
                    up.put(arg.getString("path"), body);
                    return new MockResponse().setBody("{}");
                } catch (Exception e) {
                    return new MockResponse().setResponseCode(500);
                }
            }
        });
        server.start();
        SyncWorker.api = SyncWorker.content = server.url("/").toString().replaceAll("/$", "");
        Reminders.prefs(c).edit().putString("appKey", "k").putString("refreshToken", "r").putString("cursor", "c1").commit();
        SyncWorker.pull(c);
        assertEquals(List.of("/journal/calendar/edits/1.json", "/journal/calendar/edits/2.json"), gone);
        assertEquals("견적 확정", one("SELECT title FROM events WHERE _sync_id='a'"));
        assertEquals("1", one("SELECT count(*) FROM events"));
        String text = up.get("/Journal/calendar/" + cal(1).id + ".ics");
        assertTrue(text.contains("SUMMARY:견적 확정"));
        assertEquals(text, ics());
        JSONObject alert = new JSONObject(up.get("/Journal/alerts/calendar-2.json"));
        assertEquals("캘린더", alert.getString("source"));
        assertTrue(alert.getString("body").startsWith("사라진 것\n"));
        assertEquals("[]", Reminders.prefs(c).getString("calMine", ""));
        // 바뀐 것이 없으면 다시 올리지 않는다
        up.clear();
        files.clear();
        SyncWorker.pull(c);
        assertTrue(up.isEmpty());
        // 휴대폰에서 고치면 올린다
        String was = Calendars.sha(ics());
        db.execSQL("UPDATE events SET title='휴대폰에서 고침'");
        assertNotEquals(was, Calendars.sha(ics()));
        SyncWorker.pull(c);
        assertEquals(1, up.size());
    }

    @Test
    public void 감춘_계정의_캘린더는_읽지도_올리지도_않는다() throws Exception {
        event("_sync_id", "a", "title", "견적", "dtstart", at("2026-12-24 14:00"), "dtend", at("2026-12-24 15:00"));
        String id = cal(1).id;
        assertEquals(3, Calendars.read(c, new JSONObject(), Set.of(), Set.of()).length());
        // 두 계정이 함께 쓰는 캘린더는 남은 계정의 것으로 나온다
        cal(9, "com.google", "you@example.com", "me@example.com", "함께 쓰는 것", 0xff4a7fd4, 700, 1);
        assertEquals("me@example.com", cal(1).account);
        assertEquals("you@example.com", Calendars.list(c, Set.of("me@example.com")).stream().filter(x -> x.id.equals(id)).findFirst().get().account);
        assertEquals(1, db.delete("calendars", "_id=?", new String[] {"9"}));
        // 휴일 캘린더는 두 계정이 함께 보므로 남은 계정의 것으로 나온다
        assertEquals(List.of("", "you@example.com"), Calendars.list(c, Set.of("me@example.com")).stream().map(x -> x.account).toList());
        assertEquals(2, Calendars.list(c, Set.of("")).size());

        // PC에서 감추면 앱을 열지 않아도 그만 올리고, 다시 켜면 바뀌지 않았어도 올린다
        JSONObject feed = new JSONObject().put("id", id);
        JSONObject off = new JSONObject().put("accounts", new JSONArray().put(new JSONObject().put("id", "me@example.com").put("off", true))).put("feeds", new JSONArray().put(feed.put("deleted", true)));
        Calendars.away(c, off);
        assertEquals(Set.of("me@example.com"), Reminders.prefs(c).getStringSet("calOff", null));
        assertNotEquals("", new JSONObject(Reminders.prefs(c).getString("calMarks", "")).getString(id));
        feed.remove("deleted");
        Calendars.away(c, new JSONObject().put("accounts", new JSONArray().put(new JSONObject().put("id", "me@example.com"))).put("feeds", new JSONArray().put(feed)));
        assertEquals(Set.of(), Reminders.prefs(c).getStringSet("calOff", null));
        JSONObject marks = new JSONObject(Reminders.prefs(c).getString("calMarks", ""));
        assertEquals("", marks.getString(id));
        // 목록에서 직접 뺀 캘린더는 계정을 다시 켜도 올리지 않는다
        assertFalse(marks.has(cal(2).id) && marks.getString(cal(2).id).isEmpty());
        // 휴대폰에만 있는 캘린더의 계정은 나누는 자리에 말로 적혀 있다
        Calendars.away(c, new JSONObject().put("accounts", new JSONArray().put(new JSONObject().put("id", "휴대폰에만 있는 캘린더").put("off", true))));
        assertEquals(Set.of(""), Reminders.prefs(c).getStringSet("calOff", null));
        assertEquals(2, Calendars.read(c, new JSONObject(), Set.of(), Set.of("")).length());
    }
}
