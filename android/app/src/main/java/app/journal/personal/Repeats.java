package app.journal.personal;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/** src/core/reminders.ts와 같은 규칙으로 다음 알림 시각을 계산한다. test/fixtures/repeats.json으로 함께 검사한다. */
final class Repeats {
    private static final long DAY = 86_400_000L;

    private Repeats() {}

    /** 1이 월요일, 7이 일요일 */
    private static int weekday(Calendar c) {
        return (c.get(Calendar.DAY_OF_WEEK) + 5) % 7 + 1;
    }

    private static Calendar days(long start, int n) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(start);
        c.add(Calendar.DAY_OF_MONTH, n);
        return c;
    }

    /** start에서 k번째 단위(날, 주, 달, 해)에 드는 날들. 매월 31일은 짧은 달에서 말일로 맞춘다. */
    private static List<Calendar> unit(long start, String repeat, JSONObject rule, int k) {
        List<Calendar> out = new ArrayList<>();
        int step = k * Math.max(1, rule.optInt("every", 1));
        if (repeat.equals("daily")) {
            out.add(days(start, step));
            return out;
        }
        Calendar c = days(start, 0);
        if (repeat.equals("weekly")) {
            int day = weekday(c);
            JSONArray list = rule.optJSONArray("days");
            List<Integer> on = new ArrayList<>();
            for (int i = 0; list != null && i < list.length(); i++) on.add(list.optInt(i));
            if (on.isEmpty()) on.add(day);
            Collections.sort(on);
            for (int d : on) out.add(days(start, 7 * step + d - day));
            return out;
        }
        int date = c.get(Calendar.DAY_OF_MONTH);
        c.set(Calendar.DAY_OF_MONTH, 1);
        c.add(Calendar.MONTH, (repeat.equals("yearly") ? 12 : 1) * step);
        int last = c.getActualMaximum(Calendar.DAY_OF_MONTH);
        JSONObject nth = rule.optJSONObject("nth");
        if (rule.optBoolean("last")) date = last;
        else if (nth != null) {
            int n = nth.optInt("n");
            int first = (nth.optInt("day") - weekday(c) + 7) % 7 + 1;
            date = n > 0 ? first + 7 * (n - 1) : first + 7 * ((last - first) / 7);
            if (date > last) return out;
        }
        c.set(Calendar.DAY_OF_MONTH, Math.min(date, last));
        out.add(c);
        return out;
    }

    private static boolean has(JSONArray a, long t) {
        for (int i = 0; a != null && i < a.length(); i++) if (a.optLong(i) == t) return true;
        return false;
    }

    /** after보다 뒤에 오는 첫 시각. 더 없으면 0 */
    static long nextAfter(long start, String repeat, JSONObject rule, long after) {
        long step;
        switch (repeat) {
            case "daily": step = DAY; break;
            case "weekly": step = 7 * DAY; break;
            case "monthly": step = 31 * DAY; break;
            case "yearly": step = 366 * DAY; break;
            default: return 0;
        }
        if (rule == null) rule = new JSONObject();
        long extra = Long.MAX_VALUE;
        JSONArray moved = rule.optJSONArray("extra");
        for (int i = 0; moved != null && i < moved.length(); i++) if (moved.optLong(i) > after) extra = Math.min(extra, moved.optLong(i));
        long found = series(start, repeat, rule, after, step);
        long best = found == 0 ? extra : Math.min(found, extra);
        return best == Long.MAX_VALUE ? 0 : best;
    }

    private static long series(long start, String repeat, JSONObject rule, long after, long step) {
        int count = rule.optInt("count");
        String until = rule.optString("until");
        SimpleDateFormat key = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        // 횟수를 정했으면 처음부터 세어야 한다
        int k = count > 0 ? 0 : (int) Math.max(0, (after - start) / (step * Math.max(1, rule.optInt("every", 1))) - 1);
        int seen = 0;
        for (int empty = 0; empty < 400; k++) {
            List<Calendar> list = unit(start, repeat, rule, k);
            empty = list.isEmpty() ? empty + 1 : 0;
            for (Calendar d : list) {
                if (d.getTimeInMillis() < start) continue;
                if (count > 0 && ++seen > count) return 0;
                if (!until.isEmpty() && key.format(new Date(d.getTimeInMillis())).compareTo(until) > 0) return 0;
                if (rule.optBoolean("early") && weekday(d) > 5) d.add(Calendar.DAY_OF_MONTH, 5 - weekday(d));
                long t = d.getTimeInMillis();
                if (t > after && !has(rule.optJSONArray("skip"), t)) return t;
            }
        }
        return 0;
    }
}
