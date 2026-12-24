package app.journal.personal;

import java.util.Calendar;

/** src/core/reminders.ts와 같은 규칙으로 다음 알림 시각을 계산한다. */
final class Repeats {
    private Repeats() {}

    static long occurrence(long start, String repeat, int k) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(start);
        switch (repeat) {
            case "daily": c.add(Calendar.DAY_OF_MONTH, k); break;
            case "weekly": c.add(Calendar.DAY_OF_MONTH, 7 * k); break;
            // Calendar.add는 31일을 짧은 달의 말일로 맞춘다. 항상 start에서 더하므로 원래 날짜로 돌아온다.
            case "monthly": c.add(Calendar.MONTH, k); break;
            case "yearly": c.add(Calendar.YEAR, k); break;
            default: break;
        }
        return c.getTimeInMillis();
    }

    /** after보다 뒤에 오는 첫 시각. 반복이 없으면 0 */
    static long nextAfter(long start, String repeat, long after) {
        long day = 86_400_000L;
        long step;
        switch (repeat) {
            case "daily": step = day; break;
            case "weekly": step = 7 * day; break;
            case "monthly": step = 31 * day; break;
            case "yearly": step = 366 * day; break;
            default: return 0;
        }
        int k = (int) Math.max(0, (after - start) / step - 1);
        while (occurrence(start, repeat, k) <= after) k++;
        return occurrence(start, repeat, k);
    }
}
