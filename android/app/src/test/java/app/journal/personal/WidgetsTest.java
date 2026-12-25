package app.journal.personal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.AlarmManager;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.RemoteViews;
import android.widget.TextView;
import androidx.test.core.app.ApplicationProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.text.SimpleDateFormat;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class WidgetsTest {
    private Context c;
    private long now;

    @Before
    public void start() throws Exception {
        c = ApplicationProvider.getApplicationContext();
        TimeZone.setDefault(TimeZone.getTimeZone("Asia/Seoul"));
        now = at("2026-12-24 10:00");
    }

    private static long at(String s) throws Exception {
        return new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).parse(s).getTime();
    }

    private static JSONObject item(String kind, String note, String date, String time, String title, String from, Boolean done) throws Exception {
        JSONObject x = new JSONObject().put("kind", kind).put("note", note).put("date", date).put("title", title);
        if (time != null) x.put("time", time);
        if (from != null) x.put("from", from);
        if (done != null) x.put("done", done);
        return x;
    }

    private static JSONObject bell(String id, String title, long at, String repeat, long fired) throws Exception {
        return new JSONObject().put("id", id).put("title", title).put("body", "").put("start", at).put("at", at).put("repeat", repeat).put("snoozeAt", 0).put("firedAt", fired);
    }

    private void fill() throws Exception {
        // tick은 실제 시각으로 돌므로 목록을 바로 적는다
        JSONObject bells = new JSONObject();
        bells.put("n1", bell("n1", "현장 회의", at("2026-12-24 14:00"), "none", 0));
        bells.put("n2", bell("n2", "약 먹기", at("2026-12-25 09:00"), "daily", at("2026-12-24 09:00")));
        bells.put("n3", bell("n3", "공과금", 0, "none", at("2026-12-22 08:00")));
        Reminders.prefs(c).edit().putString("items", bells.toString()).commit();
        Widgets.replaceAll(c, new JSONArray()
            .put(item("todo", "n4", "2026-12-20", null, "견적서 보내기", "거래처", false))
            .put(item("todo", "n4", "2026-12-24", null, "자재 주문", "거래처", false))
            .put(item("todo", "n4", "2026-12-24", null, "이미 한 일", null, true))
            .put(item("text", "n5", "2026-12-24", "16:30", "16:30 도면 검토", "일지", null))
            .put(item("event", "", "2026-12-24", null, "성탄 전야", "가족", null))
            .put(item("event", "", "2026-12-26", "11:00", "점심 약속", "가족", null))
            .put(item("text", "n5", "2026-12-20", null, "지난 글", null, null)),
            new JSONArray().put(new JSONObject().put("id", "p1").put("title", "장보기").put("body", "우유\n달걀")).put(new JSONObject().put("id", "p2").put("title", "통장").put("body", "")));
    }

    private String rows(String kind) {
        StringBuilder b = new StringBuilder();
        for (Widgets.Row r : Widgets.rows(c, kind, now)) b.append(r).append('\n');
        return b.toString();
    }

    @Test
    public void 오늘은_날짜가_지난_것부터_시각_차례로_보인다() throws Exception {
        fill();
        assertEquals("!12/20 견적서 보내기 / 거래처\n!12/22 공과금\n종일 성탄 전야 / 가족\n!09:00 약 먹기\n14:00 현장 회의\n16:30 16:30 도면 검토 / 일지\n자재 주문 / 거래처\n", rows("today"));
    }

    @Test
    public void 일정은_날짜별로_묶고_비어_있는_날은_건너뛴다() throws Exception {
        fill();
        String p = rows("plan");
        assertTrue(p, p.startsWith("# 오늘 12월 24일 (목)\n종일 성탄 전야 / 가족\n14:00 현장 회의\n16:30 16:30 도면 검토 / 일지\n자재 주문 / 거래처\n# 내일 12월 25일 (금)\n09:00 약 먹기\n# 12월 26일 (토)\n09:00 약 먹기\n11:00 점심 약속 / 가족\n# 12월 27일 (일)\n"));
        assertEquals("2주까지만", 14, p.split("#").length - 1);
    }

    @Test
    public void 한눈에는_세_가지를_모두_보인다() throws Exception {
        fill();
        String a = rows("all");
        assertTrue(a, a.startsWith("# 오늘\n!12/20"));
        assertTrue(a, a.contains("# 내일 12월 25일 (금)\n"));
        assertTrue(a, a.endsWith("# 고정 메모\n장보기 / 우유 달걀\n통장\n"));
        Reminders.prefs(c).edit().remove("items").commit();
        Widgets.replaceAll(c, new JSONArray(), new JSONArray());
        assertEquals("# 오늘\n알림과 할 일이 없습니다\n", rows("all"));
    }

    @Test
    public void 다른_기기에서_고친_메모를_반영한다() throws Exception {
        fill();
        JSONObject n = new JSONObject().put("id", "n5").put("title", "일지").put("text", "일지\n16:30 도면 검토\n내용").put("pinned", true)
            .put("todos", new JSONArray().put(new JSONObject().put("id", "t").put("date", "2026-12-24").put("time", "11:00").put("text", "사진 정리").put("done", false)));
        Widgets.note(c, "n5", n);
        String t = rows("today");
        assertTrue(t, t.contains("11:00 사진 정리 / 일지\n"));
        assertTrue("그대로 남은 줄", t.contains("16:30 도면 검토"));
        assertEquals("일지 / 16:30 도면 검토 내용\n장보기 / 우유 달걀\n통장\n", rows("pins"));
        Widgets.note(c, "n5", n.put("text", "다른 글").put("pinned", false).put("todos", new JSONArray()));
        assertTrue(!rows("today").contains("도면 검토") && !rows("today").contains("사진 정리"));
        assertEquals("장보기 / 우유 달걀\n통장\n", rows("pins"));
        // 잠겨진 메모는 제목만
        Widgets.note(c, "p1", new JSONObject().put("id", "p1").put("title", "장보기").put("text", "").put("locked", true).put("pinned", true));
        assertEquals("장보기\n통장\n", rows("pins"));
        Widgets.note(c, "p2", null);
        assertEquals("장보기\n", rows("pins"));
    }

    @Test
    public void 단추와_줄을_누르면_갈_곳이_정해져_있다() throws Exception {
        fill();
        RemoteViews v = Widgets.frame(c, "all", 7);
        View w = v.apply(c, new FrameLayout(c));
        w.findViewById(R.id.add_pen).performClick();
        Intent i = shadowOf((android.app.Application) c).getNextStartedActivity();
        assertEquals("draw", i.getStringExtra(Widgets.EXTRA_GO));
        w.findViewById(R.id.add_note).performClick();
        assertEquals("text", shadowOf((android.app.Application) c).getNextStartedActivity().getStringExtra(Widgets.EXTRA_GO));
        w.findViewById(R.id.add_photo).performClick();
        assertEquals(SnapActivity.class.getName(), shadowOf((android.app.Application) c).getNextStartedActivity().getComponent().getClassName());
    }

    @Test
    public void 날이_바뀌면_다시_그리게_걸어_둔다() throws Exception {
        int id = shadowOf(AppWidgetManager.getInstance(c)).createWidget(Widgets.Today.class, R.layout.widget);
        Widgets.refresh(c);
        AlarmManager am = c.getSystemService(AlarmManager.class);
        boolean found = false;
        for (org.robolectric.shadows.ShadowAlarmManager.ScheduledAlarm a : shadowOf(am).getScheduledAlarms())
            found |= a.getType() == AlarmManager.RTC && new SimpleDateFormat("HH:mm", Locale.US).format(a.getTriggerAtMs()).equals("00:00");
        assertTrue(found);
        assertNotEquals(0, id);
    }

    /** 눈으로 볼 그림. -Pshots=폴더 를 주면 남긴다. */
    private void draw(String name, String kind, int width, int height) throws Exception {
        String dir = System.getProperty("shots");
        FrameLayout box = new FrameLayout(c);
        View w = Widgets.frame(c, kind, 1).apply(c, box);
        List<Widgets.Row> rows = Widgets.rows(c, kind, now);
        // 목록은 실제 홈 화면이 있어야 채워지므로 같은 자리에 줄을 하나씩 넣는다
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.VERTICAL);
        for (Widgets.Row r : rows) l.addView(Widgets.view(c, r).apply(c, l));
        ViewGroup root = (ViewGroup) w;
        root.findViewById(R.id.list).setVisibility(View.GONE);
        root.findViewById(R.id.empty).setVisibility(rows.isEmpty() ? View.VISIBLE : View.GONE);
        if (!rows.isEmpty()) root.addView(l);
        float d = c.getResources().getDisplayMetrics().density;
        int x = Math.round(width * d), y = Math.round(height * d);
        w.measure(View.MeasureSpec.makeMeasureSpec(x, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(y, View.MeasureSpec.EXACTLY));
        w.layout(0, 0, x, y);
        assertTrue(((TextView) w.findViewById(R.id.title)).getText().length() > 0);
        if (dir == null) return;
        Bitmap b = Bitmap.createBitmap(x, y, Bitmap.Config.ARGB_8888);
        w.draw(new Canvas(b));
        try (FileOutputStream o = new FileOutputStream(new File(dir, "widget-" + name + ".png"))) {
            b.compress(Bitmap.CompressFormat.PNG, 100, o);
        }
    }

    @Test
    public void 모든_위젯이_그려진다() throws Exception {
        fill();
        for (String q : new String[] {"notnight", "night"}) {
            RuntimeEnvironment.setQualifiers("+w411dp-h891dp-" + q + "-xxhdpi");
            c = ApplicationProvider.getApplicationContext();
            draw("all-" + q, "all", 340, 460);
            draw("today-" + q, "today", 340, 240);
            draw("plan-" + q, "plan", 200, 300);
            draw("pins-" + q, "pins", 340, 160);
        }
        for (int p : new int[] {R.layout.widget_all_preview, R.layout.widget_today_preview, R.layout.widget_plan_preview, R.layout.widget_pins_preview})
            new RemoteViews(c.getPackageName(), p).apply(c, new FrameLayout(c));
    }
}
